// Keyboard + pointer-lock mouse look. Camera yaw 0 faces -Z (the course).
import { settings } from '../ui/settings.ts';
export const input = {
  forward: 0, right: 0, yaw: 0, pitch: -0.12, respawn: false, skip: false, cycle: false, emote: null as null | 'jump' | 'dive',
  /** The Hunt: E held (capture hold / hide toggle on press), Q pressed (pulse), Shift held (sprint), C held (crouch). */
  interact: false, interactPressed: false, pulse: false, sprint: false, crouch: false,
  /** Decision 083 (Agawan Base): Space or Left Shift was pressed; latched until a movement step uses it. */
  boostTap: false,
};

const held = new Set<string>();
function update() {
  input.forward = (held.has('KeyW') || held.has('ArrowUp') ? 1 : 0) - (held.has('KeyS') || held.has('ArrowDown') ? 1 : 0);
  input.right = (held.has('KeyD') || held.has('ArrowRight') ? 1 : 0) - (held.has('KeyA') || held.has('ArrowLeft') ? 1 : 0);
  input.interact = held.has('KeyE');
  input.sprint = held.has('ShiftLeft') || held.has('ShiftRight');
  input.crouch = held.has('KeyC') || held.has('ControlLeft');
}

export function attachInput(canvas: HTMLElement): () => void {
  const down = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    held.add(e.code);
    if (e.code === 'KeyR') input.respawn = true;
    if (e.code === 'Space' || e.code === 'Enter') input.skip = true;
    // Owner (17 Dec 2026): no "just for fun" jump or dive in any stage, so Space and E no longer send lobby emotes.
    if (e.code === 'KeyE' && !e.repeat) input.interactPressed = true;
    if ((e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') && !e.repeat) input.boostTap = true; // Agawan Base boost (decision 083)
    if ((e.code === 'KeyQ' || e.code === 'KeyF') && !e.repeat) input.pulse = true;
    if (e.code === 'Tab' || e.code === 'KeyT') { input.cycle = true; e.preventDefault(); }
    update();
  };
  const up = (e: KeyboardEvent) => { held.delete(e.code); update(); };
  const blur = () => { held.clear(); update(); }; // never keep walking after the tab loses focus
  const click = () => { if (document.pointerLockElement !== canvas) canvas.requestPointerLock?.(); };
  const move = (e: MouseEvent) => {
    if (document.pointerLockElement !== canvas) return;
    input.yaw -= e.movementX * 0.0025 * settings.sensitivity;
    const dy = e.movementY * 0.002 * settings.sensitivity * (settings.invertY ? -1 : 1);
    input.pitch = Math.max(-0.6, Math.min(0.35, input.pitch - dy));
  };
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', blur);
  canvas.addEventListener('click', click);
  window.addEventListener('mousemove', move);
  return () => {
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    window.removeEventListener('blur', blur);
    canvas.removeEventListener('click', click);
    window.removeEventListener('mousemove', move);
  };
}
