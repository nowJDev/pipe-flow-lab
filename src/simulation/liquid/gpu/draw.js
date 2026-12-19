// GPU에 남아 있는 입자 저장 버퍼를 읽어 물과 불투명 물체의 깊이를 합성한다.
import source from './surface.wgsl?raw';

export async function createDraw(device,canvas,buffers){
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
  const [opaque,particles,front,post,grid]=await Promise.all([
    {vertex:{entryPoint:'opaque',module,buffers:[{arrayStride:12,attributes:[{shaderLocation:0,format:'float32x3',offset:0}]}]},fragment:{module,entryPoint:'mask',targets:[]},depthStencil},
    {vertex:{entryPoint:'particle',module},fragment:{module,entryPoint:'accumulate',targets:[{format}]},depthStencil},
    {vertex:{entryPoint:'particle',module},fragment:{module,entryPoint:'accumulate',targets:[target]},
      depthStencil:{...depthStencil,depthWriteEnabled:false}},
    {vertex:{entryPoint:'screen',module},fragment:{module,entryPoint:'water',targets:[{format}]}},
    {vertex:{entryPoint:'gridCell',module},fragment:{module,entryPoint:'gridColor',targets:[{format}]},depthStencil},
  ].map(desc=>device.createRenderPipelineAsync({layout:'auto',...desc})));
  const counter=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'gridCount'}});
  const U=GPUBufferUsage,make=(size,usage)=>device.createBuffer({size:(size+3)&~3,usage:usage|U.COPY_DST});
  const uniform=make(160,U.UNIFORM),matrices=make(80*256,U.STORAGE),cells=make(256*256*4,U.STORAGE);
  const resource=(binding,buffer)=>({binding,resource:{buffer}});
  const bind=(pipeline,entry)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[resource(0,uniform),entry]});
  const layers=buffers.map(buffer=>[bind(front,resource(1,buffer)),bind(particles,resource(1,buffer))]);
  const depthGroup=bind(opaque,resource(3,matrices));
  const gridCell=bind(grid,resource(5,cells));
  const bin=buffers.map(buffer=>device.createBindGroup({layout:counter.getBindGroupLayout(0),
    entries:[resource(0,uniform),resource(1,buffer),resource(4,cells)]}));
  const meshes=new Map();
  let depth,glass,volume,quad,frame;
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
  function draw(read,n,d){
    if(!frame||!frame.width||!frame.height)return;
    const {view,proj,width,height,scale,mode,meshes:scene}=frame;
    const kind=['surface','particles','speed','density','grid'].indexOf(mode);
    const water=kind===0;
    if(!depth||canvas.width!==width||canvas.height!==height){
      depth?.destroy();glass?.destroy();volume?.destroy();
      canvas.width=width;canvas.height=height;
      const size={width,height};
      const usage=GPUTextureUsage.RENDER_ATTACHMENT;
      depth=device.createTexture({size,format:'depth24plus',usage});
      glass=device.createTexture({size,format:'depth24plus',usage:usage|GPUTextureUsage.TEXTURE_BINDING});
      for(const pipeline of [particles,front,grid,post]){
        masks.set(pipeline,device.createBindGroup({layout:pipeline.getBindGroupLayout(1),
          entries:[{binding:0,resource:glass.createView()}]}));
      }
      volume=device.createTexture({size,format:'rgba16float',usage:usage|GPUTextureUsage.TEXTURE_BINDING});
      quad=bind(post,{binding:2,resource:volume.createView()});
    }
    const enc=device.createCommandEncoder(),output=context.getCurrentTexture().createView();
    const layer=view=>({view,loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]});
    const limit=scene.find(o=>o.clip!=null)?.clip??1e6;
    device.queue.writeBuffer(uniform,0,new Float32Array([...view,...proj,scale,d*scale*(water?.84:.485),kind,d,n,limit,frame.transmission,0]));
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
    pass.end();
    if(water){
      const final=enc.beginRenderPass({colorAttachments:[layer(output)]});
      final.setPipeline(post);final.setBindGroup(0,quad);final.setBindGroup(1,masks.get(post));final.draw(3);final.end();
    }
    device.queue.submit([enc.finish()]);
  }
  return {camera,draw};
}
