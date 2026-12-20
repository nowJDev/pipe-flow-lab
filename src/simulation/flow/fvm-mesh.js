// 직교 체적 격자를 만들고 외부 격자의 방향·폐합·체적·경계와 저장 한도를 검증한다.
const axes=[0,1,2];
const vector=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const sub=(a,b)=>a.map((v,j)=>v-b[j]);
export const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
const norm=a=>Math.hypot(...a);
const valid=(ok,what)=>{if(!ok)throw RangeError('유한체적 격자 오류 · '+what);};

// 표준 격자는 경계 이름과 실제 벽 정점의 외곽 치수를 함께 검사한다.
function checkWalls(geometryId,walls,vertices,lengthM){
  const extent=(name,load)=>{
    const min=[Infinity,Infinity,Infinity],max=min.map(x=>-x);
    for(const f of walls)if(f.boundary===name&&f.load===load)for(const i of f.vertices){
      for(const d of axes){
        min[d]=Math.min(min[d],vertices[i][d]);
        max[d]=Math.max(max[d],vertices[i][d]);
      }
    }
    valid(min.every(Number.isFinite),'기준 형상 경계 '+name);
    return [...min,...max];
  };
  const matches=(actual,wanted)=>valid(wanted.every((v,i)=>v==null||Math.abs(v-actual[i])<=1e-6),'기준 형상 치수');
  if(geometryId==='Ahmed-25-4posts'){
    matches(extent('body',true),[0,.05,-.1945,1.044,.338,.1945]);
    matches(extent('ground',false),[null,0,null,null,0,null]);
    let id=0;
    for(const x of [.202,.672])for(const z of [-.1635,.1635])
      matches(extent('post'+(++id),false),[x-.015,0,z-.015,x+.015,.05,z+.015]);
  }else if(geometryId==='TMR-0012-sharp'){
    const bounds=extent('airfoil',true);
    valid(Number.isFinite(lengthM)&&lengthM>0,'기준 형상 시위');
    matches(bounds,[0,null,null,lengthM,null,null]);
    valid(Math.abs(bounds[5]-bounds[2]-1)<1e-6&&Math.abs((bounds[4]-bounds[1])/lengthM-.118972076)<1e-4,
      '기준 형상 단위 폭·두께비');
  }
}

function budget(cells,faces,vertices,limit=256*1024**2){
  const bytes=2048*cells+1536*faces+128*vertices;
  valid(Number.isFinite(limit)&&bytes<=limit,'예상 메모리 초과');
  return bytes;
}

export function boxMesh({geometryId,counts,size,maxBytes}){
  valid(['channel','plate','uniform','closed'].includes(geometryId),'형상');
  valid(vector(counts)&&counts.every(n=>Number.isSafeInteger(n)&&n>=2)&&
    vector(size)&&size.every(x=>x>0),'3차원 셀 수와 크기');
  const [nx,ny,nz]=counts,n=nx*ny*nz,h=size.map((v,i)=>v/counts[i]);
  budget(n,3*n+nx*ny+ny*nz+nx*nz,(nx+1)*(ny+1)*(nz+1),maxBytes);
  const patches={inlet:{type:'inlet'},outlet:{type:'outlet'},side:{type:'slip'},
    floor:geometryId==='uniform'?{type:'slip'}:{type:'wall',load:true},
    ceiling:geometryId==='channel'?{type:'wall',load:true}:{type:'slip'}};
  const labels=[['inlet','outlet'],['floor','ceiling'],['side','side']];
  if(geometryId==='closed')for(const key of Object.keys(patches))patches[key]={type:'wall'};
  const vertices=[],cells=[],faces=[];
  const vertex=([x,y,z])=>x+(nx+1)*(y+(ny+1)*z);
  for(let z=0;z<=nz;z++)for(let y=0;y<=ny;y++)for(let x=0;x<=nx;x++){
    const p=[x,y,z];
    vertices.push(p.map((a,j)=>a*h[j]));
    if(x===nx||y===ny||z===nz)continue;
    const owner=cells.length;
    cells.push({center:p.map((a,j)=>(a+.5)*h[j]),V:h[0]*h[1]*h[2]});
    for(const d of axes)for(const side of [0,1]){
      if(!side&&p[d]>0)continue;
      const ids=[[0,0],[1,0],[1,1],[0,1]].map(([a,b])=>{
        const q=p.slice();
        q[d]+=side;q[(d+1)%3]+=a;q[(d+2)%3]+=b;
        return vertex(q);
      });
      if(!side)ids.reverse();
      const boundary=!side||p[d]===counts[d]-1;
      faces.push({vertices:ids,owner,...(boundary?{boundary:labels[d][side]}:{neighbour:owner+[1,nx,nx*ny][d]})});
    }
  }
  const meshId=geometryId+'-'+counts.join('x')+'-'+size.join('x');
  return readMesh({geometryId,meshId,unit:'m',cells,vertices,faces,patches},{geometryId,maxBytes});
}

// 각 면은 볼록 다각형이다. 수선의 발이 면 밖에 있으면 가장 가까운 모서리를 사용한다.
function wallDistance(point,face,vertices){
  const q=sub(point,face.center);
  let inside=true,best=Infinity;
  for(let j=0;j<face.vertices.length;j++){
    const a=vertices[face.vertices.at(j-1)],b=vertices[face.vertices[j]];
    const e=sub(b,a),p=sub(point,a);
    if(dot(cross(e,p),face.normal)<0)inside=false;
    const t=Math.max(0,Math.min(1,dot(e,p)/dot(e,e)));
    best=Math.min(best,norm(p.map((v,i)=>v-t*e[i])));
  }
  return inside?Math.abs(dot(q,face.normal)):best;
}

export function readMesh(raw,{geometryId,maxBytes,lengthM,nonOrthogonal=false}={}){
  const {vertices,cells,faces,unit,meshId,patches}=raw;
  valid(geometryId&&raw.geometryId===geometryId&&typeof meshId==='string'&&meshId.trim()&&unit==='m','형상·이름·단위');
  valid([vertices,cells,faces].every(a=>Array.isArray(a)&&a.length)&&patches,'데이터 누락');
  const expectedBytes=budget(cells.length,faces.length,vertices.length,maxBytes);
  valid(vertices.every(vector),'정점');
  const state=cells.map(({center,V})=>{
    valid(vector(center)&&V>0&&Number.isFinite(V),'중심·체적');
    return {center,V,sum:[0,0,0],volume:0,area:0,links:[]};
  });
  const used=new Set(),keys=new Set();
  const index=(i,a)=>Number.isInteger(i)&&i>=0&&i<a.length;
  const parsed=faces.map(({vertices:ids,owner,neighbour,boundary},i)=>{
    valid(Array.isArray(ids)&&ids.length>=3&&ids.length<=64&&ids.every(k=>index(k,vertices))
      &&new Set(ids).size===ids.length,'면 정점 '+i);
    const key=ids.slice().sort((a,b)=>a-b).join();
    valid(!keys.has(key),'중복 면 '+i);
    keys.add(key);
    valid(index(owner,cells),'소유 셀 '+i);
    let type='internal',load=false;
    if(neighbour==null){
      valid(typeof boundary==='string'&&Object.hasOwn(patches,boundary),'경계 '+i);
      type=patches[boundary].type;
      load=patches[boundary].load===true;
      valid(['wall','inlet','outlet','slip'].includes(type)&&(!load||type==='wall'),'경계 종류 '+i);
      used.add(boundary);
    }else valid(neighbour!==owner&&index(neighbour,cells)&&boundary==null,'인접 셀 '+i);
    const pts=ids.map(k=>vertices[k]),a=pts[0],areaVector=[0,0,0],center=[0,0,0];
    let weight=0;
    for(let j=2;j<pts.length;j++){
      const v=cross(sub(pts[j-1],a),sub(pts[j],a)),w=norm(v);
      weight+=w;
      for(const d of axes){
        areaVector[d]+=v[d]/2;
        center[d]+=w*(a[d]+pts[j-1][d]+pts[j][d])/3;
      }
    }
    const area=norm(areaVector),normal=areaVector.map(x=>x/area);
    valid(area>0&&Number.isFinite(area),'면적 '+i);
    for(const d of axes)center[d]/=weight;
    for(let j=0;j<pts.length;j++){
      const edge=sub(pts[j],pts.at(j-1));
      valid(Math.abs(dot(sub(pts[j],center),normal))<1e-8*Math.sqrt(area)&&
        dot(cross(edge,sub(pts[(j+1)%pts.length],pts[j])),normal)>0,'평면 볼록성 '+i);
    }
    let distance=0;
    for(const sign of neighbour==null?[1]:[1,-1]){
      const c=state[sign===1?owner:neighbour],delta=sub(center,c.center),h=sign*dot(normal,delta);
      valid(h>0&&(nonOrthogonal||norm(cross(normal,delta))<1e-7*h),'면 방향 또는 비직교 '+i);
      distance+=h;
      c.area+=area;c.volume+=area*h/3;
      for(const d of axes)c.sum[d]+=sign*areaVector[d];
      c.links.push({face:i,sign,other:sign===1?neighbour:owner});
    }
    const start=cells[owner].center;
    const face={vertices:ids,owner,neighbour,boundary,type,load,center,areaVector,normal,area,distance,
      weight:neighbour==null?0:dot(normal,sub(center,start))/distance};
    if(nonOrthogonal){
      const d=sub(cells[neighbour]?.center??center,start);
      const scale=dot(d,areaVector)/dot(d,d);
      const parallel=d.map(x=>x*scale);
      const skew=sub(sub(center,start),d.map(v=>v*(neighbour==null?1:face.weight)));
      Object.assign(face,{parallel,perp:sub(areaVector,parallel),scale,d,skew});
    }
    return face;
  });
  const walls=parsed.filter(f=>f.type==='wall');
  checkWalls(geometryId,walls,vertices,lengthM);
  const supported=geometryId==='closed'?parsed.every(f=>f.type==='internal'||f.type==='wall'):
    ['inlet','outlet'].every(t=>parsed.some(f=>f.type===t))&&(geometryId==='uniform'||walls.some(f=>f.load));
  valid(supported&&Object.keys(patches).every(k=>used.has(k)),'유입·유출·하중 벽 누락');
  const seen=new Set([0]);
  for(const i of seen)for(const {other} of state[i].links)if(other!=null)seen.add(other);
  valid(seen.size===state.length,'분리된 유동 영역');
  for(const [i,c] of state.entries()){
    valid(norm(c.sum)<1e-8*c.area&&Math.abs(c.volume-c.V)<1e-8*c.V,'셀 폐합·체적 '+i);
    c.wallDistance=Infinity;
    for(const f of walls){
      const plane=Math.abs(dot(f.normal,c.center)-dot(f.normal,f.center));
      if(plane<c.wallDistance)c.wallDistance=Math.min(c.wallDistance,wallDistance(c.center,f,vertices));
    }
    valid(c.wallDistance>0,'벽 거리 '+i);
  }
  const mesh={geometryId,meshId,unit,vertices,cells:state,faces:parsed,patches,expectedBytes,nonOrthogonal};
  if(nonOrthogonal){
    const {invalidIds}=geometryMetrics(mesh);
    valid(!invalidIds.length,'왜곡 한도 초과 '+invalidIds[0]);
  }
  return mesh;
}

export function firstCellDistance(yPlus,nu,uTau){
  valid([yPlus,nu,uTau].every(v=>v>0&&Number.isFinite(v)),'첫 셀 물성');
  return yPlus*nu/uTau;
}

export function geometryMetrics({cells,faces}){
  let skewness=0,nonOrthogonality=0,wallDistance=Infinity;
  const invalidIds=[];
  for(const [i,c] of cells.entries()){
    wallDistance=Math.min(wallDistance,c.wallDistance);
    if(!(c.V>0&&Number.isFinite(c.V)&&c.wallDistance>0))invalidIds.push('cell-'+i);
  }
  for(const [i,f] of faces.entries()){
    const start=cells[f.owner]?.center;
    if(!start||f.neighbour!=null&&!cells[f.neighbour]){invalidIds.push('face-'+i);continue;}
    const d=sub(cells[f.neighbour]?.center??f.center,start),S=f.areaVector;
    const c=dot(S,d)/norm(S)/norm(d);
    const angle=Math.acos(Math.min(1,c))*180/Math.PI;
    const skew=norm(sub(sub(f.center,start),d.map(v=>v*(f.neighbour==null?1:f.weight))))/norm(d);
    if(!(c>0&&angle<=60&&skew<=.5))invalidIds.push('face-'+i);
    skewness=Math.max(skewness,skew);
    nonOrthogonality=Math.max(nonOrthogonality,angle);
  }
  return {skewness,nonOrthogonality,wallDistance,invalidIds};
}

export function leastSquares({cells,faces},field,boundary){
  return cells.map(({links,center},i)=>{
    const A=axes.map(()=>[0,0,0]),b=[0,0,0];
    for(const {face,other} of links){
      const f=faces[face],d=sub(cells[other]?.center??f.center,center);
      const value=other==null?boundary(f):field[other];
      const v=value==null?f.normal:d;
      const weight=1/dot(v,v);
      for(const j of axes){
        for(const k of axes)A[j][k]+=v[j]*v[k]*weight;
        if(value!=null)b[j]+=v[j]*(value-field[i])*weight;
      }
    }
    const rows=axes.map(j=>cross(A[(j+1)%3],A[(j+2)%3]));
    const det=dot(A[0],rows[0]);
    valid(det>1e-12,'기울기 복원 특이 · 셀 '+i);
    return rows.map(row=>dot(row,b)/det);
  });
}
