import assert from 'node:assert/strict';
import test from 'node:test';
import {clouds} from '../src/world/clouds.ts';
import {cloudMap,cloudFields,parallax} from '../src/world/cloudMap.ts';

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

test('one cloud deck can hold different types at the same height and drift',()=>{
  const patches=[];
  for(let z=-6;z<=6;z++)for(let x=-15;x<=15;x++)patches.push([x,z,8]);
  const s=grid(patches);
  s.time=s.phaseTime=s.opticalTime=100;
  s.phase=Buffer.alloc(s.mask.length,4).toString('base64');
  const depths=Buffer.alloc(s.mask.length);
  for(let i=0;i<depths.length;i++){
    const tau=i%129<64?.5:45;
    depths[i]=1+Math.round(Math.log1p(tau)*45);
  }
  s.optical=depths.toString('base64');
  const {types}=render(s);
  assert.equal(types[idx(-7,4)]-1,9); // thin ice, cirrus
  assert.equal(types[idx(7,4)]-1,7); // thicker sheet, altostratus
  assert.equal(types[idx(7,4)+2],4);
  assert.equal(types[idx(28,4)],0);
  s.opticalTime=10;
  assert.equal(render(s).types[idx(-7,4)+1],0);
});

test('phase and optical measurements affect estimates independently',async()=>{
  const {cloudKind,kind,opticalDepth}=await import('../src/world/cloudMap.ts');
  const layer={top:5,phase:1,depth:1,coverage:.95,relief:.1,kelvin:258};
  assert.equal(cloudKind(layer),kind.altostratus);
  assert.equal(cloudKind({...layer,phase:4}),kind.cirrus);
  assert.equal(cloudKind({...layer,rain:true,depth:42}),kind.nimbostratus);
  assert.equal(cloudKind({...layer,top:10,phase:4,thunder:true,depth:30}),kind.cumulonimbus);
  assert.equal(cloudKind({...layer,top:.88}),kind.stratus);
  assert.equal(cloudKind({...layer,top:1.4,coverage:.3}),kind.cumulus);
  assert.equal(opticalDepth(0),null);
  assert.equal(opticalDepth(255),null);
  assert.ok(opticalDepth(253)<3.6 && opticalDepth(254)>23);
});

const noCeiling={cover:0,top:0,profile:1};
test('missing airport report does not leave a ring at 30 km',()=>{
  const s=grid();
  s.mask='1'.repeat(s.width**2);
  s.height=Buffer.alloc(s.mask.length,100).toString('base64');
  const field=cloudMap(s,15,[0,0],4,{rain:true});
  const {density}=cloudFields(field,2,clouds,noCeiling);
  const extinction=x=>density[8*s.width*s.width+idx(x,0)+2];
  assert.ok(extinction(0)>extinction(35));
  // 20 encoded units per optical depth. Allow half a unit per 2 km cell.
  for(let x=1;x<=35;x++)assert.ok(Math.abs(extinction(x)-extinction(x-1))<=10);
  assert.equal(density[idx(0,0)],0);
  const low=cloudFields(field,2,clouds,{cover:.9,top:1.6,profile:1});
  assert.ok(low.density[idx(0,0)]>220);
  assert.equal(low.density[idx(0,0)+1],20);
});

test('filtering keeps clear-sky gaps and does not pull isolated tops down to sea level',()=>{
  const {density}=cloudFields(render(grid([[0,0,8]])),2,clouds,noCeiling);
  const band=129*129*8;
  const support=[];
  for(let i=band;i<density.length;i+=4)if(density[i])support.push(density[i+1]);
  assert.ok(support.length>4);
  assert.ok(support.every(v=>v===100));
  assert.equal(density[band+idx(8,8)],0);
  assert.ok(density.subarray(0,band).every(v=>v===0));
});
