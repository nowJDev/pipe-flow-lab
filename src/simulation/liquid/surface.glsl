// 깊이 단절을 보존하는 양방향 필터와 수면 법선 합성이다.
uniform float transmission;
uniform sampler2D glassDepth, backdrop, depthMap, front, volume;
uniform vec2 pixel;
uniform float nearClip, farClip, radius;
varying vec2 coord;
float zAt(sampler2D tex,vec2 p){
  return nearClip*farClip/(farClip-texture2D(tex,p).x*(farClip-nearClip));
}
float smoothAt(vec2 p,float z){
  float sum=0.,weight=0.;
  for(int i=-2;i<=2;i++)for(int j=-2;j<=2;j++){
    vec2 a=vec2(float(i),float(j));
    float dz=zAt(front,p+pixel*a)-z;
    float w=exp(-dot(a,a)*.33-dz*dz/(radius*radius*3.));
    weight+=w;sum+=dz*w;
  }
  return sum/max(weight,.001);
}
void main(){
  float z=zAt(front,coord);
  vec3 col=texture2D(backdrop,coord).rgb;
  if(z<zAt(depthMap,coord)&&z<farClip-.1){
    vec2 ex=vec2(pixel.x,0.),ey=vec2(0.,pixel.y);
    vec2 grad=vec2(smoothAt(coord+ex,z)-smoothAt(coord-ex,z),smoothAt(coord+ey,z)-smoothAt(coord-ey,z));
    vec3 n=normalize(vec3(grad/(pixel.y*z*1.36),1.));
    vec2 q=coord-n.xy*.016;
    if(min(q.x,q.y)>0.&&max(q.x,q.y)<1.&&zAt(depthMap,q)>z)col=texture2D(backdrop,q).rgb;
    float t=texture2D(volume,coord).r;
    vec3 tint=mix(vec3(.005,.265,.48),vec3(.08,.61,.76),n.y*.5+.5);
    col=mix(tint,col,exp(-vec3(9.,5.,3.)*t)*.48);
    float fresnel=.04+.96*pow(1.-n.z,4.);
    col+=vec3(.52,.86,.99)*(fresnel+.72*pow(max(0.,dot(n,normalize(vec3(-.4,.7,.8)))),24.));
  }
  if(transmission<1.&&texture2D(front,coord).r>texture2D(glassDepth,coord).r)
    col=mix(texture2D(backdrop,coord).rgb,col,transmission);
  gl_FragColor=vec4(col,1.);
  #include <colorspace_fragment>
}
