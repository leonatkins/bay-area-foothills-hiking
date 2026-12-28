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
export const cloudGLSL = `
  uniform vec2 bounds[3];
  uniform vec4 decks[3];
  uniform vec3 forms[3];
  uniform vec2 shifts[3];
  uniform vec3 observer;
  uniform sampler2D motionMap,typeMap;
  uniform vec4 profiles[12]; // family, feature scale, stretch, extinction
  uniform float elapsed,lowerDeck;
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
  vec4 observation(vec2 world,out vec4 profile){
    profile=vec4(form.x,layer.zw,form.z);
    if(mapSize<=0.)return vec4(0.);
    vec2 uv=world/mapSize+.5;
    vec2 speed=(texture2D(motionMap,uv).rg*255.-128.)/1.9;
    uv-=speed*(elapsed*.001/mapSize);
    vec4 data=texture2D(coverageMap,uv);
    vec4 weather=texture2D(motionMap,uv);
    vec2 edge=abs(uv-.5);
    float valid=weather.a*(1.-smoothstep(.465,.5,max(edge.x,edge.y)));
    float extent=data[band];
    float top=data.a*20.4;
    if(band==0&&lowerDeck>0.&&data.g+data.b>extent){
      extent=lowerDeck*min(1.,data.g+data.b);
      top=layer.x+layer.y;
    }else if(valid>.5&&extent>.01){
      // Use the same backtraced coordinate as the mask. Type travels with
      // the cloud rather than staying pinned to a point on the ground.
      vec3 codes=floor(texture2D(typeMap,uv).rgb*255.+.5);
      if(codes.r>=1.&&codes.r<=12.){
        profile=profiles[int(codes.r)-1];
        if(codes.g>0.){
          float tau=codes.g==254.?36.:(codes.g==253.?1.8:exp((codes.g-1.)/45.)-1.);
          profile.w=mix(profile.w,clamp(2.4*log(1.+tau),.35,11.),.72);
        }
        if(codes.b==4.&&profile.x==5.)profile.z*=1.18;
      }
    }
    return vec4(valid,extent,weather.b,top);
  }

  float cloudDensity(vec3 location, bool detail,out vec4 profile) {
    vec2 world=location.xz+observer.xz;
    vec4 obs=observation(world,profile);
    float top=mix(layer.x+layer.y,obs.w,obs.x);
    float t=1.+(location.y-top)/layer.y;
    if(t<=0. || t>=1.)return 0.;
    float footprint=mix(1.,smoothstep(.035,.74,obs.y),obs.x);
    if(footprint<.001)return 0.;
    vec2 uv=(world-drift)/profile.y;
    uv=mat2(.8,-.6,.6,.8)*uv;
    uv.x/=profile.z;
    float shape=4.*t*(1.-t);
    // Inside the scan, noise can sculpt edges and light but cannot
    // generate a new cloud or erase an observed bank.
    float cover=mix(form.y,.69+.16*obs.y,obs.x);
    float family=profile.x;
    if(family==4.){
      // Smooth mountain-wave lenses with stacked condensation bands.
      vec2 cell=fract(uv*.51+.5)-.5;
      float lens=1.-dot(cell,cell)*7.8;
      float bands=abs(fract(t*3.+lens*.34)-.5);
      float lensDensity=smoothstep(.1,.24,lens-abs(t-.5)*1.7)*smoothstep(.11,.25,bands);
      return footprint*max(obs.x*.25*shape,lensDensity);
    }
    if(family==5.){
      uv.y+=sin(uv.x*4.)*.24+t*.7;
      uv.y*=2.4;
    }
    if(family==3.) {
      uv.x-=t*t*.48;
      cover+=smoothstep(.68,.95,t)*.24;
    }
    vec3 p=vec3(uv,t*.67)+vec3(13.7,31.8,1.5);
    float mass=vaporNoise(p);
    float n=.68*mass+.32*vaporNoise(p*2.37);
    if(detail)n+=.16*(vaporNoise(p*5.5)-.5)+.085*(vaporNoise(p*13.)-.5);
    if(family==2.||family==3.){
      // Flat condensation base, vertically developed lobes.
      n=mix(n,grain(uv+3.8),.36);
      shape=smoothstep(0.,.11,t)*(1.-smoothstep(.64,1.,t));
    }
    if(family==1.)n=.5+(n-.5)*.56;
    // Overcast still has a turbulent underside, with ragged scud
    // below a continuous layer. Preserve variation at full coverage.
    float threshold=.5+(.5-min(.85,cover))*.9+(1.-shape)*.36;
    float density=smoothstep(threshold-.11,threshold+.14,n);
    float thermal=obs.z>0.?clamp(1.2-obs.z,.38,1.):1.;
    return footprint*shape*max(density,obs.x*.48)*mix(1.,thermal,obs.x);
  }

  vec3 deck(vec3 ray,vec3 background,float glow) {
    if(ray.y<=.015)return background;

    float transmission=1.;
    vec3 radiance=vec3(0.);
    float jitter=hash21(floor(ray.xz*2400.))*.08+.46;
    vec3 skyLight=mix(scattered,haze,.57);
    vec3 direct=mix(sunlight,grazing,.14+.46*glow);
    vec2 span=bounds[band];
    float steps=mapSize>0.?12.:8.;
    for(int i=0;i<12;i++){
      if(float(i)>=steps)break;
      float t=(float(i)+jitter)/steps;
      float altitude=span.x+t*span.y;
      // Intersect an altitude shell from the actual elevation of the
      // walker. Near the horizon account for the Earth's curvature.
      float rise=altitude-observer.y;
      if(rise<=0.)continue;
      float vertical=sqrt(ray.y*ray.y+2.*rise/6371.);
      float distanceKm=2.*rise/(ray.y+vertical);
      float stride=span.y/(vertical*steps);
      vec3 location=vec3(ray.x*distanceKm,altitude,ray.z*distanceKm);
      vec4 profile,shadowProfile;
      float density=cloudDensity(location,true,profile);
      if(density<.004)continue;
      float sunDepth=cloudDensity(location+sunDirection*profile.y*.18,false,shadowProfile);
      sunDepth+=.55*cloudDensity(location+sunDirection*profile.y*.47,false,shadowProfile);
      float sunlit=exp(-sunDepth*profile.w*.56);
      // Wind-sheared condensation along the underside. Keep the
      // kilometre-scale satellite footprint intact while resolving much
      // smaller scallops close to the observer. Filter near the horizon.
      vec2 airCell=location.xz+observer.xz-drift;
      vec2 flow=mat2(.89,.456,-.456,.89)*airCell;
      flow.x/=sqrt(profile.z);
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
      float lightThrough=1./(1.+.045*profile.w);
      vec3 scattering=skyLight*(.16+.26*t)*lightThrough+direct*sunlit*(.48+.74*glow)*(.6+.4*air.x);
      float contrast=mapSize>0.?1.:smoothstep(.6,.96,form.y);
      scattering*=mix(1.,1.47-.97*thickness,contrast);
      density*=mix(.7,1.3,thickness);
      float opacity=1.-exp(-density*stride*profile.w/layer.y);
      radiance+=transmission*opacity*scattering;
      transmission*=1.-opacity;
      if(transmission<.02)break;
    }
    return mix(background,radiance+transmission*background,smoothstep(.015,.14,ray.y));
  }
  vec3 volume(vec3 ray,vec3 background,float glow){
    vec3 color=background;
    for(int i=2;i>=0;i--){
      band=i;layer=decks[i];form=forms[i];drift=shifts[i];
      if(mapSize>0.||form.y>.005)color=deck(ray,color,glow);
    }
    return color;
  }
`;
