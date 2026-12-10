// Motion-capture moves for Ibayo: assignments to actions (with random variations),
// clip loading/caching, and retargeting CMU clips onto his rig. Playback is a handful of
// quaternion ops per bone per frame, so it is cheap even without a GPU.
import * as THREE from 'three';

export const ACTIONS = ['dance', 'wave', 'jump', 'spin', 'cheer', 'party'];
export const ACTION_LABELS = { dance: 'Dance', wave: 'Wave', jump: 'Jump (chat / buttons)', spin: 'Spin', cheer: 'Cheer', party: 'Party (he dances while the lights change)' };
export const CREDIT = 'Motion data: CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu), created with funding from NSF EIA-0196217. Free for all uses, including commercial.';
const mv = (id, name, start, end, extra = {}) => ({ id, name, start, end, speed: 1, mirror: true, ...extra });
const DEFAULT_MOVES = {
  dance: [mv('93_03', 'charleston_01', 0, 3.7), mv('93_08', 'xtra fancY charleston', 0, 4.6), mv('18_15', 'chicken dance', 0, 6)],
  wave: [mv('141_16', 'Wave Hello', 0, 2.5), mv('111_37', 'Wave', 0, 2.7), mv('113_27', 'Wave', 0, 3)],
  jump: [mv('02_04', 'jump, balance', 0, 4), mv('49_02', 'jump up and down', 0, 4)],
  spin: [],
  cheer: [mv('79_69', 'very happy', 0, 4.5), mv('80_43', 'happy', 0, 4.5)],
  party: [mv('18_15', 'chicken dance', 0, 6.5)],
};
const KEY = 'ibayo-moves-v1';
export let MOVES = load();
function load() { try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && typeof s === 'object') return { ...structuredClone(DEFAULT_MOVES), ...s }; } catch {} return structuredClone(DEFAULT_MOVES); }
export function saveMoves() { try { localStorage.setItem(KEY, JSON.stringify(MOVES)); } catch {} }
export function setMoves(m) { if (m && typeof m === 'object') { MOVES = m; saveMoves(); } }
export function resetMoves() { MOVES = structuredClone(DEFAULT_MOVES); saveMoves(); }

// seeded random so every page that receives the same command picks the same variation
function rng(seed) { let s = (Math.abs(Math.floor(seed)) % 2147483646) + 1; return () => (s = s * 16807 % 2147483647) / 2147483647; }
const lastPick = {};
export function pickVariation(action, seed, S) {
  const list = (MOVES[action] || []).filter(m => clips.has(m.id)); if (!list.length) return null;
  const r = rng(seed || Date.now());
  let i = Math.floor(r() * list.length); if (list.length > 1 && list[i] === lastPick[action]) i = (i + 1) % list.length;
  const m = list[i]; lastPick[action] = m;
  const vary = S.mocapSpeedVar || 0;
  return { ...m, speed: m.speed * (1 + (r() * 2 - 1) * vary), mirrored: S.mocapMirror && m.mirror !== false && r() < .5 };
}

// ---------- clips ----------
const clips = new Map(), loading = new Map();
export const hasClip = id => clips.has(id);
export const getClip = id => clips.get(id);
export const clipError = new Map();
export function loadClip(id) {
  if (clips.has(id)) return Promise.resolve(clips.get(id));
  if (loading.has(id)) return loading.get(id);
  const p = fetch('./mocap/clip/' + id).then(r => { if (!r.ok) throw new Error('Could not load move ' + id); return r.json(); }).then(j => {
    const b = atob(j.data), u8 = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u8[i] = b.charCodeAt(i);
    const raw = new Int16Array(u8.buffer); const stride = 3 + j.bones.length * 4; const d = new Float32Array(raw.length);
    for (let f = 0; f < j.frames; f++) { const o = f * stride; d[o] = raw[o] / 1000; d[o + 1] = raw[o + 1] / 1000; d[o + 2] = raw[o + 2] / 1000; for (let k = o + 3; k < o + stride; k++) d[k] = raw[k] / 32767; }
    const clip = { ...j, data: d, stride, bi: Object.fromEntries(j.bones.map((n, i) => [n, i])) }; delete clip.data_b64;
    clips.set(id, clip); while (clips.size > 30) { const k = clips.keys().next().value; if (!assignedIds().has(k)) clips.delete(k); else break; }
    return clip;
  }).catch(e => { clipError.set(id, e.message); throw e; }).finally(() => loading.delete(id));
  loading.set(id, p); return p;
}
export function assignedIds() { return new Set(Object.values(MOVES).flat().map(m => m.id)); }
export function preloadAssigned() { return Promise.allSettled([...assignedIds()].map(loadClip)); }

// ---------- retargeting ----------
// Ibayo bone <- CMU bone, child used to measure the bone's direction. Order is parent-first.
const MAP = [
  ['hip', 'root', null], ['abdomenLower', 'lowerback', 'abdomenUpper'], ['abdomenUpper', 'upperback', 'chestLower'],
  ['chestLower', 'thorax', 'neckLower'], ['neckLower', 'lowerneck', 'neckUpper'], ['neckUpper', 'upperneck', 'head'], ['head', 'head', null],
  ...['l', 'r'].flatMap(s => [[s + 'Collar', s + 'clavicle', s + 'ShldrBend'], [s + 'ShldrBend', s + 'humerus', s + 'ForearmBend'],
    [s + 'ForearmBend', s + 'radius', s + 'Hand'], [s + 'Hand', s + 'hand', s + 'Mid1'],
    [s + 'ThighBend', s + 'femur', s + 'Shin'], [s + 'Shin', s + 'tibia', s + 'Foot'], [s + 'Foot', s + 'foot', s + 'Toe'], [s + 'Toe', s + 'toes', null]]),
];
const SIDED = /^[lr](clavicle|humerus|radius|wrist|hand|femur|tibia|foot|toes)$/;
const swapLR = n => SIDED.test(n) ? (n[0] === 'l' ? 'r' : 'l') + n.slice(1) : n;

export class MocapPlayer {
  constructor(bones, root) { this.bones = bones; this.root = root; this.cur = null; this.w = 0; this.ready = false; this.memo = new Map(); this.commit = null; }
  init() {  // call once with Ibayo at rest
    const { bones, root } = this; root.updateMatrixWorld(true);
    const rq = root.getWorldQuaternion(new THREE.Quaternion()).invert(), p = new THREE.Vector3(), c = new THREE.Vector3();
    this.rest = {};
    for (const [ib, , child] of MAP) {
      const b = bones[ib]; if (!b) continue;
      const q = rq.clone().multiply(b.getWorldQuaternion(new THREE.Quaternion()));
      let dir = new THREE.Vector3(0, 1, 0);
      if (child && bones[child]) { root.worldToLocal(b.getWorldPosition(p)); root.worldToLocal(bones[child].getWorldPosition(c)); dir = c.clone().sub(p).normalize(); }
      else if (/Toe$/.test(ib)) dir = new THREE.Vector3(0, 0, 1);
      this.rest[ib] = { q, dir };
    }
    let minY = 0; for (const n of ['lToe', 'rToe', 'lFoot', 'rFoot']) if (bones[n]) minY = Math.min(minY, root.worldToLocal(bones[n].getWorldPosition(p)).y);
    this.hipH = root.worldToLocal(bones.hip.getWorldPosition(p)).y - minY;
    this.ready = true;
  }
  prepare(clip) {  // per-clip alignment rotations between his rest pose and the clip's
    if (clip.K) return;
    clip.K = {}; clip.KM = {};
    for (const [ib, asf] of MAP) {
      if (!this.rest[ib]) continue;
      const d = clip.restDirs[asf] || [0, 1, 0], dm = clip.restDirs[swapLR(asf)] || [0, 1, 0];
      clip.K[ib] = new THREE.Quaternion().setFromUnitVectors(this.rest[ib].dir, new THREE.Vector3(...d).normalize());
      clip.KM[ib] = new THREE.Quaternion().setFromUnitVectors(this.rest[ib].dir, new THREE.Vector3(-dm[0], dm[1], dm[2]).normalize());
    }
  }
  get playing() { return !!this.cur; }
  get active() { return this.w > .001 || !!this.cur; }
  play(v, clip, opts = {}) {
    this.prepare(clip);
    const start = Math.max(0, Math.min(v.start || 0, clip.seconds - .2)), end = Math.min(clip.seconds, Math.max(start + .2, v.end || clip.seconds));
    this.cur = { clip, start, end, speed: Math.max(.2, v.speed || 1), mir: !!v.mirrored, t: 0, travel: opts.travel !== false, onEnd: opts.onEnd };
    this.commit = null;
    this.basePos = this.sample(this.cur, start).pos.clone();
    return (end - start) / this.cur.speed;
  }
  stop() { if (this.cur) this.finish(); }
  finish() {
    const c = this.cur; if (!c) return; this.cur = null;
    if (c.travel && this.last) this.commit = { pos: this.last.off.clone().setY(0), yaw: this.last.yaw, clip: c.clip, end: c, frozen: this.last };
    else this.commit = { pos: new THREE.Vector3(), yaw: 0, frozen: this.last };
    c.onEnd?.(this.commit);
  }
  sample(c, sec) {
    const { clip } = c, f = Math.min(clip.frames - 1.001, Math.max(0, sec * clip.fps)), f0 = Math.floor(f), a = f - f0, o0 = f0 * clip.stride, o1 = o0 + clip.stride, d = clip.data;
    const pos = new THREE.Vector3(d[o0] + (d[o1] - d[o0]) * a, d[o0 + 1] + (d[o1 + 1] - d[o0 + 1]) * a, d[o0 + 2] + (d[o1 + 2] - d[o0 + 2]) * a);
    if (c.mir) pos.x = -pos.x;
    return { pos, q: name => {
      const src = c.mir ? swapLR(name) : name, i = clip.bi[src]; if (i === undefined) return null;
      const k0 = o0 + 3 + i * 4, k1 = o1 + 3 + i * 4;
      const q0 = _qa.set(d[k0], d[k0 + 1], d[k0 + 2], d[k0 + 3]), q1 = _qb.set(d[k1], d[k1 + 1], d[k1 + 2], d[k1 + 3]);
      const q = new THREE.Quaternion().slerpQuaternions(q0, q1, a);
      if (c.mir) { q.y = -q.y; q.z = -q.z; }
      return q;
    } };
  }
  // Called after the procedural pose. dt in seconds; blend = seconds to fade; returns the weight used.
  apply(dt, blend) {
    if (this.cur) { this.cur.t += dt * this.cur.speed; if (this.cur.start + this.cur.t >= this.cur.end) this.finish(); }
    const c = this.cur, k = Math.min(1, dt / Math.max(.02, blend));
    this.w = Math.max(0, Math.min(1, this.w + (c ? k : -k)));
    if (this.w <= .001 || !this.ready) { this.commit = null; this.last = null; return 0; }
    const { bones, root, memo } = this; memo.clear();
    let pose = c || !this.commit ? null : this.commit.frozen;
    if (!pose && c) {
      const s = this.sample(c, Math.min(c.end, c.start + c.t)), scale = this.hipH / (c.clip.hipH || 1);
      const off = new THREE.Vector3((s.pos.x - this.basePos.x) * scale, (s.pos.y - this.basePos.y) * scale, (s.pos.z - this.basePos.z) * scale);
      if (!c.travel) off.x = off.z = 0;
      const W = {}; for (const [ib, asf] of MAP) if (this.rest[ib]) { const q = s.q(asf); if (q) W[ib] = q.multiply(c.mir ? c.clip.KM[ib] : c.clip.K[ib]).multiply(this.rest[ib].q); }
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(s.q('root') || new THREE.Quaternion());
      pose = this.last = { off, W, yaw: Math.atan2(fwd.x, fwd.z) };
    }
    if (!pose) return 0;
    // when a finished move has been committed (he now stands where it ended), express the fade-out relative to that
    const cm = !c && this.commit ? this.commit : null;
    const yq = cm ? new THREE.Quaternion().setFromAxisAngle(_Y, -cm.yaw) : null;
    const off = pose.off.clone(); if (cm) off.sub(cm.pos).applyQuaternion(yq);
    root.position.lerp(off, this.w);
    for (const [ib] of MAP) {
      const b = bones[ib], tw = pose.W[ib]; if (!b || !tw) continue;
      const t = cm ? yq.clone().multiply(tw) : tw;
      const pw = this.worldQ(b.parent);
      const local = pw.clone().invert().multiply(t);
      b.quaternion.slerp(local, this.w);
      memo.set(b, pw.clone().multiply(b.quaternion));
    }
    root.updateMatrixWorld(true);
    return this.w;
  }
  worldQ(o) {  // rotation relative to `root`, using already-updated parents
    if (o === this.root || !o) return _I;
    const m = this.memo.get(o); if (m) return m;
    const q = this.worldQ(o.parent).clone().multiply(o.quaternion); this.memo.set(o, q); return q;
  }
}
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _I = new THREE.Quaternion(), _Y = new THREE.Vector3(0, 1, 0), _v = new THREE.Vector3();
