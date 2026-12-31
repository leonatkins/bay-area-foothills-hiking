import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

// Bundle the same TypeScript geometry builders Vite uses, without a GPU.
const {outputFiles}=await build({
  stdin:{contents:"export * from './src/world/plantGeometry';export * from './src/world/grassland'",resolveDir:process.cwd()},
  bundle:true,write:false,platform:'node',format:'esm'
});
const plants=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));

function validate(mesh){
  const {position,color,normal}=mesh.attributes;
  assert.equal(position.count,color.count);
  for(const a of [position,color,normal])assert.ok(a.array.every(Number.isFinite));
  assert.ok(mesh.index.array.every(i=>i<position.count));
  mesh.computeBoundingBox();
  return mesh.boundingBox.max.y;
}
test('herbs have distinct, repeatable silhouettes and reproductive stems',()=>{
  for(let species=0;species<3;species++){
    const grass=plants.grassGeometry(0,species);
    assert.ok(validate(plants.seedHead(species))>validate(grass));
    assert.deepEqual(grass.attributes.position.array,plants.grassGeometry(0,species).attributes.position.array);
  }
  assert.ok(validate(plants.wildflower(true))>validate(plants.wildflower(false)));
});
test('all oak variants preserve twig attachment points across the crown transition',()=>{
  for(const blue of [true,false])validate(plants.oakSpray(blue));
  for(let i=0;i<7;i++){
    const a=[],b=[];
    validate(plants.woodyGeometry(true,-1,i,a));
    validate(plants.woodyGeometry(true,0,i,b));
    assert.ok(a.length>400);
    assert.deepEqual(a,b);
  }
});

test('oak branches share smooth cross sections through every bend',async()=>{
  const {Vector3}=await import('three');
  const plant=new plants.Plant();
  const points=[new Vector3(),new Vector3(.6,1.3,.1),new Vector3(1.65,1.85,.6)];
  plant.limb(points,[.32,.21,.055],10);
  const mesh=plant.finish();
  validate(mesh);
  const uses=new Map();
  const indices=mesh.index.array;
  for(let i=0;i<indices.length;i+=3)for(let j=0;j<3;j++){
    const a=indices[i+j],b=indices[i+(j+1)%3];
    const key=[Math.min(a,b),Math.max(a,b)].join('/');
    uses.set(key,(uses.get(key)??0)+1);
  }
  // The only open edges are on the two end rings.
  assert.equal([...uses.values()].filter(n=>n===1).length,48);
  assert.ok([...uses.values()].every(n=>n<=2));
});
