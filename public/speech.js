// Microphone-driven performance: lip sync (jaw + mouth shapes) and speech-driven head, shoulder
// and torso motion. Movement comes from springs that react to syllable onsets and phrases,
// with a slow "talking" state that eases him between speaking and resting, never raw volume shake.
import * as THREE from 'three';

export const MIC_SCHEMA = [
  ['sens', 'Sensitivity', .3, 3, .05, 1.2],
  ['gate', 'Noise threshold (dB)', -80, -20, 1, -52],
  ['attack', 'Mouth attack (ms)', 5, 150, 1, 28],
  ['release', 'Mouth release (ms)', 20, 400, 5, 110],
  ['mouth', 'Mouth amount', 0, 1.6, .05, 1],
  ['motion', 'Movement intensity', 0, 2, .05, 1],
  ['settle', 'Settle to rest (s)', .2, 3, .05, .9],
];
const KEY = 'ibayo-mic-v1';
export const M = { enabled: false, device: '' };
for (const it of MIC_SCHEMA) M[it[0]] = it[5];
try { Object.assign(M, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
export function saveMic() { try { localStorage.setItem(KEY, JSON.stringify(M)); } catch {} }
export function resetMic() { for (const it of MIC_SCHEMA) M[it[0]] = it[5]; saveMic(); }

// ---------- audio ----------
let ac = null, an = null, src = null, stream = null, td = null, fd = null;
export const status = { on: false, error: '', level: -100, gateOpen: false, onChange: null };
export async function listDevices() {
  try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'); } catch { return []; }
}
export async function start() {
  stop(false);
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not allow microphone access here. Open the page directly (not embedded).');
    stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: M.device ? { exact: M.device } : undefined, echoCancellation: false, noiseSuppression: true, autoGainControl: false } });
    ac = ac || new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    if (ac.state === 'suspended') await ac.resume().catch(() => {});
    an = ac.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0;
    src = ac.createMediaStreamSource(stream); src.connect(an);  // not connected to speakers: no echo
    td = new Float32Array(an.fftSize); fd = new Float32Array(an.frequencyBinCount);
    status.on = true; status.error = ''; M.enabled = true; saveMic();
  } catch (e) {
    status.on = false; status.error = e.name === 'NotAllowedError' ? 'Microphone permission was blocked. Allow it in the browser address bar, then try again.' : (e.message || 'Could not start the microphone');
  }
  status.onChange?.();
}
export function stop(remember = true) {
  try { src?.disconnect(); } catch {} stream?.getTracks().forEach(t => t.stop()); stream = src = an = null; status.on = false;
  if (remember) { M.enabled = false; saveMic(); }
  status.onChange?.();
}
// resume audio after the first click/key (browsers start audio suspended)
addEventListener('pointerdown', () => ac?.state === 'suspended' && ac.resume(), { capture: true });
addEventListener('keydown', () => ac?.state === 'suspended' && ac.resume(), { capture: true });

// ---------- analysis + performance ----------
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const follow = (cur, target, dt, up, down) => cur + (target - cur) * (1 - Math.exp(-dt / Math.max(.001, target > cur ? up : down)));
function spring(s, target, dt, f, z) { const w = 2 * Math.PI * f; s.v += (w * w * (target - s.x) - 2 * z * w * s.v) * dt; s.x += s.v * dt; }
const sp = () => ({ x: 0, v: 0 });
const S = { hx: sp(), hy: sp(), hz: sp(), tx: sp(), ty: sp(), shL: sp(), shR: sp() };
const st = { env: 0, slow: 0, talk: 0, wide: 0, round: 0, lastOnset: 0, lastPhrase: 0, silentFor: 9, tgt: { hy: 0, hz: 0, ty: 0 }, t: 0 };
// output (also what gets sent to the overlay)
export const out = { jaw: 0, wide: 0, round: 0, hx: 0, hy: 0, hz: 0, tx: 0, ty: 0, shL: 0, shR: 0, talk: 0 };
const KEYS = Object.keys(out);

export function update(dt) {
  dt = Math.min(dt, .05); st.t += dt;
  let v = 0, wideT = 0, roundT = 0;
  if (status.on && an) {
    an.getFloatTimeDomainData(td);
    let sum = 0; for (let i = 0; i < td.length; i++) sum += td[i] * td[i];
    const db = 10 * Math.log10(sum / td.length + 1e-12); status.level = db;
    status.gateOpen = db > M.gate;
    v = status.gateOpen ? clamp((db - M.gate) / (32 / M.sens)) : 0;
    if (v > 0) {  // rough mouth shape from where the energy sits in the spectrum
      an.getFloatFrequencyData(fd);
      const hz = ac.sampleRate / an.fftSize; let lo = 0, mid = 0, hi = 0;
      for (let i = 1; i < fd.length; i++) { const f = i * hz, p = Math.pow(10, fd[i] / 10); if (f < 150) continue; if (f < 900) lo += p; else if (f < 2500) mid += p; else if (f < 7000) hi += p; }
      const tot = lo + mid + hi + 1e-12;
      wideT = clamp((hi / tot - .12) * 4); roundT = clamp((lo / tot - .72) * 4) * (1 - wideT);
    }
  }
  // mouth envelope with the user's attack/release
  st.env = follow(st.env, Math.pow(v, .8), dt, M.attack / 1000, M.release / 1000);
  st.wide = follow(st.wide, wideT, dt, .05, .12); st.round = follow(st.round, roundT, dt, .06, .14);
  // slow "talking" state: quick to start, settles over the chosen time
  st.silentFor = v > .04 ? 0 : st.silentFor + dt;
  st.talk = follow(st.talk, st.silentFor < .35 ? 1 : 0, dt, .18, M.settle * .5);
  // syllable onsets: the level jumping above its own recent average
  const flux = st.env - st.slow; st.slow = follow(st.slow, st.env, dt, .12, .12);
  const I = M.motion;
  if (flux > .09 && st.t - st.lastOnset > .17) {
    st.lastOnset = st.t; const k = clamp(flux * 3.2) * I;
    S.hx.v += 1.5 * k;                                                // a small nod on the beat
    if (Math.random() < .3) { const side = Math.random() < .5; (side ? S.shL : S.shR).v += 1.1 * k; (side ? S.shR : S.shL).v += .4 * k; }
    if (st.t - st.lastPhrase > .7 && Math.random() < .55) {           // new phrase: look/tilt somewhere new and hold it
      st.lastPhrase = st.t; const r = () => Math.random() * 2 - 1;
      st.tgt.hy = r() * .16; st.tgt.hz = r() * .07; st.tgt.ty = st.tgt.hy * .35 + r() * .03;
    }
  }
  if (st.talk < .15) { st.tgt.hy *= Math.exp(-dt * 2); st.tgt.hz *= Math.exp(-dt * 2); st.tgt.ty *= Math.exp(-dt * 2); }
  const T = st.talk * I, n = st.t;
  const drift = (a, b, c) => Math.sin(n * a + c) * .6 + Math.sin(n * b + c * 2) * .4;   // gentle life while talking
  spring(S.hx, T * (-.05 + drift(.9, 2.1, 1) * .02), dt, 3.2, .55);
  spring(S.hy, st.tgt.hy * I + T * drift(.6, 1.3, 2) * .03, dt, 1.6, .8);
  spring(S.hz, st.tgt.hz * I + T * drift(.5, 1.7, 3) * .02, dt, 1.4, .8);
  spring(S.tx, T * .07, dt, 1.1, .9);                                 // leans in when talking
  spring(S.ty, st.tgt.ty * I, dt, 1, .9);
  spring(S.shL, T * .03, dt, 2.6, .6); spring(S.shR, T * .03, dt, 2.6, .6);
  out.jaw = st.env * M.mouth; out.wide = st.wide * st.env * M.mouth; out.round = st.round * st.env * M.mouth;
  out.hx = S.hx.x; out.hy = S.hy.x; out.hz = S.hz.x; out.tx = S.tx.x; out.ty = S.ty.x; out.shL = S.shL.x; out.shR = S.shR.x; out.talk = st.talk;
  return out;
}
export const packed = () => KEYS.map(k => Math.round(out[k] * 1000) / 1000);
// overlay side: follow the control page's values (fast for the mouth, softer for the body)
const remoteT = {}; let haveRemote = false;
export function applyRemote(a) { if (!a) return; KEYS.forEach((k, i) => remoteT[k] = a[i] || 0); haveRemote = true; }
export function remoteStep(dt) {
  if (!haveRemote) return out;
  const km = 1 - Math.exp(-40 * dt), kb = 1 - Math.exp(-18 * dt);
  for (const k of KEYS) out[k] += (remoteT[k] - out[k]) * (k === 'jaw' || k === 'wide' || k === 'round' ? km : kb);
  return out;
}

// ---------- applying to the rig ----------
// Lip shapes move a few face bones in head space; offsets are measured once from his rest pose.
const LIP = {
  lLipCorner: { wide: [.016, .003, -.004], round: [-.02, 0, .012] }, rLipCorner: { wide: [-.016, .003, -.004], round: [.02, 0, .012] },
  LipUpperMiddle: { open: [0, .006, .002], round: [0, 0, .012] }, LipLowerMiddle: { open: [0, -.012, 0], round: [0, 0, .012] },
  lLipUpperOuter: { open: [0, .004, 0], round: [-.008, 0, .008] }, rLipUpperOuter: { open: [0, .004, 0], round: [.008, 0, .008] },
  lLipLowerOuter: { open: [0, -.008, 0], round: [-.008, 0, .008] }, rLipLowerOuter: { open: [0, -.008, 0], round: [.008, 0, .008] },
};
let lipRig = null;
export function initRig(bones, root) {
  lipRig = [];
  const head = bones.head; if (!head) return; root.updateWorldMatrix(true, true);
  const hq = root.getWorldQuaternion(new THREE.Quaternion());   // his facing at rest (x = his left, y = up, z = forward)
  for (const [name, shapes] of Object.entries(LIP)) {
    const b = bones[name]; if (!b) continue;
    const pq = b.parent.getWorldQuaternion(new THREE.Quaternion()).invert(), s = b.parent.getWorldScale(new THREE.Vector3()).x;
    // head-space direction -> parent-local offset (head space: x = his left, y = up, z = forward)
    const conv = v => new THREE.Vector3(...v).applyQuaternion(hq).applyQuaternion(pq).divideScalar(s);
    lipRig.push({ b, rest: b.position.clone(), open: shapes.open && conv(shapes.open), wide: shapes.wide && conv(shapes.wide), round: shapes.round && conv(shapes.round) });
  }
}
export function applyLips(o) {
  if (!lipRig) return;
  for (const L of lipRig) {
    L.b.position.copy(L.rest);
    if (L.open) L.b.position.addScaledVector(L.open, o.jaw);
    if (L.wide) L.b.position.addScaledVector(L.wide, o.wide);
    if (L.round) L.b.position.addScaledVector(L.round, o.round);
  }
}
