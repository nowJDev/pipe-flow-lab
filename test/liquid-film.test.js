// 얇은 연속 수막만 표시 격자로 넘기고 새 충격에 즉시 복귀하는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {filmPreview} from '../src/simulation/liquid/film.js';

test('잔잔한 수막은 한 번만 그리며 충격 즉시 입자로 돌아온다',()=>{
  const s={n:144,d:.005,time:0,cups:[],filmScale:2,inv:{place:[]}};
  for(const k of ['x','y','z','u','v','w','id'])s[k]=[];
  for(let i=0;i<s.n;i++){
    s.x[i]=(i%12+.5)*s.d;s.z[i]=(Math.floor(i/12)+.5)*s.d;
    s.y[i]=s.d/2;s.v[i]=s.w[i]=s.u[i]=0;
    s.id[i]=i+1;s.inv.place[i]=3;
  }
  assert.equal(filmPreview(s),null);
  for(let k=1;k<=6;k++){s.time=.04*k;filmPreview(s);}
  const f=filmPreview(s);
  assert.ok(f.slots.length>0);
  assert.ok(Math.abs(f.slots.length*.125-f.ml)<1e-7);
  assert.equal(s.n,144);
  s.v[65]=-1;
  assert.ok(!filmPreview(s)?.slots.includes(65));
  s.pour=true;
  assert.equal(filmPreview(s),null);
});
