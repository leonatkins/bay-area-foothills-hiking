import assert from 'node:assert/strict';
import test from 'node:test';
import {daylight, skyIrradiance} from '../src/world/daylight.ts';

test('longer solar paths redden the beam while clear skylight is blue',()=>{
  const ratio=mass=>daylight(650,100,.5,mass).direct/daylight(450,100,.5,mass).direct;
  assert.ok(ratio(8.8)>ratio(1));
  const sky=nm=>skyIrradiance(daylight(nm,100,.5,8.8),.105,.72,1);
  assert.ok(sky(450)>sky(550)&&sky(550)>sky(650));
});

test('humid aerosol growth dims the beam while climbing reduces extinction',()=>{
  const beam=(height,rh)=>daylight(550,height,rh,8.8).direct;
  assert.ok(beam(100,.9)<beam(100,.4));
  assert.ok(beam(600,.9)>beam(100,.9));
});

test('opaque clouds suppress the solar aureole but preserve diffuse skylight',()=>{
  for(const nm of [450,550,650]){
    const band=daylight(nm,80,1,8.8);
    const shade=skyIrradiance(band,.105,.77,0);
    assert.ok(shade>0&&shade<skyIrradiance(band,.105,.77,1));
  }
});
