// Ibayo controller: gamepad + keyboard input, locomotion & jump physics, arm-puppet mode,
// return-to-home, front-facing operator camera, live settings, remapping, overlay sync.
import * as THREE from 'three';

// ---------- settings (label, min, max, step, default) ----------
export const SCHEMA = [
  { group: 'Movement & physics', items: [
    ['walkSpeed', 'Walking speed', .5, 5, .1, 2.0],
    ['runSpeed', 'Running speed', 2, 12, .1, 5.5],
    ['accel', 'Acceleration', 1, 40, .5, 9],
    ['stopping', 'Stopping speed', 1, 40, .5, 14],
    ['turnSpeed', 'Turning speed', 1, 25, .5, 9],
    ['weight', 'Movement weight', .4, 3, .05, 1],
    ['blend', 'Animation blending', 1, 20, .5, 7],
    ['stride', 'Step rate', .5, 3, .05, 1.35],
    ['jumpStrength', 'Jump strength', 2, 16, .1, 7.5],
    ['gravity', 'Gravity', 5, 60, .5, 24],
    ['runMode', 'Run with', ['button', 'Hold run button'], ['stick', 'Push stick all the way']],
    ['controlStyle', 'Stick direction', ['camera', 'Up = away from camera'], ['mirror', 'Up = toward camera']],
  ]},
  { group: 'Arm puppet', items: [
    ['armSens', 'Arm sensitivity', .3, 2, .05, 1],
    ['armSmooth', 'Arm smoothness', 0, .95, .01, .5],
    ['armReach', 'Arm reach', .5, 1, .01, .92],
    ['armBlend', 'Switch speed', 1, 20, .5, 8],
  ]},
  { group: 'Sticks', items: [
    ['leftDead', 'Left stick dead zone', 0, .5, .01, .15],
    ['rightDead', 'Right stick dead zone', 0, .5, .01, .15],
    ['leftSens', 'Left stick sensitivity', .5, 2, .05, 1],
    ['rightSens', 'Right stick sensitivity', .2, 4, .05, 1.2],
    ['curve', 'Stick response curve', 1, 3, .1, 1.4],
    ['invertY', 'Invert camera up/down', 'bool', false],
  ]},
  { group: 'Home spot', items: [
    ['returnDelay', 'Walk home after idle (s, 0 = off)', 0, 60, 1, 8],
    ['homeX', 'Home left/right', -10, 10, .1, 0],
    ['homeZ', 'Home front/back', -7, 7, .1, -1],
  ]},
  { group: 'Camera', items: [
    ['camMode', 'Camera style', ['follow', 'Operator follows Ibayo'], ['tripod', 'Operator stands still and pans']],
    ['camDist', 'Distance', 3, 16, .1, 8.5],
    ['camPitch', 'Camera height (tilt)', -.2, 1, .01, .08],
    ['camHeight', 'Look-at height', .5, 3, .05, 1.55],
    ['camSide', 'Framing left/right', -2, 2, .05, 0],
    ['camFov', 'Field of view', 15, 80, 1, 32],
    ['camSpeed', 'Camera move speed', .2, 4, .05, 1],
    ['follow', 'Follow strength', .3, 20, .1, 5],
    ['smooth', 'Follow smoothness', 0, .95, .01, .55],
    ['frontAlign', 'Swing to front (standing)', 0, 5, .05, 1.2],
    ['frontAlignMove', 'Swing to front (moving)', 0, 3, .05, 0],
    ['alignDelay', 'Wait before swinging (s)', 0, 6, .1, 1.5],
    ['handheld', 'Handheld motion', 0, 1, .01, .3],
    ['handheldSpeed', 'Handheld speed', .2, 3, .05, 1],
  ]},
  { group: 'Locomotion animation', items: [
    ['locoMode', 'Walk/run animation', ['ual', 'Quaternius library'], ['classic', 'Classic built-in']],
    ['locoWeight', 'Library strength', 0, 1, .05, 1],
    ['locoFoot', 'Foot matching (0 = natural pace, 1 = match speed)', 0, 1, .05, .5],
    ['locoBlend', 'Gait blend speed', 1, 20, .5, 8],
  ]},
  { group: 'Motion capture moves', items: [
    ['mocapOn', 'Use motion-capture moves', 'bool', true],
    ['mocapBlend', 'Blend in/out (s)', .05, 1, .05, .3],
    ['mocapSpeedVar', 'Random speed variation', 0, .3, .01, .08],
    ['mocapMirror', 'Allow mirrored variations', 'bool', true],
    ['mocapTravel', 'Let moves carry him around', 'bool', true],
    ['mocapInterrupt', 'Stick interrupts a move', 'bool', true],
  ]},
  { group: 'Broadcast', items: [
    ['overlayBg', 'Overlay background', ['clear', 'See-through (current stream)'], ['rooftop', 'Rooftop scene']],
  ]},
  { group: 'Rendering quality', items: [
    ['qualityOverlay', 'Overlay quality', ['low', 'Low: cloud browser, no GPU'], ['medium', 'Medium: baked lighting'], ['high', 'High: full real-time lighting']],
    ['scaleOverlay', 'Overlay resolution scale', .4, 1, .05, .75],
    ['fpsOverlay', 'Overlay frame-rate limit', 10, 60, 5, 30],
    ['qualityControl', 'This page quality', ['high', 'High: full real-time lighting'], ['medium', 'Medium: baked lighting'], ['low', 'Low: cloud browser, no GPU']],
    ['scaleControl', 'This page resolution scale', .4, 1, .05, 1],
    ['fpsControl', 'This page frame-rate limit', 20, 120, 5, 60],
  ]},
];
const DEFAULT_BINDS = { jump: 0, cheer: 1, wave: 2, dance: 3, zoomOut: 4, zoomIn: 5, puppet: 7, run: 10, spin: 12, feed: 13, party: 14,
  recenter: 11, setHome: 8, settings: 9 };
export const BIND_LABELS = { puppet: 'Arm puppet (hold)', jump: 'Jump', run: 'Run (hold)', wave: 'Wave', dance: 'Dance', cheer: 'Cheer',
  spin: 'Spin', feed: 'Snack', party: 'Party', zoomIn: 'Zoom in', zoomOut: 'Zoom out', recenter: 'Camera to front',
  setHome: 'Set home spot here', settings: 'Open settings' };
const KEY = 'ibayo-controls-v1';
export const S = {}; let BINDS = { ...DEFAULT_BINDS };
function defaults() { for (const g of SCHEMA) for (const it of g.items) S[it[0]] = it[2] === 'bool' ? it[3] : Array.isArray(it[2]) ? it[2][0] : it[5]; }
defaults();
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}'); Object.assign(S, saved.s || {});
  const b = saved.b || {};
  if (b.puppet === undefined && b.run === 7) b.run = 10;   // right trigger now belongs to arm puppet
  BINDS = { ...DEFAULT_BINDS, ...b };
} catch {}
export function save() { try { localStorage.setItem(KEY, JSON.stringify({ s: S, b: BINDS })); } catch {} }
export function resetAll() { defaults(); BINDS = { ...DEFAULT_BINDS }; save(); }
export const getBinds = () => BINDS;
export function setBind(action, i) {
  const other = Object.keys(BINDS).find(k => k !== action && BINDS[k] === i);
  BINDS = { ...BINDS, ...(other ? { [other]: BINDS[action] } : {}), [action]: i }; save();  // swap if already used
}
export function applySettings(s) { if (s) Object.assign(S, s); }

// ---------- controller detection ----------
const NAMES = {
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'L-stick click', 'R-stick click', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Xbox'],
  ps: ['Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2', 'Create', 'Options', 'L3', 'R3', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'PS'],
};
function padType(p) { return /054c|playstation|dualsense|dualshock|wireless controller/i.test(p?.id || '') ? 'ps' : 'xbox'; }
export const buttonName = (i, type = state.type) => (NAMES[type] || NAMES.xbox)[i] ?? `Button ${i}`;
export const state = { connected: false, type: 'xbox', name: '', standard: true, moving: false, speed: 0, running: false,
  puppet: 0, armR: [0, 0], armL: [0, 0], air: false, homing: false, onChange: null };
let padIndex = null;
addEventListener('gamepadconnected', e => { padIndex = e.gamepad.index; describe(e.gamepad); });
addEventListener('gamepaddisconnected', e => { if (e.gamepad.index === padIndex) { padIndex = null; state.connected = false; state.onChange?.(); } });
function describe(p) {
  state.connected = true; state.type = padType(p); state.standard = p.mapping === 'standard';
  state.name = state.type === 'ps' ? 'PlayStation controller' : /xbox|045e|xinput/i.test(p.id) ? 'Xbox controller' : 'Controller';
  state.onChange?.();
}
function getPad() {
  const pads = navigator.getGamepads ? [...navigator.getGamepads()] : [];
  let p = padIndex != null ? pads[padIndex] : null;
  if (!p) { p = pads.find(x => x && x.connected) || null; if (p) { padIndex = p.index; describe(p); } }
  return p;
}

// ---------- keyboard fallback ----------
const keys = new Set();
addEventListener('keydown', e => { if (e.target.closest?.('input,select,textarea')) return; keys.add(e.code); if (e.code === 'Space') e.preventDefault(); });
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

function shape(x, y, dead, sens) {
  const m = Math.hypot(x, y); if (m < dead) return [0, 0];
  const n = Math.min(1, (m - dead) / (1 - dead)); const c = Math.min(1, Math.pow(n, S.curve) * sens);
  return [x / m * c, y / m * c];
}

// ---------- runtime ----------
let prevButtons = [], rebindCb = null, rebindArmed = false, lastInput = performance.now(), prevSpace = false;
export function captureNextButton(cb) { rebindCb = cb; rebindArmed = false; }
const vel = new THREE.Vector3(), tmp = new THREE.Vector3(), fwd = new THREE.Vector3(), right = new THREE.Vector3(), desired = new THREE.Vector3();
const cam = { yaw: 0, pitch: 0, dist: 8.5, idle: 99, target: new THREE.Vector3(0, 1.55, 0), pos: new THREE.Vector3(), init: false, snap: false };
let phase = 0, gaitW = 0, runW = 0, lean = 0, vy = 0, airW = 0, jumpQueued = false;
const arm = { R: [0, 0], L: [0, 0] };
const shortest = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = THREE.MathUtils.clamp;

export function mouseOrbit(dx, dy) { cam.yaw -= dx * .008; cam.pitch = clamp(cam.pitch + dy * .006, -.25, 1.1); cam.idle = 0; lastInput = performance.now(); }
export function mouseZoom(d) { cam.dist = clamp(cam.dist + d * .006, 3, 16); }
export function jump() { jumpQueued = true; }
export function setHomeHere(mover) { S.homeX = +mover.position.x.toFixed(2); S.homeZ = +mover.position.z.toFixed(2); save(); }

function collide(p, env) {
  if (!env) return;
  const r = .7, b = env.bounds;
  p.x = clamp(p.x, b[0] + r, b[2] - r); p.z = clamp(p.z, b[1] + r, b[3] - r);
  for (const [x0, z0, x1, z1] of env.boxes) {
    const cx = clamp(p.x, x0, x1), cz = clamp(p.z, z0, z1); const dx = p.x - cx, dz = p.z - cz; const d = Math.hypot(dx, dz);
    if (d < r) {
      if (d > 1e-4) { p.x = cx + dx / d * r; p.z = cz + dz / d * r; }
      else { const o = [p.x - x0, x1 - p.x, p.z - z0, z1 - p.z]; const m = Math.min(...o); const i = o.indexOf(m);
        if (i === 0) p.x = x0 - r; else if (i === 1) p.x = x1 + r; else if (i === 2) p.z = z0 - r; else p.z = z1 + r; }
    }
  }
}

// ctx: { mover, camera, proxies:{torso,armL,armR,legL,legR,head}, doAction, toggleSettings, remote, env }
export function update(dt, t, ctx) {
  dt = Math.min(dt, .1);
  const { mover, camera } = ctx;
  let rx = 0, ry = 0;
  const k = 1 - Math.exp(-S.blend * dt);
  if (ctx.remote) remoteStep(dt, ctx);
  else {
    const p = getPad(); const btn = p ? p.buttons.map(b => b.pressed || b.value > .5) : [];
    const pressed = i => btn[i] && !prevButtons[i];
    if (rebindCb) {
      if (!btn.some(Boolean)) rebindArmed = true;
      else if (rebindArmed) { const i = btn.findIndex(Boolean); const cb = rebindCb; rebindCb = null; cb(i); }
      prevButtons = btn; return;
    }
    let [lx, ly] = p ? shape(p.axes[0] || 0, p.axes[1] || 0, S.leftDead, S.leftSens) : [0, 0];
    [rx, ry] = p ? shape(p.axes[2] || 0, p.axes[3] || 0, S.rightDead, S.rightSens) : [0, 0];
    if (keys.has('KeyA')) lx -= 1; if (keys.has('KeyD')) lx += 1; if (keys.has('KeyW')) ly -= 1; if (keys.has('KeyS')) ly += 1;
    if (keys.has('ArrowLeft')) rx -= 1; if (keys.has('ArrowRight')) rx += 1; if (keys.has('ArrowUp')) ry -= 1; if (keys.has('ArrowDown')) ry += 1;
    const lm = Math.hypot(lx, ly); if (lm > 1) { lx /= lm; ly /= lm; }
    const B = BINDS;
    const now = performance.now();
    if (lx || ly || rx || ry || btn.some(Boolean) || keys.size) lastInput = now;
    if (pressed(B.settings)) ctx.toggleSettings?.();
    if (pressed(B.setHome) || (keys.has('KeyH') && !keys.has('_h'))) { setHomeHere(mover); ctx.onHomeSet?.(); }
    if (keys.has('KeyH')) keys.add('_h'); else keys.delete('_h');
    for (const a of ['wave', 'dance', 'cheer', 'spin', 'feed', 'party']) if (pressed(B[a])) ctx.doAction(a);
    if (pressed(B.jump) || (keys.has('Space') && !prevSpace)) jumpQueued = true; prevSpace = keys.has('Space');
    if (pressed(B.recenter) || keys.has('KeyR')) cam.snap = true;
    const zoom = (btn[B.zoomIn] || keys.has('KeyE') ? -1 : 0) + (btn[B.zoomOut] || keys.has('KeyQ') ? 1 : 0);
    cam.dist = clamp(cam.dist + zoom * dt * 6 * S.camSpeed, 3, 16);
    // ---- arm puppet: hold modifier; left stick -> his right hand, right stick -> his left hand
    const puppetHeld = btn[B.puppet] || keys.has('KeyF');
    state.puppet += ((puppetHeld ? 1 : 0) - state.puppet) * (1 - Math.exp(-S.armBlend * dt));
    if (state.puppet < .001) state.puppet = 0;
    const ak = 1 - Math.pow(S.armSmooth, dt * 60 * .5) ;
    const g = v => clamp(v * S.armSens, -1, 1);
    const tR = puppetHeld ? [g(lx), g(ly)] : [0, 0], tL = puppetHeld ? [g(rx), g(ry)] : [0, 0];
    arm.R[0] += (tR[0] - arm.R[0]) * ak; arm.R[1] += (tR[1] - arm.R[1]) * ak;
    arm.L[0] += (tL[0] - arm.L[0]) * ak; arm.L[1] += (tL[1] - arm.L[1]) * ak;
    if (puppetHeld) { lx = ly = rx = ry = 0; }
    const runHeld = btn[B.run] || keys.has('ShiftLeft') || keys.has('ShiftRight');
    const mag = Math.min(1, Math.hypot(lx, ly));
    const running = S.runMode === 'stick' ? mag > .95 || runHeld : runHeld;
    // ---- movement relative to the camera's view
    fwd.set(mover.position.x - camera.position.x, 0, mover.position.z - camera.position.z);
    if (fwd.lengthSq() < 1e-4) fwd.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw)); fwd.normalize();
    right.set(-fwd.z, 0, fwd.x);
    const mirror = S.controlStyle === 'mirror';
    const want = tmp.copy(right).multiplyScalar(lx * (mirror ? -1 : 1)).addScaledVector(fwd, ly * (mirror ? 1 : -1));
    if (want.lengthSq() > 1) want.normalize();
    want.multiplyScalar((running ? S.runSpeed : S.walkSpeed) * (S.runMode === 'stick' && !runHeld ? Math.min(1, mag / .95) : mag));
    // ---- walk home after inactivity, then face the camera
    state.homing = false;
    if (S.returnDelay > 0 && now - lastInput > S.returnDelay * 1000 && !state.puppet && !ctx.busy?.()) {
      const dx = S.homeX - mover.position.x, dz = S.homeZ - mover.position.z, d = Math.hypot(dx, dz);
      if (d > .25) { const sp = S.walkSpeed * .8 * Math.min(1, d / 1.2); want.set(dx / d * sp, 0, dz / d * sp); state.homing = true; }
      else if (vel.length() < .2) {
        const face = Math.atan2(camera.position.x - mover.position.x, camera.position.z - mover.position.z);
        const dy = shortest(face - mover.rotation.y);
        mover.rotation.y += Math.sign(dy) * Math.min(Math.abs(dy), S.turnSpeed * .35 * dt);
      }
    }
    const w = S.weight;
    const grounded = mover.position.y <= 0;
    const air = grounded ? 1 : .35;  // less control in the air
    const rate = (want.lengthSq() >= vel.lengthSq() - 1e-6 && want.lengthSq() > 1e-6 ? S.accel : S.stopping) / w * air;
    const diff = desired.copy(want).sub(vel); const step = rate * dt;
    if (diff.length() <= step) vel.copy(want); else vel.addScaledVector(diff.normalize(), step);
    mover.position.addScaledVector(vel, dt);
    collide(mover.position, ctx.env);
    if (vel.length() > .05) {
      const dy = shortest(Math.atan2(vel.x, vel.z) - mover.rotation.y);
      mover.rotation.y += Math.sign(dy) * Math.min(Math.abs(dy), S.turnSpeed / Math.sqrt(w) * dt);
    }
    // ---- jump physics
    if (jumpQueued && grounded && !state.puppet) vy = S.jumpStrength / Math.sqrt(w);
    jumpQueued = false;
    if (vy !== 0 || mover.position.y > 0) {
      vy -= S.gravity * dt; mover.position.y += vy * dt;
      if (mover.position.y <= 0) { mover.position.y = 0; vy = 0; }
    }
    prevButtons = btn;
  }
  const speed = Math.hypot(vel.x, vel.z);
  state.vx = vel.x; state.vz = vel.z; state.speed = speed; state.moving = speed > .15; state.running = speed > S.walkSpeed * 1.15;
  state.air = mover.position.y > .02; state.armR = arm.R; state.armL = arm.L;
  // ---- gait layered over the idle/action pose
  gaitW += (Math.min(1, speed / Math.max(.3, S.walkSpeed * .6)) * (state.air ? .3 : 1) - gaitW) * k;
  runW += (clamp((speed - S.walkSpeed) / Math.max(.1, S.runSpeed - S.walkSpeed), 0, 1) - runW) * k;
  lean += ((runW * .22 + Math.min(.08, speed * .02)) * Math.min(1.6, S.weight) - lean) * k;
  airW += ((state.air ? 1 : 0) - airW) * (1 - Math.exp(-14 * dt));
  phase += dt * (S.stride * (2.2 + runW * 1.6)) * Math.min(1.5, speed / Math.max(.1, S.walkSpeed) * .6 + .4) * Math.PI;
  const { torso, armL, armR, legL, legR, head, elbowL, elbowR, kneeL, kneeR } = ctx.proxies;
  if (gaitW > .005) {
    const w = gaitW, s = Math.sin(phase);
    const legA = .42 + runW * .4, armA = .28 + runW * .5;
    const mix = (o, prop, v) => { o.rotation[prop] += (v - o.rotation[prop]) * w; };
    mix(legL, 'x', s * legA); mix(legR, 'x', -s * legA);
    mix(armL, 'x', -s * armA); mix(armR, 'x', s * armA);
    // elbows stay bent while walking (more when running, a little more on the forward swing);
    // knees flex most mid-swing, when that leg passes under him moving forward
    const c = Math.cos(phase);
    if (elbowL) { elbowL.rotation.x += (.28 + runW * .95 + Math.max(0, -s) * (.25 + runW * .2)) * w; elbowR.rotation.x += (.28 + runW * .95 + Math.max(0, s) * (.25 + runW * .2)) * w; }
    if (kneeL) { kneeL.rotation.x += (.08 + runW * .15 + Math.max(0, c) * (.55 + runW * .75)) * w; kneeR.rotation.x += (.08 + runW * .15 + Math.max(0, -c) * (.55 + runW * .75)) * w; }
    armL.rotation.z += (-.08 - runW * .15) * w; armR.rotation.z += (.08 + runW * .15) * w;
    torso.position.y += (Math.abs(Math.cos(phase)) * (.05 + runW * .12) - .02) * w;
    torso.rotation.x += lean * w; torso.rotation.z += s * .05 * w; torso.rotation.y += -s * (.06 + runW * .05) * w;
    head.rotation.z -= s * .03 * w; head.rotation.x -= lean * .6 * w;
  }
  if (airW > .01) {  // flailing tuck in the air
    const w = airW, f = Math.sin(t * 18) * .15;
    legL.rotation.x += (.7 - legL.rotation.x) * w; legR.rotation.x += (.4 - legR.rotation.x) * w;
    if (kneeL) { kneeL.rotation.x += .5 * w; kneeR.rotation.x += .7 * w; elbowL.rotation.x += .6 * w; elbowR.rotation.x += .6 * w; }
    armL.rotation.z += (-.9 + f) * w; armR.rotation.z += (.9 - f) * w; head.rotation.x -= .15 * w;
  }
  // ---- camera: a loose operator filming Ibayo from the front
  if (!cam.init) { cam.yaw = mover.rotation.y; cam.pitch = S.camPitch; cam.dist = S.camDist; cam.init = true; }
  if (!ctx.remote) {
    if (Math.abs(rx) + Math.abs(ry) > 0) {
      cam.yaw -= rx * dt * 2.4 * S.camSpeed; cam.pitch = clamp(cam.pitch + ry * (S.invertY ? -1 : 1) * dt * 1.5 * S.camSpeed, -.25, 1.1); cam.idle = 0;
    } else cam.idle += dt;
    if (cam.snap) { cam.snap = false; cam.yaw = mover.rotation.y; cam.pitch = S.camPitch; cam.dist = S.camDist; }
    if (cam.idle > S.alignDelay) {
      const a = state.moving ? S.frontAlignMove : S.frontAlign;
      cam.yaw += shortest(mover.rotation.y - cam.yaw) * (1 - Math.exp(-a * dt));
    }
  }
  // zooming in moves the aim up toward his face, so close-ups frame him for talking
  const closeUp = clamp((6 - cam.dist) / 3, 0, 1), lookY = S.camHeight + closeUp * Math.max(0, 2.3 - S.camHeight);
  tmp.set(mover.position.x, lookY + mover.position.y * .45, mover.position.z);
  cam.target.lerp(tmp, 1 - Math.exp(-S.follow * dt));
  const pivot = S.camMode === 'tripod' ? tmp.set(S.homeX, S.camHeight, S.homeZ) : cam.target;
  const h = Math.cos(cam.pitch) * cam.dist;
  desired.set(pivot.x + Math.sin(cam.yaw) * h, pivot.y + Math.sin(cam.pitch) * cam.dist + .3, pivot.z + Math.cos(cam.yaw) * h);
  const side = S.camSide; desired.x += Math.cos(cam.yaw) * side; desired.z -= Math.sin(cam.yaw) * side;
  if (!cam.pos.lengthSq()) cam.pos.copy(desired);
  cam.pos.lerp(desired, 1 - Math.exp(-(22 * (1 - S.smooth) + .6) * dt));
  const hs = t * S.handheldSpeed, ha = S.handheld;
  camera.position.set(cam.pos.x + (Math.sin(hs * 1.3) * .6 + Math.sin(hs * 2.9) * .4) * ha * .09,
    cam.pos.y + (Math.sin(hs * 1.7 + 1) * .6 + Math.sin(hs * 3.3) * .4) * ha * .07, cam.pos.z + Math.sin(hs * .9 + 2) * ha * .05);
  camera.lookAt(cam.target.x + Math.cos(cam.yaw) * side + Math.sin(hs * 1.1 + 3) * ha * .05, cam.target.y + Math.sin(hs * 1.5) * ha * .04,
    cam.target.z - Math.sin(cam.yaw) * side);
  camera.rotateZ(Math.sin(hs * .8 + 5) * ha * .012);
  if (camera.fov !== S.camFov) { camera.fov = S.camFov; camera.updateProjectionMatrix(); }
}

// ---------- network sync ----------
const r3 = v => Math.round(v * 1000) / 1000;
export function snapshot(mover) {
  return [r3(mover.position.x), r3(mover.position.z), r3(mover.rotation.y), r3(vel.x), r3(vel.z), r3(cam.yaw), r3(cam.pitch), r3(cam.dist),
    r3(mover.position.y), r3(vy), r3(state.puppet), r3(arm.R[0]), r3(arm.R[1]), r3(arm.L[0]), r3(arm.L[1])];
}
const remote = { p: null, at: 0 };
export function applyRemote(p) { remote.p = p; remote.at = performance.now(); }
function remoteStep(dt, { mover }) {
  const p = remote.p; if (!p) return;
  const age = Math.min(.15, (performance.now() - remote.at) / 1000);
  const k = 1 - Math.exp(-22 * dt);
  mover.position.x += (p[0] + p[3] * age - mover.position.x) * k;
  mover.position.z += (p[1] + p[4] * age - mover.position.z) * k;
  const py = p[8] || 0, pvy = p[9] || 0;
  mover.position.y = Math.max(0, mover.position.y + (Math.max(0, py + pvy * age - S.gravity * age * age / 2) - mover.position.y) * Math.min(1, k * 1.5));
  mover.rotation.y += shortest(p[2] - mover.rotation.y) * k;
  vel.set(p[3], 0, p[4]);
  if (!cam.init) { cam.yaw = p[5]; cam.pitch = p[6]; cam.dist = p[7]; cam.init = true; }
  cam.yaw += shortest(p[5] - cam.yaw) * k; cam.pitch += (p[6] - cam.pitch) * k; cam.dist += (p[7] - cam.dist) * k;
  state.puppet += ((p[10] || 0) - state.puppet) * k;
  arm.R[0] += ((p[11] || 0) - arm.R[0]) * k; arm.R[1] += ((p[12] || 0) - arm.R[1]) * k;
  arm.L[0] += ((p[13] || 0) - arm.L[0]) * k; arm.L[1] += ((p[14] || 0) - arm.L[1]) * k;
}
