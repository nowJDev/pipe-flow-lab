// 액체 유동 24단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as optics from '../src/simulation/liquid/optics.js';
test('속도 방향으로만 늘고 타원체 부피는 일정하다',()=>{
 const a=optics.ellipsoid?.([0,-2,0],.005);
 assert.deepEqual(a?.axis,[0,-1,0]);assert.ok(a.long>a.short);
 assert.ok(Math.abs(a.long*a.short**2-.0042**3)<1e-14);
 assert.equal(optics.ellipsoid([0,0,0],.005).long,.0042);
});
import {snapshot,experiment} from '../src/simulation/liquid/engine.js';
import {add} from '../src/simulation/liquid/particles.js';
import {measure,drain} from '../src/simulation/liquid/inventory.js';
test('배수 전후의 32비트 ID, 구간과 수평 속도가 일치한다',()=>{
 const s=experiment({capacity:2,d:.005,cups:[],fill:0});
 s.serial=2**24;
 add(s,0,.001,0);add(s,0,.1,0,2);
 s.stream[1]=2**25+7;
 measure(s);drain(s);
 const a=snapshot(s,new ArrayBuffer(48));
 const words=new Uint32Array(a.buffer);
 assert.equal(words[9],2**24+2);assert.equal(words[11],2**25+7);
 assert.equal(words[10]&3,1);
 assert.deepEqual(optics.ellipsoid(new Float32Array(a.buffer).slice(6,9),s.d).axis,Float32Array.of(1,0,0));
 assert.throws(()=>snapshot(s,new ArrayBuffer(24)));
});
