// 액체 유동 31단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {polygonize,buildSurface} from '../src/simulation/liquid/mesh.js';
test('빈 장, 평면 교점, 닫힌 구와 출력 한도',()=>{
 const n=16,f=new Float32Array(n**3),origin=[0,0,0];
 const make=max=>polygonize(f,n,origin,1,max);
 assert.equal(make(30).triangles,0);
 for(let i=0;i<f.length;i++)f[i]=i%n-7;
 const plane=make(1000);
 assert.equal(plane.triangles,2*13**2);
 assert.ok(plane.positions.every((v,i)=>i%3||Math.abs(v-7.5)<1e-4));
 for(let i=0;i<f.length;i++)f[i]=16-((i%n-8)**2+(Math.floor(i/n)%n-8)**2+(Math.floor(i/n/n)-8)**2);
 const sphere=make(2000),edges=new Map();
 assert.ok(sphere.triangles>0);
 for(let i=0;i<sphere.positions.length;i+=9){
   const p=[0,3,6].map(k=>sphere.positions.slice(i+k,i+k+3).join(','));
   p.forEach((a,j)=>{const key=[a,p[(j+1)%3]].sort().join('/');edges.set(key,(edges.get(key)||0)+1);});
 }
 assert.ok([...edges.values()].every(n=>n===2));
 assert.equal(make(sphere.triangles-1).triangles,0);
 assert.match(buildSurface({step:2},{cup:{shape:true}},64).reason,/격실/);
});
