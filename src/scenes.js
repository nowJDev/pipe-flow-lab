// 장면별 카메라와 표면 선택을 관리하고 계산 스냅샷을 Three.js로 그린다.
import {timelines,positionAt} from './simulation/flow/arrow-time.js';
import * as THREE from 'three';
import { details } from './vehicle-details.js';
import { attachFlyCamera } from './fly-camera.js';
import { makePath, radius } from './simulation/pipe/geometry.js';
import { modelGeometry } from './simulation/flow/models.js';
import { heatColor, palette } from './simulation/palette.js';

import { freezeControls, nextLevel, observeFrames } from './display-quality.js';
import { displayEvidence } from './guide/evidence.js';

function createView(container, home, onRender) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.06, 160);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x101e29);
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', container.dataset.cameraLabel);
  canvas.setAttribute('aria-describedby', 'camera-help');
  container.prepend(canvas);
  const stop = attachFlyCamera(camera, canvas, (cause,time) => { atHome = false; render(cause,null,time); });

  const key = new THREE.DirectionalLight(0xfff3db, 2);
  key.position.set(-3, 6, 8);
  scene.add(new THREE.HemisphereLight(0xe4f5ff, 0x536874, 2.15), key);
  const grid = new THREE.GridHelper(126, 168, 0x427381, 0x315362);
  grid.rotation.x = Math.PI / 2;
  grid.position.z = -5;
  grid.material.transparent = true;
  grid.material.opacity = 0.38;
  scene.add(grid);

  const picker=document.getElementById(container.id.replace('-view','-quality'));
  const note=document.getElementById(picker.id+'-note');
  let level=2,history=[],locked=false,rejected,reason='관측 중';
  let restore,sampleP95;
  const monitor=observeFrames(p95=>{
    history.push({p95});
    history=history.slice(-5);
    const next=nextLevel(history,level);
    if(next.level!==level&&next.level!==rejected){
      level=next.level;
      reason=next.reason;
      resetQuality();
      applyQuality(p95);
    }else{
      if(!level&&next.reason.includes('절약'))reason=next.reason;
      describe(p95);
    }
  },{onGap:()=>{history=[];},onSamples:p95=>{sampleP95=p95;describe();}});
  function describe(p95){
    const automatic=picker.value==='auto';
    const actual=automatic?level:Number(picker.value);
    note.textContent=displayEvidence(actual,automatic,locked?'측정 고정':automatic?reason:'자동 권장 '+['절약','일반','고급'][level],p95)
      +' · 픽셀 비율 '+renderer.getPixelRatio()+(sampleP95?' · 계산 갱신 P95 '+sampleP95.toFixed(1)+' ms':'');
  }
  function resetQuality(){
    sampleP95=undefined;
    monitor.reset();
  }
  function lockQuality(value){
    if(value===locked)return;
    locked=value;
    if(locked){
      const controls=[picker,...['arrow-density','arrow-count','arrow-relative'].map(id=>document.getElementById(id))];
      restore=freezeControls(controls);
    }else{
      restore?.();
      restore=null;
    }
    resetQuality();
    describe();
  }
  function applyQuality(p95){
    const previous=renderer.getPixelRatio();
    const actual=picker.value==='auto'?level:Number(picker.value);
    const ratio=Math.min(devicePixelRatio,[1,1.5,2][actual]);
    try{
      if(previous!==ratio)renderer.setPixelRatio(ratio);
    }catch{
      renderer.setPixelRatio(previous);
      rejected=actual;
      reason='해상도 변경 실패 · 이전 비율 유지';
    }
    describe(p95);
    container.dispatchEvent(new CustomEvent('displayquality',{detail:level}));
  }
  picker.onchange=()=>{
    rejected=undefined;
    reason='관측 중';
    resetQuality();applyQuality();render();
  };
  describe();
  let atHome = true;
  function render(cause='input', sampleId, requestedAt=performance.now()) {
    if (!container.clientWidth) return;
    renderer.setClearAlpha(home.orbit ? 0 : 1);
    home.beforeDraw?.(camera);
    renderer.render(scene, camera);
    onRender?.(camera);
    monitor.frame({cause,sampleId,requestedAt,presentedAt:performance.now(),active:!document.hidden,locked});
  }
  function reset() {
    stop();
    const distance = Math.max(home.height, home.width / camera.aspect)
      / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) + 0.8;
    camera.position.set(...home.position).setLength(distance);
    camera.lookAt(0, 0, 0);
    atHome = true;
    render();
  }
  const observer = new ResizeObserver(() => {
    resetQuality();
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    if (atHome) reset();
    else render();
  });
  observer.observe(container);

  const raycaster = new THREE.Raycaster();
  function pick(mesh, onPick, onHover) {
    let start;
    function hit(event) {
      const rect = canvas.getBoundingClientRect();
      raycaster.setFromCamera({
        x: 2 * (event.clientX - rect.left) / rect.width - 1,
        y: 1 - 2 * (event.clientY - rect.top) / rect.height,
      }, camera);
      return raycaster.intersectObject(mesh, false)[0];
    }
    canvas.addEventListener('pointerdown', event => {
      if (event.isPrimary && event.button === 0) start = [event.clientX, event.clientY];
    });
    canvas.addEventListener('pointercancel', () => { start = undefined; });
    canvas.addEventListener('pointerup', event => {
      if (event.isPrimary && event.button === 0 && start
        && Math.hypot(start[0] - event.clientX, start[1] - event.clientY) < 5) {
        const result = hit(event);
        if (result) onPick(result);
      }
      start = undefined;
    });
    if (onHover) {
      canvas.addEventListener('pointermove', event => onHover(event.buttons ? null : hit(event)));
      canvas.addEventListener('pointerleave', () => onHover(null));
    }
  }
  // 차량과 항공기는 카메라가 모델 중심을 돌도록 한다. 짧은 클릭은 기존 표면 조회에 남긴다.
  let orbit;
  canvas.addEventListener('pointerdown', event => {
    if (!home.orbit || event.button !== 0 || !event.isPrimary) return;
    orbit = { x: event.clientX, y: event.clientY, id: event.pointerId,
      origin: new THREE.Spherical().setFromVector3(camera.position) };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId !== orbit?.id) return;
    const dx = event.clientX - orbit.x, dy = event.clientY - orbit.y;
    if (Math.hypot(dx,dy) < 5) return;
    const { radius, phi, theta } = orbit.origin;
    const elevation = THREE.MathUtils.clamp(phi-dy*0.008,0.04,Math.PI-0.04);
    // 길쭉한 모델을 위에서 볼 때도 앞뒤 끝이 화면에 들어오도록 거리를 보정한다.
    const framing = angle => 1 + 0.72 * Math.abs(Math.cos(angle));
    const distance = radius * framing(elevation) / framing(phi);
    camera.position.setFromSphericalCoords(distance, elevation, theta-dx*0.008);
    camera.lookAt(0,0,0);
    atHome = false;
    render();
  });
  canvas.addEventListener('lostpointercapture', () => { orbit = null; });
  function dispose() {
    stop();
    observer.disconnect();
    scene.traverse(obj => {
      obj.geometry?.dispose();
      obj.material?.dispose();
      if (obj.isInstancedMesh) obj.dispose();
    });
    renderer.dispose();
  }
  return { scene, grid, render, pick, reset, dispose, resetQuality, lockQuality };
}

function pipeGeometry(frames, nphi) {
  const geometry = new THREE.BufferGeometry();
  const points = [], normals = [], uv = [], indices = [];
  const stride = nphi + 1;
  frames.forEach(({ center, N, B }, i) => {
    for (let j = 0; j <= nphi; j++) {
      const angle = 2 * Math.PI * (j % nphi) / nphi;
      const n = N.clone().multiplyScalar(Math.cos(angle)).addScaledVector(B, Math.sin(angle));
      normals.push(...n.toArray());
      points.push(...center.clone().addScaledVector(n, radius).toArray());
      uv.push(i / (frames.length - 1), j / nphi);
      const a = i * stride + j;
      if (i && j) indices.push(a-stride-1, a-stride, a, a-stride-1, a, a-1);
    }
  });
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  return geometry;
}

function pipeMaterial(texture, axis) {
  return new THREE.ShaderMaterial({
    uniforms: { field: { value: texture }, range: { value: new THREE.Vector2(20, 80) },
      axialPositions:{value:axis}, hasAxis:{value:false},
      ramp: { value: palette.map(hex => new THREE.Color(hex)) } },
    vertexShader: `
      varying vec2 surfaceUV;
      varying vec3 surfaceNormal;
      void main() {
        surfaceUV = uv;
        surfaceNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform sampler2D field;
      uniform sampler2D axialPositions;
      uniform bool hasAxis;
      float rowAt(float u,int last) {
        if(u<=0.)return 0.;
        if(u>=1.)return float(last);
        int lo=0, hi=last;
        float a=0., b=1.;
        while(hi-lo>1){
          int mid=(lo+hi)/2;
          float x=texelFetch(axialPositions,ivec2(mid,0),0).r;
          if(x<=u){lo=mid;a=x;}
          else{hi=mid;b=x;}
        }
        return float(lo)+(u-a)/(b-a);
      }
      uniform vec2 range;
      uniform vec3 ramp[6];
      varying vec2 surfaceUV;
      varying vec3 surfaceNormal;
      float readCell(vec2 cell, vec2 size) {
        return texture2D(field, (cell + .5) / size).r;
      }
      void main() {
        vec2 size = vec2(textureSize(field, 0));
        vec2 p = surfaceUV.yx * size - .5;
        if(hasAxis)p.y=rowAt(surfaceUV.x,int(size.y)-1);
        vec2 i = floor(p), f = fract(p);
        float a = mix(readCell(i, size), readCell(i + vec2(1,0), size), f.x);
        float b = mix(readCell(i + vec2(0,1), size), readCell(i + vec2(1,1), size), f.x);
        float t = 5. * clamp((mix(a,b,f.y) - range.x) / (range.y - range.x), 0., 1.);
        int k = min(4, int(t));
        vec3 color = mix(ramp[k], ramp[k+1], t - float(k));
        vec3 n = normalize(surfaceNormal);
        float light = max(0., dot(n, normalize(vec3(-.35, .65, .75))));
        gl_FragColor = vec4(color * (.47 + .64 * light) + .17 * pow(light, 18.), 1.);
        #include <colorspace_fragment>
      }`,
  });
}

export function createPipeView(container, marker, grid, select, hover) {
  const { ns, nphi } = grid;
  const home = { width: 16, height: 7, position: [0.12, 0.15, 1] };
  let frames, anchor;
  const view = createView(container, home, camera => {
    if (!anchor) { marker.hidden = true; return; }
    const p = anchor.clone().project(camera);
    marker.hidden = Math.abs(p.z) > 1 || Math.abs(p.x) > 0.96 || Math.abs(p.y) > 0.92;
    marker.style.left = ((p.x + 1) * 50) + '%';
    marker.style.top = ((1 - p.y) * 50) + '%';
  });
  const texture = new THREE.DataTexture(new Float32Array(ns * nphi), nphi, ns, THREE.RedFormat, THREE.FloatType);
  texture.wrapS = THREE.RepeatWrapping;
  const axis = new THREE.DataTexture(new Float32Array(ns+3),ns+3,1,THREE.RedFormat,THREE.FloatType);
  axis.needsUpdate=true;
  let lastAxis;
  const tube = new THREE.Mesh(new THREE.BufferGeometry(), pipeMaterial(texture,axis));
  const ends = [-1, 1].map(() => {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.13, radius * 1.13, 0.023, 48),
      new THREE.MeshStandardMaterial({ color: 0x91aab9, roughness: 0.4, metalness: 0.42 }));
    const disk = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.84, 48),
      new THREE.MeshBasicMaterial({ color: 0x112432 }));
    disk.position.y = 0.0116;
    disk.rotation.x = -Math.PI / 2;
    ring.add(disk);
    return ring;
  });
  view.scene.add(tube, ...ends);
  view.pick(tube, hit => select(hit.uv.x, hit.uv.y % 1), hit => hover(hit?.uv));
  function preset(id) {
    const coil = id === 'coil';
    Object.assign(home, coil ? { width: 9, height: 9, position: [1, 0.28, 1] }
      : { width: 16, height: 7, position: [0.12, 0.15, 1] });
    frames = makePath(id, 2 * ns).frames;
    tube.geometry.dispose();
    tube.geometry = pipeGeometry(frames, nphi);
    tube.scale.setScalar(coil ? 7.5 : 4.8);
    ends.forEach((ring, i) => {
      const { center, T } = frames.at(i === 0 ? 0 : -1);
      const outward = T.clone().multiplyScalar(i === 0 ? -1 : 1);
      ring.position.copy(center).addScaledVector(outward, 0.0115).multiply(tube.scale);
      ring.scale.copy(tube.scale);
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), outward);
    });
    anchor = null;
    view.reset();
  }
  function update(values, config, source, sampleId) {
    if(lastAxis!==values.axis){
      lastAxis=values.axis;
      if(lastAxis){
        axis.image.data.set(lastAxis);
        axis.needsUpdate=true;
      }
      tube.material.uniforms.hasAxis.value=Boolean(lastAxis);
    }
    if(texture.image.height!==values.length/nphi){
      texture.dispose();
      texture.image.height=values.length/nphi;
    }
    texture.image.data = values;
    texture.needsUpdate = true;
    tube.material.uniforms.range.value.set(config.base, config.peak);
    anchor = null;
    if (source) {
      const s = source.u * (frames.length - 1);
      const phi = source.v * 2 * Math.PI;
      const at = ({ center, N, B }) => center.clone().addScaledVector(N, radius * Math.cos(phi))
        .addScaledVector(B, radius * Math.sin(phi));
      anchor = at(frames[Math.floor(s)]).lerp(at(frames[Math.ceil(s)]), s % 1).multiply(tube.scale);
    }
    view.render('sample',sampleId);
  }
  return { preset, update, resetQuality:view.resetQuality, reset: view.reset, dispose() { texture.dispose(); axis.dispose(); view.dispose(); } };
}

export function createFlowView(container, read) {
  const standard = { width: 15, height: 9.7, position: [0.36, 0.46, 1] };
  const home = { ...standard };
  const view = createView(container, home);
  let trim, painted = false, modelId;
  const rim = new THREE.DirectionalLight(0xd0e8ff, 2.1);
  rim.position.set(2, 4, -6);
  view.scene.add(rim);
  const group = new THREE.Group();
  group.scale.setScalar(4.25);
  view.scene.add(group);
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.59, metalness: 0.08,
  }));
  const lines = new THREE.LineSegments(new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0x71dbe4, transparent: true, opacity: 0.55 }));
  const arrows = new THREE.InstancedMesh(new THREE.ConeGeometry(0.014, 0.052, 7),
    new THREE.MeshBasicMaterial({ color: 0xb2edf0 }), 600);
  arrows.frustumCulled = false;
  arrows.count = 0;
  group.add(mesh, lines, arrows);
  let selected, snapshot, playing, animation, last, progress = 0;
  const arrow = new THREE.Object3D();
  const dir = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  function report() {
    if (!snapshot || !selected) { read(null); return; }
    const { face: { a, b, c }, barycoord } = selected;
    const ids = [a, b, c];
    const w = barycoord.toArray();
    if (ids.some((i, j) => w[j] > 0 && !snapshot.surfaceValid[i])) read('계산 범위 밖 · 유효 표본 부족');
    else {
      const cp = ids.reduce((sum, i, j) => w[j] > 0 ? sum + snapshot.Cp[i] * w[j] : sum, 0);
      if (Number.isFinite(cp)) read(cp.toFixed(3), cp);
      else read('계산 범위 밖 · 보간값 오류');
    }
  }
  view.pick(mesh, hit => { selected = hit; report(); });

  let perLine=5,relative=true,tracks=[];
  const eye=new THREE.Vector3(),previous=new THREE.Vector3();
  home.beforeDraw = camera => {
    camera.updateMatrixWorld();
    const unitPixel=2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))/container.clientHeight;
    arrows.count = 0;
    if (snapshot) {
      const { linePositions: points, lineOffsets: offsets } = snapshot;
      for (let i = 0; i < offsets.length - 1; i++) {
        const t=tracks[i];
        if (!t) continue;
        const duration=t.at(-1);
        let placed=false;
        for (let j=0;j<perLine;j++) {
          const s=positionAt(t,(progress+(.193*i+j/perLine)*duration)%duration);
          const k = (offsets[i] + Math.floor(s)) * 3;
          arrow.position.fromArray(points, k);
          dir.fromArray(points, k + 3).sub(arrow.position);
          arrow.position.addScaledVector(dir, s % 1);
          eye.copy(arrow.position).multiplyScalar(group.scale.x).applyMatrix4(camera.matrixWorldInverse);
          if(-eye.z<=camera.near)continue;
          const pixel=-eye.z*unitPixel/group.scale.x;
          const size=THREE.MathUtils.clamp(.052*(home.orbit?.43:1)/pixel,5,13);
          arrow.scale.setScalar(size*pixel/.052);
          eye.applyMatrix4(camera.projectionMatrix);
          eye.x*=container.clientWidth/2;
          eye.y*=container.clientHeight/2;
          if(placed&&Math.hypot(eye.x-previous.x,eye.y-previous.y)<size)continue;
          previous.copy(eye);
          placed=true;
          arrow.quaternion.setFromUnitVectors(up, dir.normalize());
          arrow.updateMatrix();
          arrows.setMatrixAt(arrows.count++, arrow.matrix);
        }
      }
      arrows.instanceMatrix.needsUpdate = true;
    }
  };
  function configureArrows(count,bySpeed,sampleId) {
    perLine=count;
    relative=bySpeed;
    tracks=snapshot?timelines(snapshot,relative):[];
    view.render(sampleId?'sample':'input',sampleId);
  }
  function frame(time) {
    if (last !== undefined) progress += (time-last)/1000;
    last = time;
    view.render('lines',null,time);
    animation = requestAnimationFrame(frame);
  }
  function setPlaying(next) {
    playing = next;
    if (playing && snapshot) {
      animation ??= requestAnimationFrame(frame);
    } else {
      cancelAnimationFrame(animation);
      animation = last = undefined;
    }
  }
  const color = new THREE.Color();
  function update(data) {
    snapshot = data;
    const colors = mesh.geometry.attributes.color;
    for (let i = 0; i < colors.count; i++) {
      if (data?.surfaceValid[i]) heatColor((data.Cp[i]- (data.mapMin??-2))/((data.mapMax??2)-(data.mapMin??-2)),color);
      else color.set(0x77929e);
      colors.setXYZ(i, color.r, color.g, color.b);
    }
    colors.needsUpdate = true;
    lines.geometry.dispose();
    lines.geometry = new THREE.BufferGeometry();
    if (data) {
      const { linePositions: p, lineOffsets: offsets } = data;
      const indices = [];
      for (let i = 1; i < offsets.length; i++) {
        for (let j = offsets[i-1]; j < offsets[i] - 1; j++) indices.push(j, j + 1);
      }
      lines.geometry.setAttribute('position', new THREE.BufferAttribute(p.subarray(0, 3 * offsets.at(-1)), 3));
      lines.geometry.setIndex(indices);
    }
    lines.visible = Boolean(data) && !painted;
    report();
    configureArrows(perLine,relative,data&&[data.jobId,data.planEpoch,data.steps].join('/'));
    setPlaying(playing);
  }
  function paint(value) {
    painted = value;
    lines.visible = Boolean(snapshot) && !value;
    arrows.visible = !value;
    mesh.material.vertexColors = !value;
    mesh.material.color.set(value ? modelId === 'car' ? 0x4387ba : 0xdde7f4 : 0xffffff);
    mesh.material.metalness = value ? 0.29 : 0.08;
    mesh.material.roughness = value ? 0.28 : 0.59;
    mesh.material.needsUpdate = true;
    rim.visible = value;
    view.grid.visible = !home.orbit;
    container.classList.toggle('vehicle', home.orbit);
    view.render();
  }
  function model(id, enabled) {
    const changed = modelId !== id;
    if (changed) selected = null;
    const prev = selected && mesh.geometry.userData.ranges.find(
      r => selected.faceIndex>=r.first && selected.faceIndex<r.first+r.count);
    modelId = id;
    home.orbit = id === 'car' || id === 'plane';
    arrow.scale.setScalar(home.orbit ? 0.43 : 1);
    if (trim) {
      group.remove(trim);
      trim.children.forEach(part => { part.geometry.dispose(); part.material.dispose(); });
    }
    trim = details(id,enabled);
    group.add(trim);
    Object.assign(home, id === 'car' ? { width: 6.1, height: 3.35, position: [-0.76, 0.36, 1] }
      : id === 'plane' ? { width: 6.25, height: 3.6, position: [-0.84, 0.77, 1] } : standard);
    mesh.geometry.dispose();
    mesh.geometry = modelGeometry(id,enabled);
    if (prev) {
      const range = mesh.geometry.userData.ranges.find(r=>r.id===prev.id);
      if (!range) selected = null;
      else {
        selected.faceIndex += range.first-prev.first;
        const i = 3*selected.faceIndex, ix = mesh.geometry.index.array;
        selected.face = { a:ix[i], b:ix[i+1], c:ix[i+2] };
      }
    }
    const count = mesh.geometry.attributes.position.count;
    mesh.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    update(null);
    if (changed) view.reset();
    return count;
  }
  return { model, paint, update, setPlaying, configureArrows, resetQuality:view.resetQuality, lockQuality:view.lockQuality, ranges:()=>mesh.geometry.userData.ranges, reset: view.reset,
    dispose() { setPlaying(false); view.dispose(); } };
}
