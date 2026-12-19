// D3Q19 보조 장면을 입력과 크기 변경 때만 그리고 문맥 손실 시 SVG로 전환한다.
import * as THREE from 'three';

export function mountLattice(host, model) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label','D3Q19 방향 모형 · 아래에서 방향 선택과 회전 가능');
  const context = canvas.getContext('webgl2', { antialias: true, alpha: true });
  if (!context) throw Error('보조 WebGL 문맥 부족');
  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-2,2,2,-2,0.1,12);
  camera.position.z = 5;
  const center = new THREE.SphereGeometry(.11,20,12);
  const shaft = new THREE.CylinderGeometry(.017,.017,1,10);
  const tip = new THREE.ConeGeometry(.072,.20,16);
  const arrows = model.items.map(({ xyz },i) => {
    const group = new THREE.Group();
    const material = new THREE.MeshBasicMaterial();
    if (i === 0) group.add(new THREE.Mesh(center,material));
    else {
      const dir = new THREE.Vector3(...xyz);
      const size = dir.length();
      const line = new THREE.Mesh(shaft,material);
      line.scale.y = size - .16;
      line.position.y = line.scale.y / 2;
      const head = new THREE.Mesh(tip,material);
      head.position.y = size - .10;
      group.add(line,head);
      group.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),dir.normalize());
    }
    scene.add(group);
    return material;
  });
  function draw() {
    scene.rotation.set(model.pitch,model.yaw,0,'XYZ');
    arrows.forEach((material,i) => material.color.set(model.color(i)));
    renderer.render(scene,camera);
  }
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    const scale = 1.64 / Math.min(w,h);
    camera.right = w*scale;
    camera.left = -camera.right;
    camera.top = h*scale;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    renderer.setSize(w,h,false);
    draw();
  }
  canvas.addEventListener('webglcontextlost', model.lost);
  host.replaceChildren(canvas);
  return { draw, resize, dispose() {
    canvas.removeEventListener('webglcontextlost',model.lost);
    for (const resource of [center,shaft,tip,...arrows]) resource.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  } };
}
