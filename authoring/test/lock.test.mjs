import test from 'node:test';
import assert from 'node:assert/strict';
import {compare,requested} from '../compare-lock.mjs';

test('候选锁变化区分新增、升级、消失及同版本字节变化',()=>{
  const expected=Object.fromEntries(Object.entries(requested).map(([name,version])=>['node_modules/'+name,{version}]));
  const common={'':{devDependencies:{typescript:'~6.0.2'}},'node_modules/typescript':{version:'6.0.3'}};
  const devDependencies={...common[''].devDependencies,...requested};
  const a={...common,x:{version:'1'},y:{version:'1'},z:{version:'1',integrity:'old'}};
  const b={...common,'':{devDependencies},...expected,x:{version:'2'},z:{version:'1',integrity:'new'}};
  const result=compare(a,b);
  assert.deepEqual(result.moved,['x']);
  assert.deepEqual(result.removed,['y']);
  assert.deepEqual(result.changedBytes,['z']);
  assert.deepEqual(result.missing,[]);
  assert.equal(result.added.length,6);
  assert.deepEqual(compare(b,{...b,'node_modules/webpack':{version:'0'}}).missing,['webpack']);
  const {webpack,...transitive}=devDependencies;
  assert.deepEqual(compare(b,{...b,'':{devDependencies:transitive}}).missing,['webpack']);
  assert.deepEqual(compare(b,{...b,'':{devDependencies:requested}}).missing,['typescript']);
  assert.deepEqual(compare(b,{...b,'':{devDependencies:{...devDependencies,typescript:'*'}}}).missing,['typescript']);
  assert.deepEqual(compare(b,{...b,'node_modules/typescript':{version:'6.0.4'}}).missing,['typescript']);
  for(const name of ['@esbuild/linux-x64','fastify','@fastify/error','abstract-logging']){
    const path='node_modules/nested/node_modules/'+name;
    assert.deepEqual(compare(b,{...b,[path]:{version:'0'}}).residual,[path]);
  }
});

test('旧版未变也能识别新增包遮蔽原依赖及启用可选依赖',()=>{
  const parent='node_modules/@scope/pkg';
  const consumer=parent+'/node_modules/child';
  const root='node_modules/lib';
  const nested=parent+'/node_modules/lib';
  const before={[root]:{version:'1'},[consumer]:{dependencies:{lib:'*'},optionalDependencies:{extra:'*'}}};
  const after={...before,[nested]:{version:'2'},'node_modules/extra':{version:'1'}};
  assert.deepEqual(compare(before,after).redirected,[
    {consumer,name:'lib',from:root,to:nested},
    {consumer,name:'extra',from:null,to:'node_modules/extra'}
  ]);
});
