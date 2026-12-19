// 용기 통과면의 실제 양측 연결과 물길을 형상 함수에서 직접 확인한다.
import assert from 'node:assert/strict';
import test from 'node:test';
import interiors from '../src/simulation/liquid/shapes/interiors.js';
import outlets from '../src/simulation/liquid/shapes/outlets.js';
import sculptures from '../src/simulation/liquid/shapes/sculptures.js';
import asymmetric from '../src/simulation/liquid/shapes/asymmetric.js';

function check(group){
  for(const [id,shape] of Object.entries(group))test(id+' 통과면과 벽 확인',()=>{
    const ports=new Set();
    for(const p of shape.ports){
      const {center,normal,from,to}=p;
      assert.ok(!ports.has(p.id));
      ports.add(p.id);
      assert.ok(Math.abs(Math.hypot(...normal)-1)<1e-6);
      assert.ok(!p.inside||p.inside(...center),p.id);
      for(const sign of [-1,1]){
        const point=center.map((c,i)=>c+sign*.5*normal[i]);
        assert.ok(shape.wall(...point)>0,p.id+' blocked');
        assert.equal(shape.region(...point)||'outside',sign<0?from:to,p.id);
      }
    }
  });
}
check(asymmetric);
test('부츠 앞코는 내부에서 연결되지만 발등 위는 외부다',()=>{
  const {boot}=asymmetric;
  for(let x=0;x<=65;x++)assert.ok(boot.region(x,16,0));
  assert.ok(!boot.region(50,60,0));
  assert.ok(boot.wall(0,-2,0)<0);
});
check(interiors);
test('고리 중앙, 두 방과 벌집 창을 구분한다',()=>{
  const {ring,twin,honeycomb}=interiors;
  assert.ok(!ring.region(0,20,0)&&ring.wall(0,20,0)>0);
  assert.ok(twin.wall(0,10,0)>0&&twin.wall(0,30,0)<0);
  assert.ok(honeycomb.wall(15,10,0)>0&&honeycomb.wall(15,30,0)<0);
});
check(outlets);
test('관로와 배출구가 연결되고 분사구 사이는 막힌다',()=>{
  const {pythagoras:p,wateringCan:w,hourglass:h}=outlets;
  assert.ok(p.wall(10,0,0)>0&&p.wall(17,0,0)<0);
  assert.ok(p.wall(-10,-2,0)<0);
  assert.ok(p.region(0,65,0)&&!p.fill(0,65,0));
  assert.equal(w.ports.filter(q=>q.id.startsWith('jet')).length,7);
  assert.ok(w.wall(97,70,0)<0);
  assert.ok(h.wall(0,40,0)>0&&h.wall(0,81,0)<0);
});
check(sculptures);
test('조형물의 홈과 외부 장식은 통로를 침범하지 않는다',()=>{
  const {duck,dragon,bulb,dumbbell,skull}=sculptures;
  assert.ok(skull.region(14,45,6)&&!skull.region(14,45,31));
  assert.ok(duck.region(48,70,0)&&!duck.region(48,70,15));
  assert.ok(dragon.region(75,100,0)&&!dragon.region(75,100,13));
  for(let x=-54;x<=54;x++)assert.ok(dumbbell.region(x,30,0));
  for(let y=3;y<108;y++)assert.ok(bulb.region(0,y,0));
});
test('열린 입구에서 관찰 구역을 나눈 경계는 하나의 출구에만 속한다',()=>{
  for(const [model,point] of [[interiors.ring,[0,48,28]],[interiors.maze,[0,70,12]]]){
    const openings=model.ports.filter(p=>p.to==='outside'&&p.inside(...point));
    assert.equal(openings.length,1);
    assert.equal(openings[0].from,model.region(point[0],point[1]-.1,point[2]));
  }
});
