import * as T from 'three';
import { cloudMap,type Satellite } from './cloudMap';
import { clouds } from './clouds';

type Level={wind:number[],cover:number,height:number,humidity:number};
type Weather={
  time:number;
  profile?:{time:number,levels:Level[],lcl:number,rain:number,code:number,cape:number,temperature:number};
  airport?:{time:number,id:string,layers:{feet:number,cover:string,type?:string}[]};
  satellite?:Satellite;
};

function gridTexture(){
  const map=new T.DataTexture(new Uint8Array(4),1,1);
  map.magFilter=map.minFilter=T.LinearFilter;
  map.needsUpdate=true;
  return map;
}

export function weatherSky(elevation:number){
  const layers=[0,1,2].map(()=>new T.Vector4());
  const bounds=layers.map(()=>new T.Vector2());
  const forms=layers.map(()=>new T.Vector3());
  const winds=layers.map(()=>new T.Vector2());
  const shifts=layers.map(()=>new T.Vector2());
  const map=gridTexture(),motion=gridTexture();
  const uniforms={bounds:{value:bounds},decks:{value:layers},forms:{value:forms},shifts:{value:shifts},coverageMap:{value:map},
    motionMap:{value:motion},mapSize:{value:0},elapsed:{value:0},observer:{value:new T.Vector3()},
    lowerDeck:{value:0}};
  let scanClock=0;
  let last=performance.now(),shade=.35;
  function update(camera:T.Camera){
    const now=performance.now(),dt=(now-last)/1000;
    last=now;
    shifts.forEach((s,i)=>s.addScaledVector(winds[i],dt*.001));
    uniforms.elapsed.value=Math.max(0,(now-scanClock)/1000);
    uniforms.observer.value.copy(camera.position).multiplyScalar(.001);
    uniforms.observer.value.y+=elevation*.001;
    return shade;
  }
  function apply(data?:Weather){
    const sat=data?.satellite,p=data?.profile,report=data?.airport;
    const ceiling=report?.layers.find(l=>l.feet>0&&['BKN','OVC','VV'].includes(l.cover));
    const lowest=ceiling??report?.layers.find(l=>l.feet>0);
    const low=lowest?Math.max(.16,lowest.feet*.0003048):elevation*.001+(p?.lcl??850)/1000;
    const thunder=(p?.code??0)>=95||report?.layers.some(l=>l.type==='CB');
    const levels=p?.levels??[.35,.49,.19].map((cover,i)=>({cover,wind:[0,0],height:[850,3500,9000][i],humidity:50}));
    const codes=[
      thunder?5:p&&p.rain>.15?6:p&&p.cape>450?4:low<.5?1:levels[0].cover>.55?2:3,
      levels[1].cover>.68?7:levels[1].wind[0]>14&&levels[1].humidity>65?8:0,
      levels[2].cover>.65?10:levels[2].humidity>70?11:9
    ];
    const dominant=levels.reduce((best,l,i)=>l.cover>levels[best].cover?i:best,0);
    const field=sat?cloudMap(sat,p?.temperature??15,levels[dominant].wind,[low+.55,4.2,9][dominant]):null;
    if(sat&&field){
      for(const [tex,bytes] of [[map,field.cover],[motion,field.motion]] as const){
        tex.dispose();
        tex.image={data:bytes,width:sat.width,height:sat.width};
        tex.needsUpdate=true;
      }
      uniforms.mapSize.value=sat.width*sat.spacing;
      scanClock=performance.now()-Math.max(0,data!.time-sat.time)*1000;
    }else uniforms.mapSize.value=0;
    // Only infer an obscured lower ceiling with local overcast evidence.
    uniforms.lowerDeck.value=field&&field.local>.8&&ceiling&&low<2.7?
      (ceiling.cover==='OVC'?.94:.68):0;
    const measured=sat?.motion;
    const moving=measured&&p?levels.reduce((best,l,i)=>{
      const diff=(w:number[])=>Math.hypot(w[0]-measured.wind[0],w[1]-measured.wind[1]);
      return l.cover>.15&&diff(l.wind)<diff(levels[best].wind)?i:best;
    },dominant):dominant;
    let transmission=1;
    levels.forEach((level,i)=>{
      const [,family,base,depth,scale,stretch,,extinction]=clouds[codes[i]];
      const top=field?.tops[i]||0;
      const fallback=i===0?Math.min(2.3,low):Math.max(i===1?2.5:6,level.height*.001||base);
      const thickness=top?Math.max(Math.min(depth,Math.max(.3,top*.42)),
        Math.min(.24*top,(field!.high[i]-field!.low[i])*.18)):depth;
      const altitude=top?Math.max(.16,top-thickness):fallback;
      layers[i].set(i===0&&uniforms.lowerDeck.value?low:altitude,thickness,scale,stretch);
      // March only the occupied altitude range. Each sample tests the
      // individual cell height, including narrow bands over the horizon.
      const bottom=layers[i].x;
      const min=field&&top?Math.max(.12,Math.min(bottom,field.low[i]-thickness)):bottom;
      const max=field&&top?Math.max(bottom+thickness,field.high[i]):bottom+thickness;
      bounds[i].set(min,max-min);
      const cover=level.cover;
      forms[i].set(family,cover,extinction);
      winds[i].fromArray(measured&&(i===moving||!p)?measured.wind:level.wind);
      transmission*=1-cover*(1-Math.exp(-extinction*.52));
    });
    shade=field?(.8*field.local+.2*(1-transmission)):1-transmission;
  }
  apply();
  function connect(redraw:()=>void){
    const label=document.querySelector<HTMLElement>('#weather')!;
    let expires=0;
    let previous:Weather|undefined;
    async function refresh(){
      try{
        const res=await fetch('/api/sky',{signal:AbortSignal.timeout(20000)});
        if(!res.ok)throw Error();
        const data:Weather=await res.json();
        if(!data.profile&&!data.satellite)throw Error();
        const clockDelta=Date.now()/1000-data.time;
        const age=Math.max(0,Number(res.headers.get('Age'))||0,Math.abs(clockDelta)<3600?clockDelta:0);
        data.time+=age;
        const sat=data.satellite;
        if(sat&&data.time-sat.time>1200)delete data.satellite;
        // A temporary model outage should not replace recent measured
        // winds or ceilings with the illustrative offline conditions.
        if(!data.profile&&previous?.profile&&data.time-previous.profile.time<5400)data.profile=previous.profile;
        if(!data.airport&&previous?.airport&&data.time-previous.airport.time<5400)data.airport=previous.airport;
        if(previous?.satellite&&data.time-previous.satellite.time<1200&&
          (!data.satellite||previous.satellite.time>data.satellite.time))data.satellite=previous.satellite;
        if(!data.profile&&!data.satellite)throw Error();
        previous=data;
        apply(data);
        const time=new Date((data.satellite?.time??data.time)*1000).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/Los_Angeles'});
        label.textContent=[data.satellite?'GOES-West '+time+' PT':'Model '+time+' PT',data.airport?.id,
          data.profile?'Open-Meteo':undefined].filter(Boolean).join(' · ');
        expires=Date.now()+(data.satellite?1200-data.time+data.satellite.time:900)*1000;
      }catch{
        if(Date.now()>expires){apply();label.textContent='Offline sky · Weather unavailable';}
        else label.textContent='Last weather update · Retrying';
      }
      redraw();
      window.setTimeout(refresh,120000);
    }
    if(location.protocol==='file:')label.textContent='Offline sky';
    else void refresh();
  }
  return {uniforms,update,connect};
}
