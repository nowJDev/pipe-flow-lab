// 2d 간격의 공간 셀을 순회해 입자 쌍과 무차원 커널을 계산한다.
function allocate(n){
  const out={count:0};
  for(const k of ['a','b'])out[k]=new Uint32Array(n);
  for(const k of ['w','gx','gy','gz','r'])out[k]=new Float32Array(n);
  return out;
}
const offsets=[];
for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++)offsets.push(i*1048576+j*1024+k);
export const kernel=1/(1+6*.75**3+12*.5**3+8*.25**3);
export function pairs(s){
  const {x,y,z,n,d}=s;
  const h=1/(2*d),inv=1/d;
  const cells=s.cells??=new Map(), next=s.next??=new Int32Array(s.capacity);
  let list=s.list??=allocate(Math.max(n*16,128)), count=0;
  // 입자가 차지하는 영역이 작으면 해시 조회 대신 패딩한 밀집 셀을 쓴다.
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
  for(let i=0;i<n;i++){
    const a=Math.floor(x[i]*h),b=Math.floor(y[i]*h),c=Math.floor(z[i]*h);
    x0=Math.min(x0,a);y0=Math.min(y0,b);z0=Math.min(z0,c);
    x1=Math.max(x1,a);y1=Math.max(y1,b);z1=Math.max(z1,c);
  }
  let sy=z1-z0+3,sx=sy*(y1-y0+3);
  const length=sx*(x1-x0+3);
  let head=null,steps=offsets;
  if(length>0&&length<1500000){
    if(!s.head||s.head.length<length)s.head=new Int32Array(Math.ceil(length*1.3));
    head=s.head;head.fill(-1,0,length);
    steps=[];
    for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(let c=-1;c<=1;c++)steps.push(a*sx+b*sy+c);
  }else{sx=1048576;sy=1024;cells.clear();}
  const shift=head?(1-x0)*sx+(1-y0)*sy+1-z0:0;
  for(let i=0;i<n;i++){
    const key=shift+Math.floor(x[i]*h)*sx+Math.floor(y[i]*h)*sy+Math.floor(z[i]*h);
    for(let k=0;k<27;k++){
      for(let j=head?head[key+steps[k]]:cells.get(key+steps[k]);j>=0;j=next[j]){
        let dx=(x[i]-x[j])*inv,dy=(y[i]-y[j])*inv,dz=(z[i]-z[j])*inv;
        let r2=dx*dx+dy*dy+dz*dz;
        if(r2>=4||s.separated?.(i,j))continue;
        if(r2<1e-12){dx=.001;r2=.000001;}
        if(count===list.a.length){
          const more=allocate(count*2);
          for(const k of Object.keys(more))if(k!=='count')more[k].set(list[k]);
          list=s.list=more;
        }
        const q=1-r2*.25, r=Math.sqrt(r2);
        const g=-45/(Math.PI*32)*(1-.5*r)**2/r;
        list.a[count]=i;list.b[count]=j;
        list.r[count]=r;list.w[count]=kernel*q*q*q;
        list.gx[count]=dx*g;list.gy[count]=dy*g;list.gz[count]=dz*g;
        count++;
      }
    }
    if(head){next[i]=head[key];head[key]=i;}
    else{next[i]=cells.get(key)??-1;cells.set(key,i);}
  }
  list.count=count;
  return list;
}
export function density(s,list) {
  const {rho,n,gx,gy,gz,diag}=s;
  for(let i=0;i<n;i++){
    if(s.volumeMap){
      const f=s.volumeField;
      rho[i]=kernel+f.b[i];gx[i]=f.x[i];gy[i]=f.y[i];gz[i]=f.z[i];diag[i]=0;
      continue;
    }
    const q=s.solid[i];
    rho[i]=kernel+q;
    gx[i]=-q*s.nx[i]*2; gy[i]=-q*s.ny[i]*2; gz[i]=-q*s.nz[i]*2;diag[i]=0;
  }
  for(let k=0;k<list.count;k++){
    const i=list.a[k],j=list.b[k],w=list.w[k],x=list.gx[k],y=list.gy[k],z=list.gz[k];
    rho[i]+=w;rho[j]+=w;
    gx[i]+=x;gy[i]+=y;gz[i]+=z;
    gx[j]-=x;gy[j]-=y;gz[j]-=z;
    const g=x*x+y*y+z*z;
    diag[i]+=g;diag[j]+=g;
  }
  for(let i=0;i<n;i++)diag[i]+=gx[i]**2+gy[i]**2+gz[i]**2;
}
