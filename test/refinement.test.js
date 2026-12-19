// 국소 해석의 부피·시간·경계면 대응과 충돌 후 분포 변환을 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { domain } from '../src/simulation/flow/domain.js';
import { buildParts } from '../src/simulation/flow/models.js';
import { planBlocks, levelsAt, substeps } from '../src/simulation/flow/blocks.js';
import { ratio, rescale } from '../src/simulation/flow/coupling.js';
import { weights } from '../src/simulation/flow/lbm.js';
test('활성 부피와 두 겹 복사 영역 및 정적 부품 배치를 보존한다',()=>{
  for(const id of ['plane','car']) for(const deg of [45,270]){
    const blocks=planBlocks(domain(null,deg,16),buildParts(id),128);
    assert.deepEqual(blocks.map(b=>b.D),[16,32,64,128]);
    assert.deepEqual(blocks.map(b=>substeps(b)),[1,2,4,8]);
    assert.equal(blocks.reduce((sum,b)=>sum+b.activeCells/b.D**3,0),96);
    for(const [i,b] of blocks.entries()) {
      assert.equal(b.active.reduce((a,v)=>a+v,0),b.activeCells);
      if(!i)continue;
      const p=blocks[i-1];
      const [x,y,z]=b.extent;
      assert.equal(b.faces.length/4,2*(x*y+y*z+x*z));
      assert.equal(b.ghosts.length,b.size-8*x*y*z);
      assert.ok(b.origin.every(n=>n>=4));
      const a=p.world(...b.origin.map(x=>x-.25));
      const c=b.world(2,2,2);
      assert.deepEqual(a,c);
    }
    assert.equal(levelsAt(blocks,[0,0,0]).D,128);
    assert.equal(levelsAt(blocks,[1.5,0,0]).D,16);
  }
});
test('비평형 스케일 변환은 밀도와 운동량을 보존하고 역변환된다',()=>{
  const f=weights.slice();
  f[1]+=.001;
  f[2]+=.001;
  f[0]-=.002;
  for (const d of [16,32,64]){
    const g=rescale(f,ratio(d));
    assert.ok(Math.abs(g.reduce((a,v)=>a+v,0)-1)<1e-12);
    assert.ok(Math.abs(g[1]-g[2])<1e-12);
    rescale(g,1/ratio(d)).forEach((v,i)=>assert.ok(Math.abs(v-f[i])<1e-12));
  }
});
