// All sources use the Dish coordinates. No visitor location data is sent.
import { writeFileSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const lat=37.4085, lon=-122.1795;
const s3='https://noaa-goes18.s3.amazonaws.com/';
async function request(url) {
  const response=await fetch(url,{signal:AbortSignal.timeout(8500),headers:{'User-Agent':'StanfordDishHike/1.0 (bay-area-foothills-hiking.vercel.app)'}});
  if(!response.ok)throw Error('HTTP '+response.status);
  return response;
}

async function profile(){
  const variables=['cloud_cover','cloud_cover_low','cloud_cover_mid','cloud_cover_high','precipitation','weather_code','temperature_2m','dew_point_2m','cape','wind_speed_10m','wind_direction_10m','relative_humidity_2m',
    ...[925,700,300].flatMap(h=>['wind_speed','wind_direction','relative_humidity','geopotential_height'].map(v=>v+'_'+h+'hPa'))];
  const result=await (await request('https://api.open-meteo.com/v1/forecast?latitude='+lat+'&longitude='+lon+
    '&timeformat=unixtime&wind_speed_unit=ms&forecast_days=2&hourly='+variables.join(','))).json();
  const hours=result.hourly;
  const i=hours.time.findLastIndex(t=>t<=Date.now()/1000);
  if(i<0||!Number.isFinite(hours.cloud_cover[i]))throw Error('No forecast');
  const f=(Date.now()/1000-hours.time[i])/3600;
  if(f>1)throw Error('Outdated forecast');
  const value=k=>hours[k][i];
  const blend=k=>value(k)*(1-f)+hours[k][i+1]*f;
  // Interpolate velocity components so crossing north never reverses wind.
  const windAt=suffix=>{
    const wind=index=>{
      const angle=hours['wind_direction_'+suffix]?.[index];
      const speed=hours['wind_speed_'+suffix]?.[index];
      if(!Number.isFinite(speed)||!Number.isFinite(angle))return;
      return [-Math.sin(angle*Math.PI/180)*speed,Math.cos(angle*Math.PI/180)*speed];
    };
    const a=wind(i),b=wind(i+1);
    return a&&b?a.map((v,k)=>v*(1-f)+b[k]*f):a??b;
  };
  const levels=[925,700,300].map((h,j)=>{
    const key=v=>v+'_'+h+'hPa';
    return {wind:windAt(h+'hPa')??[0,0],cover:blend('cloud_cover_'+['low','mid','high'][j])/100,
      height:blend(key('geopotential_height')),humidity:blend(key('relative_humidity'))};
  });
  const humidity=hours.relative_humidity_2m;
  const surfaceRH=Number.isFinite(humidity?.[i])&&Number.isFinite(humidity[i+1])?blend('relative_humidity_2m'):undefined;
  return {levels,wind10:windAt('10m'),surfaceRH,temperature:blend('temperature_2m'),total:blend('cloud_cover')/100,cape:blend('cape'),code:value('weather_code'),rain:blend('precipitation'),
    lcl:Math.max(90,125*(blend('temperature_2m')-blend('dew_point_2m'))),time:hours.time[i]};
}

async function airport(){
  const rows=await (await request('https://aviationweather.gov/api/data/metar?ids=KPAO,KNUQ,KSQL,KSFO&format=json')).json();
  for(const id of ['KPAO','KNUQ','KSQL','KSFO']){
    const m=rows.find(r=>r.icaoId===id&&Math.abs(Date.now()/1000-r.obsTime)<5400&&r.clouds?.length);
    if(m)return {id,time:m.obsTime,rain:/RA|DZ/.test(m.wxString??''),thunder:/TS/.test(m.wxString??''),layers:m.clouds.map(c=>({cover:c.cover,feet:c.base,type:c.type}))};
  }
  throw Error('No recent METAR');
}

// GOES-R fixed grid projection (PUG Vol. 5). Invert the encoded scan
// angle coordinates rather than assuming a specific CONUS crop.
function projection(file){
  const attrs=file.get('goes_imager_projection').attrs;
  const a=Number(attrs.semi_major_axis.value),b=Number(attrs.semi_minor_axis.value);
  const H=a+Number(attrs.perspective_point_height.value);
  const rad=Math.PI/180;
  const reference=Number(attrs.longitude_of_projection_origin.value);
  function axis(name){
    const ds=file.get(name);
    const [p,q]=ds.slice([[0,2]]);
    const scale=Number(ds.attrs.scale_factor.value);
    const first=Number(ds.attrs.add_offset.value)+p*scale;
    return v=>Math.round((v-first)/((q-p)*scale));
  }
  const x=axis('x'),y=axis('y');
  // Local east/south tangent coordinates on WGS84. Account for the
  // convergence of meridians across the full Bay Area footprint.
  const phi0=lat*rad;
  const n0=a/Math.sqrt(1-(1-b*b/(a*a))*Math.sin(phi0)**2);
  const m0=n0**3*b*b/a**4;
  return (east,south)=>{
    const phi=phi0-south*1000/m0-.5*Math.tan(phi0)*(east*1000/n0)**2;
    const lambda=(lon-reference)*rad+east*1000/(n0*Math.cos(phi));
    const n=a/Math.sqrt(1-(1-b*b/(a*a))*Math.sin(phi)**2);
    const sx=H-n*Math.cos(phi)*Math.cos(lambda);
    const sy=n*Math.cos(phi)*Math.sin(lambda),sz=n*b*b/(a*a)*Math.sin(phi);
    return [x(Math.asin(sy/Math.hypot(sx,sy,sz))),y(Math.atan2(sz,sx))];
  };
}
const width=129, spacing=2, centerCell=(width-1)/2;
async function scan({key,time},kind){
  const infrared=kind==="ir";
  const h5=await import('h5wasm/node');
  await h5.ready;
  const path='/tmp/'+randomUUID()+'.nc';
  const bytes=await (await request(s3+key)).arrayBuffer();
  writeFileSync(path,Buffer.from(bytes));
  let file;
  try{
    file=new h5.File(path,'r');
    const project=projection(file);
    const ds=file.get({height:'HT',ir:'CMI',mask:'BCM',phase:'Phase',optical:'COD'}[kind]);
    if(!ds)throw Error('Missing field '+kind+' '+file.keys().slice(0,7).join(','));
    const points=Array.from({length:width**2},(_,i)=>project(
      (i%width-centerCell)*spacing,(Math.floor(i/width)-centerCell)*spacing));
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
    const left=Math.min(...xs),top=Math.min(...ys);
    const right=Math.max(...xs)+1,bottom=Math.max(...ys)+1;
    if(!(left>=0&&top>=0&&right<=ds.shape[1]&&bottom<=ds.shape[0]))throw Error('Projection bounds');
    const region=ds.slice([[top,bottom],[left,right]]);
    let valid=0;
    const scale=Number(ds.attrs.scale_factor?.value??1);
    const offset=Number(ds.attrs.add_offset?.value??0);
    const missing=Number(ds.attrs._FillValue?.value);
    const quality=(kind==='phase'||kind==='optical')?file.get('DQF')?.slice([[top,bottom],[left,right]]):null;
    const mask=points.map(([x,y])=>{
      const pixel=(y-top)*(right-left)+x-left;
      const v=region[pixel];
      const q=quality?.[pixel]??0;
      if(kind==='phase')return q>1||v===missing||v<0||v>5?255:v;
      if(kind==='optical'){
        // COD DQF is a bit field, not an ordered score. Keep the thick
        // and thin flags as categorical bounds when retrieval fails to
        // converge. Never present a failed inversion as a numeric depth.
        if(q&32){
          if(q&256)return 254;
          if(q&512)return 253;
          return 0;
        }
        const depth=v*scale+offset;
        return v===missing||depth<0||depth>160?0:1+Math.round(Math.log1p(depth)*45);
      }
      if(kind==='height'){
        const metres=v*scale+offset;
        if(v===missing||!(metres>0&&metres<=20000))return 0;
        // One byte per retrieval, 80 m per count. Zero denotes no retrieval.
        return Math.max(1,Math.round(metres/80));
      }
      if(infrared){
        const kelvin=v*scale+offset;
        if(kelvin>140&&kelvin<330){valid++;return Math.round(kelvin*10)/10;}
        return null;
      }
      if(v===0||v===1){valid++;return v;}
      return 2;
    });
    if((kind==='mask'||infrared)&&valid<mask.length*.8)throw Error('Incomplete mask');
    const mid=Date.parse(file.attrs.time_coverage_start?.value)/2000+Date.parse(file.attrs.time_coverage_end?.value)/2000;
    return {time:Number.isFinite(mid)?Math.round(mid):time,mask};
  }finally{ file?.close();unlinkSync(path); }
}

// Find the translation of cloud boundaries over each 50 km window.
// Reject uninformative clear/overcast scenes and low-correlation matches.
function motion(before,now,infrared=false,cx=centerCell,cy=centerCell){
  const dt=now.time-before.time;
  let best=null,score=.5;
  for(let y=-15;y<=15;y++)for(let x=-15;x<=15;x++){
    if(Math.hypot(x,y)*spacing*1000/dt>65)continue;
    let n=0,a=0,b=0,ab=0,aa=0,bb=0;
    for(let r=cy-12;r<=cy+12;r++)for(let c=cx-12;c<=cx+12;c++){
      const i=r*width+c;
      const u=now.mask[i],v=before.mask[i-y*width-x];
      if(infrared?u==null||v==null:u>1||v>1)continue;
      n++;a+=u;b+=v;ab+=u*v;aa+=u*u;bb+=v*v;
    }
    if(n<500||(!infrared&&Math.min(a,b,n-a,n-b)<35))continue;
    if(infrared&&Math.min(n*aa-a*a,n*bb-b*b)<n*n*.49)continue;
    const corr=(n*ab-a*b)/Math.sqrt((n*aa-a*a)*(n*bb-b*b));
    const rank=corr-.00045*(x*x+y*y);
    if(rank>score){score=rank;best={source:infrared?'IR':'mask',wind:[x,y].map(v=>v*spacing*1000/dt),corr,dt};}
  }
  return best;
}
async function satellite(){
  const now=Date.now();
  async function list(ms,kind){
    const d=new Date(ms),year=d.getUTCFullYear(),day=Math.floor((ms-Date.UTC(year,0,1))/86400000)+1;
    const product={mask:'ACMC',height:'ACHAC',ir:'CMIPC',phase:'ACTPC',optical:'CODC'}[kind];
    const prefix='ABI-L2-'+product+'/'+year+'/'+String(day).padStart(3,'0')+'/'+String(d.getUTCHours()).padStart(2,'0')+'/'+(kind==='ir'?'OR_ABI-L2-CMIPC-M6C13':'');
    const xml=await (await request(s3+'?list-type=2&prefix='+prefix)).text();
    return [...xml.matchAll(/<Key>([^<]+_s(\d{4})(\d{3})(\d\d)(\d\d)(\d\d)\d+[^<]*\.nc)<\/Key>/g)]
      .map(([,key,y,d,h,m,s])=>({key,time:Date.UTC(+y,0,+d,+h,+m,+s)/1000}));
  }
  async function available(kind){
    const scans=(await Promise.all([list(now,kind),list(now-3600000,kind)])).flat();
    return scans.filter(s=>Math.abs(now/1000-s.time)<2400).sort((a,b)=>b.time-a.time);
  }
  const [masks,temps,heights,phases,depths]=await Promise.all([
    available('mask'), ...['ir','height','phase','optical'].map(name=>available(name).catch(()=>[]))
  ]);
  // ACHA can arrive slightly later than the mask. Allow one extra scan
  // interval to get an actual paired height instead of an infrared estimate.
  const recent=masks.filter(m=>masks[0].time-m.time<330&&now/1000-m.time<1200);
  const score=m=>[heights,phases,depths,temps].reduce((sum,list,i)=>
    sum+(list.some(s=>Math.abs(s.time-m.time)<90)?[5,2,2,1][i]:0),0);
  const last=recent.sort((a,b)=>score(b)-score(a))[0];
  if(!last||now/1000-last.time>1200)throw Error('No recent scans');
  const prior=masks.find(s=>last.time-s.time>=540&&last.time-s.time<=930);
  // Only co-register products from the same acquisition.
  const paired=(list,frame)=>frame&&list.find(s=>Math.abs(s.time-frame.time)<90);
  const unavailable={};
  const optional=(frame,kind)=>frame?scan(frame,kind).catch(e=>{
    unavailable[kind]=e.message.slice(0,80);
    return null;
  }):null;
  const [current,previous,ir,olderIR,top,phase,optical]=await Promise.all([
    scan(last,'mask'),optional(prior,'mask'),optional(paired(temps,last),'ir'),
    optional(paired(temps,prior),'ir'),optional(paired(heights,last),'height'),
    optional(paired(phases,last),'phase'),optional(paired(depths,last),'optical')
  ]);
  const thermal=ir?.mask.map(t=>t==null?0:Math.round((t-140)*1.3));
  // Estimate displacement independently in overlapping windows. Blank
  // regions with no contrast retain the corresponding model wind.
  const flow=[];
  for(let y=-3;y<=3;y++)for(let x=-3;x<=3;x++){
    const col=centerCell+x*12,row=centerCell+y*12;
    const edge=previous&&motion(previous,current,false,col,row);
    const temp=olderIR&&ir&&motion(olderIR,ir,true,col,row);
    flow.push(edge&&(!temp||edge.corr>=temp.corr-.05)?edge:temp);
  }
  const encode=values=>values?Buffer.from(values).toString('base64'):null;
  return {time:current.time,width,spacing,origin:[lat,lon],
    phaseTime:phase?.time,opticalTime:optical?.time,latestPhase:phases[0]?.time,latestDepth:depths[0]?.time,
    unavailable,motion:flow[24],flow,flowSpacing:12*spacing,
    lastHeight:heights[0]?.time,topTime:top?.time,topCount:top?.mask.filter(Boolean).length,
    phase:encode(phase?.mask),optical:encode(optical?.mask),
    height:encode(top?.mask),thermal:encode(thermal),mask:current.mask.join('')};
}

export default async function handler(req,res){
  const data={time:Math.floor(Date.now()/1000),errors:{}};
  await Promise.all(Object.entries({profile,airport,satellite}).map(async([name,read])=>{
    try{data[name]=await read();}
    catch(e){data.errors[name]=e.message.slice(0,96);}
  }));
  res.setHeader('Cache-Control','public, max-age=30, s-maxage=120, stale-while-revalidate=30');
  res.status(200).json(data);
}
