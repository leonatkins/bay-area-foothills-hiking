// Cloud forms observed in California, grouped by the weather that produces
// them. Heights in km above ground are illustrative, not a live forecast.
// Label, family, base, depth, horizontal scale, stretch, cover, extinction.
export const clouds = [
  ['Altocumulus stratiformis', 0, 3.5, .53, 1.5, 1.55, .54, 3.2],
  ['Stratus nebulosus',       1, .38, .28, 2.1, 1.1, .94, 4.8],
  ['Stratocumulus stratiformis',0,.85,.48, 1.3, 1.7, .72, 4.1],
  ['Cumulus humilis',         2, 1.1, .56, 1.55, 1, .39, 4.7],
  ['Cumulus congestus',       2, 1.6, 3.3, 3.4, 1, .49, 6.2],
  ['Cumulonimbus capillatus', 3, 1.7, 8.3, 6.2, 1, .58, 8.1],
  ['Nimbostratus',            1, .75, 3.6, 4.1, 1.2, .99, 9.5],
  ['Altostratus',             1, 3.1, 1.1, 5.5, 1.6, .82, 2.2],
  ['Altocumulus lenticularis',4, 4.5, .95, 5.4, 2.1, .47, 5.4],
  ['Cirrus fibratus',         5, 9.2, .64, 2.6, 7.6, .35, 1.6],
  ['Cirrostratus nebulosus',  1, 8.6, .85, 8.4, 2.7, .89, .69],
  ['Cirrocumulus stratiformis',0,7.5,.32,1.1,1.15,.46,2.2],
] as const;

// Ray march in kilometres through each advected deck. Sample towards the sun
// inside the volume to distinguish sunlit edges from dense cloud interiors.
const densityGLSL = `
  uniform vec2 bounds[3];
  uniform vec4 decks[3];
  uniform vec3 forms[3];
  uniform vec2 shifts[3];
  uniform vec3 observer;
  uniform sampler2D motionMap,typeMap;
  uniform float elapsed;
  int band;
  uniform sampler2D coverageMap;
  uniform float mapSize;
  vec2 drift;
  vec4 layer; // base, thickness, scale, stretch
  vec3 form;  // family, coverage, extinction

  vec4 random4(vec4 p) {
    p=fract(p*.1031);
    p*=p+33.33;
    return fract(p*(p+p));
  }
  float vaporNoise(vec3 p) {
    vec3 cell=floor(p), f=fract(p);
    f=f*f*(3.-2.*f);
    vec4 i=dot(cell,vec3(1.,157.,113.))+vec4(0.,1.,157.,158.);
    vec4 xy=mix(random4(i),random4(i+113.),f.z);
    vec2 row=mix(xy.xz,xy.yw,f.x);
    return mix(row.x,row.y,f.y);
  }
  // Backtrace through the measured velocity field in east/south metres
  // per second. Samples beyond the satellite grid use the model profile.
  vec4 observation(vec2 world,out vec4 shape,out float anvil,out float extinction){
    shape=vec4(float(form.x==1.),float(form.x==2.||form.x==3.),float(form.x==4.),float(form.x==5.));
    anvil=float(form.x==3.);
    extinction=form.z;
    if(mapSize<=0.)return vec4(0.);
    vec2 uv=world/mapSize+.5;
    vec2 speed=(texture2D(motionMap,uv).rg*255.-128.)/1.9;
    uv-=speed*(elapsed*.001/mapSize);
    vec4 weather=texture2D(motionMap,uv);
    vec2 edge=abs(uv-.5);
    float valid=weather.a*(1.-smoothstep(.42,.49,max(edge.x,edge.y)));
    // Each band has its own height and cloud-weighted optical properties.
    // Keep samples away from the adjacent atlas rows at the map boundary.
    vec2 coord=clamp(uv,.01,.99);
    coord.y=(coord.y+float(band))/3.;
    vec4 data=texture2D(coverageMap,coord);
    float influence=valid*smoothstep(.0,.14,data.r);
    shape=mix(shape,texture2D(typeMap,coord),influence);
    anvil=mix(anvil,data.a,influence);
    extinction=mix(extinction,data.b*12.75,influence);
    return vec4(valid,data.r,weather.b,data.g*20.4);
  }

  float cloudDensity(vec3 location,bool detail,out float extinction){
    vec2 world=location.xz+observer.xz;
    vec4 shape;
    float anvil;
    vec4 obs=observation(world,shape,anvil,extinction);
    float footprint=mix(1.,smoothstep(.02,.73,obs.y),obs.x);
    if(footprint<.001)return 0.;
    // Use a common noise domain throughout a deck. Varying the domain
    // scale per cell causes texture coordinates to jump along boundaries.
    vec2 uv=mat2(.8,-.6,.6,.8)*(world-drift)/layer.z;
    uv.x/=layer.w;
    float top=mix(layer.x+layer.y,obs.w,obs.x*smoothstep(.0,.10,obs.y));
    float uplift=grain(uv*2.3+.8)+.45*grain(uv*5.6+3.1)-.725;
    float t=1.+(location.y-top)/layer.y-.26*uplift;
    if(t<=0.||t>=1.)return 0.;
    float vertical=mix(4.*t*(1.-t),smoothstep(0.,.13,t)*(1.-smoothstep(.58,1.,t)),shape.g);
    float cover=mix(form.y,.59+.22*obs.y,obs.x);
    vec3 p=vec3(uv,t*.67)+vec3(13.7,31.8,1.5);
    float n=.68*vaporNoise(p)+.32*vaporNoise(p*2.37);
    if(detail)n+=.16*(vaporNoise(p*5.5)-.5)+.085*(vaporNoise(p*13.)-.5);
    n=mix(n,grain(uv+3.8),shape.g*.36);
    n=mix(n,.5,.35*shape.r);
    if(shape.a>.001){
      vec2 wisps=vec2(uv.x*.36,(uv.y+sin(uv.x*1.6)*.24+t*.7)*2.4);
      n=mix(n,grain(wisps),.76*shape.a);
    }
    cover+=anvil*smoothstep(.68,.95,t)*.24;
    float threshold=.5+(.5-min(.85,cover))*.9+(1.-vertical)*.36;
    float density=smoothstep(threshold-.11,threshold+.14,n);
    if(shape.b>.001){
      vec2 cell=fract(uv*.51+.5)-.5;
      float lens=1.-dot(cell,cell)*7.8;
      float bands=abs(fract(t*3.+lens*.34)-.5);
      density=mix(density,smoothstep(.1,.24,lens-abs(t-.5)*1.7)*smoothstep(.11,.25,bands),shape.b);
    }
    float thermal=obs.z>0.?clamp(1.2-obs.z,.38,1.):1.;
    return footprint*vertical*max(density,obs.x*.29)*mix(1.,thermal,obs.x);
  }

  // Distance along a ray to a constant-height shell (kilometres).
  float shellDistance(float rise,float sine){
    return 2.*rise/(sine+sqrt(sine*sine+2.*rise/6371.));
  }
`;

// Trace from the visible surface along the fixed sun vector. Use the
// same advected density and observed tops as the sky. The two samples
// straddle the middle of each deck to resolve broken low clouds without
// running a full second camera march on mobile.
export const cloudShadowGLSL = `
  ${densityGLSL}
  float cloudTransmission(vec3 surface,vec3 toSun){
    vec3 origin=surface*.001;
    origin.y+=observer.y-world[3].y*.001;
    float tau=0.;
    for(int i=0;i<3;i++){
      band=i;layer=decks[i];form=forms[i];drift=shifts[i];
      if(mapSize<=0.&&form.y<=.005)continue;
      float rise=layer.x+.5*layer.y-origin.y;
      if(mapSize>0.){
        vec4 shape;
        float anvil,extinction;
        vec4 field=observation(origin.xz+toSun.xz*shellDistance(max(0.,rise),toSun.y),shape,anvil,extinction);
        rise=mix(rise,field.w-.5*layer.y-origin.y,field.x*smoothstep(0.,.1,field.y));
      }
      for(int j=0;j<2;j++){
        float h=rise+(float(j)-.5)*.36*layer.y;
        if(h<=0.)continue;
        vec2 xz=origin.xz-observer.xz+toSun.xz*shellDistance(h,toSun.y);
        float extinction;
        float density=cloudDensity(vec3(xz.x,origin.y+h,xz.y),false,extinction);
        tau+=density*extinction;
      }
      if(tau>6.)break;
    }
    // Soften the direct beam estimate for sub-grid holes and penumbra.
    return exp(-.25*tau/max(.15,toSun.y));
  }
`;

export const cloudGLSL = `
  ${densityGLSL}
  uniform float uCloudSteps;
  vec3 deck(vec3 ray,vec3 background,float glow,float dayLight) {
    if(ray.y<=.015)return background;

    float transmission=1.;
    vec3 radiance=vec3(0.);
    float jitter=hash21(floor(ray.xz*2400.))*.08+.46;
    // Drop warm sunset/daylight scatter cleanly to zero at full night (dayLight == 0),
    // leaving cool dark-slate cloud undersides and faint moonlit silver-blue rims.
    vec3 nightSkyLight=vec3(.009,.014,.028);
    vec3 nightDirect=vec3(.018,.027,.048);
    vec3 skyLight=mix(nightSkyLight,mix(scattered,haze,.57),dayLight);
    vec3 direct=mix(nightDirect,mix(sunlight,grazing,.14+.46*glow),dayLight);
    vec2 span=bounds[band];
    // Concentrate the work on decks with the greatest height variation, capped by quality preset.
    float maxSteps=uCloudSteps>0.?uCloudSteps:8.;
    float steps=mapSize>0.?min(maxSteps,ceil(clamp(8.*span.y/layer.y,6.,14.))):min(maxSteps,8.);
    for(int i=0;i<14;i++){
      if(float(i)>=steps)break;
      float t=(float(i)+jitter)/steps;
      float altitude=span.x+t*span.y;
      // Intersect an altitude shell from the actual elevation of the
      // walker. Near the horizon account for the Earth's curvature.
      float rise=altitude-observer.y;
      if(rise<=0.)continue;
      float distanceKm=shellDistance(rise,ray.y);
      float vertical=ray.y+distanceKm/6371.;
      float stride=span.y/(vertical*steps);
      vec3 location=vec3(ray.x*distanceKm,altitude,ray.z*distanceKm);
      float extinction,shadowProfile;
      float density=cloudDensity(location,true,extinction);
      if(density<.004)continue;
      // Two quadrature points towards the light. Weight each sample
      // by its own extinction as the ray can cross a cloud-type boundary.
      float path=min(layer.z*.64,layer.y*1.6);
      float nearDensity=cloudDensity(location+sunDirection*path*.18,false,shadowProfile);
      float optical=nearDensity*shadowProfile*.36;
      float farDensity=cloudDensity(location+sunDirection*path*.68,false,shadowProfile);
      optical+=farDensity*shadowProfile*.64;
      float sunlit=exp(-optical*path/layer.y);
      // Approximate higher scattering orders by successively halving
      // optical depth and phase anisotropy. Normalized energy weights
      // avoid adding light at empty edges. Diffuse light penetrates
      // deeper into the deck than the forward-scattered silver lining.
      float twice=sqrt(sunlit);
      float solar=.67*sunlit*(.48+.74*glow)
                 +.23*twice*(.58+.37*glow)
                 +.10*sqrt(twice)*(.63+.185*glow);
      // Wind-sheared condensation along the underside. Keep the
      // kilometre-scale satellite footprint intact while resolving much
      // smaller scallops close to the observer. Filter near the horizon.
      vec2 airCell=location.xz+observer.xz-drift;
      vec2 flow=mat2(.89,.456,-.456,.89)*airCell;
      flow.x/=sqrt(layer.w);
      float broad=vaporNoise(vec3(flow*1.4,altitude));
      float folds=grain(flow*4.1+vec2(broad,-broad)*.64);
      vec2 curl=flow*12.+vec2(broad+folds,folds-broad)*1.12;
      float detail=1.-smoothstep(3.,18.,distanceKm);
      float ridges=.5;
      if(detail>0.){
        float swirls=grain(curl);
        float mist=grain(mat2(1.91,1.53,-1.53,1.91)*curl+swirls*.91);
        ridges=mix(.5,.63*swirls+.37*mist,detail);
      }
      float turbulence=.37*broad+.29*folds+.34*ridges;
      float thickness=smoothstep(.14,.86,turbulence);
      float lightThrough=1./(1.+.045*extinction);
      vec3 scattering=skyLight*(.16+.26*t)*lightThrough+direct*solar*(.6+.4*air.x);
      float contrast=mapSize>0.?1.:smoothstep(.6,.96,form.y);
      scattering*=mix(1.,1.47-.97*thickness,contrast);
      density*=mix(.7,1.3,thickness);
      // Aerial perspective along the ray, rather than a horizontal cut
      // at a particular elevation. Distant banks merge into humid haze.
      float clearPath=exp(-distanceKm*(.014+air.y*16.));
      scattering=mix(background,scattering,clearPath);
      float opacity=1.-exp(-density*stride*extinction/layer.y);
      radiance+=transmission*opacity*scattering;
      transmission*=1.-opacity;
      if(transmission<.02)break;
    }
    return mix(background,radiance+transmission*background,smoothstep(.015,.09,ray.y));
  }
  vec3 volume(vec3 ray,vec3 background,float glow,float dayLight){
    vec3 color=background;
    for(int i=2;i>=0;i--){
      band=i;layer=decks[i];form=forms[i];drift=shifts[i];
      if(mapSize>0.||form.y>.005)color=deck(ray,color,glow,dayLight);
    }
    return color;
  }
`;
