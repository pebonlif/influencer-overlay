// Reusable humanoid clip toolkit (MURKUREE-ready).
// Clips are produced by tools/ual-convert.js: per canonical bone, the world rotation change from the
// source bind pose in a character frame (+z forward, +x character's left, +y up), plus hip position.
// A Retargeter applies such poses to any rig through a bone map, aligning each bone's rest direction,
// so the target's own skeleton, proportions and skin weights are left untouched.
import * as THREE from 'three';

export const CANON_BONES = ['hips', 'spine1', 'spine2', 'chest', 'neck', 'head',
  'shoulder.L', 'upperArm.L', 'lowerArm.L', 'hand.L', 'shoulder.R', 'upperArm.R', 'lowerArm.R', 'hand.R',
  'upperLeg.L', 'lowerLeg.L', 'foot.L', 'toes.L', 'upperLeg.R', 'lowerLeg.R', 'foot.R', 'toes.R'];

// canonical -> [target bone, child bone used to measure its direction]  (Daz Genesis 8 naming)
const side = (s, S) => ({ [`shoulder.${S}`]: [s + 'Collar', s + 'ShldrBend'], [`upperArm.${S}`]: [s + 'ShldrBend', s + 'ForearmBend'],
  [`lowerArm.${S}`]: [s + 'ForearmBend', s + 'Hand'], [`hand.${S}`]: [s + 'Hand', s + 'Mid1'],
  [`upperLeg.${S}`]: [s + 'ThighBend', s + 'Shin'], [`lowerLeg.${S}`]: [s + 'Shin', s + 'Foot'], [`foot.${S}`]: [s + 'Foot', s + 'Toe'], [`toes.${S}`]: [s + 'Toe', null] });
export const GENESIS8_MAP = { hips: ['hip', null], spine1: ['abdomenLower', 'abdomenUpper'], spine2: ['abdomenUpper', 'chestLower'],
  chest: ['chestLower', 'neckLower'], neck: ['neckLower', 'neckUpper'], head: ['head', null], ...side('l', 'L'), ...side('r', 'R') };

// ---------- clips ----------
export function decodeClip(j) {
  const b = atob(j.data), u8 = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u8[i] = b.charCodeAt(i);
  const raw = new Int16Array(u8.buffer), stride = 3 + j.bones.length * 4, d = new Float32Array(raw.length);
  for (let f = 0; f < j.frames; f++) { const o = f * stride; for (let k = 0; k < 3; k++) d[o + k] = raw[o + k] / 1000; for (let k = o + 3; k < o + stride; k++) d[k] = raw[k] / 32767; }
  return { ...j, data: d, stride, bi: Object.fromEntries(j.bones.map((n, i) => [n, i])) };
}
const cache = new Map();
export function loadClip(url) {
  if (!cache.has(url)) cache.set(url, fetch(url).then(r => { if (!r.ok) throw new Error('Missing clip ' + url); return r.json(); }).then(decodeClip));
  return cache.get(url);
}

// A pose: hip position (char space, metres in the clip's scale) + delta rotation per canonical bone
export const newPose = () => ({ pos: new THREE.Vector3(), q: Object.fromEntries(CANON_BONES.map(n => [n, new THREE.Quaternion()])), hipH: 1, restHip: new THREE.Vector3() });
const _a = new THREE.Quaternion(), _b = new THREE.Quaternion();
export function samplePose(clip, sec, out) {
  const len = clip.seconds; let t = clip.loop ? ((sec % len) + len) % len : Math.min(Math.max(sec, 0), len);
  const f = Math.min(clip.frames - 1.0001, t * clip.fps), f0 = Math.floor(f), a = f - f0, o0 = f0 * clip.stride, o1 = o0 + clip.stride, d = clip.data;
  out.pos.set(d[o0] + (d[o1] - d[o0]) * a, d[o0 + 1] + (d[o1 + 1] - d[o0 + 1]) * a, d[o0 + 2] + (d[o1 + 2] - d[o0 + 2]) * a);
  for (const n of CANON_BONES) {
    const i = clip.bi[n]; if (i === undefined) { out.q[n].identity(); continue; }
    const k0 = o0 + 3 + i * 4, k1 = o1 + 3 + i * 4;
    out.q[n].slerpQuaternions(_a.set(d[k0], d[k0 + 1], d[k0 + 2], d[k0 + 3]), _b.set(d[k1], d[k1 + 1], d[k1 + 2], d[k1 + 3]), a);
  }
  out.ground = clip.ground || 0; out.hipH = clip.hipH; if (clip.restHip) out.restHip.fromArray(clip.restHip); out.clip = clip;
  return out;
}
// weighted blend of poses (weights need not sum to 1)
export function blendPoses(list, out) {
  let tot = 0; out.pos.set(0, 0, 0); out.ground = 0;
  for (const { pose, w } of list) {
    if (w <= 1e-4) continue; const f = w / (tot + w);
    for (const n of CANON_BONES) tot ? out.q[n].slerp(pose.q[n], f) : out.q[n].copy(pose.q[n]);
    out.pos.lerp(pose.pos, tot ? f : 1); out.ground += ((pose.ground || 0) - out.ground) * (tot ? f : 1); if (!tot) { out.hipH = pose.hipH; out.restHip.copy(pose.restHip); out.clip = pose.clip; }
    tot += w;
  }
  return tot > 0 ? out : null;
}

// ---------- retargeting ----------
export class Retargeter {
  constructor(bones, root, map = GENESIS8_MAP) { this.bones = bones; this.root = root; this.map = map; this.memo = new Map(); this.K = new Map(); }
  init() {   // call once with the rig in its rest pose
    const { bones, root } = this; root.updateMatrixWorld(true);
    const rq = root.getWorldQuaternion(new THREE.Quaternion()).invert(), p = new THREE.Vector3(), c = new THREE.Vector3();
    this.rest = {}; this.order = [];
    for (const n of CANON_BONES) {
      const [tb, child] = this.map[n] || []; const b = bones[tb]; if (!b) continue;
      let dir = new THREE.Vector3(0, n === 'head' || n === 'hips' ? 1 : 0, n.startsWith('toes') ? 1 : 0);
      if (child && bones[child]) { root.worldToLocal(b.getWorldPosition(p)); root.worldToLocal(bones[child].getWorldPosition(c)); dir = c.clone().sub(p).normalize(); }
      this.rest[n] = { b, q: rq.clone().multiply(b.getWorldQuaternion(new THREE.Quaternion())), dir, q0: b.quaternion.clone() };
      this.order.push(n);
    }
    let minY = Infinity; for (const n of ['toes.L', 'toes.R', 'foot.L', 'foot.R']) if (this.rest[n]) minY = Math.min(minY, root.worldToLocal(this.rest[n].b.getWorldPosition(p)).y);
    this.hipH = root.worldToLocal(this.rest.hips.b.getWorldPosition(p)).y - minY;
    this.ready = true; return this;
  }
  alignFor(clip) {   // rotation aligning the target's rest direction to the source's, per bone (cached per skeleton)
    const key = clip.source + '|' + clip.skeleton; if (this.K.has(key)) return this.K.get(key);
    const K = {}; for (const n of this.order) { const d = clip.restDirs[n] || [0, 1, 0]; K[n] = new THREE.Quaternion().setFromUnitVectors(this.rest[n].dir, new THREE.Vector3(...d).normalize()); }
    this.K.set(key, K); return K;
  }
  // Apply a pose with weight w (0..1) on top of whatever pose the rig already has.
  apply(pose, w, { hipOffset = true, swayScale = 1 } = {}) {
    if (!this.ready || w <= 1e-3 || !pose) return;
    const { root, memo } = this, K = this.alignFor(pose.clip); memo.clear();
    if (hipOffset) {
      const s = this.hipH / (pose.hipH || 1);
      _v.set((pose.pos.x - pose.restHip.x) * s * swayScale, (pose.pos.y - pose.hipH) * s + (pose.ground || 0), (pose.pos.z - pose.restHip.z) * s * swayScale);
      root.position.lerp(_v, w);
    }
    for (const n of this.order) {
      const r = this.rest[n], b = r.b;
      _t.copy(pose.q[n]).multiply(K[n]).multiply(r.q);                       // target world rotation (root space)
      const pw = this.worldQ(b.parent);
      _l.copy(pw).invert().multiply(_t);
      b.quaternion.slerp(_l, w);
      memo.set(b, pw.clone().multiply(b.quaternion));
    }
    root.updateMatrixWorld(true);
  }
  // Lowest foot point through a looping clip, measured on this rig -> hip correction (metres) so the
  // planted foot meets the floor despite different leg proportions. Restores the rig afterwards.
  measureGround(clip, feet = ['lToe', 'rToe', 'lFoot', 'rFoot', 'lMetatarsals', 'rMetatarsals']) {
    const save = this.order.map(n => this.rest[n].b.quaternion.clone()), rp = this.root.position.clone(), p = new THREE.Vector3();
    const low = () => { this.root.updateMatrixWorld(true); return Math.min(...feet.filter(n => this.bones[n]).map(n => this.root.worldToLocal(this.bones[n].getWorldPosition(p)).y)); };
    this.order.forEach(n => this.rest[n].b.quaternion.copy(this.rest[n].q0 || this.rest[n].b.quaternion)); this.root.position.set(0, 0, 0);
    const restLow = low(); let m = Infinity; const pose = newPose();
    for (let f = 0; f < clip.frames; f += 2) { this.root.position.set(0, 0, 0); this.apply(samplePose(clip, f / clip.fps, pose), 1); m = Math.min(m, low()); }
    this.order.forEach((n, i) => this.rest[n].b.quaternion.copy(save[i])); this.root.position.copy(rp); this.root.updateMatrixWorld(true);
    return restLow - m;
  }
  worldQ(o) { if (o === this.root || !o) return _I; const m = this.memo.get(o); if (m) return m; const q = this.worldQ(o.parent).clone().multiply(o.quaternion); this.memo.set(o, q); return q; }
}
const _v = new THREE.Vector3(), _t = new THREE.Quaternion(), _l = new THREE.Quaternion(), _I = new THREE.Quaternion();
