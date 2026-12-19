// 스레드별로 독립된 입자 행에서 밀도 제약과 위치 보정량을 계산한다.
struct Row { float solid,x,y,z,rho,lambda,dx,dy,dz; };
struct Edge { int j; float w,x,y,z; };
extern "C" void solve(int phase,int first,int end,Row* rows,int* offsets,Edge* edges,float kernel){
  for(int i=first;i<end;++i){
    Row& a=rows[i];
    float f=-2*a.solid*(phase==1?1:a.lambda);
    float x=f*a.x,y=f*a.y,z=f*a.z,diag=0,r=kernel+a.solid;
    for(int k=offsets[i];k<offsets[i+1];++k){
      const Edge& b=edges[k];
      float g=1;
      if(phase==1){
        r+=b.w;
        diag+=b.x*b.x+b.y*b.y+b.z*b.z;
      }else g=a.lambda+rows[b.j].lambda;
      x+=b.x*g; y+=b.y*g; z+=b.z*g;
    }
    if(phase==1){
      a.rho=r;
      a.lambda=r>1?(1-r)/(diag+x*x+y*y+z*z+.03f):0;
    }else{
      a.dx=x; a.dy=y; a.dz=z;
    }
  }
}
