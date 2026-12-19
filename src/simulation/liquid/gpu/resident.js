// WebGL 장면의 카메라·피킹을 유지하면서 전용 Worker의 투명 물 레이어를 관리한다.
export function startResident(host){
  const layer=document.createElement('canvas');
  layer.setAttribute('aria-hidden','true');
  layer.style.pointerEvents='none';
  const supported=!!(navigator.gpu&&layer.transferControlToOffscreen);
  const worker=new Worker(new URL('./resident.worker.js',import.meta.url),{type:'module'});
  let ended=false,jobId,ready=false,initialized=false,frame;
  const known=new Set();
  const handle={
    onmessage:null,onerror:null,
    postMessage(m,transfer){
      if(ended)return;
      if(m.type==='init'){
        jobId=m.jobId;
        const canvas=supported?layer.transferControlToOffscreen():null;
        worker.postMessage({...m,canvas},canvas?[canvas]:[]);
        if(canvas){
          host.querySelector('canvas').after(layer);
          ready=true;
          if(frame)worker.postMessage(frame);
        }
      }else worker.postMessage(m,transfer);
    },
    camera(camera,scale,mode,scene){
      if(!supported||ended)return;
      const base=host.querySelector('canvas');
      if(!base)return;
      camera.updateMatrixWorld();
      const meshes=[];
      // 불투명 물체와 유리 깊이용 메시의 로컬 좌표는 형상 교체 시 한 번만 보낸다.
      scene?.traverseVisible(o=>{
        if(!o.isMesh||(o.material.transparent&&!o.layers.isEnabled(1))||!o.geometry.attributes.position||meshes.length>=256)return;
        const g=o.geometry,key=g.uuid;
        const desc={key,glass:o.material.transparent,matrix:o.matrixWorld.elements,clip:o.material.clippingPlanes?.[0]?.constant};
        if(!known.has(key)){
          desc.position=g.attributes.position.array;
          desc.index=g.index?.array;
          if(initialized)known.add(key);
        }
        meshes.push(desc);
      });
      const factor=mode==='surface'&&(scene.userData.rounds??2)<4?.5:1;
      frame={type:'camera',view:camera.matrixWorldInverse.elements,proj:camera.projectionMatrix.elements,
        width:Math.ceil(factor*base.width),height:Math.ceil(factor*base.height),scale,mode,meshes,mesh:scene.userData.mesh,selected:scene.userData.selected,rounds:scene.userData.rounds,transmission:scene.userData.transmission};
      if(ready)worker.postMessage(frame);
    },
    terminate(){
      ended=true;ready=false;
      worker.terminate();layer.remove();frame=null;
    },
  };
  worker.onmessage=e=>{
    if(ended||e.data.jobId!==jobId)return;
    if(e.data.type==='sample'&&e.data.resident)initialized=true;
    if(e.data.type==='sample'&&!e.data.resident){ready=false;layer.remove();}
    handle.onmessage?.(e);
  };
  worker.onerror=e=>{if(!ended)handle.onerror?.(e);};
  return handle;
}
