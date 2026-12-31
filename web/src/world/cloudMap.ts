// All distances here are kilometres. The trail uses +X east and +Z south,
// so row zero of the grid is north, and DataTexture.flipY must stay false.
export type Motion={source:string,wind:number[],corr:number,dt:number};
export type Satellite={
  width:number,spacing:number,time:number,origin:[number,number],mask:string,
  height:string|null,thermal:string|null,flow:(Motion|null)[],flowSpacing:number,
  phase?:string|null,optical?:string|null,phaseTime?:number,opticalTime?:number,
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

// Indices into the 12 procedural profiles in clouds.ts. ACTP gives the
// physical phase of the cloud top. The genus is inferred, not observed.
export const kind={
  altocumulus:0,stratus:1,stratocumulus:2,cumulus:3,congestus:4,cumulonimbus:5,
  nimbostratus:6,altostratus:7,lenticular:8,cirrus:9,cirrostratus:10,cirrocumulus:11
} as const;
// Representative values only for the two censored COD categories.
export function opticalDepth(code:number){
  if(code===253)return 1.8;
  if(code===254)return 36;
  return code>0&&code<=230?Math.expm1((code-1)/45):null;
}
type Evidence={rain?:boolean,thunder?:boolean,cape?:number,wave?:boolean,towering?:boolean};
type Cell=Evidence & {top:number,phase:number,depth:number|null,coverage:number,relief:number,kelvin:number};
export function cloudKind(c:Cell){
  const {top,phase,depth,coverage,relief,kelvin}=c;
  const sheet=coverage>.76;
  const ice=phase===4||(phase!==1&&phase!==2&&kelvin>0&&kelvin<235);
  const thick=depth!==null?depth>23:!!c.rain;
  const thin=depth!==null&&depth<3.6;
  const lifting=!!c.towering||(c.cape??0)>450;
  if(!thin&&top>6.4&&ice&&(c.thunder||(thick&&lifting&&top>9&&relief>1.2)))return kind.cumulonimbus;
  if(!thin&&top>3&&thick&&lifting&&(!sheet||relief>.95))return kind.congestus;
  if(top>2&&sheet&&thick&&(c.rain||(depth??0)>55))return kind.nimbostratus;
  if(top>=6.4||(ice&&thin&&top>=4)){
    if(!sheet&&relief>.4&&!thin)return kind.cirrocumulus;
    if(thick&&sheet)return kind.altostratus;
    return sheet&&(depth===null||depth>1.4)?kind.cirrostratus:kind.cirrus;
  }
  if(top>=2.7){
    if(c.wave&&!sheet&&relief<.4)return kind.lenticular;
    return sheet&&relief<.85?kind.altostratus:kind.altocumulus;
  }
  if(sheet&&relief<.19&&top<1.55)return kind.stratus;
  return coverage>.5?kind.stratocumulus:kind.cumulus;
}

// Compare each parallax-corrected column with the surrounding 10 km.
// Keep the categorical result separate from the interpolated coverage map.
function classify(w:number,cover:Uint8Array,motion:Uint8Array,types:Uint8Array,signals:Evidence){
  for(let i=0;i<w*w;i++){
    const k=i*4;
    if(!cover[k+3])continue;
    const x=i%w,z=Math.floor(i/w);
    let count=0,total=0,sum=0,sum2=0;
    for(let r=Math.max(0,z-2);r<=Math.min(w-1,z+2);r++){
      for(let c=Math.max(0,x-2);c<=Math.min(w-1,x+2);c++){
        const j=4*(r*w+c);
        if(!motion[j+3])continue;
        total++;
        const h=cover[j+3]*.08;
        if(!h)continue;
        count++;sum+=h;sum2+=h*h;
      }
    }
    const relief=Math.sqrt(Math.max(0,sum2/count-(sum/count)**2));
    const bt=motion[k+2],tau=types[k+1];
    const column={
      top:cover[k+3]*.08,phase:types[k+2],
      depth:opticalDepth(tau),coverage:count/total,relief,
      kelvin:bt?140+bt/1.3:0
    };
    types[k]=cloudKind({...column,...signals})+1;
    types[k+3]=cloudKind(column)+1;
  }
}

export function cloudMap(s:Satellite,temperature:number,fallback:number[],defaultTop:number,signals:Evidence={}){
  const w=s.width,n=w*w,center=(w-1)/2,spacing=s.spacing;
  if(s.mask.length!==n||!(spacing>0)||s.flow.length!==49)throw Error('Invalid satellite grid');
  const tops=s.height?atob(s.height):'',thermal=s.thermal?atob(s.thermal):'';
  const phases=s.phase&&s.phaseTime===s.time?atob(s.phase):'';
  const depths=s.optical&&s.opticalTime===s.time?atob(s.optical):'';
  const [lat,lon]=s.origin;
  const types=new Uint8Array(n*4),strength=new Float32Array(n);
  const cover=new Uint8Array(n*4),motion=new Uint8Array(n*4);
  const accum=new Float32Array(n*6);
  const bandTops=new Float32Array(n*3);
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
      // Never interpolate a phase ID. Keep the strongest contributor.
      const target=r*w+c;
      if(a>strength[target]){
        strength[target]=a;
        const phase=phases.charCodeAt(i);
        types[target*4+2]=phase>=1&&phase<=4?phase:0;
        types[target*4+1]=depths.charCodeAt(i)||0;
      }
      accum[j+band]+=a;
      bandTops[3*target+band]+=a*top;
      accum[j+3]+=a*top;
      accum[j+4]+=a*(bt||0);
      accum[j+5]+=a;
    }
  }
  let local=0,count=0;
  for(let i=0;i<n;i++){
    const j=i*6,area=accum[j+5];
    if(area>0){
      for(let k=0;k<3;k++){
        cover[i*4+k]=Math.round(255*accum[j+k]/Math.max(area,1));
        if(accum[j+k]>0)bandTops[i*3+k]/=accum[j+k];
      }
      cover[i*4+3]=Math.round(accum[j+3]/area/.08);
      motion[i*4+2]=Math.round(accum[j+4]/area);
      motion[i*4+3]=255;
    }
    if(Math.abs(i%w-center)<=4&&Math.abs(Math.floor(i/w)-center)<=4){
      local+=Math.min(1,area);count++;
    }
  }
  classify(w,cover,motion,types,signals);
  return {cover,motion,types,bandTops,low,high,local:local/count,tops:heights.map((sum,i)=>totals[i]?sum/totals[i]:0)};
}


// Keep the observation grid and its categorical IDs intact. Derive continuous
// optical properties first, then filter them independently for each altitude.
// RGBA rows are stacked low / middle / high. Filtering runs once per scan.
export function cloudFields(field:ReturnType<typeof cloudMap>,spacing:number,
  profiles:ReadonlyArray<readonly [string,number,number,number,number,number,number,number]>,
  ceiling:{cover:number,top:number,profile:number}){
  const {cover,types,bandTops}=field;
  const n=cover.length/4,w=Math.sqrt(n);
  const density=new Uint8Array(n*12),shape=new Uint8Array(n*12);
  const stride=8;
  let src=new Float32Array(n*stride),dst=new Float32Array(n*stride);
  function deposit(i:number,id:number,amount:number,top:number,depth:number|null){
    if(!amount||id<0)return;
    const [,family,,,,,,extinction]=profiles[id];
    const optical=depth===null?extinction:.28*extinction+.72*Math.min(11,Math.max(.35,2.4*Math.log1p(depth)));
    src[i]+=amount;
    src[i+1]+=amount*top;
    src[i+2]+=amount*optical;
    src[i+3]+=amount*Number(family===3);
    // Four weights for sheets, towers, lenses and ice filaments.
    if(family===1)src[i+4]+=amount;
    if(family===2||family===3)src[i+5]+=amount;
    if(family===4)src[i+6]+=amount;
    if(family===5)src[i+7]+=amount;
  }
  for(let band=0;band<3;band++){
    src.fill(0);
    for(let i=0;i<n;i++){
      const k=i*4;
      const x=i%w-(w-1)/2,z=Math.floor(i/w)-(w-1)/2;
      // A station is local evidence. A binary radius would project a
      // circular cliff of precipitation at a fixed angle above the horizon.
      const influence=Math.exp(-(x*x+z*z)*spacing*spacing/1050);
      const depth=opticalDepth(types[k+1]),amount=cover[k+band]/255;
      const top=bandTops[3*i+band];
      deposit(i*stride,types[k]-1,amount*influence,top,depth);
      deposit(i*stride,types[k+3]-1,amount*(1-influence),top,depth);
      if(!band&&ceiling.cover){
        const under=ceiling.cover*influence*(cover[k+1]+cover[k+2])/255;
        deposit(i*stride,ceiling.profile,under,ceiling.top,null);
      }
    }
    // Normalise height and optics by cloudy support, so a neighbouring
    // clear pixel cannot pull a high cloud all the way to the ground.
    for(const step of [1,w]){
      for(let i=0;i<n;i++){
        const t=step===1?i%w:Math.floor(i/w);
        for(let c=0;c<stride;c++){
          const j=i*stride+c,d=step*stride;
          dst[j]=.52*src[j]+.24*(src[t>0?j-d:j]+src[t<w-1?j+d:j]);
        }
      }
      [src,dst]=[dst,src];
    }
    for(let i=0;i<n;i++){
      const j=i*stride,k=(band*n+i)*4,a=src[j];
      if(a<.001)continue;
      density[k]=Math.round(255*clamp(a));
      density[k+1]=Math.round(src[j+1]/a/.08);
      density[k+2]=Math.round(20*src[j+2]/a);
      density[k+3]=Math.round(255*src[j+3]/a);
      for(let c=0;c<4;c++)shape[k+c]=Math.round(255*src[j+4+c]/a);
    }
  }
  return {density,shape};
}
