// Quaternius Universal Animation Library -> compact humanoid clips (reusable for any project).
// Reads the original GLB (unchanged), samples every animation at 30 fps and stores, per canonical
// humanoid bone, the world-space rotation *change from the bind pose* in a character frame
// (+z forward, +x character's left, +y up). Root-motion speed/direction come from the _RM file.
// Usage: node tools/ual-convert.js <UAL.glb> <UAL_RM.glb> <outDir>
const fs = require('fs'), path = require('path');
const [, , inFile, rmFile, outDir] = process.argv;
const CANON = { pelvis: 'hips', spine_01: 'spine1', spine_02: 'spine2', spine_03: 'chest', neck_01: 'neck', Head: 'head',
  clavicle_l: 'shoulder.L', upperarm_l: 'upperArm.L', lowerarm_l: 'lowerArm.L', hand_l: 'hand.L',
  clavicle_r: 'shoulder.R', upperarm_r: 'upperArm.R', lowerarm_r: 'lowerArm.R', hand_r: 'hand.R',
  thigh_l: 'upperLeg.L', calf_l: 'lowerLeg.L', foot_l: 'foot.L', ball_l: 'toes.L',
  thigh_r: 'upperLeg.R', calf_r: 'lowerLeg.R', foot_r: 'foot.R', ball_r: 'toes.R' };
const CHILD = { pelvis: 'spine_01', spine_01: 'spine_02', spine_02: 'spine_03', spine_03: 'neck_01', neck_01: 'Head', Head: null,
  clavicle_l: 'upperarm_l', upperarm_l: 'lowerarm_l', lowerarm_l: 'hand_l', hand_l: 'middle_01_l', clavicle_r: 'upperarm_r', upperarm_r: 'lowerarm_r', lowerarm_r: 'hand_r', hand_r: 'middle_01_r',
  thigh_l: 'calf_l', calf_l: 'foot_l', foot_l: 'ball_l', ball_l: 'ball_leaf_l', thigh_r: 'calf_r', calf_r: 'foot_r', foot_r: 'ball_r', ball_r: 'ball_leaf_r' };
const FPS = 30;
// --- math ([x,y,z,w] quats) ---
const qm = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qi = q => [-q[0], -q[1], -q[2], q[3]];
const qr = (q, v) => { const p = qm(qm(q, [v[0], v[1], v[2], 0]), qi(q)); return [p[0], p[1], p[2]]; };
const qn = q => { const l = Math.hypot(...q) || 1; return q.map(x => x / l); };
const slerp = (a, b, t) => { let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]; if (d < 0) { b = b.map(x => -x); d = -d; }
  if (d > .9995) return qn(a.map((x, i) => x + (b[i] - x) * t)); const th = Math.acos(d), s = Math.sin(th); const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s; return a.map((x, i) => x * wa + b[i] * wb); };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], norm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function matToQuat(m) { // rows = basis vectors of new frame expressed in old -> rotation old->new
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = m, tr = m00 + m11 + m22; let q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4]; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s]; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s]; }
  return qn(q);
}
// --- GLB ---
function readGLB(f) {
  const b = fs.readFileSync(f), jl = b.readUInt32LE(12), j = JSON.parse(b.slice(20, 20 + jl)), bin = b.slice(28 + jl);
  const acc = i => { const a = j.accessors[i], v = j.bufferViews[a.bufferView], n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type];
    const off = (v.byteOffset || 0) + (a.byteOffset || 0), stride = v.byteStride || n * 4, out = [];
    for (let k = 0; k < a.count; k++) { const r = []; for (let c = 0; c < n; c++) r.push(bin.readFloatLE(off + k * stride + c * 4)); out.push(n === 1 ? r[0] : r); } return out; };
  const parent = {}; j.nodes.forEach((n, i) => (n.children || []).forEach(c => parent[c] = i));
  return { j, acc, parent };
}
function sampler(times, vals, t, isQ) {
  if (t <= times[0]) return vals[0]; const n = times.length; if (t >= times[n - 1]) return vals[n - 1];
  let i = 0; while (times[i + 1] < t) i++; const a = (t - times[i]) / (times[i + 1] - times[i]);
  return isQ ? slerp(vals[i], vals[i + 1], a) : vals[i].map((x, k) => x + (vals[i + 1][k] - x) * a);
}
function poser(G) {
  const { j, parent } = G, rest = j.nodes.map(n => ({ t: n.translation || [0, 0, 0], r: n.rotation || [0, 0, 0, 1], s: n.scale || [1, 1, 1] }));
  return (over) => { // world transforms for all nodes; over[i] = {t,r}
    const W = []; const get = i => { if (W[i]) return W[i]; const L = { ...rest[i], ...(over && over[i]) };
      const p = parent[i] === undefined ? { p: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1] } : get(parent[i]);
      const sc = [L.t[0] * p.s[0], L.t[1] * p.s[1], L.t[2] * p.s[2]]; const pos = qr(p.q, sc).map((x, k) => x + p.p[k]);
      return W[i] = { p: pos, q: qm(p.q, L.r), s: [p.s[0] * L.s[0], p.s[1] * L.s[1], p.s[2] * L.s[2]] }; };
    j.nodes.forEach((_, i) => get(i)); return W; };
}
const G = readGLB(inFile), R = readGLB(rmFile), idx = n => G.j.nodes.findIndex(x => x.name === n);
const pose = poser(G), W0 = pose();
// character frame from the bind pose
const P = n => W0[idx(n)].p;
const left = norm(sub(P('thigh_l'), P('thigh_r'))), up0 = norm(sub(P('neck_01'), P('pelvis')));
const fwd = norm(cross(left, up0)), up = cross(fwd, left);
const C = matToQuat([...left, ...up, ...fwd]);   // world -> character
const toC = v => qr(C, v);
const minY = Math.min(...['ball_l', 'ball_r', 'foot_l', 'foot_r', 'ball_leaf_l', 'ball_leaf_r'].map(n => toC(P(n))[1]));
const hipH = toC(P('pelvis'))[1] - minY;
const bones = Object.keys(CANON), restQ = {}, restDirs = {};
for (const n of bones) { restQ[n] = W0[idx(n)].q; const c = CHILD[n]; restDirs[CANON[n]] = c && idx(c) >= 0 ? norm(toC(sub(P(c), P(n)))).map(x => +x.toFixed(4)) : n === 'Head' ? [0, 1, 0] : [0, 0, 1]; }
fs.mkdirSync(outDir, { recursive: true });
const list = [];
const sampleAnim = (GG, a, t) => { const over = {}; for (const ch of a.channels) { if (ch.target.path === 'scale') continue; const s = a.samplers[ch.sampler];
  const k = ch.target.node; over[k] = over[k] || {}; const tm = GG.acc(s.input), vl = GG.acc(s.output); over[k][ch.target.path === 'rotation' ? 'r' : 't'] = sampler(tm, vl, t, ch.target.path === 'rotation'); } return over; };
for (const a of G.j.animations) {
  const dur = Math.max(...a.channels.map(c => { const x = G.acc(a.samplers[c.sampler].input); return x[x.length - 1]; }));
  const frames = Math.max(2, Math.round(dur * FPS) + 1), stride = 3 + bones.length * 4, buf = new Int16Array(frames * stride);
  let bestDz = -1e9, syncFrame = 0, minHip = 1e9, minHipF = 0;
  for (let f = 0; f < frames; f++) {
    const W = pose(sampleAnim(G, a, Math.min(dur, f / FPS))), o = f * stride;
    const fz = toC(W[idx('foot_l')].p)[2] - toC(W[idx('foot_r')].p)[2]; if (fz > bestDz) { bestDz = fz; syncFrame = f; }
    const hp = toC(W[idx('pelvis')].p); if (hp[1] < minHip) { minHip = hp[1]; minHipF = f; } buf[o] = Math.round(hp[0] * 1000); buf[o + 1] = Math.round((hp[1] - minY) * 1000); buf[o + 2] = Math.round(hp[2] * 1000);
    bones.forEach((n, b) => { let q = qn(qm(qm(C, qm(W[idx(n)].q, qi(restQ[n]))), qi(C))); if (q[3] < 0) q = q.map(x => -x); for (let c = 0; c < 4; c++) buf[o + 3 + b * 4 + c] = Math.round(q[c] * 32767); });
  }
  // root motion from the _RM version: speed, direction and turning over one cycle
  let speed = 0, dir = [0, 0], turn = 0;
  const ra = R.j.animations.find(x => x.name === a.name), ri = R.j.nodes.findIndex(x => x.name === 'root');
  if (ra && ri >= 0) {
    const rp = poser(R); const A = rp(sampleAnim(R, ra, 0)), B = rp(sampleAnim(R, ra, dur));
    const d = toC(sub(B[ri].p, A[ri].p)); const h = Math.hypot(d[0], d[2]); speed = h / dur; if (h > 1e-3) dir = [d[0] / h, d[2] / h];
    const f0 = toC(qr(A[ri].q, qr(qi(C), [0, 0, 1]))), f1 = toC(qr(B[ri].q, qr(qi(C), [0, 0, 1]))); turn = Math.atan2(f1[0], f1[2]) - Math.atan2(f0[0], f0[2]);
  }
  const clip = { name: a.name, skeleton: 'humanoid', source: 'Quaternius Universal Animation Library (Standard), UAL1_Standard.glb',
    license: 'CC0 1.0 Universal (public domain), https://creativecommons.org/publicdomain/zero/1.0/  Models/animations by @Quaternius',
    fps: FPS, frames, seconds: +dur.toFixed(3), loop: /_Loop$/.test(a.name), hipH: +hipH.toFixed(4),
    restHip: toC(P('pelvis')).map((x, k) => +(k === 1 ? x - minY : x).toFixed(4)), syncPhase: +(syncFrame / (frames - 1)).toFixed(3), lowestHipAt: +(minHipF / FPS).toFixed(3),
    speed: +speed.toFixed(3), dir: dir.map(x => +x.toFixed(3)), turn: +turn.toFixed(3),
    bones: bones.map(n => CANON[n]), restDirs, data: Buffer.from(buf.buffer).toString('base64') };
  fs.writeFileSync(path.join(outDir, a.name + '.json'), JSON.stringify(clip));
  list.push({ name: a.name, seconds: clip.seconds, loop: clip.loop, speed: clip.speed, dir: clip.dir, turn: clip.turn });
}
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify({ source: 'Quaternius Universal Animation Library [Standard]', license: 'CC0 1.0', hipH, clips: list }, null, 1));
console.log('hipH', hipH.toFixed(3), 'fwd', fwd.map(x => x.toFixed(2)), 'left', left.map(x => x.toFixed(2)));
for (const c of list) console.log(c.name.padEnd(24), c.seconds + 's', 'speed', c.speed, 'dir', c.dir, 'turn', c.turn);
