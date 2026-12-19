// 실험대, 용기와 수도꼭지를 구성하고 화면 좌표를 잡은 물체의 이동 평면에 투영한다.
import * as T from 'three';
import { attachFlyCamera } from '../../fly-camera.js';
import { radius, lip } from './vessels.js';

import {rotation} from './pose.js';
import {extract,model} from './geometry/compile.js';
const scale=26;
const metal={color:0x98acbb,roughness:.24,metalness:.44};
function mesh(parent,geometry,options,x=0,y=0,z=0) {
  const material=new T.MeshStandardMaterial(options);
  const object=new T.Mesh(geometry,material);
  object.position.set(x,y,z);
  parent.add(object);
  return object;
}
function release(group) {
  group.traverse(child=>{child.geometry?.dispose(); child.material?.map?.dispose(); child.material?.dispose();});
  group.clear();
}

function shell(b) {
  if(b.shape){
    const spec=model(b.type),body=new T.Group();
    const {position,index}=extract(spec),g=new T.BufferGeometry();
    g.setAttribute('position',new T.BufferAttribute(position,3));
    g.setIndex(new T.BufferAttribute(index,1));
    g.computeVertexNormals();
    mesh(body,g,{color:spec.color??0x86d8ee,side:T.DoubleSide,roughness:.2,transparent:true,opacity:.34,depthWrite:false});
    return body;
  }
  const vertices=[],index=[],n=96;
  const opaque=['mug','paper'].includes(b.type);
  const ring=(y,offset,center=false)=>{
    const k=vertices.length/3;
    for(let j=0;j<n;j++){
      const t=j*2*Math.PI/n;
      const h=y>=b.H?lip(b,t):y;
      const r=center?0:radius(b,Math.max(0,h),t)+offset;
      vertices.push(r*Math.cos(t),h,r*Math.sin(t));
      if(k){
        const a=k+j,d=k+(j+1)%n;
        index.push(a-n,a,d,d,d-n,a-n);
      }
    }
  };
  ring(-.0037,0,true);
  ring(-.0037,.002);
  const heights=b.type==='beaker'?[0,.07,.085]:b.profile.map(row=>row[0]);
  for (const y of heights) ring(y,.002);
  for (const y of heights.reverse()) ring(y,0);
  ring(0,0,true);
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  g.setIndex(index);
  g.computeVertexNormals();
  const body=new T.Group();
  mesh(body,g,opaque?{color:b.type==='mug'?0xf6ac67:0xffefd7,side:T.DoubleSide}:
    {color:0xb2e7ff,transparent:true,opacity:.18,depthWrite:false,roughness:.12,side:T.DoubleSide});
  const rim=[];
  for(let i=0;i<n;i++){
    const t=i*2*Math.PI/n,y=lip(b,t),r=radius(b,y,t)+.001;
    rim.push(new T.Vector3(r*Math.cos(t),y,r*Math.sin(t)));
  }
  mesh(body,new T.TubeGeometry(new T.CatmullRomCurve3(rim,true),120,.0012,8,true),
    {color:opaque?0xffedd4:0xc4f6ff,roughness:.2});
  if (b.type==='mug') {
    const points=[[-.035,.066],[-.061,.066],[-.069,.045],[-.06,.021],[-.035,.016]].map(([x,y])=>new T.Vector3(x,y,0));
    mesh(body,new T.TubeGeometry(new T.CatmullRomCurve3(points),48,.005,14),{color:0xf6ac67});
  }
  if(b.type==='wine'){
    const glass={color:0xbfe5f5,transparent:true,opacity:.56};
    mesh(body,new T.CylinderGeometry(.005,.004,.052,36),glass,0,-.026);
    mesh(body,new T.CylinderGeometry(.029,.031,.004,48),glass,0,-.053);
  }
  if (!opaque) for(let y=.01;y<b.H-.004;y+=.01){
    const long=Math.round(y*100)%2===0;
    mesh(body,new T.BoxGeometry(long?.012:.006,.0007,.0006),{color:0xf5ffff},0,y,radius(b,y,Math.PI/2)+.002);
  }
  return body;
}

export function createView(host,actions){
  const renderer=new T.WebGLRenderer({antialias:true});
  renderer.localClippingEnabled=true;
  const canvas=renderer.domElement;
  canvas.tabIndex=0;
  canvas.setAttribute('aria-label','액체 3D 장면 · 좌클릭으로 용기 선택 · 우클릭으로 회전');
  host.prepend(canvas);
  const camera=new T.PerspectiveCamera(37,1,.025,90), scene=new T.Scene();
  scene.background=new T.Color(0x102632);
  scene.fog=new T.Fog(0x102632,18,33);
  const lab=new T.Group();
  lab.scale.setScalar(scale);
  scene.add(lab,new T.HemisphereLight(0xe3fbff,0x8097ab,1.9));
  for(const [x,y,z,intensity] of [[-3,5,2,2],[4,3,-4,2.7]]){
    const key=new T.DirectionalLight(0xeafaff,intensity);
    key.position.set(x,y,z); scene.add(key);
  }
  mesh(lab,new T.BoxGeometry(.56,.014,.36),{color:0x274755},0,-.007);
  const grid=new T.GridHelper(.55,22,0x538392,0x375d69);
  grid.scale.z=.64;grid.position.y=.0002;lab.add(grid);
  for(const sign of [-1,1]){
    mesh(lab,new T.BoxGeometry(.565,.012,.004),metal,0,0,.18*sign);
    mesh(lab,new T.BoxGeometry(.004,.012,.36),metal,.28*sign,0,0);
  }
  const tap=new T.Group(); lab.add(tap);
  const arc=new T.CatmullRomCurve3([[0,.013,-.16],[0,.013,-.06],[0,.012,-.012],[0,0,0]].map(v=>new T.Vector3(...v)));
  mesh(tap,new T.TubeGeometry(arc,48,.009,32),metal);
  mesh(tap,new T.CylinderGeometry(.011,.011,.012,48),metal,0,.002);
  const valve=mesh(tap,new T.CylinderGeometry(.0112,.0112,.002,40),{color:0x3aedc9},0,-.001);
  const cups=[], halos=[],axes=new T.Group();
  lab.add(axes);
  for(const [i,key] of ['rx','ry','a'].entries()){
    const color=[0xff7a62,0x74dfae,0x77bcff][i];
    const ring=mesh(axes,new T.TorusGeometry(.062,.0014,8,84),{color,emissive:color,emissiveIntensity:.45,transparent:true,opacity:.92});
    if(!i)ring.rotation.y=Math.PI/2;
    if(i===1)ring.rotation.x=Math.PI/2;
    ring.userData.axis=key;
  }
  axes.visible=false;
  const box=mesh(lab,new T.BoxGeometry(1,1,1),{transparent:true,color:0x8dedff,opacity:.12,depthWrite:false,side:T.DoubleSide});
  box.visible=false;
  let inTank=false;
  const ray=new T.Raycaster(), plane=new T.Plane();
  let dragging,selected=0,active=false,sample,mode='particles',surface;
  let shellMode='glass';
  const clip=new T.Plane(new T.Vector3(0,0,-1),0);
  function appearance(group){
    group.traverse(o=>{
      if(!o.isMesh)return;
      const m=o.material;
      m.userData.initial??={transparent:m.transparent,opacity:m.opacity,depthWrite:m.depthWrite,side:m.side};
      Object.assign(m,m.userData.initial);
      if(shellMode!=='glass')Object.assign(m,{transparent:false,opacity:1,depthWrite:true,side:T.DoubleSide});
      m.clippingPlanes=shellMode==='cut'?[clip]:null;
      m.needsUpdate=true;
    });
  }
  function render(){
    if(!active) return;
    axes.visible=!!sample&&!sample.multi&&actions.rotate()&&!!sample.cups[selected];
    if(axes.visible){
      const c=sample.cups[selected];
      axes.position.set(c.x,c.y,c.z);
      axes.scale.setScalar(Math.max(1,c.R/.055));
    }
    if(surface && sample&&!sample.resident) surface.draw(scene,camera,sample,mode,scale);
    else renderer.render(scene,camera);
    actions.camera?.(camera,scale,mode,scene);
  }
  function reset(){
    if(inTank){
      camera.position.set(1.4,sample.multi.box.H*18,Math.max(4,sample.multi.box.H*47,3/camera.aspect));
      camera.lookAt(0,sample.multi.box.H*13,0);
      render();return;
    }
    camera.position.set(.7,5.6,10);
    camera.lookAt(0,2.05,0);
    render();
  }
  let fresh=true;
  function resize(){
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h)return;
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));
    renderer.setSize(w,h,false);
    camera.aspect=w/h;
    // 좁아진 화면에서도 기존 카메라의 위치와 방향은 유지한다.
    camera.zoom=Math.min(1,camera.aspect/1.49);
    camera.updateProjectionMatrix();
    if(fresh){fresh=false;reset();}
    else render();
  }
  const observer=new ResizeObserver(resize);
  observer.observe(host);
  const stop=attachFlyCamera(camera,canvas,render);
  function updates(s){
    sample=s;
    tap.visible=!s.multi&&s.active==null;
    box.visible=!!s.multi;
    if(s.multi){
      const {R,H}=s.multi.box;
      box.scale.set(2*R,H,2*R);box.position.y=H/2;
    }
    for(const [i,c] of cups.entries()){
      c.visible=i<s.cups.length;halos[i].visible=false;
    }
    tap.position.set(s.nozzle,s.height,0);
    valve.material.emissive.setHex(s.pour?0x00ffd0:0x001511);
    for(const [i,c] of s.cups.entries()){
      const shape=c.shape?c.type:c.type+c.profile.at(-1)[1];
      if(cups[i]?.userData.type!==shape){
        if(cups[i]){lab.remove(cups[i]);release(cups[i]);}
        const g=shell(c);appearance(g);
        g.userData.type=shape;
        lab.add(g);cups[i]=g;
        if(!halos[i]){
          const m=mesh(lab,new T.RingGeometry(.053,.0545,72),{color:i?0xf2ac61:0x52ebca,side:T.DoubleSide});
          m.rotation.x=-Math.PI/2;halos.push(m);
        }
      }
      cups[i].position.set(c.x,c.y,c.z);
      cups[i].quaternion.copy(rotation(c));
      halos[i].position.set(c.x,.00045,c.z);
      halos[i].visible=!s.multi&&i===selected;
    }
    clip.constant=(s.cups[selected]?.z||0)*scale;
    if(inTank!==!!s.multi){inTank=!!s.multi;reset();}
    else render();
  }
  function aim(e){
    const b=canvas.getBoundingClientRect();
    ray.setFromCamera({x:2*(e.clientX-b.left)/b.width-1,y:1-2*(e.clientY-b.top)/b.height},camera);
  }
  canvas.addEventListener('pointerdown',e=>{
    if(!sample||sample.multi||e.button!==0||!e.isPrimary)return;
    aim(e);
    const axis=axes.visible?ray.intersectObjects(axes.children)[0]?.object.userData.axis:null;
    if(axis){
      dragging={id:selected,c:{...sample.cups[selected]},axis,x:e.clientX,y:e.clientY};
      canvas.setPointerCapture(e.pointerId);return;
    }
    let obj=ray.intersectObjects(cups,true)[0]?.object;
    if(!obj)return;
    while(obj.parent!==lab)obj=obj.parent;
    const id=cups.indexOf(obj);
    actions.select(id);
    const c=sample.cups[id];
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new T.Vector3()),obj.getWorldPosition(new T.Vector3()));
    const start=ray.ray.intersectPlane(plane,new T.Vector3());
    if(!start)return;
    dragging={id,point:start,x:e.clientX,c:{...c},rotate:e.shiftKey||actions.rotate()};
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove',e=>{
    if(!dragging)return;
    const {c,id,point,x,rotate,axis}=dragging;
    if(axis){
      const delta=axis==='rx'?e.clientY-dragging.y:e.clientX-x;
      actions.move(id,{...c,[axis]:T.MathUtils.clamp((c[axis]||0)+delta*.012,-Math.PI,Math.PI)});
      return;
    }
    aim(e);
    const p=ray.ray.intersectPlane(plane,new T.Vector3());
    if(!p)return;
    p.sub(point).divideScalar(scale);
    actions.move(id,rotate?{...c,a:c.a+(e.clientX-x)*.012}:{...c,x:c.x+p.x,y:c.y+p.y,z:c.z+p.z});
  });
  canvas.onlostpointercapture=canvas.onpointercancel=canvas.onpointerup=()=>{dragging=null;};
  canvas.addEventListener('keydown',e=>{if(e.code==='Space'&&!e.repeat){e.preventDefault();actions.toggle();}});
  return {reset,renderer,render,updates,
    setSurface(v){surface=v;},
    select(i){selected=i;if(sample)updates(sample);},
    shell(key){shellMode=key;cups.forEach(appearance);render();},
    display(key){mode=key;render();},
    show(on){active=on;if(on)resize();else{dragging=null;stop();}},
    dispose(){active=false;stop();window.removeEventListener('blur',stop);observer.disconnect();surface?.dispose();release(scene);renderer.dispose();canvas.remove();},
  };
}
