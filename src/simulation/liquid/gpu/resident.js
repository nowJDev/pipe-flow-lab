// WebGL 장면의 카메라·피킹을 유지하면서 전용 Worker의 투명 물 레이어를 관리한다.
import {fieldSpec,fieldCache} from './field-cache.js';
import {resolveMode} from '../backend.js';
const fields=fieldCache();
export function currentFrame(frame,state){
  return frame.jobId===state.jobId&&frame.epoch===state.epoch&&frame.step>=state.step&&frame.viewRevision>=state.viewRevision;
}

function unchanged(a,b){
  if(!a||a.meshes.length!==b.meshes.length)return false;
  for(const k of ['width','height','scale','mode','mesh','selected','rounds','transmission'])if(a[k]!==b[k])return false;
  const same=(x,y)=>x.every((v,i)=>v===y[i]);
  return same(a.view,b.view)&&same(a.proj,b.proj)&&a.meshes.every((m,i)=>{
    const other=b.meshes[i];
    return m.key===other.key&&m.clip===other.clip&&m.glass===other.glass&&same(m.matrix,other.matrix);
  });
}

export function startResident(host){
  const layer=document.createElement('canvas');
  layer.setAttribute('aria-hidden','true');
  layer.style.pointerEvents='none';
  const supported=!!(navigator.gpu&&layer.transferControlToOffscreen);
  const worker=new Worker(new URL('./resident.worker.js',import.meta.url),{type:'module'});
  let ended=false,jobId,ready=false,initialized=false,frame;
  const known=new Set();
  let epoch=0,viewRevision=0,lastStep=-1,lastSample=-1;
  const handle={
    onmessage:null,onerror:null,
    postMessage(m,transfer){
      if(ended)return;
      if(m.type==='init'){
        jobId=m.jobId;
        const canvas=supported?layer.transferControlToOffscreen():null;
        const localFields=new Map();
        if(canvas&&m.spec?.fieldCache!==false){
          const {d}=resolveMode(m.spec.mode,m.spec.mm);
          for(const c of m.spec.cups){
            const {key}=fieldSpec(c,d);
            const item=fields.get(key);
            if(item)localFields.set(key,item);
          }
        }
        // Worker별 복제본을 전달한다. 교체·축출 중에도 이전 Worker의 지역 버퍼를 분리하지 않는다.
        worker.postMessage({...m,canvas,localFields},canvas?[canvas]:[]);
        if(canvas){
          host.querySelector('canvas').after(layer);
          ready=true;
          if(frame)worker.postMessage({...frame,jobId});
        }
      }else worker.postMessage(m,transfer);
    },
    camera(camera,scale,mode,scene){
      if(!supported||ended||initialized&&!ready)return;
      const base=host.querySelector('canvas');
      if(!base)return;
      camera.updateMatrixWorld();
      const meshes=[];
      // 불투명 물체와 유리 깊이용 메시의 로컬 좌표는 형상 교체 시 한 번만 보낸다.
      scene?.traverseVisible(o=>{
        if(!o.isMesh||(o.material.transparent&&!o.layers.isEnabled(1))||!o.geometry.attributes.position||meshes.length>=256)return;
        const g=o.geometry,key=g.uuid;
        const desc={key,glass:o.material.transparent,matrix:o.matrixWorld.elements.slice(),clip:o.material.clippingPlanes?.[0]?.constant};
        if(!known.has(key)){
          desc.position=g.attributes.position.array;
          desc.index=g.index?.array;
          if(initialized)known.add(key);
        }
        meshes.push(desc);
      });
      const factor=mode==='surface'&&(scene.userData.rounds??2)<4?.5:1;
      const next={type:'camera',jobId,epoch,view:camera.matrixWorldInverse.elements.slice(),proj:camera.projectionMatrix.elements.slice(),
        width:Math.ceil(factor*base.width),height:Math.ceil(factor*base.height),scale,mode,meshes,mesh:scene.userData.mesh,selected:scene.userData.selected,rounds:scene.userData.rounds,transmission:scene.userData.transmission};
      if(unchanged(frame,next))return;
      frame={...next,viewRevision:++viewRevision};
      if(ready)worker.postMessage(frame);
    },
    terminate(){
      ended=true;ready=false;
      worker.terminate();layer.remove();frame=null;
    },
  };
  worker.onmessage=e=>{
    const m=e.data;
    if(ended||m.jobId!==jobId||(m.epoch??0)<epoch)return;
    if(m.type==='localField'){
      fields.put(m.key,m.item);
      return;
    }
    if(m.epoch>epoch){
      epoch=m.epoch;known.clear();frame=null;
    }
    if(m.type==='frame'&&!currentFrame(m,{jobId,epoch,step:lastStep,viewRevision}))return;
    if(m.type==='frame')lastStep=m.step;
    if(m.type==='sample'){
      if(m.step<lastSample)return;
      initialized=true;lastSample=m.step;
      if(!m.resident){ready=false;layer.remove();frame=null;known.clear();}
    }
    handle.onmessage?.(e);
  };
  worker.onerror=e=>{if(!ended)handle.onerror?.(e);};
  return handle;
}
