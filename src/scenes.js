// 배관의 색상과 설비 주변 유선을 렌더링하는 Three.js 장면을 구성한다.
import * as THREE from 'three';
import { attachFlyCamera } from './fly-camera.js';
import {
  bodyRadius, makeStreamline, metrics, palette, pressureRange,
  segmentAt, segmentMidpoint, segments, surfacePressure,
} from './demo-data.js';

const stops = palette.map(([at, hex]) => ({ at, color: new THREE.Color(hex) }));
const background = 0x101e29;
const up = new THREE.Vector3(0, 1, 0);
const color = new THREE.Color();

function heatColor(value, [min, max]) {
  const progress = THREE.MathUtils.clamp((value - min) / (max - min), 0, 1);
  const index = stops.findIndex(({ at }) => at >= progress);
  const low = stops[Math.max(index - 1, 0)];
  const high = stops[index];
  const blend = high.at === low.at ? 0 : (progress - low.at) / (high.at - low.at);
  return color.copy(low.color).lerp(high.color, blend);
}

function createView(container, { position, width, height, onRender }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.08, 160);
  const homeDirection = new THREE.Vector3(...position).normalize();
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(background);
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', container.dataset.cameraLabel);
  canvas.setAttribute('aria-describedby', 'camera-help');
  container.prepend(canvas);
  const stopNavigation = attachFlyCamera(camera, canvas, render);

  const ambient = new THREE.HemisphereLight(0xe4f5ff, 0x344854, 2.0);
  const key = new THREE.DirectionalLight(0xfff3db, 2.15);
  key.position.set(-3, 6, 8);
  const fill = new THREE.DirectionalLight(0x8bcfea, 0.85);
  fill.position.set(5, -2, -4);
  scene.add(ambient, key, fill);

  const pointer = new THREE.Vector2();
  const raycaster = new THREE.Raycaster();
  function render() {
    renderer.render(scene, camera);
    onRender?.(camera);
  }
  function reset() {
    stopNavigation();
    const distance = Math.max(height, width / camera.aspect)
      / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) + 0.8;
    camera.position.copy(homeDirection).multiplyScalar(distance);
    camera.lookAt(0, 0, 0);
    render();
  }
  let sized = false;
  const resizeObserver = new ResizeObserver(() => {
    const panelWidth = container.clientWidth;
    const panelHeight = container.clientHeight;
    if (!panelWidth || !panelHeight) return;
    camera.aspect = panelWidth / panelHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(panelWidth, panelHeight, false);
    if (sized) {
      render();
    } else {
      sized = true;
      reset();
    }
  });
  resizeObserver.observe(container);

  function pick(mesh, onPick) {
    let start;
    renderer.domElement.addEventListener('pointerdown', (event) => {
      if (event.isPrimary && event.button === 0) start = [event.clientX, event.clientY];
    });
    renderer.domElement.addEventListener('pointercancel', () => { start = undefined; });
    renderer.domElement.addEventListener('pointerup', (event) => {
      const wasClick = event.isPrimary && event.button === 0 && start
        && Math.hypot(start[0] - event.clientX, start[1] - event.clientY) < 5;
      start = undefined;
      if (!wasClick) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObject(mesh, false)[0];
      if (hit) onPick(hit);
    });
  }

  return { scene, render, pick, reset };
}

function addGrid(scene, z, extent = 14) {
  const vertices = [];
  for (let line = -extent; line <= extent; line += 0.75) {
    vertices.push(line, -extent, z, line, extent, z, -extent, line, z, extent, line, z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  scene.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color: 0x4b7182, transparent: true, opacity: 0.24, depthWrite: false,
  })));
}

function pipePath(points, radius) {
  const vertices = points.map((point) => new THREE.Vector3(...point));
  const path = new THREE.CurvePath();
  let start = vertices[0];
  for (let index = 1; index < vertices.length - 1; index += 1) {
    const corner = vertices[index];
    const enter = corner.clone().lerp(vertices[index - 1], Math.min(radius / corner.distanceTo(vertices[index - 1]), 0.45));
    const exit = corner.clone().lerp(vertices[index + 1], Math.min(radius / corner.distanceTo(vertices[index + 1]), 0.45));
    path.add(new THREE.LineCurve3(start, enter));
    path.add(new THREE.QuadraticBezierCurve3(enter, corner, exit));
    start = exit;
  }
  path.add(new THREE.LineCurve3(start, vertices.at(-1)));
  return path;
}

function makeTube(path, radius, material, resolution = 100) {
  return new THREE.Mesh(new THREE.TubeGeometry(path, resolution, radius, 16, false), material);
}

function addCollar(scene, path, at, radius, width, material) {
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 20), material);
  collar.position.copy(path.getPointAt(at));
  collar.quaternion.setFromUnitVectors(up, path.getTangentAt(at).normalize());
  scene.add(collar);
}

export function createPipeView(container, marker, onSelect) {
  const anchor = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const path = pipePath([
    [-7, -1.55, 0], [-4.6, -1.55, 0], [-4.6, 1.85, 0],
    [0.6, 1.85, 0], [0.6, -0.75, 0], [7, -0.75, 0],
  ], 1.0);
  const view = createView(container, {
    position: [0.3, 0.9, 19], width: 16.0, height: 7.8,
    onRender(camera) {
      projected.copy(anchor).project(camera);
      marker.style.left = ((projected.x + 1) * 50) + '%';
      marker.style.top = ((1 - projected.y) * 50) + '%';
      marker.hidden = projected.z < -1 || projected.z > 1
        || Math.abs(projected.x) > 0.83 || Math.abs(projected.y) > 0.73;
    },
  });

  addGrid(view.scene, -2);
  const frameMaterial = new THREE.MeshStandardMaterial({ color: 0x354c5c, roughness: 0.69, metalness: 0.25 });
  const rails = [
    [[-7.6, -2.95, -1.55], [7.6, -2.95, -1.55]],
    [[-7.6, 3.0, -1.55], [7.6, 3.0, -1.55]],
    [[-7.6, 0.05, -1.56], [7.6, 0.05, -1.56]],
    ...[-6.25, -3.0, 0, 3.0, 6.25].map((x) => [[x, -3.28, -1.55], [x, 3.28, -1.55]]),
  ];
  for (const points of rails) {
    const start = new THREE.Vector3(...points[0]);
    const end = new THREE.Vector3(...points[1]);
    const vertical = start.x === end.x;
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(vertical ? 0.19 : end.x - start.x, vertical ? end.y - start.y : 0.13, 0.13),
      frameMaterial,
    );
    rail.position.copy(start).lerp(end, 0.5);
    view.scene.add(rail);
  }
  const infrastructure = new THREE.MeshStandardMaterial({ color: 0x506f7e, roughness: 0.5, metalness: 0.28 });
  const utilities = [
    [[-7.4, 0.05, -0.78], [-5.9, 0.05, -0.78], [-5.9, 2.78, -0.78], [2.5, 2.78, -0.78], [2.5, -2.3, -0.78], [7.4, -2.3, -0.78]],
    [[-7.4, -2.37, -0.84], [-2.56, -2.37, -0.84], [-2.56, 0.56, -0.84], [4.9, 0.56, -0.84], [4.9, 2.6, -0.84], [7.4, 2.6, -0.84]],
  ];
  for (const points of utilities) view.scene.add(makeTube(pipePath(points, 0.45), 0.12, infrastructure));

  const tube = makeTube(path, 0.37, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.39, metalness: 0.1,
  }), 240);
  const geometry = tube.geometry;
  const coordinates = geometry.getAttribute('uv');
  const colors = new THREE.BufferAttribute(new Float32Array(coordinates.count * 3), 3);
  geometry.setAttribute('color', colors);
  view.scene.add(tube);

  const metal = new THREE.MeshStandardMaterial({ color: 0x9fb0b8, roughness: 0.45, metalness: 0.45 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x3d545d, roughness: 0.57 });
  for (const at of [0.012, 0.09, 0.32, 0.48, 0.79, 0.91, 0.988]) {
    addCollar(view.scene, path, at, 0.43, 0.13, darkMetal);
    addCollar(view.scene, path, at - 0.005, 0.45, 0.065, metal);
    addCollar(view.scene, path, at + 0.005, 0.45, 0.065, metal);
  }

  const halo = new THREE.Mesh(
    new THREE.TorusGeometry(0.405, 0.021, 8, 38),
    new THREE.MeshBasicMaterial({ color: 0xeaf5f6 }),
  );
  view.scene.add(halo);
  const normal = new THREE.Vector3(0, 0, 1);

  function setMetric(key) {
    for (let vertex = 0; vertex < coordinates.count; vertex += 1) {
      const progress = coordinates.getX(vertex);
      const left = segmentAt(progress - 0.012);
      const right = segmentAt(progress + 0.012);
      const blend = left === right ? 0 : THREE.MathUtils.smoothstep(progress, right.start - 0.012, right.start + 0.012);
      const value = THREE.MathUtils.lerp(left[key], right[key], blend);
      const { r, g, b } = heatColor(value, metrics[key].range);
      colors.setXYZ(vertex, r, g, b);
    }
    colors.needsUpdate = true;
    view.render();
  }

  function select(segment) {
    const at = segmentMidpoint(segment);
    halo.position.copy(path.getPointAt(at));
    halo.quaternion.setFromUnitVectors(normal, path.getTangentAt(at).normalize());
    anchor.copy(halo.position).add(new THREE.Vector3(0, 0.42, 0.27));
    view.render();
  }

  view.pick(tube, ({ uv }) => onSelect(segmentAt(uv.x)));
  return { select, setMetric, reset: view.reset };
}

export function createFlowView(container, onSelect) {
  const view = createView(container, { position: [0.1, 0.82, 19], width: 16.4, height: 8.1 });
  addGrid(view.scene, -3.36);

  const sphereGeometry = new THREE.SphereGeometry(bodyRadius, 64, 36);
  const vertices = sphereGeometry.getAttribute('position');
  const colors = new THREE.BufferAttribute(new Float32Array(vertices.count * 3), 3);
  for (let vertex = 0; vertex < vertices.count; vertex += 1) {
    const { r, g, b } = heatColor(surfacePressure(vertices.getX(vertex)), pressureRange);
    colors.setXYZ(vertex, r, g, b);
  }
  sphereGeometry.setAttribute('color', colors);
  const sphere = new THREE.Mesh(sphereGeometry, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.53, metalness: 0.09,
  }));
  view.scene.add(sphere);
  view.pick(sphere, ({ point }) => onSelect(surfacePressure(sphere.worldToLocal(point).x)));

  const wireSphere = new THREE.SphereGeometry(bodyRadius + 0.006, 20, 13);
  const wire = new THREE.LineSegments(new THREE.WireframeGeometry(wireSphere), new THREE.LineBasicMaterial({
    color: 0xd4f3f3, transparent: true, opacity: 0.10, depthWrite: false,
  }));
  wireSphere.dispose();
  view.scene.add(wire);

  const fields = [
    [-3.4, -0.3], [-2.9, 0.14], [-2.41, 0.24], [-1.95, 0.22], [-1.58, 0.72], [-0.98, 0.86],
    [0.98, 0.86], [1.58, 0.72], [1.95, 0.22], [2.41, 0.24], [2.9, 0.14], [3.4, -0.3],
    [-0.5, -0.95], [0.5, -0.95],
  ];
  const lineMaterial = new THREE.LineBasicMaterial({ color: 0x7bcbd7, transparent: true, opacity: 0.62 });
  const curves = fields.map(([y, z]) => {
    const points = makeStreamline(y, z).map((point) => new THREE.Vector3(...point));
    const curve = new THREE.CatmullRomCurve3(points);
    view.scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), lineMaterial));
    return curve;
  });

  const arrowsPerLine = 3;
  const arrows = new THREE.InstancedMesh(
    new THREE.ConeGeometry(0.056, 0.21, 7),
    new THREE.MeshBasicMaterial({ color: 0xb2edf0 }),
    curves.length * arrowsPerLine,
  );
  arrows.frustumCulled = false;
  view.scene.add(arrows);
  const arrow = new THREE.Object3D();
  const tangent = new THREE.Vector3();
  let progress = 0;
  let previousTime;
  let animation;
  function renderArrows() {
    curves.forEach((curve, index) => {
      for (let arrowIndex = 0; arrowIndex < arrowsPerLine; arrowIndex += 1) {
        const at = (progress + index * 0.131 + arrowIndex / arrowsPerLine) % 1;
        curve.getPoint(at, arrow.position);
        curve.getTangent(at, tangent);
        arrow.quaternion.setFromUnitVectors(up, tangent);
        arrow.updateMatrix();
        arrows.setMatrixAt(index * arrowsPerLine + arrowIndex, arrow.matrix);
      }
    });
    arrows.instanceMatrix.needsUpdate = true;
    view.render();
  }
  function frame(time) {
    if (previousTime !== undefined) {
      progress = (progress + Math.min(time - previousTime, 60) * 0.000093) % 1;
    }
    previousTime = time;
    renderArrows();
    animation = requestAnimationFrame(frame);
  }
  function setPlaying(playing) {
    if (playing && animation === undefined) {
      animation = requestAnimationFrame(frame);
    } else if (!playing && animation !== undefined) {
      cancelAnimationFrame(animation);
      animation = undefined;
      previousTime = undefined;
    }
  }

  renderArrows();
  return { setPlaying, reset: view.reset };
}
