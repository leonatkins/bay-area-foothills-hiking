import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {marine, setMarineWeather, windRatio, groundWind} from '../src/world/marine.ts';

const profile={lcl:200,code:0,levels:[{wind:[1,2],humidity:90}]};
test('surface winds respect calm, terrain friction and 10 m reference height',()=>{
  setMarineWeather({...profile,wind10:[0,0]});
  assert.equal(groundWind(new T.Vector2()).length(),0);
  setMarineWeather(profile);
  assert.deepEqual(groundWind(new T.Vector2()).toArray(),[.45,.9]);
  assert.equal(windRatio(0),0);
  assert.equal(windRatio(10),1);
  assert.ok(windRatio(.3)<windRatio(2)&&windRatio(2)<1);
});
test('moisture, fog and mixing control optical depth and layer height',()=>{
  const mist=marine(2016,(x,z)=>Math.min(60,Math.hypot(x,z)*.3),100);
  const dem=mist.uniforms.marineDEM.value.image.data;
  assert.ok(dem[(64*128+64)*4+1]>dem[1]);
  const sample=(surfaceRH,code=0,speed=0)=>{
    setMarineWeather({...profile,wind10:[speed,0],surfaceRH,code});
    mist.update();
    return mist.uniforms.marineBank.value.clone();
  };
  assert.equal(sample(30).z,0);
  const humid=sample(98),fog=sample(98,45),mixed=sample(98,45,9);
  assert.ok(humid.z>0&&fog.z>humid.z);
  assert.ok(mixed.z<fog.z&&mixed.y>fog.y);
});
