// All distances here are kilometres. The trail uses +X east and +Z south,
// so row zero of the grid is north, and DataTexture.flipY must stay false.
export type Motion={source:string,wind:number[],corr:number,dt:number};
export type Satellite={
  width:number,spacing:number,time:number,origin:[number,number],mask:string,
  height:string|null,thermal:string|null,flow:(Motion|null)[],flowSpacing:number,
  motion:Motion|null
};

const clamp=(x:number,hi=1)=>Math.max(0,Math.min(hi,x));

// GOES fixed-grid latitude and longitude describe the sight line's
// intersection with the ellipsoid. At cloud height that ray is closer to
// the spacecraft. Resolve its direction in the local tangent frame.
export function parallax(lat:number,lon:number){
  const rad=Math.PI/180,phi=lat*rad,d=(-137-lon)*rad;
  const a=6378.137,e2=.00669438,R=42164;
  const n=a/Math.sqrt(1-e2*Math.sin(phi)**2);
  const x=R*Math.cos(d)-n*Math.cos(phi);
  const z=-n*(1-e2)*Math.sin(phi);
  const up=x*Math.cos(phi)+z*Math.sin(phi);
  return [R*Math.sin(d)/up,(x*Math.sin(phi)-z*Math.cos(phi))/up];
}

// Interpolate reliable local translations. Do not interpret the absence of
// a correlation peak as zero wind.
function localWind(s:Satellite,x:number,z:number,fallback:number[]){
  const u=clamp(x/s.flowSpacing+3,6),v=clamp(z/s.flowSpacing+3,6);
  let east=0,south=0,total=0;
  for(let j=Math.floor(v);j<=Math.ceil(v);j++)for(let i=Math.floor(u);i<=Math.ceil(u);i++){
    const flow=s.flow[j*7+i];
    if(!flow)continue;
    const w=(1-Math.abs(u-i))*(1-Math.abs(v-j))*flow.corr;
    east+=flow.wind[0]*w;south+=flow.wind[1]*w;total+=w;
  }
  return total>0?[east/total,south/total]:fallback;
}

export function cloudMap(s:Satellite,temperature:number,fallback:number[],defaultTop:number){
  const w=s.width,n=w*w,center=(w-1)/2,spacing=s.spacing;
  if(s.mask.length!==n||!(spacing>0)||s.flow.length!==49)throw Error('Invalid satellite grid');
  const tops=s.height?atob(s.height):'',thermal=s.thermal?atob(s.thermal):'';
  const [lat,lon]=s.origin;
  const cover=new Uint8Array(n*4),motion=new Uint8Array(n*4);
  const accum=new Float32Array(n*6);
  const totals=[0,0,0],heights=[0,0,0],low=[20,20,20],high=[0,0,0];
  for(let i=0;i<n;i++){
    if(s.mask[i]==='2')continue;
    const col=i%w,row=Math.floor(i/w),x=(col-center)*spacing,z=(row-center)*spacing;
    const [east,south]=localWind(s,x,z,fallback);
    motion[4*i]=Math.round(clamp(128+east*1.9,255));
    motion[4*i+1]=Math.round(clamp(128+south*1.9,255));
    motion[4*i+3]=255;
    if(s.mask[i]!=='1')continue;
    const bt=thermal.charCodeAt(i);
    const estimate=bt?Math.max(.35,Math.min(16,(temperature+273.15-(140+bt/1.3))/6.5)):defaultTop;
    const top=tops.charCodeAt(i)*.08||estimate;
    const [dx,dz]=parallax(lat-z/111,lon+x/88.52);
    const u=col+dx*top/spacing,v=row+dz*top/spacing;
    const band=top<2.7?0:top<6.4?1:2;
    low[band]=Math.min(low[band],top);high[band]=Math.max(high[band],top);
    const weight=1/(1+((u-center)**2+(v-center)**2)*spacing**2/400);
    totals[band]+=weight;heights[band]+=top*weight;
    // Deposit into the four nearest cells rather than rounding edges to
    // whole satellite pixels. Each observed column gets one visible top.
    for(let r=Math.floor(v);r<=Math.ceil(v);r++)for(let c=Math.floor(u);c<=Math.ceil(u);c++){
      if(c<0||c>=w||r<0||r>=w)continue;
      const j=(r*w+c)*6;
      const a=(1-Math.abs(c-u))*(1-Math.abs(r-v));
      accum[j+band]+=a;
      accum[j+3]+=a*top;
      accum[j+4]+=a*(bt||128);
      accum[j+5]+=a;
    }
  }
  let local=0,count=0;
  for(let i=0;i<n;i++){
    const j=i*6,area=accum[j+5];
    if(area>0){
      for(let k=0;k<3;k++)cover[i*4+k]=Math.round(255*accum[j+k]/Math.max(area,1));
      cover[i*4+3]=Math.round(accum[j+3]/area/.08);
      motion[i*4+2]=Math.round(accum[j+4]/area);
      motion[i*4+3]=255;
    }
    if(Math.abs(i%w-center)<=4&&Math.abs(Math.floor(i/w)-center)<=4){
      local+=Math.min(1,area);count++;
    }
  }
  return {cover,motion,low,high,local:local/count,tops:heights.map((sum,i)=>totals[i]?sum/totals[i]:0)};
}
