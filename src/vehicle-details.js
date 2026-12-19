// 직접 만든 창호·휠·등화·엔진 등의 세부 메시를 재질별로 묶어 그린다.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { body, cabin, fuselage, fin, wings, stabilizers, sides, tau, patch } from './simulation/flow/vehicles.js';

const finishes = {
  seal: [0x0b1420,0.56], rubber: [0x181b21,0.85], tread: [0x272932,0.82],
  glass: [0x153750,0.15,0.34], trim: [0x455769,0.36,0.5], alloy: [0xcddde2,0.26,0.48],
  steel: [0x8096aa,0.38,0.52], blue: [0x11518b,0.3,0.22], aqua: [0x00b5c5,0.28],
  red: [0xe13822,0.33], tail: [0xf1211e,0.32,0,0xb20916], white: [0xf5f9fc,0.3],
  led: [0xdeffff,0.2,0,0xb0f6ff], amber: [0xff940f,0.4,0,0xff6812], green: [0x07f19b,0.3,0,0x00bf64],
};

export function details(id) {
  const group = new T.Group();
  const batches = {};
  function add(name, geo, at, angles) {
    if (angles) geo.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...angles)));
    if (at) geo.translate(...at);
    geo.deleteAttribute('uv');
    (batches[name] ??= []).push(geo);
  }
  function line(name, radius, points, closed = false) {
    const path = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)), closed);
    add(name, new T.TubeGeometry(path, Math.max(10,points.length*2), radius, 6, closed));
  }
  const box = (name, at, size, angles) => add(name,new T.BoxGeometry(...size),at,angles);
  const oval = (name, at, size, angles) => add(name,new T.SphereGeometry(1,20,10).scale(...size),at,angles);
  const panel = (name, fn, u = 24, v = 12) => add(name, patch(u,v,fn));
  const ring = (name, at, r, width, angles) => add(name,new T.TorusGeometry(r,width,10,64),at,angles);
  function disc(name, at, r, depth, alongX = false) {
    const geo = new T.CylinderGeometry(r,r,depth,48);
    add(name, alongX ? geo.rotateZ(Math.PI/2) : geo.rotateX(Math.PI/2), at);
  }
  const path = (fn, count = 16) => Array.from({length:count+1}, (_,i) => fn(i/count));
  function pane(fn, color = 'glass', radius = 0.0016) {
    panel(color,fn);
    for (const k of [0,1]) {
      line('seal',radius,path(t => fn(k,t)));
      line('seal',radius,path(t => fn(t,k)));
    }
  }

  function wheel(x,s) {
    const at = (r,z,a=0) => [x+r*Math.cos(a),-0.085+r*Math.sin(a),s*z];
    disc('rubber',at(0,0.187),0.0844,0.083);
    ring('rubber',at(0,0.224),0.076,0.007);
    ring('tread',at(0,0.23),0.073,0.001);
    ring('tread',at(0,0.23),0.079,0.0009);
    for (let i=0; i<52; i++) {
      const a = tau*i/52;
      for (const j of sides) box('tread',at(0.084,0.187+j*0.021,a),[0.002,0.006,0.036],[0,0,a]);
    }
    disc('seal',at(0,0.229),0.066,0.003);
    disc('steel',at(0,0.231),0.051,0.002);
    for (const r of [0.034,0.043,0.048]) ring('trim',at(0,0.232),r,0.0005);
    for (let i=0; i<32; i++) disc('seal',at(0.045,0.2322,tau*i/32),0.0015,0.0007);
    oval('red',at(0.043,0.233),[0.009,0.024,0.003]);
    ring('alloy',at(0,0.234),0.064,0.0028);
    ring('trim',at(0,0.234),0.06,0.0018);
    for (let i=0; i<5; i++) {
      const a = tau*i/5;
      for (const j of sides) {
        const spoke = t => at(0.012+0.051*t,0.238-0.004*t,a+j*(0.035+0.23*t*t));
        line('trim',0.0045,path(spoke,5));
        line('alloy',0.0023,path(t => {
          const p = spoke(t);
          p[2] += s*0.0035;
          return p;
        },5));
      }
      disc('alloy',at(0.01,0.243,a),0.0018,0.002);
    }
    disc('trim',at(0,0.238),0.014,0.009);
    disc('aqua',at(0,0.243),0.005,0.001);
    line('seal',0.003,path(t => [x-0.092*Math.cos(t*Math.PI),
      -0.084+0.092*Math.sin(t*Math.PI),s*(body.section(x-0.092*Math.cos(t*Math.PI))[2]-0.002)],32));
  }

  function coupe() {
    pane((u,v) => cabin.point(-0.188+0.148*u+0.024*(2*v-1)**2,(2*v-1)*(0.98-0.21*u),0.002));
    pane((u,v) => cabin.point(0.15+0.164*u-0.014*(2*v-1)**2,(2*v-1)*(0.68+0.14*u),0.002));
    pane((u,v) => cabin.point(-0.014+0.13*u,(v-0.5)*1.23,0.0015),'glass',0.0011);
    for (const s of sides) {
      for (const x of [-0.312,0.312]) wheel(x,s);
      // 앞뒤 측창, 필러, 웨더스트립과 사이드 미러.
      pane((u,v) => cabin.point(-0.164+0.137*v+(0.267-0.135*v)*u,
        s*(1.96-0.98*v-0.08*u),0.0025));
      pane((u,v) => cabin.point(0.119+u*(0.155-0.109*v),
        s*(1.84-0.86*v-0.12*u),0.002));
      line('alloy',0.0017,path(u => cabin.point(-0.166+0.45*u,s*(1.96-0.25*u),0.003)));
      line('seal',0.005,[[-0.133,0.052,s*0.175],[-0.12,0.069,s*0.214],[-0.124,0.074,s*0.242]]);
      oval('trim',[-0.125,0.078,s*0.245],[0.023,0.013,0.033]);
      oval('glass',[-0.112,0.078,s*0.245],[0.011,0.0105,0.03]);
      line('led',0.0014,[[-0.145,0.077,s*0.237],[-0.14,0.076,s*0.262],[-0.13,0.076,s*0.276]]);
      const side = (x,a) => body.point(x,s*a,0.002);
      for (const sign of sides) {
        line('trim',0.0011,path(t => side(-0.012+sign*(0.156-0.023*t**5),0.73+1.53*t),40));
      }
      line('trim',0.0011,path(t => side(-0.145+0.266*t,2.26)));
      line('trim',0.001,path(u => side(-0.22+0.51*u,0.94-0.23*u)));
      oval('seal',side(0.089,1.23),[0.025,0.0048,0.0028]);
      oval('alloy',side(0.089,1.22),[0.02,0.0026,0.003]);
      line('seal',0.008,[[-0.227,-0.112,s*0.215],[-0.1,-0.119,s*0.214],[0.1,-0.119,s*0.217],[0.229,-0.109,s*0.222]]);
      line('aqua',0.0018,[[-0.217,-0.114,s*0.222],[0,-0.12,s*0.222],[0.221,-0.11,s*0.229]]);
      panel('seal',(u,v) => side(0.143+u*0.068+0.026*v,1.34+v*0.72-0.17*u));
      for (let i=0; i<4; i++) line('trim',0.0017,path(u => side(0.154+0.059*u+0.005*i,1.46+0.14*i-0.17*u)));
      line('trim',0.0011,path(u => body.point(-0.474+0.286*u,s*(0.29+0.24*u),0.001)));
      panel('seal',(u,v) => body.point(-0.36+0.078*u,s*(0.12+0.086*v),0.0015));
      for (let i=0; i<6; i++) line('steel',0.0013,path(t => body.point(-0.354+i*0.012,s*(0.12+0.086*t),0.003)));
      // 앞쪽 등화와 후미등을 펜더 곡면에 맞춘다.
      const lamp = (u,v) => body.point(-0.493+0.037*u+0.024*v,s*(0.49+0.72*v-0.06*u),0.003);
      pane(lamp,'seal',0.0013);
      for (const i of [0.17,0.61]) line('led',0.0025,path(t => lamp(i+0.12*t,0.05+t*0.86)));
      for (let i=0; i<3; i++) oval('led',lamp(0.4,0.21+i*0.2),[0.0045,0.003,0.005]);
      line('amber',0.002,path(t => lamp(t,0.98)));
      oval('seal',[-0.485,-0.072,s*0.147],[0.015,0.032,0.036]);
      for (let i=0; i<4; i++) box('trim',[-0.499,-0.09+0.012*i,s*0.147],[0.005,0.003,0.046]);
      box('seal',[0.498,0.009,s*0.112],[0.008,0.038,0.156]);
      for (let i=0; i<3; i++) box('tail',[0.503,0.02-i*0.01,s*0.111],[0.004,0.005,0.149-i*0.012]);
      for (const z of [0.127,0.172]) {
        disc('alloy',[0.49,-0.088,s*z],0.019,0.034,true);
        disc('seal',[0.508,-0.088,s*z],0.015,0.002,true);
      }
      box('trim',[0.435,0.074,s*0.131],[0.02,0.042,0.007],[0,0,-0.41]);
      box('seal',[0.448,0.094,s*0.208],[0.07,0.027,0.005]);
    }
    panel('trim',(u,v) => [-0.451-0.055*Math.sin(u*Math.PI)+0.015*v,-0.117+0.034*v,(2*u-1)*(0.202-0.022*v)]);
    box('seal',[0.498,-0.053,0],[0.007,0.034,0.107]);
    box('alloy',[0.502,-0.053,0],[0.002,0.027,0.098]);
    for (let i=-3; i<=3; i++) box('trim',[0.504,-0.053,i*0.012],[0.002,0.015,0.006]);
    box('seal',[0.49,-0.097,0],[0.017,0.028,0.214]);
    box('tail',[0.5,-0.094,0],[0.005,0.009,0.052]);
    box('trim',[0,-0.119,0],[0.836,0.012,0.308]);
    box('seal',[-0.495,-0.069,0],[0.02,0.067,0.216]);
    for (let i=-10; i<=10; i++) box('trim',[-0.507,-0.069,i*0.0097],[0.004,0.059,0.002]);
    for (let j=-2; j<=2; j++) box('steel',[-0.508,-0.069+j*0.012,0],[0.003,0.0014,0.209]);
    box('aqua',[-0.51,-0.066,0],[0.005,0.018,0.018],[0.785,0,0]);
    line('seal',0.008,[[-0.441,-0.118,-0.211],[-0.5,-0.117,-0.158],[-0.511,-0.116,0],
      [-0.5,-0.117,0.158],[-0.441,-0.118,0.211]]);
    panel('seal',(u,v) => [-0.438-v*0.071*Math.sin(u*Math.PI),-0.117,(2*u-1)*0.203]);
    for (let i=-3; i<=3; i++) box('seal',[0.459,-0.117,i*0.029],[0.083,0.022,0.004],[0,0,0.12]);
    box('trim',[0.448,0.093,0],[0.058,0.008,0.42],[0,0,0.08]);
  }

  function turbofan(s) {
    const y = -0.097, z = s*0.16;
    const at = (x,r=0,a=0) => [x,y+r*Math.cos(a),z+r*Math.sin(a)];
    // 흡입구 립, 덕트 안쪽, 비틀린 팬 블레이드와 스피너.
    disc('seal',at(-0.203),0.043,0.004,true);
    ring('alloy',at(-0.202),0.045,0.0039,[0,Math.PI/2,0]);
    ring('trim',at(-0.205),0.04,0.0013,[0,Math.PI/2,0]);
    for (let i=0; i<22; i++) {
      const a = tau*i/22;
      panel('steel',(u,v) => at(-0.206-0.002*v,0.008+u*0.031,a+0.49*u*u+0.21*v),8,3);
    }
    oval('trim',at(-0.21),[0.011,0.011,0.011]);
    line('white',0.0008,path(t => at(-0.221+0.004*t*t,0.008*t,7*t)));
    for (const x of [-0.177,-0.113]) ring('trim',at(x),0.049,0.0008,[0,Math.PI/2,0]);
    disc('steel',at(-0.064),0.036,0.029,true);
    disc('seal',at(-0.049),0.033,0.004,true);
    oval('trim',at(-0.049),[0.04,0.02,0.02]);
    oval('steel',[-0.075,-0.043,z],[0.087,0.015,0.009],[0,0,0.28]);
    for (let i=0; i<10; i++) box('seal',at(-0.084,0.042,i*tau/10),[0.008,0.001,0.004],[i*tau/10,0,0]);
  }

  function jet() {
    for (const [index,s] of sides.entries()) {
      const skin = (x,a,lift=0.0007) => fuselage.point(x,s*a,lift);
      // 나뉜 조종석 유리와 객실 창문, 비상구를 동체 단면에 밀착시킨다.
      for (let i=0; i<3; i++) {
        pane((u,v) => {
          const f = (i+0.05+u*0.9)/3;
          return skin(-0.467+0.051*f*f+0.011*v,0.055+1.18*f-v*0.2*f,0.0014);
        },'glass',0.00095);
      }
      for (const x of [-0.372,-0.021,0.251]) {
        const contour = path(t => skin(x+0.012*Math.sign(Math.cos(t*tau))*Math.abs(Math.cos(t*tau))**0.42,
          1.52+0.46*Math.sign(Math.sin(t*tau))*Math.abs(Math.sin(t*tau))**0.42),36);
        line('trim',0.00085,contour.slice(0,-1),true);
        oval('glass',skin(x,1.32),[0.003,0.004,0.0018]);
        line('red',0.001,[skin(x-0.006,1.56),skin(x+0.003,1.56)]);
        line('steel',0.0009,[skin(x-0.009,1.93),skin(x+0.009,1.93)]);
      }
      for (let i=0; i<37; i++) {
        const x = -0.342+i*0.0154;
        if (Math.abs(x+0.021)<0.02) continue;
        oval('steel',skin(x,1.34),[0.0049,0.0068,0.0018],[s*0.23,0,0]);
        oval('glass',skin(x,1.34,0.002),[0.0039,0.0058,0.0013],[s*0.23,0,0]);
      }
      for (const [color,angle,width] of [['blue',1.6,0.21],['aqua',1.86,0.068]]) {
        panel(color,(u,v) => skin(-0.49+u*0.958,angle+width*v-1.18*u**9,0.00055),110,5);
      }
      for (const x of [-0.394,-0.16,0.14,0.279,0.341]) {
        line('steel',0.00036,path(t => skin(x,Math.PI*t),32));
      }
      const wing = wings[index], tail = stabilizers[index];
      for (const foil of [wing,tail]) {
        const upper = (u,v) => foil.point(u,v,1,0.0009);
        panel('steel',(u,v) => upper(u,0.001+0.043*v),64,5);
        for (const chord of [0.13,0.63,0.78]) line('trim',0.00065,path(t => upper(t,chord),64));
        for (const station of [0.21,0.37,0.54,0.68,0.81,0.94]) {
          line('trim',0.00065,path(t => upper(station,0.63+0.37*t)));
        }
        panel('blue',(u,v) => upper(0.931+u*0.069,v),16,24);
        panel('aqua',(u,v) => upper(0.967+u*0.013,v),6,24);
        panel('steel',(u,v) => foil.point(1,u,2*v-1),24,2);
      }
      for (const station of [0.25,0.41,0.59,0.72]) {
        oval('steel',wing.point(station,0.88,-1,0.003),[0.045,0.006,0.005]);
      }
      oval(s>0 ? 'red' : 'green',wing.point(1,0.08),[0.006,0.003,0.004]);
      oval('led',wing.point(0.22,0.002),[0.004,0.005,0.01]);
      panel('blue',(u,v) => fin.point(u,v,s,0.0007),32,32);
      for (let j=0; j<3; j++) {
        panel(j===1?'white':'aqua',(u,v) => fin.point(0.3+0.18*j+0.26*u+0.087*v,0.12+0.7*u,s,0.0014));
      }
      line('trim',0.0008,path(t => fin.point(t,0.755,s,0.0012)));
      turbofan(s);
    }
    panel('blue',(u,v) => fin.point(1,u,2*v-1));
    for (const x of [-0.215,0.15,0.21]) box('steel',[x,0.068,0],[0.012,0.017,0.002],[0,0,-0.48]);
    oval('tail',[0,0.062,0],[0.005,0.003,0.004]);
    oval('led',[0.498,0.034,0],[0.004,0.004,0.004]);
    oval('steel',[-0.032,-0.055,0],[0.202,0.021,0.063]);
  }

  if (id === 'car') coupe();
  if (id === 'plane') jet();
  for (const [name, parts] of Object.entries(batches)) {
    const [color,roughness,metalness=0.1,emissive=0] = finishes[name];
    const material = new T.MeshStandardMaterial({ color, roughness, metalness, emissive, side:T.DoubleSide });
    const mesh = new T.Mesh(mergeGeometries(parts),material);
    mesh.name = name;
    group.add(mesh);
  }
  return group;
}
