// GPU에 남아 있는 입자 저장 버퍼를 읽어 물과 불투명 물체의 깊이를 합성한다.
import {freeJet} from '../optics.js';
import {pointBytes} from './resume.js';
import {createMesh} from './mesh.js';
import meshSource from './mesh.wgsl?raw';
import source from './surface.wgsl?raw';

export async function createDraw(device,canvas,buffers,onMesh){
  const context=canvas.getContext('webgpu');
  if(!context)throw Error('GPU 캔버스를 사용할 수 없습니다.');
  const format=navigator.gpu.getPreferredCanvasFormat();
  context.configure({device,format,alphaMode:'premultiplied'});
  const module=device.createShaderModule({code:source});
  const depthStencil={format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'};
  const target={format:'rgba16float',blend:{
    color:{operation:'add',srcFactor:'one',dstFactor:'one'},
    alpha:{operation:'max',srcFactor:'one',dstFactor:'one'},
  }};
  const [opaque,particles,front,post,grid,ids]=await Promise.all([
    {vertex:{entryPoint:'opaque',module,buffers:[{arrayStride:12,attributes:[{shaderLocation:0,format:'float32x3',offset:0}]}]},fragment:{module,entryPoint:'mask',targets:[]},depthStencil},
    {vertex:{entryPoint:'particle',module},fragment:{module,entryPoint:'accumulate',targets:[{format}]},depthStencil},
    {vertex:{entryPoint:'particle',module},fragment:{module,entryPoint:'accumulate',targets:[target]},
      depthStencil:{...depthStencil,depthWriteEnabled:false}},
    {vertex:{entryPoint:'screen',module},fragment:{module,entryPoint:'water',targets:[{format}]}},
    {vertex:{entryPoint:'gridCell',module},fragment:{module,entryPoint:'gridColor',targets:[{format}]},depthStencil},
    {vertex:{entryPoint:'particle',module},fragment:{module,entryPoint:'identity',targets:[{format:'rg32uint'}]},depthStencil},
  ].map(desc=>device.createRenderPipelineAsync({layout:'auto',...desc})));
  const blur=await Promise.all([0,1,2,3].map(direction=>device.createRenderPipelineAsync({
    layout:'auto',vertex:{entryPoint:'screen',module},fragment:{module,entryPoint:'blur',constants:{direction},targets:[{format:'rgba16float'}]}
  })));
  const counter=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'gridCount'}});
  const U=GPUBufferUsage,make=(size,usage)=>device.createBuffer({size:(size+3)&~3,usage:usage|U.COPY_DST});
  const uniform=make(192,U.UNIFORM),matrices=make(80*256,U.STORAGE),cells=make(256*256*4,U.STORAGE);
  const resource=(binding,buffer)=>({binding,resource:{buffer}});
  const bind=(pipeline,entry)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[resource(0,uniform),entry]});
  const args=make(16,U.STORAGE|U.INDIRECT|U.COPY_SRC);
  const capacity=buffers[0].size/pointBytes;
  const links=make(4*capacity,U.STORAGE),streams=make(4*capacity,U.STORAGE),axes=make(32*capacity,U.STORAGE);
  const jets=await Promise.all(['jetBin','jetShapes'].map(async(entryPoint,i)=>{
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}});
    const groups=buffers.map(buffer=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:[resource(0,uniform),resource(1,buffer),resource(4,cells),resource(8,links),
        ...(i?[resource(9,axes),resource(11,streams)]:[])]}));
    return {pipeline,groups};
  }));
  const layers=buffers.map(buffer=>[front,particles,ids].map(pipeline=>device.createBindGroup({
    layout:pipeline.getBindGroupLayout(0),entries:[resource(0,uniform),resource(1,buffer),resource(7,args),resource(10,axes),resource(11,streams)]})));
  let mesh,meshPipeline,meshGroup,meshError,request;
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('validation');
  try{
    meshPipeline=await device.createRenderPipelineAsync({layout:'auto',
      vertex:{module,entryPoint:'surfaceVertex',buffers:[{arrayStride:32,attributes:[{shaderLocation:0,format:'float32x3',offset:0}]}]},
      fragment:{module,entryPoint:'surfaceDepth',targets:[target]},depthStencil:{...depthStencil,depthWriteEnabled:false}});
    meshGroup=device.createBindGroup({layout:meshPipeline.getBindGroupLayout(0),entries:[resource(0,uniform)]});
    mesh=await createMesh(device,buffers,args,meshSource);
  }catch(e){meshError=e.message;}
  const validation=await device.popErrorScope(),memory=await device.popErrorScope();
  if(validation||memory){mesh?.dispose();mesh=null;meshError=(validation||memory).message;}
  const depthGroup=bind(opaque,resource(3,matrices));
  const gridCell=bind(grid,resource(5,cells));
  const bin=buffers.map(buffer=>device.createBindGroup({layout:counter.getBindGroupLayout(0),
    entries:[resource(0,uniform),resource(1,buffer),resource(4,cells)]}));
  const meshes=new Map();
  let ping=[],filters=[];
  let depth,wallDepth,glass,volume,nearest,quad,frame;
  const masks=new Map();
  function camera(m){
    frame=m;
    for(const obj of m.meshes){
      if(meshes.has(obj.key)||!obj.position)continue;
      const {position,index}=obj;
      const vertex=make(position.byteLength,U.VERTEX);
      device.queue.writeBuffer(vertex,0,position);
      const g={vertex,count:position.length/3};
      if(index){
        const ii=index instanceof Uint16Array&&index.length%2?new Uint32Array(index):index;
        g.index=make(ii.byteLength,U.INDEX);g.count=ii.length;
        g.format=ii instanceof Uint16Array?'uint16':'uint32';
        device.queue.writeBuffer(g.index,0,ii);
      }
      meshes.set(obj.key,g);
    }
    if(m.meshes.length)device.queue.writeBuffer(matrices,0,new Float32Array(m.meshes.flatMap(v=>[...v.matrix,v.clip??1e6,0,0,0])));
  }
  function draw(read,state,approved){
    const {n,d,step}=state;
    if(!frame||!frame.width||!frame.height)return;
    const {view,proj,width,height,scale,mode,meshes:scene}=frame;
    const kind=['surface','particles','speed','density','grid'].indexOf(mode);
    const water=kind===0;
    if(!depth||canvas.width!==width||canvas.height!==height){
      wallDepth?.destroy();depth?.destroy();glass?.destroy();volume?.destroy();nearest?.destroy();
      canvas.width=width;canvas.height=height;
      const size={width,height};
      const usage=GPUTextureUsage.RENDER_ATTACHMENT;
      depth=device.createTexture({size,format:'depth24plus',usage:usage|GPUTextureUsage.COPY_SRC});
      wallDepth=device.createTexture({size,format:'depth24plus',usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING});
      glass=device.createTexture({size,format:'depth24plus',usage:usage|GPUTextureUsage.TEXTURE_BINDING});
      for(const pipeline of [particles,front,grid,post,ids]){
        masks.set(pipeline,device.createBindGroup({layout:pipeline.getBindGroupLayout(1),
          entries:[{binding:0,resource:glass.createView()},...([particles,front,ids].includes(pipeline)?[{binding:1,resource:wallDepth.createView()}]:[])]}));
      }
      volume=device.createTexture({size,format:'rgba16float',usage:usage|GPUTextureUsage.TEXTURE_BINDING});
      nearest=device.createTexture({size,format:'rg32uint',usage:usage|GPUTextureUsage.TEXTURE_BINDING});
      for(const t of ping)t.destroy();
      ping=[0,1].map(()=>device.createTexture({size,format:'rgba16float',usage:usage|GPUTextureUsage.TEXTURE_BINDING}));
      filters=blur.map((pipeline,i)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:[resource(0,uniform),{binding:2,resource:(i?ping[1-i%2]:volume).createView()},{binding:6,resource:volume.createView()},
          {binding:12,resource:nearest.createView()},{binding:13,resource:glass.createView()}]}));
      quad=bind(post,{binding:2,resource:ping[1].createView()});
    }
    const enc=device.createCommandEncoder(),output=context.getCurrentTexture().createView();
    if(approved&&n)enc.copyBufferToBuffer(approved,0,buffers[read],0,n*pointBytes);
    const layer=view=>({view,loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]});
    const limit=scene.find(o=>o.clip!=null)?.clip??1e6;
    device.queue.writeBuffer(uniform,0,new Float32Array([...view,...proj,scale,d*scale*(water?.84:.485),kind,d,n,limit,frame.transmission,frame.selected+1,...freeJet(state),frame.rounds||2,
      state.pour?state.rate*1e-6:0,state.streamId||0,state.time,state.nozzleZ??0]));
    enc.clearBuffer(args);
    const resolution=frame.mesh,selected=frame.selected;
    const enabled=water&&resolution&&mesh?.generateMesh(enc,read,state,selected,resolution);
    const key=frame.mesh?[frame.selected,step,frame.mesh].join('/'):'';
    let diagnostic;
    if(key&&key!==request){
      if(enabled){
        diagnostic=make(16,U.MAP_READ);
        enc.copyBufferToBuffer(args,0,diagnostic,0,16);
      }else onMesh?.({step,selected,resolution,applied:null,reason:resolution+'³ 요청 · 수면 유지 · '+(meshError||(resolution>mesh?.size?'GPU 격자 한도 초과':'수직 유리컵·긴 유리컵·비커에서 모인 물이 필요합니다.'))});
    }
    request=key;
    if(water&&n)device.queue.writeBuffer(streams,0,state.stream,0,n);
    if(water&&n&&state.pour){
      enc.clearBuffer(cells);
      const compute=enc.beginComputePass();
      for(const {pipeline,groups} of jets){
        compute.setPipeline(pipeline);compute.setBindGroup(0,groups[read]);compute.dispatchWorkgroups(Math.ceil(n/64));
      }
      compute.end();
    }
    if(kind===4){
      enc.clearBuffer(cells);
      const count=enc.beginComputePass();
      count.setPipeline(counter);count.setBindGroup(0,bin[read]);
      count.dispatchWorkgroups(Math.ceil(n/64));count.end();
    }
    const ds={view:depth.createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'};
    // 불투명 물체는 깊이 검사로 가리고 투명 벽은 물의 알파에만 반영한다.
    for(const transparent of [false,true]){
      const attachment=transparent?{...ds,view:glass.createView()}:ds;
      const z=enc.beginRenderPass({colorAttachments:[],depthStencilAttachment:attachment});
      z.setPipeline(opaque);z.setBindGroup(0,depthGroup);
      scene.forEach(({key,glass},i)=>{
        if(glass!==transparent)return;
        const g=meshes.get(key);
        if(!g)return;
        z.setVertexBuffer(0,g.vertex);
        if(g.index){z.setIndexBuffer(g.index,g.format);z.drawIndexed(g.count,1,0,0,i);}
        else z.draw(g.count,1,0,i);
      });
      z.end();
    }
    if(water)enc.copyTextureToTexture({texture:depth},{texture:wallDepth},[width,height]);
    const pass=enc.beginRenderPass({colorAttachments:[layer(water?volume.createView():output)],
      depthStencilAttachment:{...ds,depthLoadOp:'load'}});
    const pipeline=kind===4?grid:water?front:particles;
    pass.setPipeline(pipeline);
    pass.setBindGroup(1,masks.get(pipeline));
    if(kind===4){
      pass.setBindGroup(0,gridCell);pass.draw(6,256*256);
    }else{
      pass.setBindGroup(0,layers[read][water?0:1]);pass.draw(6,n);
    }
    if(enabled){
      pass.setPipeline(meshPipeline);pass.setBindGroup(0,meshGroup);
      pass.setVertexBuffer(0,mesh.vertex);pass.drawIndirect(args,0);
    }
    pass.end();
    if(water){
      const idPass=enc.beginRenderPass({colorAttachments:[layer(nearest.createView())],
        depthStencilAttachment:{...ds,depthLoadOp:'load'}});
      idPass.setPipeline(ids);idPass.setBindGroup(0,layers[read][2]);idPass.setBindGroup(1,masks.get(ids));
      idPass.draw(6,n);idPass.end();
      for(let i=0;i<2*(frame.rounds||2);i++){
        const j=i<2?i:2+i%2;
        const filter=enc.beginRenderPass({colorAttachments:[layer(ping[i%2].createView())]});
        filter.setPipeline(blur[j]);filter.setBindGroup(0,filters[j]);filter.draw(3);filter.end();
      }
      const final=enc.beginRenderPass({colorAttachments:[layer(output)]});
      final.setPipeline(post);final.setBindGroup(0,quad);final.setBindGroup(1,masks.get(post));final.draw(3);final.end();
    }
    device.queue.submit([enc.finish()]);
    if(diagnostic)diagnostic.mapAsync(GPUMapMode.READ).then(()=>{
      if(key!==request)return;
      const triangles=new Uint32Array(diagnostic.getMappedRange())[0]/3;
      onMesh?.({step,selected,resolution,applied:triangles?resolution:null,triangles,
        reason:'GPU '+resolution+'³ 요청 · '+(triangles?resolution+'³ 적용 · '+triangles.toLocaleString()+'개 삼각형':'등면 없음 또는 한도 초과 · 수면 유지')});
    }).catch(()=>{
      if(key===request)onMesh?.({step,selected,resolution,applied:null,reason:resolution+'³ 메시 판독 실패 · 적용 미확정'});
    }).finally(()=>diagnostic.destroy());
  }
  return {camera,draw};
}
