import assert from 'node:assert/strict';
import test from 'node:test';
import {cloudMap,parallax} from '../src/world/cloudMap.ts';

const wind=(x,z)=>({wind:[x,z],corr:.9});
function grid(patches=[]){
  const width=129,mask=Array(width*width).fill('0'),height=new Uint8Array(mask.length);
  for(const [x,z,h] of patches){
    const i=(64+z)*width+64+x;
    mask[i]='1';
    height[i]=Math.round(h/.08);
  }
  return {width,mask:mask.join(''),origin:[37.4085,-122.1795],spacing:2,
    height:Buffer.from(height).toString('base64'),flowSpacing:24,flow:Array(49).fill(null)};
}
const render=s=>cloudMap(s,15,[5,1],4);
const idx=(x,z)=>4*((64+z)*129+64+x);

test('clear scan overrides a cloudy profile',()=>{
  const field=render(grid());
  assert.equal(field.local,0);
  assert.ok(field.cover.every(c=>c===0));
});
test('positions preserve east and south and correct for GOES-West parallax',()=>{
  const [west,south]=parallax(37.4085,-122.1795);
  assert.ok(west<-.36&&west>-.48&&south>.84&&south<1.1);
  const {cover}=render(grid([[10,-15,8]]));
  let x=0,z=0,total=0;
  for(let i=0;i<cover.length;i+=4){
    assert.equal(cover[i]+cover[i+1],0);
    const w=cover[i+2]/255;
    total+=w;x+=(i/4%129-64)*w;z+=(Math.floor(i/4/129)-64)*w;
  }
  assert.ok(Math.abs(total-1)<.01);
  assert.ok(Math.abs(x/total-(10+4*west))<.1);
  assert.ok(Math.abs(z/total-(-15+4*south))<.1);
});
test('three separated cloud tops go to different bands',()=>{
  const field=render(grid([[0,0,.8],[10,10,4],[-30,-28,8]]));
  for(const [i,h] of [.8,4,8].entries())assert.ok(Math.abs(field.tops[i]-h)<.001);
});
test('local translations interpolate in physical units and fall back in blank areas',()=>{
  const s=grid();
  s.flow[24]=wind(10,0);s.flow[25]=wind(-10,0);
  const {motion}=render(s);
  assert.equal(motion[idx(0,0)],147);
  assert.equal(motion[idx(6,0)],128);
  assert.equal(motion[idx(12,0)],109);
  assert.equal(motion[idx(-30,0)],138);
});
