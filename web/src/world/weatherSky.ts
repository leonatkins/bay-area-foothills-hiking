import * as T from 'three';
import { clouds } from './clouds';

type Level={wind:number[],cover:number,height:number,humidity:number};
type Weather={
  time:number;
  profile?:{levels:Level[],lcl:number,rain:number,code:number,cape:number};
  airport?:{id:string,layers:{feet:number,cover:string,type?:string}[]};
  satellite?:{width:number,spacing:number,time:number,mask:string,thermal:string|null,motion:{source:string,wind:number[]}|null};
};

export function weatherSky(){
  const layers=[0,1,2].map(()=>new T.Vector4());
  const forms=layers.map(()=>new T.Vector3());
  const winds=layers.map(()=>new T.Vector2());
  const shifts=layers.map(()=>new T.Vector2());
  const offset=new T.Vector2(),track=new T.Vector2(),velocity=new T.Vector2();
  const map=new T.DataTexture(new Uint8Array(4),1,1);
  map.magFilter=map.minFilter=T.LinearFilter;
  map.needsUpdate=true;
  const uniforms={decks:{value:layers},forms:{value:forms},shifts:{value:shifts},coverageMap:{value:map},
    mapSize:{value:0},mapOffset:{value:offset},observer:{value:new T.Vector2()}};
  let last=performance.now(),shade=.35;
  function update(camera:T.Camera){
    const now=performance.now(),dt=(now-last)/1000;
    last=now;
    shifts.forEach((s,i)=>s.addScaledVector(winds[i],dt*.001));
    track.addScaledVector(velocity,dt*.001);
    offset.copy(track);
    uniforms.observer.value.set(camera.position.x*.001,camera.position.z*.001);
    return shade;
  }
  function apply(data?:Weather){
    const sat=data?.satellite,p=data?.profile,report=data?.airport;
    const ceiling=report?.layers.find(l=>l.feet>0);
    const low=ceiling?Math.max(.09,ceiling.feet*.0003048-.1):(p?.lcl??850)/1000;
    const thunder=(p?.code??0)>=95||report?.layers.some(l=>l.type==='CB');
    const levels=p?.levels??[.35,.49,.19].map((cover,i)=>({cover,wind:[0,0],height:[850,3500,9000][i],humidity:50}));
    const codes=[
      thunder?5:p&&p.rain>.15?6:p&&p.cape>450?4:low<.5?1:levels[0].cover>.55?2:3,
      levels[1].cover>.68?7:levels[1].wind[0]>14&&levels[1].humidity>65?8:0,
      levels[2].cover>.65?10:levels[2].humidity>70?11:9
    ];
    let local=0;
    if(sat){
      const bytes=new Uint8Array(sat.width**2*4);
      const thermal=sat.thermal?atob(sat.thermal):'';
      let sum=0,n=0;
      for(let i=0;i<sat.mask.length;i++){
        const valid=sat.mask[i]!=='2',cloud=Number(sat.mask[i])===1;
        bytes[i*4]=cloud?255:0;
        bytes[i*4+1]=thermal.charCodeAt(i)||128;
        bytes[i*4+2]=valid?255:0;
        bytes[i*4+3]=255;
        if(valid&&Math.abs(i%sat.width-24)<=4&&Math.abs(Math.floor(i/sat.width)-24)<=4){sum+=Number(cloud);n++;}
      }
      local=n?sum/n:.5;
      map.dispose();
      map.image={data:bytes,width:sat.width,height:sat.width};
      map.needsUpdate=true;
      uniforms.mapSize.value=sat.width*sat.spacing;
    }else uniforms.mapSize.value=0;
    const dominant=levels.reduce((best,l,i)=>l.cover>levels[best].cover?i:best,0);
    const motion=sat?.motion;
    const moving=motion&&p?levels.reduce((best,l,i)=>{
      const diff=(w:number[])=>Math.hypot(w[0]-motion.wind[0],w[1]-motion.wind[1]);
      return l.cover>.15&&diff(l.wind)<diff(levels[best].wind)?i:best;
    },dominant):dominant;
    velocity.fromArray(motion?.wind??levels[dominant].wind);
    track.copy(velocity).multiplyScalar(sat?(data!.time-sat.time)*.001:0);
    let transmission=1;
    levels.forEach((level,i)=>{
      const [,family,base,depth,scale,stretch,,extinction]=clouds[codes[i]];
      const altitude=i===0?Math.min(2.1,low):Math.max(i===1?2.5:6,level.height*.001-.1||base);
      layers[i].set(altitude,depth,scale,stretch);
      let cover=level.cover;
      if(sat&&i===dominant)cover=Math.max(.23,cover);
      forms[i].set(family,cover,extinction);
      winds[i].fromArray(motion&&i===moving?motion.wind:level.wind);
      transmission*=1-cover*(1-Math.exp(-extinction*.52));
    });
    shade=sat?(.65*local+.35*(1-transmission)):1-transmission;
  }
  apply();
  function connect(redraw:()=>void){
    const label=document.querySelector<HTMLElement>('#weather')!;
    let expires=0;
    async function refresh(){
      try{
        const res=await fetch('/api/sky',{signal:AbortSignal.timeout(20000)});
        if(!res.ok)throw Error();
        const data:Weather=await res.json();
        if(!data.profile&&!data.satellite)throw Error();
        const age=Math.max(0,Number(res.headers.get('Age'))||0);
        data.time+=age;
        const sat=data.satellite;
        if(sat&&data.time-sat.time>2100)delete data.satellite;
        if(!data.profile&&!data.satellite)throw Error();
        apply(data);
        const time=new Date((data.satellite?.time??data.time)*1000).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/Los_Angeles'});
        label.textContent=[data.satellite?'GOES-West '+time+' PT':'Model '+time+' PT',data.airport?.id,
          data.profile?'Open-Meteo':undefined].filter(Boolean).join(' · ');
        expires=Date.now()+900000;
      }catch{
        if(Date.now()>expires){apply();label.textContent='Offline sky · Weather unavailable';}
        else label.textContent='Last weather update · Retrying';
      }
      redraw();
      window.setTimeout(refresh,300000);
    }
    if(location.protocol==='file:')label.textContent='Offline sky';
    else void refresh();
  }
  return {uniforms,update,connect};
}
