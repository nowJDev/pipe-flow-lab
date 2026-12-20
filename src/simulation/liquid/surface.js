// 깊이와 누적 두께를 분리해 수면을 합성하고 입자 진단 모드로 전환한다.
import * as T from 'three';
import post from './surface.glsl?raw';
import {resolution,ellipsoid,freeJet,principalJet,jetSections,waveHeight} from './optics.js';
import {local} from './vessels.js';

const vs=`
uniform float radius, factor;
attribute vec3 dye;
attribute float ripple;
attribute float sizeRatio;
varying float pointRadius;
varying float amplitude;
attribute float replaced;
uniform int pass;
attribute vec4 shape;
varying vec4 axis;
varying float z;
varying vec3 tint;
void main(){
  vec4 p=modelViewMatrix*vec4(position,1.);
  z=-p.z;tint=dye;amplitude=ripple;
  gl_Position=(pass==2&&replaced>.5)?vec4(2.,2.,1.,1.):projectionMatrix*p;
  axis=vec4(mat3(viewMatrix)*shape.xyz,shape.w);
  pointRadius=radius*sizeRatio;
  gl_PointSize=pointRadius*abs(axis.w)*factor/max(z,.001);
}`;
const fs=`
varying float pointRadius;
varying vec4 axis;
varying float amplitude;
uniform float nearClip,farClip,radius,transmission,sceneScale;
uniform vec2 projectionScale;
uniform sampler2D glassDepth;
uniform int pass;
uniform sampler2D depthMap;
uniform vec2 pixel;
varying float z;
varying vec3 tint;
void main(){
  vec2 p=gl_PointCoord*2.-1.;
  float a=abs(axis.w);
  vec2 uv=vec2(p.x,-p.y)*a;
  float k=1./(a*a)-a,t=dot(axis.xy,uv);
  float A=a+k*axis.z*axis.z,B=k*t*axis.z,C=a*dot(uv,uv)+k*t*t-1.;
  float q=B*B-A*C;
  if(q<0.&&pass!=3)discard;
  float span=pointRadius*sqrt(max(q,0.))/A;
  float center=z+pointRadius*B/A;
  float f=max(nearClip,center-span);
  gl_FragDepth=(farClip-nearClip*farClip/f)/(farClip-nearClip);
  if(pass==2){
    // 알파 0은 수면과 섞지 않는 방울이다. RG에 구면의 법선 성분을 둔다.
    gl_FragColor=axis.w<0.?vec4(uv*.5+.5,0.,0.):vec4(tint.rgb,.5+.5*amplitude);
    return;
  }
  if(pass==1){
    float wall=nearClip*farClip/(farClip-texture2D(depthMap,gl_FragCoord.xy*pixel).x*(farClip-nearClip));
    float ray=length(vec3((gl_FragCoord.xy*pixel*2.-1.)*projectionScale,1.));
    gl_FragColor=vec4(max(0.,min(wall,center+span)-f)*.40*ray/sceneScale,0.,0.,1.);
  }else{
    gl_FragColor=vec4(tint*(.58+.38*sqrt(max(q,0.))-.2*p.y),1.);
    if(transmission<1.&&gl_FragDepth>texture2D(glassDepth,gl_FragCoord.xy*pixel).r)gl_FragColor.a=transmission;
    #include <colorspace_fragment>
  }
}`;
export function createSurface(renderer,fail){
  const halfFloat=renderer.extensions.has('EXT_color_buffer_float')||renderer.extensions.has('EXT_color_buffer_half_float');
  const target=()=>new T.WebGLRenderTarget(1,1,{depthTexture:new T.DepthTexture(1,1)});
  const bg=target(),front=target(),volume=new T.WebGLRenderTarget(1,1,{depthBuffer:false,type:T.HalfFloatType});
  front.texture.minFilter=front.texture.magFilter=T.NearestFilter;
  const meshDepth=new T.MeshBasicMaterial({side:T.DoubleSide,color:0xffffff});
  const buffers=[0,1].map(()=>new T.WebGLRenderTarget(1,1,{depthBuffer:false,type:T.HalfFloatType,
    minFilter:T.NearestFilter,magFilter:T.NearestFilter}));
  const glass=target(),wall=new T.MeshDepthMaterial({side:T.DoubleSide,colorWrite:false});
  const uniforms={};
  for(const [k,v] of Object.entries({stage:0,filtered:null,sceneScale:1,projectionScale:new T.Vector2(),glassDepth:glass.depthTexture,transmission:1,backdrop:bg.texture,depthMap:bg.depthTexture,front:front.depthTexture,regions:front.texture,
    volume:volume.texture,pixel:new T.Vector2(),nearClip:.025,farClip:90,radius:1,factor:1,pass:0}))uniforms[k]={value:v};
  const geo=new T.BufferGeometry(),particles=new T.Scene(),quad=new T.Scene();
  const mat=new T.ShaderMaterial({uniforms,vertexShader:vs,fragmentShader:fs});
  const dots=new T.Points(geo,mat);dots.frustumCulled=false;particles.add(dots);
  const plane=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({uniforms,
    vertexShader:'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:post,depthTest:false,depthWrite:false}));
  plane.frustumCulled=false;quad.add(plane);
  const color=new T.Color();
  let model,skip;
  function setMesh(data){
    if(model){particles.remove(model);model.geometry.dispose();}
    model=null;skip=null;
    if(!data?.triangles)return;
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.BufferAttribute(data.positions,3));
    g.setAttribute('normal',new T.BufferAttribute(data.normals,3));
    model=new T.Mesh(g,meshDepth);particles.add(model);
    skip=new Set(data.indices);
  }
  function update(s,mode,principal,events=[]){
    if(!geo.attributes.position||geo.attributes.position.count<s.n){
      geo.dispose();
      for(const k of ['position','dye'])geo.setAttribute(k,new T.BufferAttribute(new Float32Array(3*Math.floor(s.buffer.byteLength/(s.strideBytes||24))),3));
      geo.setAttribute('replaced',new T.BufferAttribute(new Float32Array(geo.attributes.position.count),1));
      geo.setAttribute('sizeRatio',new T.BufferAttribute(new Float32Array(geo.attributes.position.count),1));
      geo.setAttribute('ripple',new T.BufferAttribute(new Float32Array(geo.attributes.position.count),1));
      geo.setAttribute('shape',new T.BufferAttribute(new Float32Array(4*geo.attributes.position.count),4));
    }
    const ids=new Uint32Array(s.buffer),raw=new Float32Array(s.buffer),grid=mode==='grid',cells=new Map(),d=2*s.d;
    const {position,dye,shape}=geo.attributes;
    const ripple=geo.attributes.ripple;
    ripple.array.fill(0,0,s.n);
    ripple.needsUpdate=true;
    const [tap,,lip]=freeJet(s);
    const sections=mode==='surface'?jetSections(s):null;
    const film=s.film&&mode==='surface'?new Set(s.film.slots):null;
    let count=0;
    for(let i=0;i<s.n;i++){
      if(film?.has(i))continue;
      geo.attributes.replaced.setX(count,skip?.has(i)?1:0);
      const k=i*(s.layout===3?16:s.layout===2?12:6),x=raw[k],y=raw[k+1],z=raw[k+2];
      if(s.multi&&mode==='surface'){
        if((s.model==='neck'||s.model==='pockets')&&raw[k+5]&&z>0)continue;
        if(s.model!=='neck'&&s.model!=='pockets'&&z>0&&(!s.gas||!raw[k+5]))continue;
      }
      if(grid){
        if(Math.abs(z)>s.d)continue;
        const a=Math.floor(x/d),b=Math.floor(y/d),key=a*4096+b;
        const c=cells.get(key)||{a,b,n:0};c.n++;cells.set(key,c);continue;
      }
      geo.attributes.sizeRatio.setX(count,s.layout===3?raw[k+12]/s.d:1);
      let contraction=1;
      if(s.layout===2&&mode==='surface'&&!s.multi){
        const type=ids[k+10]&3;
        let e=ellipsoid(type===1?[raw[k+6],raw[k+7],raw[k+8]]:[0,0,0],s.d);
        const section=sections.get(k);
        if(section){
          contraction=section.contraction;
          e=principal?principalJet(section.offsets,s.d):ellipsoid([0,0,0],s.d);
        }else if(type===1&&y>lip)e=ellipsoid([0,0,0],s.d);
        if(type===3){
          e.stretch=-1;
          geo.attributes.sizeRatio.setX(count,Math.cbrt(3/(4*Math.PI))/.84);
        }
        if(events.length&&type===2)for(const [cupId,c] of s.cups.entries()){
          if(c.a||c.rx||c.ry||!['glass','tall'].includes(c.type))continue;
          const p=local(c,x,y,z);
          if(p[1]>=0&&p[1]<=c.H&&Math.hypot(p[0],p[2])<=c.R)
            ripple.setX(count,waveHeight(events,cupId,ids[k+10]>>>2,p));
        }
        shape.setXYZW(count,...e.axis,e.stretch);
      }else shape.setXYZW(count,0,1,0,1);
      position.setXYZ(count,contraction===1?x:tap+(x-tap)*contraction,y,z+((s.nozzleZ??0)-z)*(1-contraction));
      if(mode==='speed')color.setHSL(.6*(1-Math.min(1,raw[k+3]/2)),.89,.56);
      else if(mode==='density')color.setHSL(.33-Math.max(-.33,Math.min(.33,(raw[k+4]-1)*3.3)),.86,.55);
      else color.setHex(raw[k+5]?(s.gas?0xf5ffff:0xffb430):0x31bdfa);
      if(mode==='surface'&&!s.multi){
        const stream=ids[k+11];
        dye.setXYZ(count++,(ids[k+10]>>>2)/255,(stream&255)/255,((stream>>>8)&255)/255);
      }else dye.setXYZ(count++,color.r,color.g,color.b);
    }
    for(const {a,b,n} of cells.values()){
      geo.attributes.sizeRatio.setX(count,1);
      shape.setXYZW(count,0,1,0,1);
      position.setXYZ(count,(a+.5)*d,(b+.5)*d,0);
      color.setHSL(.62*(1-Math.min(1,n/10)),.9,.5);
      dye.setXYZ(count++,color.r,color.g,color.b);
    }
    geo.setDrawRange(0,count);
    geo.attributes.sizeRatio.needsUpdate=geo.attributes.replaced.needsUpdate=true;
    shape.needsUpdate=position.needsUpdate=dye.needsUpdate=true;
  }
  function draw(scene,camera,s,mode,scale){
    if(!s.n)return renderer.render(scene,camera);
    const {width:w,height:h}=renderer.domElement;
    const water=mode==='surface'&&!s.multi;
    if(water&&!halfFloat){fail('부동소수점 렌더 타깃 미지원 · 입자 표시');return;}
    const [W,H]=scene.userData.rounds===4?[w,h]:resolution(w,h);
    update(s,mode,scene.userData.rounds===4,scene.userData.impacts);
    dots.scale.setScalar(scale);
    if(model){model.visible=water;model.scale.setScalar(scale);}
    uniforms.radius.value=scale*s.d*(water?.84:mode==='grid'?.94:.485);
    uniforms.sceneScale.value=scale;
    uniforms.projectionScale.value.set(1/camera.projectionMatrix.elements[0],1/camera.projectionMatrix.elements[5]);
    uniforms.factor.value=(water?H:h)*camera.projectionMatrix.elements[5];
    mat.transparent=false;mat.depthTest=mat.depthWrite=true;mat.blending=T.NoBlending;
    uniforms.pass.value=mode==='grid'?3:0;
    const {transmission}=scene.userData;
    const attenuate=transmission>0&&transmission<1;
    uniforms.transmission.value=attenuate?transmission:1;
    try{
      if(attenuate){
        // 유리 전용 레이어의 가장 가까운 면만 따로 기록한다.
        const layers=camera.layers.mask;
        glass.setSize(w,h);
        renderer.setRenderTarget(glass);
        camera.layers.set(1);scene.overrideMaterial=wall;
        try{renderer.render(scene,camera);}
        finally{camera.layers.mask=layers;scene.overrideMaterial=null;renderer.setRenderTarget(null);}
      }
      if(!water){
        renderer.render(scene,camera);
        renderer.autoClear=false;
        if(attenuate){
          // 같은 픽셀에 입자 여러 개가 겹쳐도 벽의 투과율은 한 번만 적용한다.
          uniforms.pixel.value.set(1/w,1/h);
          mat.colorWrite=false;
          try{renderer.render(particles,camera);}finally{mat.colorWrite=true;}
          mat.transparent=true;mat.blending=T.NormalBlending;
        }
        renderer.render(particles,camera);return;
      }
      bg.setSize(w,h);front.setSize(W,H);volume.setSize(W,H);
      uniforms.pixel.value.set(1/W,1/H);
      renderer.setRenderTarget(bg);renderer.render(scene,camera);
      uniforms.pass.value=2;
      renderer.setRenderTarget(front);renderer.render(particles,camera);
      mat.transparent=true;mat.depthTest=mat.depthWrite=false;mat.blending=T.AdditiveBlending;
      if(model)model.visible=false;
      uniforms.pass.value=1;
      renderer.setRenderTarget(volume);renderer.render(particles,camera);
      for(let i=0;i<2*(scene.userData.rounds||2);i++){
        const target=buffers[i%2];
        target.setSize(W,H);
        uniforms.stage.value=i;
        uniforms.filtered.value=i?buffers[1-i%2].texture:volume.texture;
        renderer.setRenderTarget(target);renderer.render(quad,camera);
      }
      uniforms.filtered.value=buffers[1].texture;uniforms.stage.value=-1;
      renderer.setRenderTarget(null);renderer.render(quad,camera);
    }catch(e){
      if(!water)throw e;
      renderer.setRenderTarget(null);renderer.render(scene,camera);fail(e.message);
    }finally{renderer.autoClear=true;}
  }
  return {draw,setMesh,dispose(){
    setMesh();
    for(const obj of [...buffers,meshDepth,geo,mat,bg,front,volume,glass,wall,plane.geometry,plane.material])obj.dispose();
  }};
}
