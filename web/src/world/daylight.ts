// Vertical optical depths at three visible wavelengths. Humidity is a
// proxy for aerosol growth, not a measurement of aerosol optical depth.
export function daylight(nm:number, altitudeM:number, humidity:number, airMass:number){
  const um=nm*.001;
  const molecular=.008569*um**-4*(1+.0113/um**2+.00013/um**4)*Math.exp(-altitudeM/8430);
  const rh=Math.max(0,Math.min(.98,humidity));
  const aerosol=.034*(1-.85*rh)**-.53*(550/nm)**(1.35-.65*rh)*Math.exp(-altitudeM/1300);
  const depth=molecular+aerosol;
  // Beer–Lambert transmission along the direct beam. Scattering aloft
  // receives more light because only part of the column is above it.
  const direct=Math.exp(-airMass*depth);
  const rayleigh=molecular/depth*Math.exp(-airMass*molecular*.24);
  const mie=.94*aerosol/depth*Math.exp(-airMass*depth*.58);
  return {depth,direct,rayleigh,mie};
}

// Cosine-weighted sky irradiance excluding the solar disc. Match the
// fragment shader's curved horizon path and both phase functions. Fixed
// quadrature avoids temporal noise and never reads pixels back from the GPU.
export function skyIrradiance(band:ReturnType<typeof daylight>,sunY:number,g:number,beam:number){
  let integral=0;
  for(let j=0;j<4;j++){
    const y=Math.sqrt((j+.5)/4);
    const horizontal=Math.sqrt((1-y*y)*(1-sunY*sunY));
    const mass=1/Math.sqrt(.001+.999*y*y);
    const loss=(1-Math.exp(-band.depth*mass))/(1+.15*(mass-1));
    for(let k=0;k<8;k++){
      const mu=sunY*y+horizontal*Math.cos((k+.5)*Math.PI/4);
      const molecular=.75*(1+mu*mu);
      const aerosol=(1-g*g)/(1+g*g-2*g*mu)**1.5;
      integral+=loss*(molecular*band.rayleigh+beam*aerosol*band.mie);
    }
  }
  return integral/32;
}
