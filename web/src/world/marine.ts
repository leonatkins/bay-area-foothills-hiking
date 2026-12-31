import * as T from 'three';

type Profile={
  lcl:number, code:number, surfaceRH?:number, wind10?:number[],
  levels:{wind:number[],humidity:number}[]
};

// Shared by the weather refresh, terrain fog and the hiker's local wind.
// A 925 hPa vector is only a fallback when surface winds aren't reported.
const wind10=new T.Vector2();
let moisture=0, fog=false;
export function setMarineWeather(profile?:Profile,baseFeet?:number){
  const low=profile?.levels[0];
  if(profile?.wind10)wind10.fromArray(profile.wind10);
  else if(low)wind10.fromArray(low.wind).multiplyScalar(.45);
  else wind10.set(1.5,.68);
  // Lifting condensation level provides a proxy for dewpoint depression
  // when a cached response does not contain the 2 m relative humidity.
  const saturated=profile?.surfaceRH!=null?T.MathUtils.smoothstep(profile.surfaceRH,76,100)
    :1-T.MathUtils.smoothstep(profile?.lcl??900,90,570);
  const ceiling=1-T.MathUtils.smoothstep((baseFeet??9000)*.3048,45,320);
  fog=profile?.code===45||profile?.code===48;
  moisture=fog?1:Math.max(ceiling*.76,saturated*(.47+.32*(low?.humidity??50)/100));
}
setMarineWeather();

// Logarithmic surface-layer profile with roughness characteristic of
// open grass. Limit the extrapolation to the lowest 60 m.
export function windRatio(agl:number){
  return Math.log1p(T.MathUtils.clamp(agl,0,60)/.05)/Math.log1p(10/.05);
}
export function groundWind(target:T.Vector2){
  return target.copy(wind10);
}

export function marine(size:number,height:(x:number,z:number)=>number,datum:number){
  // Downsample the same trail DEM as the path. The second channel measures
  // shelter in hollows relative to the surrounding slopes, independent of wind.
  const n=128, bytes=new Uint8Array(n*n*4);
  const limit=size*.499;
  const y=(x:number,z:number)=>height(T.MathUtils.clamp(x,-limit,limit),T.MathUtils.clamp(z,-limit,limit));
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=((i+.5)/n-.5)*size,z=((j+.5)/n-.5)*size;
    const h=y(x,z),k=4*(i+j*n);
    const rim=(y(x-100,z)+y(x+100,z)+y(x,z-100)+y(x,z+100))*.25;
    bytes[k]=T.MathUtils.clamp(Math.round(h)+128,0,255);
    bytes[k+1]=Math.round(255*T.MathUtils.smoothstep(rim-h,-9,12));
  }
  const dem=new T.DataTexture(bytes,n,n);
  dem.magFilter=dem.minFilter=T.LinearFilter;
  dem.needsUpdate=true;
  const bank=new T.Vector4(),drift=new T.Vector2();
  const uniforms={marineDEM:{value:dem},marineBank:{value:bank},marineDrift:{value:drift}};
  let last=performance.now();
  function update(){
    const now=performance.now(),dt=(now-last)*.001;
    last=now;
    drift.addScaledVector(wind10,dt);
    const mixing=T.MathUtils.smoothstep(wind10.length(),1,10);
    // Diagnostic marine layer, not an observed inversion height. Stronger
    // mixing deepens the moist layer while diluting droplets near the ground.
    const top=45+moisture*95+mixing*32-datum;
    bank.set(1/size,top,moisture*moisture*(fog?.006:.0024)*(1-.48*mixing),mixing);
  }
  function dispose(){
    dem.dispose();
  }
  return {uniforms,update,dispose};
}

export const marineGLSL=`
  uniform sampler2D marineDEM;
  uniform vec4 marineBank;
  uniform vec2 marineDrift;
  float marineDepth(vec3 origin,vec3 ray,float distanceM){
    if(marineBank.z<.00001)return 0.;
    float stepM=min(distanceM,1400.)*.2;
    float sum=0.;
    for(int i=0;i<5;i++){
      vec3 p=origin+ray*((float(i)+.5)*stepM);
      vec2 site=texture2D(marineDEM,p.xz*marineBank.x+.5).rg;
      float agl=max(0.,p.y-(site.x*255.-128.));
      float eddy=grain((p.xz-marineDrift)/132.)-.5;
      float cap=marineBank.y+eddy*(22.+20.*marineBank.w);
      float pool=(1.-smoothstep(cap-38.,cap+25.,p.y));
      float nearGround=1.-smoothstep(0.,55.+40.*marineBank.w,agl);
      sum+=pool*(.27+nearGround*(.38+.52*site.y))*(1.+.43*eddy);
    }
    return marineBank.z*stepM*sum;
  }
`;
