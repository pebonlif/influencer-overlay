// Gritty night-time New York rooftop, built from simple shapes and small generated textures.
// Skyline is merged into a couple of draw calls; only a few lights; small shadow map.
import * as THREE from 'three';
import { mergeGeometries } from 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/utils/BufferGeometryUtils.js';

const rand = (() => { let s = 1337; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
function canvasTex(w, h, draw, repeat = [1, 1], srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function noise(g, w, h, base, n, a) {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) { const v = rand(); g.fillStyle = `rgba(${v > .5 ? '255,255,255' : '0,0,0'},${rand() * a})`; g.fillRect(rand() * w, rand() * h, 1 + rand() * 3, 1 + rand() * 3); }
}

export const ROOF = { minX: -12.5, maxX: 12.5, minZ: -9.5, maxZ: 9.5 };

export function buildRooftop(scene) {
  const g = new THREE.Group(); g.name = 'rooftop';
  const boxes = []; // walkable-area blockers [x0,z0,x1,z1]
  const M = (o) => new THREE.MeshStandardMaterial(o);
  const add = (geo, mat, x, y, z, { cast = true, recv = true, parent = g } = {}) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = recv; parent.add(m); return m; };
  const block = (x, z, w, d, pad = 0) => boxes.push([x - w / 2 - pad, z - d / 2 - pad, x + w / 2 + pad, z + d / 2 + pad]);

  // --- roof surface: tar + gravel, darker stains, a couple of glossy puddles
  const tarMap = canvasTex(512, 512, (c, w, h) => {
    noise(c, w, h, '#3a383d', 9000, .22);
    for (let i = 0; i < 14; i++) { c.fillStyle = `rgba(10,8,12,${.15 + rand() * .2})`; c.beginPath(); c.ellipse(rand() * w, rand() * h, 20 + rand() * 70, 10 + rand() * 40, rand() * 3, 0, 7); c.fill(); }
    c.strokeStyle = 'rgba(15,14,18,.5)'; c.lineWidth = 3; for (let i = 0; i < 6; i++) { c.beginPath(); c.moveTo(0, i * 86); c.lineTo(w, i * 86 + 6); c.stroke(); }
  }, [5, 4]);
  const W = ROOF.maxX - ROOF.minX, D = ROOF.maxZ - ROOF.minZ;
  const floor = add(new THREE.PlaneGeometry(W + 1, D + 1), M({ map: tarMap, roughness: .95, color: '#9a95a0' }), 0, 0, 0, { cast: false });
  floor.rotation.x = -Math.PI / 2;
  const puddle = M({ color: '#0d0c14', roughness: .08, metalness: .6, transparent: true, opacity: .75 });
  const puddles = [];
  for (const [x, z, sx, sz] of [[4.5, 3.5, 2.2, 1.1], [-3.5, 5.8, 1.3, .8], [6.5, -1.8, 1, .6]]) {
    const p = add(new THREE.CircleGeometry(1, 24), puddle, x, .012, z, { cast: false }); p.rotation.x = -Math.PI / 2; p.scale.set(sx, sz, 1); puddles.push(p);
  }

  // --- parapet with cap stones (brick)
  const brickMap = canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#2a1d1a'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 8; x++) {
      const off = y % 2 ? 16 : 0; const v = 70 + rand() * 45;
      c.fillStyle = `rgb(${v},${v * .48},${v * .4})`; c.fillRect(x * 32 + off + 1, y * 16 + 1, 30, 14);
    }
    noise(c, w, h, 'rgba(0,0,0,0)', 1500, .25);
  }, [1, 1]);
  const brick = (len, ht) => { const t = brickMap.clone(); t.needsUpdate = true; t.repeat.set(len / 3, ht / 1.5); return M({ map: t, roughness: .9 }); };
  const capM = M({ color: '#6d6a66', roughness: .85 });
  const PH = 1.55, PT = .45;
  for (const [x, z, w, d] of [[0, ROOF.minZ - PT / 2, W + PT * 2, PT], [0, ROOF.maxZ + PT / 2, W + PT * 2, PT], [ROOF.minX - PT / 2, 0, PT, D], [ROOF.maxX + PT / 2, 0, PT, D]]) {
    add(new THREE.BoxGeometry(w, PH, d), brick(Math.max(w, d), PH), x, PH / 2, z, { cast: false });
    add(new THREE.BoxGeometry(w + .12, .14, d + .12), capM, x, PH + .07, z, { cast: false });
  }

  // --- stair bulkhead with door, lamp and antenna
  const stucco = M({ map: canvasTex(256, 256, (c, w, h) => { noise(c, w, h, '#4b4744', 6000, .25); for (let i = 0; i < 5; i++) { c.fillStyle = 'rgba(20,15,10,.25)'; c.fillRect(rand() * w, 0, 4 + rand() * 10, h); } }, [2, 1]), roughness: .95 });
  const bx = -8, bz = -6.2, bw = 5.2, bh = 4.4, bd = 4.2;
  add(new THREE.BoxGeometry(bw, bh, bd), stucco, bx, bh / 2, bz); block(bx, bz, bw, bd);
  add(new THREE.BoxGeometry(bw + .3, .2, bd + .3), capM, bx, bh + .1, bz);
  const door = add(new THREE.BoxGeometry(1.5, 3.1, .12), M({ color: '#3d4a45', roughness: .6, metalness: .5 }), bx + 1, 1.55, bz + bd / 2 + .02, { cast: false });
  add(new THREE.BoxGeometry(.08, .08, .18), M({ color: '#b8b0a0', metalness: .8, roughness: .3 }), bx + 1.55, 1.5, bz + bd / 2 + .1, { cast: false });
  const lampM = new THREE.MeshBasicMaterial({ color: '#ffcf8a' });
  const lampBulb = add(new THREE.SphereGeometry(.16, 10, 8), lampM, bx + 1, 3.45, bz + bd / 2 + .3, { cast: false });
  add(new THREE.BoxGeometry(.5, .08, .4), M({ color: '#222', metalness: .6 }), bx + 1, 3.6, bz + bd / 2 + .22, { cast: false });
  const doorLight = new THREE.PointLight('#ffb66b', 14, 13, 1.6); doorLight.position.set(bx + 1, 3.3, bz + bd / 2 + .9); g.add(doorLight);
  const mastM = M({ color: '#555', metalness: .7, roughness: .4 });
  add(new THREE.CylinderGeometry(.05, .07, 4.5, 6), mastM, bx - 1.6, bh + 2.25, bz - 1, { cast: false });
  const redM = new THREE.MeshBasicMaterial({ color: '#ff2a2a' });
  const red = add(new THREE.SphereGeometry(.12, 8, 6), redM, bx - 1.6, bh + 4.55, bz - 1, { cast: false });
  // satellite dish
  const dish = add(new THREE.SphereGeometry(.7, 14, 8, 0, Math.PI * 2, 0, .9), M({ color: '#bdbab3', roughness: .5, side: THREE.DoubleSide }), bx + 1.4, bh + .9, bz - .8);
  dish.rotation.set(-1.1, .6, 0);

  // --- water tower (wooden tank on steel legs)
  const woodMap = canvasTex(256, 128, (c, w, h) => {
    for (let x = 0; x < w; x += 8) { const v = 60 + rand() * 30; c.fillStyle = `rgb(${v},${v * .72},${v * .5})`; c.fillRect(x, 0, 8, h); c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(x, 0, 1, h); }
    noise(c, w, h, 'rgba(0,0,0,0)', 1200, .2);
  }, [3, 1]);
  const wx = 8, wz = -5.8, legH = 4.2, tr = 2.1, th = 3.6;
  const steel = M({ color: '#2e2f33', metalness: .6, roughness: .55 });
  for (const [dx, dz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) { add(new THREE.CylinderGeometry(.12, .14, legH, 6), steel, wx + dx, legH / 2, wz + dz); block(wx + dx, wz + dz, .3, .3); }
  add(new THREE.BoxGeometry(3.2, .12, .12), steel, wx, legH * .5, wz + 1.4, { cast: false }); add(new THREE.BoxGeometry(3.2, .12, .12), steel, wx, legH * .5, wz - 1.4, { cast: false });
  add(new THREE.CylinderGeometry(2.4, 2.4, .2, 16), steel, wx, legH + .1, wz);
  add(new THREE.CylinderGeometry(tr, tr * 1.04, th, 18, 1, true), M({ map: woodMap, roughness: .9, side: THREE.DoubleSide }), wx, legH + .2 + th / 2, wz);
  for (const y of [.6, 1.6, 2.7]) add(new THREE.TorusGeometry(tr * 1.03, .04, 4, 24), steel, wx, legH + .2 + y, wz, { cast: false }).rotation.x = Math.PI / 2;
  add(new THREE.ConeGeometry(tr * 1.1, 1.3, 18), M({ color: '#2a2422', roughness: .9 }), wx, legH + .2 + th + .65, wz);
  add(new THREE.CylinderGeometry(.06, .06, legH, 5), steel, wx + 1.9, legH / 2, wz + 1.2, { cast: false }); // ladder rail

  // --- HVAC units with spinning fans, vent pipes, chimney
  const hvacM = M({ color: '#7c8082', metalness: .5, roughness: .55 });
  const grilleM = M({ color: '#151618', roughness: .7 });
  const fans = [];
  for (const [x, z, r] of [[9.3, 3.2, 0], [-9.6, 2.6, Math.PI / 2]]) {
    const u = new THREE.Group(); u.position.set(x, 0, z); u.rotation.y = r; g.add(u);
    add(new THREE.BoxGeometry(2.8, 1.7, 2), hvacM, 0, .85, 0, { parent: u });
    for (let i = 0; i < 6; i++) add(new THREE.BoxGeometry(2.6, .05, .04), grilleM, 0, .3 + i * .22, 1.01, { parent: u, cast: false });
    add(new THREE.CylinderGeometry(.75, .75, .08, 18), grilleM, .5, 1.72, 0, { parent: u, cast: false });
    const fan = new THREE.Group(); fan.position.set(.5, 1.78, 0); u.add(fan);
    for (let i = 0; i < 4; i++) { const b = add(new THREE.BoxGeometry(.65, .02, .16), hvacM, 0, 0, 0, { parent: fan, cast: false }); b.rotation.y = i * Math.PI / 2; b.position.set(Math.cos(i * Math.PI / 2) * .3, 0, -Math.sin(i * Math.PI / 2) * .3); }
    fans.push(fan);
    const w2 = r ? 2 : 2.8, d2 = r ? 2.8 : 2; block(x, z, w2, d2);
  }
  const pipeM = M({ color: '#5d5b57', metalness: .55, roughness: .5 });
  for (const [x, z, h] of [[3, -8.4, 1.6], [3.7, -8.5, 1.1], [-2.5, 8.6, 1.3], [11.6, -1, 1.4], [-11.4, -2.5, .9]]) {
    add(new THREE.CylinderGeometry(.2, .2, h, 10), pipeM, x, h / 2, z); add(new THREE.CylinderGeometry(.32, .2, .25, 10), pipeM, x, h + .12, z); block(x, z, .45, .45);
  }
  add(new THREE.BoxGeometry(1.4, 3.2, 1.4), brick(1.4, 3.2), 0.5, 1.6, -8.6); block(.5, -8.6, 1.4, 1.4);
  add(new THREE.BoxGeometry(1.6, .2, 1.6), capM, .5, 3.3, -8.6, { cast: false });
  // crates/junk near the bulkhead for character
  const crateM = M({ color: '#5a4630', roughness: .9 });
  add(new THREE.BoxGeometry(1.1, .8, 1), crateM, -4.6, .4, -7.8); block(-4.6, -7.8, 1.1, 1);
  add(new THREE.BoxGeometry(.8, .6, .8), crateM, -4.5, 1.1, -7.8).rotation.y = .4;
  // string lights between bulkhead and water tower
  const bulbM = new THREE.MeshBasicMaterial({ color: '#ffd9a0' });
  const a = new THREE.Vector3(bx + bw / 2, 3.9, bz + 1.4), b = new THREE.Vector3(wx - 1.6, 4.1, wz + 1.4);
  const wire = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 19 }, (_, i) => { const f = i / 18; const p = a.clone().lerp(b, f); p.y -= Math.sin(f * Math.PI) * 1.1 - .06; return p; })), new THREE.LineBasicMaterial({ color: '#111' })); g.add(wire);
  const bulbs = [];
  for (let i = 1; i < 18; i++) { const f = i / 18; const p = a.clone().lerp(b, f); p.y -= Math.sin(f * Math.PI) * 1.1; bulbs.push(add(new THREE.SphereGeometry(.05, 6, 4), bulbM, p.x, p.y, p.z, { cast: false })); }

  // --- skyline: merged buildings with lit-window texture (2 draw calls)
  const winMap = canvasTex(256, 512, (c, w, h) => {
    c.fillStyle = '#0b0b12'; c.fillRect(0, 0, w, h);
    const cols = ['#ffd27a', '#ffbe5c', '#f7e6b0', '#9fc3ff', '#ffe9c4'];
    for (let y = 0; y < 32; y++) for (let x = 0; x < 16; x++) {
      if (rand() < .22) { c.fillStyle = cols[(rand() * cols.length) | 0]; c.globalAlpha = .55 + rand() * .45; c.fillRect(x * 16 + 4, y * 16 + 4, 8, 9); }
      else { c.fillStyle = '#16161f'; c.globalAlpha = 1; c.fillRect(x * 16 + 4, y * 16 + 4, 8, 9); }
    }
    c.globalAlpha = 1;
  });
  const near = [], far = [];
  const boxGeo = (w, h, d, x, z, uvScale) => {
    const geo = new THREE.BoxGeometry(w, h, d); geo.translate(x, h / 2 - 30, z);
    const uv = geo.attributes.uv, n = geo.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      const top = Math.abs(n.getY(i)) > .5; const fw = Math.abs(n.getX(i)) > .5 ? d : w;
      uv.setXY(i, top ? 0 : uv.getX(i) * fw / (uvScale * 14), top ? 0 : uv.getY(i) * h / (uvScale * 28));
    }
    return geo;
  };
  for (let i = 0; i < 170; i++) {
    const ang = rand() * Math.PI * 2, r = 42 + Math.pow(rand(), .8) * 120;
    const x = Math.cos(ang) * r, z = Math.sin(ang) * r;
    if (z > 18 && Math.abs(x) < 40 && r < 60) continue; // keep the camera side a bit more open
    const w = 6 + rand() * 12, d = 6 + rand() * 12, h = (r < 70 ? 12 : 22) + Math.pow(rand(), 1.8) * (r > 80 ? 120 : 45);
    (r < 70 ? near : far).push(boxGeo(w, h, d, x, z, 1.2));
  }
  // one landmark spire tower
  const spire = boxGeo(14, 150, 14, -60, -95, 1.2); far.push(spire);
  const winMat = new THREE.MeshBasicMaterial({ map: winMap, fog: true });
  const farMat = new THREE.MeshBasicMaterial({ map: winMap, color: '#8d86a0', fog: true });
  const nearMesh = new THREE.Mesh(mergeGeometries(near), winMat), farMesh = new THREE.Mesh(mergeGeometries(far), farMat);
  g.add(nearMesh, farMesh);
  add(new THREE.CylinderGeometry(.3, 1.6, 40, 6), new THREE.MeshBasicMaterial({ color: '#202030' }), -60, 140, -95, { cast: false, recv: false });
  const spireTip = add(new THREE.SphereGeometry(1.2, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff3b3b' }), -60, 160, -95, { cast: false, recv: false });

  // --- sky dome + moon + city glow
  const sky = new THREE.Mesh(new THREE.SphereGeometry(400, 24, 12), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 v; void main(){ v = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying vec3 v; void main(){ float h = clamp(v.y,0.,1.); vec3 top = vec3(.012,.016,.04); vec3 mid = vec3(.06,.05,.1); vec3 glow = vec3(.32,.17,.12);' +
      'vec3 c = mix(glow, mid, smoothstep(0.,.12,h)); c = mix(c, top, smoothstep(.12,.6,h)); if (v.y < 0.) c = glow*.6; gl_FragColor = vec4(c,1.); }',
  }));
  g.add(sky);
  const moon = add(new THREE.CircleGeometry(9, 24), new THREE.MeshBasicMaterial({ color: '#e9e6da', fog: false }), 120, 190, -300, { cast: false, recv: false });
  moon.lookAt(0, 0, 0);

  // --- steam puffs from the left HVAC
  const puffTex = canvasTex(64, 64, (c, w, h) => { const gr = c.createRadialGradient(32, 32, 2, 32, 32, 30); gr.addColorStop(0, 'rgba(255,255,255,.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = gr; c.fillRect(0, 0, w, h); });
  const puffs = [];
  for (let i = 0; i < 10; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: '#a7a3b8', transparent: true, depthWrite: false, opacity: .3 })); s.userData.o = i / 10; g.add(s); puffs.push(s); }

  // --- lights: cool moon key (shadows), dim sky/ground fill, warm door lamp (above)
  const hemi = new THREE.HemisphereLight('#4a5a8a', '#3a2418', .9); g.add(hemi);
  const moonL = new THREE.DirectionalLight('#aebfff', 1.5); moonL.position.set(12, 22, 10); moonL.castShadow = true;
  moonL.shadow.mapSize.set(1024, 1024); Object.assign(moonL.shadow.camera, { left: -15, right: 15, top: 14, bottom: -14, near: 1, far: 60 }); moonL.shadow.bias = -.0008;
  g.add(moonL, moonL.target);

  scene.add(g);
  const env = { bounds: [ROOF.minX, ROOF.minZ, ROOF.maxX, ROOF.maxZ], boxes };
  // ---------- baked lighting (Medium/Low quality) ----------
  // Lighting for every static surface is worked out once and stored in vertex colours, so the
  // roof draws with unlit materials: no per-pixel lights or shadow maps. Ibayo stays dynamically lit.
  const statics = []; g.traverse(o => { if (o.isMesh && o.material.isMeshStandardMaterial && !puddles.includes(o)) statics.push(o); });
  let bakedFloor = null, quality = 'high';
  function bake() {
    g.updateMatrixWorld(true);
    const L = moonL.position.clone().sub(moonL.target.position).normalize();
    const sky = new THREE.Color('#4a5a8a'), gnd = new THREE.Color('#3a2418'), moonC = new THREE.Color('#aebfff'), lampC = new THREE.Color('#ffb66b');
    const lampP = doorLight.position, ray = new THREE.Raycaster(); ray.far = 60;
    const occl = statics.filter(o => o !== floor);
    const p = new THREE.Vector3(), n = new THREE.Vector3(), v = new THREE.Vector3(), nm = new THREE.Matrix3(), c = new THREE.Color(), _tc = new THREE.Color();
    function light(p, n, metal, shadowed, ao) {
      const hw = n.y * .5 + .5; c.copy(gnd).lerp(sky, hw).multiplyScalar(.9);
      const ndl = Math.max(0, n.dot(L)); if (ndl > 0) c.add(_tc.copy(moonC).multiplyScalar(1.5 * ndl * (shadowed ? shadowed(p, n) : 1)));
      v.subVectors(lampP, p); const d = v.length(); const nl = Math.max(0, n.dot(v) / d);
      if (nl > 0 && d < 13) { const fall = 1 / Math.max(Math.pow(d, 1.6), .01) * Math.pow(Math.max(0, 1 - Math.pow(d / 13, 4)), 2); c.add(_tc.copy(lampC).multiplyScalar(14 * nl * fall)); }
      c.addScalar(.3 * Math.max(0, n.z * .6 + .4));                       // stands in for the camera-mounted fill light
      return c.multiplyScalar(1.45 * ao * (1 - metal * .75) / Math.PI);
    }
    const shadow = (p, n) => { ray.set(v.copy(p).addScaledVector(n, .03), L); return ray.intersectObjects(occl, false).length ? .12 : 1; };
    for (const o of statics) {
      let geo = o.geometry; if (geo.userData.baked) geo = o.geometry = geo.clone(); geo.userData.baked = true;
      const pos = geo.attributes.position, nor = geo.attributes.normal, col = new Float32Array(pos.count * 3);
      nm.getNormalMatrix(o.matrixWorld); const metal = o.material.metalness || 0;
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
        light(p, n, metal, null, .7 + .3 * Math.min(1, Math.max(0, p.y) / 1.5)).toArray(col, i * 3);
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const m = o.material; o.userData.sm = m;
      o.userData.bm = new THREE.MeshBasicMaterial({ map: m.map, color: m.color, vertexColors: true, side: m.side, transparent: m.transparent, opacity: m.opacity });
    }
    // floor: a finer grid so it can hold soft baked shadows and contact darkening near objects/walls
    const fg = new THREE.PlaneGeometry(W + 1, D + 1, 72, 54); fg.rotateX(-Math.PI / 2);
    const pos = fg.attributes.position, col = new Float32Array(pos.count * 3); n.set(0, 1, 0);
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      let dm = Math.min(p.x - ROOF.minX, ROOF.maxX - p.x, p.z - ROOF.minZ, ROOF.maxZ - p.z) + .2;
      for (const [x0, z0, x1, z1] of boxes) dm = Math.min(dm, Math.hypot(Math.max(x0 - p.x, 0, p.x - x1), Math.max(z0 - p.z, 0, p.z - z1)));
      const ao = .5 + .5 * Math.min(1, dm / 1.3);
      light(p, n, 0, shadow, ao).toArray(col, i * 3);
    }
    fg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    bakedFloor = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ map: floor.material.map, color: floor.material.color, vertexColors: true }));
    g.add(bakedFloor);
    for (const pd of puddles) { pd.userData.sm = pd.material; pd.userData.bm = new THREE.MeshBasicMaterial({ color: '#07060b', transparent: true, opacity: .55 }); }
  }
  function setQuality(level) {
    quality = level; const baked = level !== 'high';
    if (baked && !bakedFloor) bake();
    for (const o of [...statics, ...puddles]) if (o.userData.bm) o.material = baked ? o.userData.bm : o.userData.sm;
    floor.visible = !baked; if (bakedFloor) bakedFloor.visible = baked;
    for (const pd of puddles) pd.visible = level !== 'low';
    for (const s of puffs) s.visible = level !== 'low';
    doorLight.visible = level !== 'low';
    moonL.castShadow = level === 'high';
  }
  function update(t) {
    for (const f of fans) f.rotation.y = t * 6;
    redM.color.setScalar(0); redM.color.r = (t % 2) < .15 ? 1 : .12; spireTip.material.color.r = ((t + 1) % 2.6) < .2 ? 1 : .15;
    const fl = .92 + Math.sin(t * 23) * .03 + (Math.sin(t * 3.1) > .985 ? -.5 : 0); doorLight.intensity = 14 * fl; lampM.color.setRGB(1 * fl, .81 * fl, .54 * fl);
    if (quality !== 'low') for (const s of puffs) { const q = (t * .25 + s.userData.o) % 1; s.position.set(-9.6 + Math.sin(q * 6 + s.userData.o * 9) * .3, 1.9 + q * 3.5, 2.6 + q * .6); const sc = .6 + q * 2.2; s.scale.set(sc, sc, 1); s.material.opacity = .28 * (1 - q); }
  }
  return { group: g, env, update, setQuality, hemi, moonL };
}
