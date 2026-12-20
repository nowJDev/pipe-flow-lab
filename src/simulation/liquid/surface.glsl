// 깊이 단절을 보존하는 양방향 필터와 수면 법선 합성이다.
uniform float transmission;
uniform sampler2D regions, glassDepth, backdrop, depthMap, front, volume;
uniform vec2 pixel;
uniform float nearClip, farClip, radius, factor;
varying vec2 coord;
float zAt(sampler2D tex,vec2 p){
  return nearClip*farClip/(farClip-texture2D(tex,p).x*(farClip-nearClip));
}
uniform int stage;
uniform sampler2D filtered;
vec2 readLayer(vec2 p){
  return stage==0?vec2(zAt(front,p),texture2D(volume,p).r):texture2D(filtered,p).rg;
}
float slope(vec2 offset,float z){
  float x=readLayer(coord+offset).x-z;
  float y=z-readLayer(coord-offset).x;
  vec4 center=texture2D(regions,coord);
  vec4 forward=texture2D(regions,coord+offset);
  vec4 backward=texture2D(regions,coord-offset);
  if(all(equal(center.rgb,forward.rgb)))x+=(forward.a-center.a)*radius*.08;
  if(all(equal(center.rgb,backward.rgb)))y+=(center.a-backward.a)*radius*.08;
  return abs(x)<abs(y)?x:y;
}
void main(){
  float raw=zAt(front,coord);
  vec2 data=readLayer(coord);
  float z=data.x;
  if(stage>=0){
    if(raw>=farClip-.1||raw>=zAt(depthMap,coord)){gl_FragColor=vec4(0.);return;}
    if(texture2D(regions,coord).a==0.){gl_FragColor=vec4(data,0.,1.);return;}
    vec2 dir=(stage%2==0?vec2(pixel.x,0.):vec2(0.,pixel.y));
    float sigma=clamp(.5*radius*factor/raw,1.,3.);
    vec2 sum=data;
    float total=1.;
    for(int signIndex=-1;signIndex<=1;signIndex+=2){
      for(int j=1;j<=6;j++){
        if(float(j)>ceil(2.*sigma))break;
        vec2 p=coord+dir*float(signIndex*j);
        vec4 adjacent=texture2D(regions,p);
        if(adjacent.a==0.||any(notEqual(adjacent.rgb,texture2D(regions,coord).rgb)))break;
        if(transmission<1.&&(texture2D(glassDepth,p).x<1.)!=(texture2D(glassDepth,coord).x<1.))break;
        float other=zAt(front,p);
        float delta=(other-raw)*.84/radius;
        if(abs(delta)>2.||other>=zAt(depthMap,p))break;
        float u=float(j)/sigma;
        float w=exp(-.5*(u*u+delta*delta));
        sum+=w*readLayer(p);total+=w;
      }
    }
    gl_FragColor=vec4(sum.x/total,stage<2?sum.y/total:data.y,0.,1.);
    return;
  }
  vec3 col=texture2D(backdrop,coord).rgb;
  if(z>0.&&raw<zAt(depthMap,coord)&&raw<farClip-.1){
    vec2 grad=vec2(slope(vec2(pixel.x,0.),z),slope(vec2(0.,pixel.y),z));
    vec3 n=normalize(vec3(grad*factor/(2.*z),1.));
    vec4 region=texture2D(regions,coord);
    if(region.a==0.){
      vec2 xy=region.rg*2.-1.;
      n=vec3(xy,sqrt(max(0.,1.-dot(xy,xy))));
    }
    vec2 q=coord-n.xy*.016;
    bool inside=min(q.x,q.y)>0.&&max(q.x,q.y)<1.;
    float behind=inside?zAt(depthMap,q):0.;
    col=behind>z&&behind<farClip-.1?texture2D(backdrop,q).rgb:mix(vec3(.025,.12,.21),vec3(.8,.95,1.),.5-.5*n.y);
    float t=data.y;
    vec3 trans=exp(-vec3(3.,1.,.5)*t);
    float fresnel=.02037+.97963*pow(1.-n.z,5.);
    float glint=pow(max(0.,dot(n,normalize(vec3(-.38,.62,.8)))),55.);
    vec3 sky=mix(vec3(.025,.12,.21),vec3(.8,.95,1.),.5+.5*n.y);
    vec3 refracted=mix(vec3(.01,.39,.61),col,trans);
    float strip=pow(max(0.,1.-abs(n.x+.23)),12.)*.32+pow(max(0.,1.-abs(n.x-.37)),18.)*.17;
    col=mix(refracted,sky,fresnel)+glint*vec3(.6,.91,1.)+vec3(.006,.07,.115)+strip*vec3(.7,.96,1.);
  }
  if(transmission<1.&&texture2D(front,coord).r>texture2D(glassDepth,coord).r)
    col=mix(texture2D(backdrop,coord).rgb,col,transmission);
  gl_FragColor=vec4(col,1.);
  #include <colorspace_fragment>
}
