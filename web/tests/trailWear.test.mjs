import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {outputFiles}=await build({
  stdin:{contents:"export * from './src/world/trailWear';export {PlaneGeometry,Scene,Vector3} from 'three'",resolveDir:process.cwd()},
  bundle:true,write:false,platform:'node',format:'esm'
});
const {roadPoint,trailSection,trailWear,PlaneGeometry,Scene,Vector3}=await import(
  'data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));

test('shoulders drain below the banks while the compacted path stays above the field',()=>{
  for(let m=0;m<200;m+=.5){
    let last=-Infinity;
    for(let j=0;j<=10;j++){
      const a=trailSection(m,j,.3,j%2?.045:-.045);
      assert.ok(a.w>last&&a.lift>.02);
      last=a.w;
      if(j===1||j===9){
        assert.ok(a.lift<trailSection(m,j,0,0).lift);
        assert.ok(a.lift<trailSection(m,j===1?2:8,.3,0).lift);
      }
    }
  }
});

test('embedded stones use the rendered diagonal on a twisted trail quad',()=>{
  const road=new PlaneGeometry(4.4,4,10,8).rotateX(-Math.PI/2);
  const p=road.attributes.position;
  p.setY(12,1);
  for(const [u,v,y] of [[.2,.4,0],[.5,.5,0],[.65,.85,.5],[1,1,1]]){
    assert.ok(Math.abs(roadPoint(p,0,0,u,v).y-y)<1e-6);
  }
});

test('nearby gravel and forked roots regenerate at stable positions after culling',()=>{
  const road=new PlaneGeometry(4.4,18,10,36).rotateX(-Math.PI/2);
  const scene=new Scene();
  const update=trailWear(scene,road,()=>0,[{x:3,z:2,scale:1}],[]);
  update(new Vector3());
  const stones=scene.children.slice(0,3),roots=scene.children[3];
  const matrices=stones.map(m=>m.instanceMatrix.array.slice(0,m.count*16));
  assert.ok(roots.visible&&roots.geometry.attributes.position.array.every(Number.isFinite));
  const branches=roots.geometry.attributes.position.array.slice();
  for(const array of matrices){
    assert.ok(array.length>0);
    for(let i=13;i<array.length;i+=16)assert.ok(array[i]<0&&array[i]>-.04);
  }
  update(new Vector3(500,0,0));
  assert.ok(scene.children.every(m=>!m.visible));
  update(new Vector3());
  assert.deepEqual(roots.geometry.attributes.position.array,branches);
  assert.deepEqual(stones.map(m=>m.instanceMatrix.array.slice(0,m.count*16)),matrices);
});
