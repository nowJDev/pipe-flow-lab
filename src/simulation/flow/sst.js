// Menter 1994 SSTm의 혼합 계수, 생성 제한과 벽 ω를 채널과 체적 해석에서 공유한다.
// https://tmbwg.github.io/turbmodels/sst.html
export const betaStar=.09;
const sigma2=.856;
const gamma=(beta,sigma)=>beta/betaStar-sigma*.41**2/Math.sqrt(betaStar);
const g1=gamma(.075,.5),g2=gamma(.0828,sigma2);
export const wallFrequency=(nu,d)=>60*nu/(.075*d*d);

export function sst(k,omega,d,nu,strain2,vorticity,gradProduct,rho=1){
  if(!(k>0&&omega>0&&nu>0&&d>0&&rho>0&&strain2>=0&&vorticity>=0)||
    !Number.isFinite(k+omega+nu+rho+strain2+vorticity+Math.abs(gradProduct)))throw RangeError('SSTm 물성·난류량 오류');
  const cross=2*sigma2*gradProduct/omega;
  const a=Math.sqrt(k)/(betaStar*omega*d),b=500*nu/(d*d*omega);
  const f1=Math.tanh(Math.min(Math.max(a,b),4*sigma2*k/(Math.max(cross,1e-20/rho)*d*d))**4);
  const f2=Math.tanh(Math.max(2*a,b)**2);
  const blend=(inner,outer)=>outer+f1*(inner-outer);
  const nut=.31*k/Math.max(.31*omega,vorticity*f2);
  const dk=nu+blend(.85,1)*nut,dw=nu+blend(.5,sigma2)*nut;
  const sk=betaStar*omega,pk=Math.min(nut*strain2,20*sk*k);
  const cd=(1-f1)*cross;
  const pw=blend(g1,g2)*strain2+Math.max(0,cd);
  const sw=blend(.075,.0828)*omega-Math.min(0,cd)/omega;
  return {nut,dk,dw,pk,pw,sk,sw};
}
