// 깊이와 누적 두께를 분리해 수면을 합성하고 입자 진단 모드로 전환한다.
import * as T from 'three';
import post from './surface.glsl?raw';
import {resolution} from './optics.js';

const vs=`
uniform float radius, factor;
attribute vec3 dye;
varying float z;
varying vec3 tint;
void main(){
  vec4 p=modelViewMatrix*vec4(position,1.);
  z=-p.z;tint=dye;
  gl_Position=projectionMatrix*p;
  gl_PointSize=radius*factor/max(z,.001);
}`;
const fs=`
uniform float nearClip,farClip,radius,transmission;
uniform sampler2D glassDepth;
uniform int pass;
uniform sampler2D depthMap;
uniform vec2 pixel;
varying float z;
varying vec3 tint;
void main(){
  vec2 p=gl_PointCoord*2.-1.;
  float q=1.-dot(p,p);
  if(q<0.&&pass!=3)discard;
  float span=radius*sqrt(max(q,0.));
  float f=max(nearClip,z-span);
  gl_FragDepth=(farClip-nearClip*farClip/f)/(farClip-nearClip);
  if(pass==1){
    float wall=nearClip*farClip/(farClip-texture2D(depthMap,gl_FragCoord.xy*pixel).x*(farClip-nearClip));
    gl_FragColor=vec4(vec3(max(0.,min(wall,z+span)-f)*.34),1.);
  }else{
    gl_FragColor=vec4(tint*(.58+.38*sqrt(max(q,0.))-.2*p.y),1.);
    if(transmission<1.&&gl_FragDepth>texture2D(glassDepth,gl_FragCoord.xy*pixel).r)gl_FragColor.a=transmission;
    #include <colorspace_fragment>
  }
}`;
export function createSurface(renderer,fail){
  const target=()=>new T.WebGLRenderTarget(1,1,{depthTexture:new T.DepthTexture(1,1)});
  const bg=target(),front=target(),volume=new T.WebGLRenderTarget(1,1,{depthBuffer:false});
  const glass=target(),wall=new T.MeshDepthMaterial({side:T.DoubleSide,colorWrite:false});
  const uniforms={};
  for(const [k,v] of Object.entries({glassDepth:glass.depthTexture,transmission:1,backdrop:bg.texture,depthMap:bg.depthTexture,front:front.depthTexture,
    volume:volume.texture,pixel:new T.Vector2(),nearClip:.025,farClip:90,radius:1,factor:1,pass:0}))uniforms[k]={value:v};
  const geo=new T.BufferGeometry(),particles=new T.Scene(),quad=new T.Scene();
  const mat=new T.ShaderMaterial({uniforms,vertexShader:vs,fragmentShader:fs});
  const dots=new T.Points(geo,mat);dots.frustumCulled=false;particles.add(dots);
  const plane=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({uniforms,
    vertexShader:'varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:post,depthTest:false,depthWrite:false}));
  plane.frustumCulled=false;quad.add(plane);
  const color=new T.Color();
  function update(s,mode){
    if(!geo.attributes.position||geo.attributes.position.count<s.n){
      geo.dispose();
      for(const k of ['position','dye'])geo.setAttribute(k,new T.BufferAttribute(new Float32Array(s.buffer.byteLength/8),3));
    }
    const raw=new Float32Array(s.buffer),grid=mode==='grid',cells=new Map(),d=2*s.d;
    const {position,dye}=geo.attributes;
    let count=0;
    for(let i=0;i<s.n;i++){
      const k=i*6,x=raw[k],y=raw[k+1],z=raw[k+2];
      if(s.multi&&mode==='surface'){
        if((s.model==='neck'||s.model==='pockets')&&raw[k+5]&&z>0)continue;
        if(s.model!=='neck'&&s.model!=='pockets'&&z>0&&(!s.gas||!raw[k+5]))continue;
      }
      if(grid){
        if(Math.abs(z)>s.d)continue;
        const a=Math.floor(x/d),b=Math.floor(y/d),key=a*4096+b;
        const c=cells.get(key)||{a,b,n:0};c.n++;cells.set(key,c);continue;
      }
      position.setXYZ(count,x,y,z);
      if(mode==='speed')color.setHSL(.6*(1-Math.min(1,raw[k+3]/2)),.89,.56);
      else if(mode==='density')color.setHSL(.33-Math.max(-.33,Math.min(.33,(raw[k+4]-1)*3.3)),.86,.55);
      else color.setHex(raw[k+5]?(s.gas?0xf5ffff:0xffb430):0x31bdfa);
      dye.setXYZ(count++,color.r,color.g,color.b);
    }
    for(const {a,b,n} of cells.values()){
      position.setXYZ(count,(a+.5)*d,(b+.5)*d,0);
      color.setHSL(.62*(1-Math.min(1,n/10)),.9,.5);
      dye.setXYZ(count++,color.r,color.g,color.b);
    }
    geo.setDrawRange(0,count);
    position.needsUpdate=dye.needsUpdate=true;
  }
  function draw(scene,camera,s,mode,scale){
    if(!s.n)return renderer.render(scene,camera);
    const {width:w,height:h}=renderer.domElement;
    const water=mode==='surface'&&!s.multi;
    const [W,H]=resolution(w,h);
    update(s,mode);
    dots.scale.setScalar(scale);
    uniforms.radius.value=scale*s.d*(water?.84:mode==='grid'?.94:.485);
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
      renderer.setRenderTarget(front);renderer.render(particles,camera);
      mat.transparent=true;mat.depthTest=mat.depthWrite=false;mat.blending=T.AdditiveBlending;
      uniforms.pass.value=1;
      renderer.setRenderTarget(volume);renderer.render(particles,camera);
      renderer.setRenderTarget(null);renderer.render(quad,camera);
    }catch(e){
      if(!water)throw e;
      renderer.setRenderTarget(null);renderer.render(scene,camera);fail(e.message);
    }finally{renderer.autoClear=true;}
  }
  return {draw,dispose(){
    for(const obj of [geo,mat,bg,front,volume,glass,wall,plane.geometry,plane.material])obj.dispose();
  }};
}
