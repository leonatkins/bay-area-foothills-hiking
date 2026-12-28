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
  const variables=['cloud_cover','cloud_cover_low','cloud_cover_mid','cloud_cover_high','precipitation','weather_code','temperature_2m','dew_point_2m','cape',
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
  const levels=[925,700,300].map((h,j)=>{
    const key=v=>v+'_'+h+'hPa';
    const wind=index=>{
      const angle=hours[key('wind_direction')][index]*Math.PI/180;
      const speed=hours[key('wind_speed')][index];
      return [-Math.sin(angle)*speed,Math.cos(angle)*speed];
    };
    const a=wind(i),b=wind(i+1);
    return {wind:a.map((v,k)=>v*(1-f)+b[k]*f),cover:blend('cloud_cover_'+['low','mid','high'][j])/100,
      height:blend(key('geopotential_height')),humidity:blend(key('relative_humidity'))};
  });
  return {levels,total:blend('cloud_cover')/100,cape:blend('cape'),code:value('weather_code'),rain:blend('precipitation'),
    lcl:Math.max(90,125*(blend('temperature_2m')-blend('dew_point_2m'))),time:hours.time[i]};
}

async function airport(){
  const rows=await (await request('https://aviationweather.gov/api/data/metar?ids=KPAO,KNUQ,KSQL,KSFO&format=json')).json();
  for(const id of ['KPAO','KNUQ','KSQL','KSFO']){
    const m=rows.find(r=>r.icaoId===id&&Math.abs(Date.now()/1000-r.obsTime)<5400&&r.clouds?.length);
    if(m)return {id,time:m.obsTime,layers:m.clouds.map(c=>({cover:c.cover,feet:c.base,type:c.type}))};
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
  return (east,south)=>{
    const phi=(lat-south/111.0)*rad,lambda=(lon+east/88.52-reference)*rad;
    const n=a/Math.sqrt(1-(1-b*b/(a*a))*Math.sin(phi)**2);
    const sx=H-n*Math.cos(phi)*Math.cos(lambda);
    const sy=n*Math.cos(phi)*Math.sin(lambda),sz=n*b*b/(a*a)*Math.sin(phi);
    return [x(Math.asin(sy/Math.hypot(sx,sy,sz))),y(Math.atan2(sz,sx))];
  };
}
const width=49, spacing=2;
async function scan({key,time},infrared=false){
  const h5=await import('h5wasm/node');
  await h5.ready;
  const path='/tmp/'+randomUUID()+'.nc';
  const bytes=await (await request(s3+key)).arrayBuffer();
  writeFileSync(path,Buffer.from(bytes));
  let file;
  try{
    file=new h5.File(path,'r');
    const project=projection(file);
    const ds=file.get(infrared?'CMI':'BCM');
    if(!ds)throw Error('Missing binary cloud mask');
    const center=project(0,0);
    const left=center[0]-46,top=center[1]-46;
    if(!(left>=0&&top>=0&&left+92<=ds.shape[1]&&top+92<=ds.shape[0]))throw Error('Projection bounds');
    const region=ds.slice([[top,top+92],[left,left+92]]);
    let valid=0;
    const scale=infrared?Number(ds.attrs.scale_factor.value):1;
    const offset=infrared?Number(ds.attrs.add_offset.value):0;
    const mask=Array.from({length:width**2},(_,i)=>{
      const [x,y]=project((i%width-24)*spacing,(Math.floor(i/width)-24)*spacing);
      const v=region[(y-top)*92+x-left];
      if(infrared){
        const kelvin=v*scale+offset;
        if(kelvin>140&&kelvin<330){valid++;return Math.round(kelvin*10)/10;}
        return null;
      }
      if(v===0||v===1){valid++;return v;}
      return 2;
    });
    if(valid<mask.length*.8)throw Error('Incomplete mask');
    return {time,mask};
  }finally{ file?.close();unlinkSync(path); }
}

// Find the translation of cloud boundaries over the central ~60 km.
// Reject uninformative clear/overcast scenes and low-correlation matches.
function motion(before,now,infrared=false){
  const dt=now.time-before.time;
  let best=null,score=.5;
  for(let y=-8;y<=8;y++)for(let x=-8;x<=8;x++){
    if(Math.hypot(x,y)*spacing*1000/dt>65)continue;
    let n=0,a=0,b=0,ab=0,aa=0,bb=0;
    for(let r=9;r<width-9;r++)for(let c=9;c<width-9;c++){
      const i=r*width+c;
      const u=now.mask[i],v=before.mask[i-y*width-x];
      if(infrared?u==null||v==null:u>1||v>1)continue;
      n++;a+=u;b+=v;ab+=u*v;aa+=u*u;bb+=v*v;
    }
    if(n<600||(!infrared&&Math.min(a,b,n-a,n-b)<35))continue;
    if(infrared&&Math.min(n*aa-a*a,n*bb-b*b)<n*n*.49)continue;
    const corr=(n*ab-a*b)/Math.sqrt((n*aa-a*a)*(n*bb-b*b));
    const rank=corr-.001*(x*x+y*y);
    if(rank>score){score=rank;best={source:infrared?'IR':'mask',wind:[x,y].map(v=>v*spacing*1000/dt),corr,dt};}
  }
  return best;
}
async function satellite(){
  const now=Date.now();
  async function list(ms,infrared){
    const d=new Date(ms),year=d.getUTCFullYear(),day=Math.floor((ms-Date.UTC(year,0,1))/86400000)+1;
    const prefix=(infrared?'ABI-L2-CMIPC/':'ABI-L2-ACMC/')+year+'/'+String(day).padStart(3,'0')+'/'+String(d.getUTCHours()).padStart(2,'0')+'/'+(infrared?'OR_ABI-L2-CMIPC-M6C13':'');
    const xml=await (await request(s3+'?list-type=2&prefix='+prefix)).text();
    return [...xml.matchAll(/<Key>([^<]+_s(\d{4})(\d{3})(\d\d)(\d\d)(\d\d)\d+[^<]*\.nc)<\/Key>/g)]
      .map(([,key,y,d,h,m,s])=>({key,time:Date.UTC(+y,0,+d,+h,+m,+s)/1000}));
  }
  async function pair(ir){
    const scans=(await Promise.all([list(now,ir),list(now-3600000,ir)])).flat().sort((a,b)=>b.time-a.time);
    const last=scans[0];
    if(!last||Math.abs(now/1000-last.time)>1800)throw Error('No recent scans');
    const prior=scans.find(s=>last.time-s.time>=540&&last.time-s.time<=930);
    const [current,previous]=await Promise.all([scan(last,ir),prior?scan(prior,ir).catch(()=>null):null]);
    return {current,motion:previous?motion(previous,current,ir):null};
  }
  const [binary,ir]=await Promise.all([pair(false),pair(true).catch(()=>null)]);
  const {current}=binary;
  // Preserve only a compact field of cloud top brightness temperatures.
  const thermal=ir&&Math.abs(ir.current.time-current.time)<360?ir.current.mask.map(t=>t==null?0:Math.round((t-140)*1.3)):null;
  return {time:current.time,width,spacing,mask:current.mask.join(''),motion:binary.motion||ir?.motion||null,
    thermal:thermal?Buffer.from(thermal).toString('base64'):null};
}

export default async function handler(req,res){
  const data={time:Math.floor(Date.now()/1000),errors:{}};
  await Promise.all(Object.entries({profile,airport,satellite}).map(async([name,read])=>{
    try{data[name]=await read();}
    catch(e){data.errors[name]=e.message.slice(0,96);}
  }));
  res.setHeader('Cache-Control','public, max-age=60, s-maxage=240, stale-while-revalidate=60');
  res.status(200).json(data);
}
