// CMU motion capture: searchable index + on-demand download and conversion of ASF/AMC files
// into small, ready-to-play clips (30 fps, per-bone world rotations, yaw-normalised, int16-packed).
const fs = require('fs');
const path = require('path');
const http = require('http');

const DIR = path.join(__dirname, 'mocap');
const BUNDLED = path.join(DIR, 'clips');             // clips shipped with the app (default moves)
const CACHE = process.env.MOCAP_CACHE || '/tmp/mocap-cache';
const CMU = 'http://mocap.cs.cmu.edu/subjects/';
const MAX_SECONDS = 45, OUT_FPS = 30;
const LICENSE = 'Free for all uses, including commercial. Credit: "The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217." The raw data may not be resold.';
const BONES = ['root', 'lowerback', 'upperback', 'thorax', 'lowerneck', 'upperneck', 'head',
  'lclavicle', 'lhumerus', 'lradius', 'lhand', 'rclavicle', 'rhumerus', 'rradius', 'rhand',
  'lfemur', 'ltibia', 'lfoot', 'ltoes', 'rfemur', 'rtibia', 'rfoot', 'rtoes'];

let index = null;
function getIndex() { if (!index) index = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8')); return index; }
const mem = new Map();  // small in-memory LRU of converted clips
const pending = new Map();

// ---------- tiny quaternion helpers ([x,y,z,w]) ----------
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qinv = q => [-q[0], -q[1], -q[2], q[3]];
const qaxis = (ax, deg) => { const h = deg * Math.PI / 360, s = Math.sin(h); return [ax === 0 ? s : 0, ax === 1 ? s : 0, ax === 2 ? s : 0, Math.cos(h)]; };
const qeulerXYZ = (x, y, z) => qmul(qaxis(2, z), qmul(qaxis(1, y), qaxis(0, x)));   // R = Rz·Ry·Rx (ASF/AMC convention)
function qrot(q, v) { const p = qmul(qmul(q, [v[0], v[1], v[2], 0]), qinv(q)); return [p[0], p[1], p[2]]; }

// ---------- parsing ----------
function parseASF(txt) {
  const bones = { root: { name: 'root', dir: [0, 0, 0], len: 0, C: [0, 0, 0, 1], dof: ['rx', 'ry', 'rz'] } }; const parent = {};
  let unit = 0.45;
  const um = txt.match(/length\s+([\d.]+)/); if (um) unit = parseFloat(um[1]);
  const bd = txt.split(':bonedata')[1] || ''; const [bonesPart, hier = ''] = bd.split(':hierarchy');
  for (const blk of bonesPart.split(/\bbegin\b/).slice(1)) {
    const name = (blk.match(/name\s+(\S+)/) || [])[1]; if (!name) continue;
    const dir = (blk.match(/direction\s+(\S+)\s+(\S+)\s+(\S+)/) || []).slice(1).map(Number);
    const len = parseFloat((blk.match(/length\s+(\S+)/) || [])[1] || 0);
    const ax = (blk.match(/axis\s+(\S+)\s+(\S+)\s+(\S+)/) || []).slice(1).map(Number);
    const dof = ((blk.match(/dof\s+([^\n]+)/) || [])[1] || '').trim().split(/\s+/).filter(Boolean);
    bones[name] = { name, dir, len, C: qeulerXYZ(ax[0] || 0, ax[1] || 0, ax[2] || 0), dof };
  }
  for (const line of hier.split('\n')) {
    const t = line.trim().split(/\s+/); if (t.length < 2 || t[0] === 'begin' || t[0] === 'end') continue;
    for (const c of t.slice(1)) parent[c] = t[0];
  }
  const m2m = 1 / unit * 0.0254;  // ASF units -> metres
  return { bones, parent, m2m };
}
function parseAMC(txt, asf) {
  const frames = []; let cur = null;
  for (const line of txt.split('\n')) {
    const s = line.trim(); if (!s || s[0] === '#' || s[0] === ':') continue;
    if (/^\d+$/.test(s)) { cur = {}; frames.push(cur); continue; }
    if (!cur) continue;
    const sp = s.split(/\s+/); cur[sp[0]] = sp.slice(1).map(Number);
  }
  return frames;
}
function order(asf) {  // bones parent-first
  const out = [], seen = new Set(['root']);
  const names = Object.keys(asf.bones).filter(n => n !== 'root');
  let guard = 0;
  while (out.length < names.length && guard++ < 100) for (const n of names) if (!seen.has(n) && seen.has(asf.parent[n] || 'root')) { seen.add(n); out.push(n); }
  return out;
}

// ---------- conversion ----------
function convert(id, asfTxt, amcTxt, meta) {
  const asf = parseASF(asfTxt), frames = parseAMC(amcTxt, asf), ord = order(asf);
  const srcFps = meta.fps || 120, step = Math.max(1, Math.round(srcFps / OUT_FPS));
  const fps = srcFps / step, take = [];
  for (let i = 0; i < frames.length && take.length < MAX_SECONDS * fps; i += step) take.push(frames[i]);
  // rest pose: lowest point gives hip height
  const restPos = { root: [0, 0, 0] }; let minY = 0;
  for (const n of ord) { const b = asf.bones[n], p = restPos[asf.parent[n] || 'root']; restPos[n] = [p[0] + b.dir[0] * b.len, p[1] + b.dir[1] * b.len, p[2] + b.dir[2] * b.len]; minY = Math.min(minY, restPos[n][1]); }
  const hipH = -minY * asf.m2m;
  const world = f => {
    const W = {}; const r = f.root || [0, 0, 0, 0, 0, 0];
    W.root = qeulerXYZ(r[3], r[4], r[5]);
    for (const n of ord) {
      const b = asf.bones[n], v = f[n] || []; let rx = 0, ry = 0, rz = 0, k = 0;
      for (const d of b.dof) { const a = v[k++] || 0; if (d === 'rx') rx = a; else if (d === 'ry') ry = a; else if (d === 'rz') rz = a; }
      W[n] = qmul(qmul(qmul(W[asf.parent[n] || 'root'], b.C), qeulerXYZ(rx, ry, rz)), qinv(b.C));
    }
    return W;
  };
  const W0 = world(take[0]); const fwd = qrot(W0.root, [0, 0, 1]); const yaw0 = Math.atan2(fwd[0], fwd[2]);
  const Y = qaxis(1, -yaw0 * 180 / Math.PI), r0 = take[0].root;
  const stride = 3 + BONES.length * 4, buf = new Int16Array(take.length * stride);
  take.forEach((f, i) => {
    const W = i ? world(f) : W0, r = f.root || r0, o = i * stride;
    const d = qrot(Y, [(r[0] - r0[0]) * asf.m2m, 0, (r[2] - r0[2]) * asf.m2m]);
    buf[o] = Math.round(d[0] * 1000); buf[o + 1] = Math.round(r[1] * asf.m2m * 1000); buf[o + 2] = Math.round(d[2] * 1000);
    BONES.forEach((n, j) => { let q = W[n] ? qmul(Y, W[n]) : [0, 0, 0, 1]; if (q[3] < 0) q = q.map(x => -x); for (let c = 0; c < 4; c++) buf[o + 3 + j * 4 + c] = Math.round(q[c] * 32767); });
  });
  const restDirs = {}; for (const n of BONES) restDirs[n] = n === 'root' ? [0, 1, 0] : (asf.bones[n]?.dir || [0, 1, 0]).map(x => +x.toFixed(4));
  return { id, desc: meta.desc, subject: meta.subjectDesc, fps, frames: take.length, seconds: +(take.length / fps).toFixed(2),
    hipH: +hipH.toFixed(4), bones: BONES, restDirs, data: Buffer.from(buf.buffer).toString('base64'),
    source: `${CMU}${id.split('_')[0].padStart(2, '0')}/${id}.amc`, credit: 'CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu)', license: LICENSE };
}

// ---------- fetching ----------
function get(url) {
  return new Promise((res, rej) => {
    http.get(url, { timeout: 30000 }, r => {
      if (r.statusCode !== 200) { r.resume(); return rej(new Error('CMU returned ' + r.statusCode)); }
      const chunks = []; r.on('data', c => chunks.push(c)); r.on('end', () => res(Buffer.concat(chunks).toString('latin1')));
    }).on('error', rej).on('timeout', function () { this.destroy(new Error('CMU timed out')); });
  });
}
async function loadClip(id) {
  if (mem.has(id)) { const c = mem.get(id); mem.delete(id); mem.set(id, c); return c; }
  for (const d of [BUNDLED, CACHE]) { const f = path.join(d, id + '.json'); if (fs.existsSync(f)) return remember(id, fs.readFileSync(f, 'utf8')); }
  if (pending.has(id)) return pending.get(id);
  const p = (async () => {
    const m = getIndex().moves.find(x => x[0] === id); if (!m) throw Object.assign(new Error('Unknown move'), { code: 404 });
    const subj = id.split('_')[0], s2 = subj.padStart(2, '0');
    fs.mkdirSync(CACHE, { recursive: true });
    const asfFile = path.join(CACHE, s2 + '.asf');
    const asfTxt = fs.existsSync(asfFile) ? fs.readFileSync(asfFile, 'latin1') : await get(`${CMU}${s2}/${s2}.asf`);
    if (!fs.existsSync(asfFile)) fs.writeFileSync(asfFile, asfTxt);
    const amcTxt = await get(`${CMU}${s2}/${id}.amc`);
    const json = JSON.stringify(convert(id, asfTxt, amcTxt, { desc: m[1], subjectDesc: getIndex().subjects[m[2]], fps: m[3] }));
    try { fs.writeFileSync(path.join(CACHE, id + '.json'), json); } catch {}
    return remember(id, json);
  })().finally(() => pending.delete(id));
  pending.set(id, p); return p;
}
function remember(id, json) { mem.set(id, json); while (mem.size > 40) mem.delete(mem.keys().next().value); return json; }

function handle(req, res, url, send) {
  if (url.pathname === '/mocap/index') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' });
    return res.end(JSON.stringify(getIndex())), true;
  }
  const m = url.pathname.match(/^\/mocap\/clip\/(\d{1,3}_\d{1,3})$/);
  if (m) {
    loadClip(m[1]).then(json => { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' }); res.end(json); })
      .catch(e => send(res, e.code || 502, { ok: false, error: e.message }));
    return true;
  }
  return false;
}
module.exports = { handle, loadClip, convert, BONES };
