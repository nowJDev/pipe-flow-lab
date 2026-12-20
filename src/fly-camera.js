// 우클릭 시선 회전과 WASD·QE 이동을 처리한다.
import { Euler, MathUtils, Vector3 } from 'three';

const movementKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight']);
const lookOrder = 'YXZ';

export function driveCamera(camera, keys, seconds) {
  const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
  const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
  const rise = Number(keys.has('KeyE')) - Number(keys.has('KeyQ'));
  const velocity = new Vector3(right, 0, -forward).applyQuaternion(camera.quaternion);
  velocity.y += rise;
  const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 13 : 5;
  camera.position.addScaledVector(velocity.normalize(), speed * seconds);
}

export function attachFlyCamera(camera, canvas, render) {
  const keys = new Set();
  const angles = new Euler(0, 0, 0, lookOrder);
  const direction = new Vector3();
  let drag;
  let frame;
  let previous;

  function stopMovement() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    previous = undefined;
  }

  function move(time) {
    if (previous !== undefined) {
      driveCamera(camera, keys, Math.min((time - previous) / 1000, 0.05));
      render('camera',time);
    }
    previous = time;
    frame = requestAnimationFrame(move);
  }

  function endLook() {
    drag = undefined;
    canvas.removeAttribute('data-looking');
  }

  function stop() {
    const pointerId = drag?.id;
    endLook();
    if (pointerId !== undefined && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    keys.clear();
    stopMovement();
  }

  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button === 0 || event.button === 2) canvas.focus({ preventScroll: true });
    if (event.button !== 2 || !event.isPrimary) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setAttribute('data-looking', '');
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    angles.setFromQuaternion(camera.quaternion, lookOrder);
    angles.y -= (event.clientX - drag.x) * 0.004;
    const pitch = angles.x - (event.clientY - drag.y) * 0.004;
    angles.x = MathUtils.clamp(pitch, -Math.PI / 2 + 0.035, Math.PI / 2 - 0.035);
    angles.z = 0;
    camera.quaternion.setFromEuler(angles);
    drag.x = event.clientX;
    drag.y = event.clientY;
    render();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, (event) => {
      if (drag?.id === event.pointerId) endLook();
    });
  }

  canvas.addEventListener('keydown', (event) => {
    if (event.code === 'Escape') {
      canvas.blur();
      return;
    }
    if (!movementKeys.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    keys.add(event.code);
    if (frame === undefined && !event.code.startsWith('Shift')) frame = requestAnimationFrame(move);
  });

  canvas.addEventListener('keyup', ({ code }) => {
    keys.delete(code);
    if ([...keys].every((key) => key.startsWith('Shift'))) stopMovement();
  });

  canvas.addEventListener('wheel', (event) => {
    if (document.activeElement !== canvas || event.ctrlKey) return;
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
    camera.getWorldDirection(direction);
    camera.position.addScaledVector(direction, MathUtils.clamp(-pixels * 0.012, -2, 2));
    render();
  }, { passive: false });

  canvas.addEventListener('blur', stop);
  window.addEventListener('blur', stop);
  return stop;
}
