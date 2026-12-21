// Reusable locomotion animator (MURKUREE-ready). It does not move the character: it reads the
// existing movement controller's velocity/facing/air state and blends matching authored clips.
//  - gait blend by speed (idle / walk / jog / sprint), phase-synchronised so feet stay in step
//  - 8-direction blend space per gait (clips are slotted by their measured root-motion direction);
//    directions with no authored clip are reported as missing, never synthesised
//  - jump start / loop / land driven by the controller's air state
import * as THREE from 'three';
import { loadClip, newPose, samplePose, blendPoses } from './humanoid.js';

export const DIRS = ['F', 'FR', 'R', 'BR', 'B', 'BL', 'L', 'FL'];          // 45° steps, F = 0°, R = character's right
export const DIR_NAMES = { F: 'forward', FR: 'forward-right', R: 'right strafe', BR: 'back-right', B: 'backward', BL: 'back-left', L: 'left strafe', FL: 'forward-left' };
export const GAITS = ['walk', 'jog', 'sprint'];
const gaitOf = n => /^Walk(?!_Formal)/i.test(n) ? 'walk' : /^Jog/i.test(n) ? 'jog' : /^(Sprint|Run)/i.test(n) ? 'sprint' : null;
const dirSlot = d => { const a = Math.atan2(-d[0], d[1]); return DIRS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8]; }; // dir in char space: +x = left

export class Locomotion {
  constructor(retargeter, baseUrl) {
    this.rt = retargeter; this.base = baseUrl.replace(/\/$/, '') + '/';
    this.slots = { walk: {}, jog: {}, sprint: {} }; this.idle = null; this.jump = {}; this.extra = {};
    this.phase = 0; this.idleT = 0; this.w = 0; this.gw = { idle: 1, walk: 0, jog: 0, sprint: 0 }; this.dirW = {};
    this.air = 0; this.jumpT = 0; this.landT = -1; this.wasAir = false; this.info = {};
    this.poses = Array.from({ length: 12 }, newPose); this.out = newPose(); this.ready = false;
  }
  async load() {
    const index = await (await fetch(this.base + 'index.json')).json(); this.index = index;
    const want = index.clips.filter(c => (gaitOf(c.name) && c.loop && c.speed > .05) || /^Idle_Loop$|^Jump_(Start|Loop|Land)$/.test(c.name));
    const clips = await Promise.all(want.map(c => loadClip(this.base + c.name + '.json').catch(() => null)));
    for (const c of clips) {
      if (!c) continue; const g = gaitOf(c.name);
      if (g && c.loop) { const s = dirSlot(c.dir); if (!this.slots[g][s]) this.slots[g][s] = c; }
      else if (c.name === 'Idle_Loop') this.idle = c;
      else if (c.name.startsWith('Jump_')) this.jump[c.name.slice(5).toLowerCase()] = c;
    }
    // ground correction for moving loops and idle, measured on this character's own legs
    for (const g of GAITS) for (const c of Object.values(this.slots[g])) c.ground = Math.min(0, this.rt.measureGround(c));
    if (this.idle) this.idle.ground = Math.min(0, this.rt.measureGround(this.idle));
    this.groundFix = Object.fromEntries([...GAITS.flatMap(g => Object.values(this.slots[g])), this.idle].filter(Boolean).map(c => [c.name, +c.ground.toFixed(3)]));
    this.report = this.coverage(index); this.ready = true; return this.report;
  }
  coverage(index) {
    const have = [], missing = [];
    for (const g of GAITS) for (const d of DIRS) (this.slots[g][d] ? have : missing).push(`${g} ${DIR_NAMES[d]}` + (this.slots[g][d] ? ` (${this.slots[g][d].name})` : ''));
    for (const k of ['start', 'loop', 'land']) (this.jump[k] ? have : missing).push('jump ' + k);
    (this.idle ? have : missing).push('idle');
    missing.push('turn in place (left/right)', 'start / stop transitions', 'athletic / combat-ready stance');
    return { have, missing, source: index.source, license: index.license };
  }
  // ctrl: { speed, localDir (radians, 0 = forward, + = toward his right), air, refs:{walk,jog,sprint}, footMatch 0..1, blend, enabled }
  update(dt, ctrl) {
    if (!this.ready) return null;
    const k = 1 - Math.exp(-(ctrl.blend || 8) * dt);
    this.w += ((ctrl.enabled ? 1 : 0) - this.w) * k; if (this.w < .002 && !ctrl.enabled) { this.w = 0; return null; }
    // --- gait weights from speed (piecewise between reference speeds)
    const R = ctrl.refs, sp = ctrl.speed;
    const tgt = { idle: 0, walk: 0, jog: 0, sprint: 0 };
    const avail = GAITS.filter(g => Object.keys(this.slots[g]).length);
    // idle -> first gait over a short start-up range, then hold each gait up to its reference speed
    const pts = [['idle', 0], ...avail.flatMap((g, i) => i === 0 ? [[g, Math.min(.5, R[g] * .25)], [g, R[g]]] : [[g, R[g]]])];
    if (sp <= .05) tgt.idle = 1;
    else { let i = 0; while (i < pts.length - 1 && sp > pts[i + 1][1]) i++;
      if (i >= pts.length - 1) tgt[pts[i][0]] = 1;
      else { const [g0, s0] = pts[i], [g1, s1] = pts[i + 1], f = THREE.MathUtils.clamp((sp - s0) / Math.max(.01, s1 - s0), 0, 1); tgt[g0] += 1 - f; tgt[g1] += f; } }
    for (const g in tgt) this.gw[g] += (tgt[g] - this.gw[g]) * k;
    // --- direction weights: blend the two nearest authored directions (per gait)
    const ang = ctrl.localDir || 0;
    // --- synced phase: advance by the weighted cycle rate of the moving gaits
    let rate = 0, wsum = 0; const parts = [];
    let pi = 0;
    for (const g of avail) {
      const gwt = this.gw[g]; if (gwt < .003) continue;
      for (const { clip, w } of this.dirBlend(g, ang)) {
        const ww = gwt * w; if (ww < .003) continue;
        const natural = clip.speed * (this.rt.hipH / clip.hipH);               // speed this clip implies at his size
        const r = THREE.MathUtils.lerp(1, sp / Math.max(.05, natural), ctrl.footMatch ?? .5);
        rate += ww * Math.max(.3, r) / clip.seconds; wsum += ww;
        parts.push({ clip, w: ww });
      }
    }
    if (wsum > 0) this.phase = (this.phase + dt * rate / wsum) % 1;
    this.idleT += dt;
    const list = [];
    if (this.idle && this.gw.idle > .003) list.push({ pose: samplePose(this.idle, this.idleT, this.poses[pi++]), w: this.gw.idle });
    for (const p of parts) list.push({ pose: samplePose(p.clip, ((this.phase + (p.clip.syncPhase || 0)) % 1) * p.clip.seconds, this.poses[pi++]), w: p.w });
    // --- jumping
    const J = this.jump;
    if (ctrl.air && !this.wasAir) this.jumpT = 0;
    if (!ctrl.air && this.wasAir) this.landT = 0;
    this.wasAir = ctrl.air;
    this.air += ((ctrl.air ? 1 : 0) - this.air) * (1 - Math.exp(-14 * dt));
    let landW = 0;
    if (this.landT >= 0 && J.land) { this.landT += dt; landW = Math.max(0, 1 - Math.max(0, this.landT - J.land.seconds * .45) / (J.land.seconds * .35)) * (sp > .5 ? .5 : 1); if (landW <= 0) this.landT = -1; }
    let base = blendPoses(list, this.out);
    const air = [];
    if (this.air > .003) {
      this.jumpT += dt;
      const sw = J.start ? Math.max(0, 1 - this.jumpT / (J.start.seconds * .6)) : 0;
      if (J.start && sw > 0) air.push({ pose: samplePose(J.start, Math.min(J.start.seconds, this.jumpT * 1.5 + J.start.seconds * .25), this.poses[pi++]), w: sw });
      if (J.loop) air.push({ pose: samplePose(J.loop, this.jumpT, this.poses[pi++]), w: 1 - sw });
    }
    if (landW > 0 && J.land) air.push({ pose: samplePose(J.land, this.landT, this.poses[pi++]), w: 1 });
    if (air.length) {
      const top = blendPoses(air, newPoseCache);
      const aw = Math.max(this.air, landW);
      base = base ? blendPoses([{ pose: base === this.out ? copyPose(this.out, tmpPose) : base, w: 1 - aw }, { pose: top, w: aw }], this.out) : top;
    }
    this.info = { speed: sp, gait: { ...this.gw }, dir: ang, phase: this.phase, playing: list.map(l => `${l.pose.clip.name} ${(l.w * 100).toFixed(0)}%`), air: this.air, landW };
    return base;
  }
  dirBlend(g, ang) {   // nearest two authored directions around `ang`
    const have = DIRS.map((d, i) => [d, i * Math.PI / 4]).filter(([d]) => this.slots[g][d]);
    if (have.length === 1) return [{ clip: this.slots[g][have[0][0]], w: 1 }];
    const diff = a => Math.atan2(Math.sin(a - ang), Math.cos(a - ang));
    let lo = null, hi = null;
    for (const [d, a] of have) { const df = diff(a); if (df <= 0 && (!lo || df > lo.df)) lo = { d, df }; if (df >= 0 && (!hi || df < hi.df)) hi = { d, df }; }
    if (!lo) lo = hi; if (!hi) hi = lo;
    if (lo.d === hi.d) return [{ clip: this.slots[g][lo.d], w: 1 }];
    const f = -lo.df / (hi.df - lo.df);
    return [{ clip: this.slots[g][lo.d], w: 1 - f }, { clip: this.slots[g][hi.d], w: f }];
  }
  // play any library clip in place (preview); returns a pose sampler
  async preview(name) { const c = await loadClip(this.base + name + '.json'); return c; }
}
const newPoseCache = newPose(), tmpPose = newPose();
function copyPose(src, dst) { dst.ground = src.ground; dst.pos.copy(src.pos); for (const n in src.q) dst.q[n].copy(src.q[n]); dst.hipH = src.hipH; dst.restHip.copy(src.restHip); dst.clip = src.clip; return dst; }
