// 실험대, 용기와 수도꼭지를 구성하고 화면 좌표를 잡은 물체의 이동 평면에 투영한다.
import * as T from 'three';
import { attachFlyCamera } from '../../fly-camera.js';
import { radius, lip } from './vessels.js';
import {impactHistory} from './optics.js';

import {rotation,extent} from './pose.js';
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

export function shell(b) {
  if(b.shape){
    const spec=model(b.type),body=new T.Group();
    const {position,index}=extract(spec),g=new T.BufferGeometry();
    g.setAttribute('position',new T.BufferAttribute(position,3));
    g.setIndex(new T.BufferAttribute(index,1));
    g.computeVertexNormals();
    mesh(body,g,{color:spec.color??0x86d8ee,side:T.DoubleSide,roughness:.2});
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
    {color:0xb2e7ff,roughness:.12,side:T.DoubleSide});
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
    const glass={color:0xbfe5f5};
    mesh(body,new T.CylinderGeometry(.005,.004,.052,36),glass,0,-.026);
    mesh(body,new T.CylinderGeometry(.029,.031,.004,48),glass,0,-.053);
  }
  if (!opaque) for(let y=.01;y<b.H-.004;y+=.01){
    const long=Math.round(y*100)%2===0;
    mesh(body,new T.BoxGeometry(long?.012:.006,.0007,.0006),{color:0xf5ffff},0,y,radius(b,y,Math.PI/2)+.002);
  }
  return body;
}

// 시선에 비스듬한 부분만 밝히므로 삼각형 모서리나 선택용 메시를 추가하지 않는다.
function glassShader(shader){
  shader.uniforms.outline=this.userData.outline;
  shader.uniforms.wet=this.userData.wet;
  shader.vertexShader='varying vec3 cupPoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',
    '#include <begin_vertex>\n cupPoint = position;');
  shader.fragmentShader='uniform float outline; uniform vec4 wet[8]; varying vec3 cupPoint;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
    float film = 0.;
    for (int i=0; i<8; ++i) {
      if(wet[i].w<=0.) break;
      vec3 delta = (cupPoint-wet[i].xyz) * vec3(180.,100.,180.);
      film += wet[i].w*exp(-dot(delta,delta));
    }
    outgoingLight = mix(outgoingLight, vec3(.32,.8,1.), min(.55,film));
    float rim = outline * pow(max(0., 1. - abs(dot(normal, normalize(vViewPosition)))), 3.);
    outgoingLight = mix(outgoingLight, vec3(.58,.94,1.), rim);
    diffuseColor.a = mix(diffuseColor.a, 1., rim);
    #include <opaque_fragment>
  `);
}

export function appearance(group,shellMode,transparency,outline,clip){
  const glass=shellMode==='glass',t=glass?transparency/100:0;
  for(const o of group.children){
    const m=o.material,cut=shellMode==='cut';
    if(!m.userData.outline){
      m.userData.wet={value:Array.from({length:8},()=>new T.Vector4(0,0,0,0))};
      m.userData.outline={value:0};
      m.userData.original=m.color.clone();
      m.onBeforeCompile=glassShader;
      // 받침대와 높이가 같은 바닥면의 깊이 간섭만 줄인다.
      m.polygonOffset=true;m.polygonOffsetUnits=-2;
    }
    if(m.transparent!==(t>0)||!!m.clippingPlanes!==cut||m.side!==T.DoubleSide)m.needsUpdate=true;
    if(glass)m.color.setHex(0xb8e5f5);
    else m.color.copy(m.userData.original);
    m.userData.outline.value=glass&&outline?1:0;
    m.side=T.DoubleSide;
    m.transparent=t>0;
    m.depthWrite=!m.transparent;
    // 앞뒷면과 내벽이 겹쳐도 유리의 농도가 지나치게 진해지지 않게 한다.
    m.opacity=1-Math.cbrt(t);
    m.clippingPlanes=cut?[clip]:null;
    if(t>0&&t<1)o.layers.enable(1);
    else o.layers.disable(1);
  }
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
  const guide=new T.Group();
  lab.add(guide);
  const cups=[], halos=[],axes=new T.Group();
  let impacts;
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
  let shellMode='glass',transparency=85,outline=true;
  function style(group){appearance(group,shellMode,transparency,outline,clip);}
  const clip=new T.Plane(new T.Vector3(0,0,-1),0);
  const filmLayer=new T.Group();lab.add(filmLayer);
  let lastFilm;
  function drawFilm(film){
    if(film===lastFilm)return;
    lastFilm=film;
    filmLayer.children[0]?.dispose();release(filmLayer);
    if(!film)return;
    const {depth,nx,dx}=film,transform=new T.Matrix4();
    const tiles=new T.InstancedMesh(new T.BoxGeometry(dx,1,dx),
      new T.MeshStandardMaterial({color:0x59c8fa,transparent:true,opacity:.65,roughness:.18}),depth.length);
    tiles.count=0;
    for(let k=0;k<depth.length;k++)if(depth[k]>0){
      transform.makeScale(1,depth[k],1);
      transform.setPosition((k%nx+.5)*dx-.28,depth[k]*.5+.00021,(Math.floor(k/nx)+.5)*dx-.18);
      tiles.setMatrixAt(tiles.count++,transform);
    }
    tiles.instanceMatrix.needsUpdate=true;
    filmLayer.add(tiles);
  }
  function render(cause,requestedAt){
    drawFilm(mode==='surface'?sample?.film:null);
    if(!active) return;
    axes.visible=!!sample&&!sample.multi&&actions.rotate()&&!!sample.cups[selected];
    if(axes.visible){
      const c=sample.cups[selected];
      axes.position.set(c.x,c.y,c.z);
      axes.scale.setScalar(Math.max(1,c.R/.055));
    }
    if(surface && sample&&!sample.resident) surface.draw(scene,camera,sample,mode,scale);
    else renderer.render(scene,camera);
    scene.userData.selected=selected;
    actions.camera?.(camera,scale,mode,scene);
    if(cause==='camera')actions.frame?.(requestedAt,performance.now());
  }
  // 직접 이동·회전한 시점은 건드리지 않는다. 기본 시점에서만 들어 올린 컵을 따라 물러난다.
  const autoPosition=new T.Vector3(),autoRotation=new T.Quaternion();
  function frameCups(){
    const top=sample?.active==null?0:Math.max(...sample.cups.map(c=>c.y+extent(c)[4]));
    const rise=Math.max(0,top*scale-4.5);
    camera.position.set(.7,5.6+.65*rise,10+1.85*rise);
    camera.lookAt(0,2.05+.56*rise,0);
    autoPosition.copy(camera.position);
    autoRotation.copy(camera.quaternion);
  }
  function reset(){
    if(inTank){
      camera.position.set(1.4,sample.multi.box.H*18,Math.max(4,sample.multi.box.H*47,3/camera.aspect));
      camera.lookAt(0,sample.multi.box.H*13,0);
      render();return;
    }
    frameCups();
    render();
  }
  let fresh=true;
  function resize(){
    actions.resize?.();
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
    if(sample!==s)surface?.setMesh();
    const follow=sample?.active!=null||s.active!=null;
    sample=s;
    if(follow&&!s.multi&&camera.position.equals(autoPosition)&&camera.quaternion.equals(autoRotation))frameCups();
    tap.visible=!s.multi&&s.active==null;
    guide.visible=!!s.guide;
    if(s.guide){
      const {x,y,z,neck,top,height,stem}=s.guide;
      guide.position.set(x,y,z);
      const key=[neck,top,height,stem].join('/');
      if(guide.userData.key!==key){
        release(guide);
        guide.userData.key=key;
        const profile=[[neck,0],[neck,stem],[top,height]].map(p=>new T.Vector2(...p));
        mesh(guide,new T.LatheGeometry(profile,80),{color:0xffda8c,transparent:true,opacity:.18,
          side:T.DoubleSide,depthWrite:false});
        mesh(guide,new T.TorusGeometry(top,.0008,8,80),{color:0xffca6a},0,height).rotation.x=Math.PI/2;
      }
    }
    box.visible=!!s.multi;
    if(s.multi){
      const {R,H}=s.multi.box;
      box.scale.set(2*R,H,2*R);box.position.y=H/2;
    }
    for(const [i,c] of cups.entries()){
      c.visible=i<s.cups.length;halos[i].visible=false;
    }
    tap.position.set(s.nozzle,s.height,s.nozzleZ??0);
    valve.material.emissive.setHex(s.pour?0x00ffd0:0x001511);
    const effects=scene.userData.rounds===4&&mode==='surface'&&s.layout===2&&!s.multi&&!s.resident;
    if(!effects)impacts=null;
    const events=scene.userData.impacts=effects?(impacts??=impactHistory()).approve(s):[];
    for(const [i,c] of s.cups.entries()){
      const shape=c.shape?c.type:c.type+c.profile.at(-1)[1];
      if(cups[i]?.userData.type!==shape){
        if(cups[i]){lab.remove(cups[i]);release(cups[i]);}
        const g=shell(c);style(g);
        g.userData.type=shape;
        lab.add(g);cups[i]=g;
        if(!halos[i]){
          const m=mesh(lab,new T.RingGeometry(.053,.0545,72),{color:i?0xf2ac61:0x52ebca,side:T.DoubleSide});
          m.rotation.x=-Math.PI/2;halos.push(m);
        }
      }
      cups[i].position.set(c.x,c.y,c.z);
      const marks=events.filter(e=>e.cupId===i);
      const wet=cups[i].children[0].material.userData.wet.value;
      wet.forEach((v,j)=>marks[j]?v.set(...marks[j].point,marks[j].strength):v.set(0,0,0,0));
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
    quality(level){scene.userData.rounds=1<<level;render();},
    mesh(data){surface.setMesh(data);render();},
    setSurface(v){surface=v;},
    select(i){selected=i;if(sample)updates(sample);},
    shell(key,value,highlight){
      shellMode=key;transparency=value;outline=highlight;
      scene.userData.transmission=key==='glass'?value/100:1;
      cups.forEach(style);render();
    },
    display(key,detail){mode=key;scene.userData.mesh=detail;render();},
    show(on){active=on;if(on)resize();else{dragging=null;stop();}},
    dispose(){active=false;stop();window.removeEventListener('blur',stop);observer.disconnect();surface?.dispose();drawFilm(null);release(scene);renderer.dispose();canvas.remove();},
  };
}
