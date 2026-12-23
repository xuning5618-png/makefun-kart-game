'use strict';
/* Aurora Kart 3D renderer — original pinhole-camera 3D on Canvas 2D.
   The race simulation still runs in (distance, lateral) space; this layer
   rebuilds the circuit as a real 3D ribbon each frame: heading is
   integrated from segment curvature, the road banks into bends, and every
   kart, lantern post, pine, arch and mountain is a shaded 3D solid
   projected through one camera with roll, lag and boost FOV. Faces are
   near-plane clipped, fogged and painter-sorted. No libraries, no assets. */

const CURVE_K = 1 / SEG_LEN;      // heading radians per segment per curve unit
const DRAW_SEGS = 168;
const FOG_RGB = [22, 36, 76];

let cam3 = null;                  // {pos, right, up, fwd, focal}
let frame3 = null;                // {bounds:[{dist,c,h,bank,seg}], d0}
let camLatSmooth = 0, camRollSmooth = 0, focalSmooth = 880;
let playerScreen = { x: 640, y: 700, w: 320 };

const v3 = (x, y, z) => ({ x, y, z });
const vAdd = (a, b) => v3(a.x + b.x, a.y + b.y, a.z + b.z);
const vSub = (a, b) => v3(a.x - b.x, a.y - b.y, a.z - b.z);
const vScale = (a, s) => v3(a.x * s, a.y * s, a.z * s);
const vDot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const vCross = (a, b) => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const vNorm = (a) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return vScale(a, 1 / l); };
const LIGHT_DIR = vNorm(v3(-0.45, 0.85, 0.3));

function yAtDist(dist) {
  const wrapped = wrapDist(track, dist);
  const seg = segmentAt(track, dist);
  const pct = (wrapped - seg.index * SEG_LEN) / SEG_LEN;
  return lerp(seg.p1.y, seg.p2.y, clamp(pct, 0, 1));
}
function curveAtDist(dist) { return segmentAt(track, dist).curve; }

/* Build the 3D centreline for the window around the player. Heading is
   integrated outward from the player's segment so the road ahead bends
   in true 3D; positions follow by stepping along the heading. */
function buildFrame3() {
  const d0 = Math.floor((player.dist - 4500) / SEG_LEN) * SEG_LEN;
  const bounds = [];
  for (let i = 0; i <= DRAW_SEGS; i++) {
    const dist = d0 + i * SEG_LEN;
    bounds.push({ dist, seg: segmentAt(track, dist), h: 0, bank: 0, c: null });
  }
  // Anchor: boundary closest to the player sits at origin-ish.
  let anchor = 0;
  for (let i = 0; i < bounds.length; i++)
    if (Math.abs(bounds[i].dist - player.dist) < Math.abs(bounds[anchor].dist - player.dist)) anchor = i;
  for (let i = anchor + 1; i < bounds.length; i++)
    bounds[i].h = bounds[i - 1].h + bounds[i - 1].seg.curve * CURVE_K;
  for (let i = anchor - 1; i >= 0; i--)
    bounds[i].h = bounds[i + 1].h - bounds[i].seg.curve * CURVE_K;
  bounds[anchor].c = v3(0, yAtDist(bounds[anchor].dist), bounds[anchor].dist - player.dist);
  for (let i = anchor + 1; i < bounds.length; i++) {
    const hMid = (bounds[i - 1].h + bounds[i].h) / 2;
    bounds[i].c = vAdd(bounds[i - 1].c,
      v3(Math.sin(hMid) * SEG_LEN, yAtDist(bounds[i].dist) - yAtDist(bounds[i - 1].dist),
         Math.cos(hMid) * SEG_LEN));
  }
  for (let i = anchor - 1; i >= 0; i--) {
    const hMid = (bounds[i].h + bounds[i + 1].h) / 2;
    bounds[i].c = vSub(bounds[i + 1].c,
      v3(Math.sin(hMid) * SEG_LEN, yAtDist(bounds[i + 1].dist) - yAtDist(bounds[i].dist),
         Math.cos(hMid) * SEG_LEN));
  }
  for (const b of bounds)
    b.bank = clamp(b.seg.curve * 0.03, -0.17, 0.17);   // bank into the bend
  frame3 = { bounds, d0 };
  return frame3;
}

function frameAt(dist) {
  const bounds = frame3.bounds;
  const f = clamp((dist - frame3.d0) / SEG_LEN, 0, bounds.length - 1.001);
  const i = Math.floor(f), t = f - i;
  const a = bounds[i], b = bounds[Math.min(i + 1, bounds.length - 1)];
  return {
    dist, seg: a.seg,
    c: v3(lerp(a.c.x, b.c.x, t), lerp(a.c.y, b.c.y, t), lerp(a.c.z, b.c.z, t)),
    h: lerp(a.h, b.h, t), bank: lerp(a.bank, b.bank, t),
  };
}
/* Point on/above the road: lat in road-half-widths, up in world units
   along the banked surface normal (or world-up for poles). */
function roadPoint(dist, lat, up, worldUp) {
  const fr = frameAt(dist);
  const cosB = Math.cos(fr.bank), sinB = Math.sin(fr.bank);
  const right = v3(Math.cos(fr.h) * cosB, -sinB, -Math.sin(fr.h) * cosB);
  const normal = worldUp ? v3(0, 1, 0)
    : v3(Math.cos(fr.h) * sinB, cosB, -Math.sin(fr.h) * sinB);
  return {
    p: vAdd(fr.c, vAdd(vScale(right, lat * ROAD_W), vScale(normal, up || 0))),
    h: fr.h, bank: fr.bank, right, normal, seg: fr.seg,
  };
}

function buildCamera3(dt) {
  camLatSmooth = lerp(camLatSmooth, player.x * 0.8, Math.min(1, dt * 5.5));
  const speedPct = clamp(player.speed / MAX_SPEED, 0, 1.35);
  const bob = Math.sin(globalT * (5 + speedPct * 7)) * 14 * speedPct;
  const camDist = player.dist - 3400;
  const pos = roadPoint(camDist, camLatSmooth, 1780 + bob).p;
  const lookLat = player.x * 0.55 - clamp(curveAtDist(player.dist + 4200), -6, 6) * 0.03;
  const target = roadPoint(player.dist + 4600, lookLat, 200).p;
  const fwd = vNorm(vSub(target, pos));
  let right = vNorm(vCross(v3(0, 1, 0), fwd));
  let up = vCross(fwd, right);
  const rollTarget = -player.steerVis * 0.04 - clamp(curveAtDist(player.dist), -6, 6) * 0.008 -
                     (player.drifting ? player.driftDir * 0.03 : 0);
  camRollSmooth = lerp(camRollSmooth, rollTarget, Math.min(1, dt * 6));
  const cr = Math.cos(camRollSmooth), sr = Math.sin(camRollSmooth);
  const rightR = vAdd(vScale(right, cr), vScale(up, sr));
  const upR = vAdd(vScale(right, -sr), vScale(up, cr));
  right = rightR; up = upR;
  const focalTarget = player.boostT > 0 ? 770 : player.starT > 0 ? 825 : 880;
  focalSmooth = lerp(focalSmooth, focalTarget, Math.min(1, dt * 4));
  cam3 = { pos, right, up, fwd, focal: focalSmooth };
  // Horizon for the sky backdrop from a far centreline point.
  const far = project3(roadPoint(player.dist + 30000, 0, 0).p);
  if (far) horizonY = clamp(far.y, H * 0.2, H * 0.62);
}

function toCam(p) {
  const v = vSub(p, cam3.pos);
  return { x: vDot(v, cam3.right), y: vDot(v, cam3.up), z: vDot(v, cam3.fwd) };
}
function project3(p) {
  const c = toCam(p);
  if (c.z < 70) return null;
  return {
    x: W / 2 + cam3.focal * c.x / c.z,
    y: H / 2 - cam3.focal * c.y / c.z,
    scale: cam3.focal / c.z, depth: c.z,
  };
}
/* Compatibility shim for particle bursts / entity lookups in main.js. */
function projectEntity(dist, x) {
  if (!cam3 || !frame3) return null;
  if (dist - player.dist < -1800 || dist - player.dist > DRAW_SEGS * SEG_LEN) return null;
  const s = project3(roadPoint(dist, x, 0).p);
  if (!s) return null;
  return { x: s.x, y: s.y, w: ROAD_W * s.scale, rel: dist - player.dist, clip: H };
}

/* ---------- colour shading + fog ---------- */
const shadeCache = new Map();
function shade(hex, light, depth, emissive) {
  const fogT = emissive ? Math.pow(clamp(depth / 33000, 0, 1), 1.7) * 0.55
                        : Math.pow(clamp(depth / 33000, 0, 1), 1.55) * 0.92;
  const key = hex + '|' + Math.round(light * 24) + '|' + Math.round(fogT * 24);
  let col = shadeCache.get(key);
  if (col) return col;
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = clamp(r * light, 0, 255); g = clamp(g * light, 0, 255); b = clamp(b * light, 0, 255);
  r += (FOG_RGB[0] - r) * fogT; g += (FOG_RGB[1] - g) * fogT; b += (FOG_RGB[2] - b) * fogT;
  col = 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')';
  if (shadeCache.size > 4000) shadeCache.clear();
  shadeCache.set(key, col);
  return col;
}

/* ---------- face collection ---------- */
let faces3 = [], glows3 = [], labels3 = [];
function addFace(pts, hex, opts) {
  opts = opts || {};
  if (pts.length < 3) return;
  let light = opts.light;
  if (light === undefined) {
    const n = vNorm(vCross(vSub(pts[1], pts[0]), vSub(pts[2], pts[0])));
    light = 0.68 + 0.44 * Math.abs(vDot(n, LIGHT_DIR));
  }
  const cam = pts.map(toCam);
  let depth = 0;
  for (const c of cam) depth += c.z;
  depth /= cam.length;
  if (depth < 60) return;
  faces3.push({ cam, hex, light, depth: depth + (opts.depthBias || 0),
                alpha: opts.alpha === undefined ? 1 : opts.alpha,
                emissive: !!opts.emissive, stroke: opts.stroke || null });
}
function addQuad(a, b, c, d, hex, opts) { addFace([a, b, c, d], hex, opts); }

/* Box in a yawed local frame: origin o, yaw around Y, centre/size local
   (x right, y up, z forward). Optional local yaw/pitch for arms/wings. */
function addBox(o, yaw, cx, cy, cz, sx, sy, sz, hex, opts) {
  opts = opts || {};
  const ly = opts.localYaw || 0, lp = opts.localPitch || 0;
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
  const pt = (lx, ly2, lz) => {
    let x = lx, y = ly2, z = lz;
    if (lp) { const c = Math.cos(lp), s = Math.sin(lp); const y2 = y * c - z * s; z = y * s + z * c; y = y2; }
    if (ly) { const c = Math.cos(ly), s = Math.sin(ly); const x2 = x * c + z * s; z = -x * s + z * c; x = x2; }
    x += cx; y += cy; z += cz;
    return v3(o.x + x * cosY + z * sinY, o.y + y, o.z - x * sinY + z * cosY);
  };
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const c000 = pt(-hx, -hy, -hz), c100 = pt(hx, -hy, -hz);
  const c110 = pt(hx, hy, -hz), c010 = pt(-hx, hy, -hz);
  const c001 = pt(-hx, -hy, hz), c101 = pt(hx, -hy, hz);
  const c111 = pt(hx, hy, hz), c011 = pt(-hx, hy, hz);
  addQuad(c010, c110, c111, c011, hex, opts);                    // top
  addQuad(c100, c000, c010, c110, hex, opts);                    // rear
  addQuad(c001, c101, c111, c011, hex, opts);                    // front
  addQuad(c000, c001, c011, c010, hex, opts);                    // left
  addQuad(c101, c100, c110, c111, hex, opts);                    // right
  if (opts.bottom) addQuad(c000, c100, c101, c001, hex, opts);
}
/* Wedge sloping down toward +z (kart nose). */
function addWedge(o, yaw, cx, cy, cz, sx, sy, sz, hex, opts) {
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
  const pt = (lx, ly, lz) => v3(o.x + (lx + cx) * cosY + (lz + cz) * sinY,
                                o.y + ly + cy, o.z - (lx + cx) * sinY + (lz + cz) * cosY);
  const hx = sx / 2, hz = sz / 2;
  const bl = pt(-hx, 0, -hz), br = pt(hx, 0, -hz);
  const tl = pt(-hx, sy, -hz), tr = pt(hx, sy, -hz);
  const fl = pt(-hx * 0.72, sy * 0.22, hz), fr = pt(hx * 0.72, sy * 0.22, hz);
  const fbl = pt(-hx * 0.72, 0, hz), fbr = pt(hx * 0.72, 0, hz);
  addQuad(tl, tr, fr, fl, hex, opts);                            // sloped top
  addQuad(bl, br, tr, tl, hex, opts);                            // back
  addQuad(fl, fr, fbr, fbl, hex, opts);                          // nose face
  addQuad(bl, fl, fbl, bl, hex, opts);
  addFace([bl, tl, fl, fbl], hex, opts);                         // left
  addFace([br, fbr, fr, tr], hex, opts);                         // right
}
/* Cone (pines, mountains): base centre, radius, height. */
function addCone(base, radius, height, hex, sides, opts) {
  opts = opts || {};
  const apex = v3(base.x, base.y + height, base.z);
  const squash = opts.squash || 1;
  for (let i = 0; i < sides; i++) {
    const a1 = (i / sides) * Math.PI * 2 + (opts.phase || 0);
    const a2 = ((i + 1) / sides) * Math.PI * 2 + (opts.phase || 0);
    const p1 = v3(base.x + Math.cos(a1) * radius, base.y, base.z + Math.sin(a1) * radius * squash);
    const p2 = v3(base.x + Math.cos(a2) * radius, base.y, base.z + Math.sin(a2) * radius * squash);
    addFace([p1, p2, apex], hex, opts);
  }
}
/* Cylinder along local X (wheels): centre in kart frame. */
function addWheel(o, yaw, cx, cy, cz, radius, width, hex, hubHex) {
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
  const pt = (lx, ly, lz) => v3(o.x + lx * cosY + lz * sinY, o.y + ly, o.z - lx * sinY + lz * cosY);
  const sides = 12, spin = globalT * 9;
  for (let i = 0; i < sides; i++) {
    const a1 = (i / sides) * Math.PI * 2 + spin, a2 = ((i + 1) / sides) * Math.PI * 2 + spin;
    const y1 = cy + Math.cos(a1) * radius, z1 = cz + Math.sin(a1) * radius;
    const y2 = cy + Math.cos(a2) * radius, z2 = cz + Math.sin(a2) * radius;
    addQuad(pt(cx - width / 2, y1, z1), pt(cx + width / 2, y1, z1),
            pt(cx + width / 2, y2, z2), pt(cx - width / 2, y2, z2), hex, {});
  }
  const outer = cx + Math.sign(cx) * width / 2;
  const disc = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + spin;
    disc.push(pt(outer, cy + Math.cos(a) * radius * 0.98, cz + Math.sin(a) * radius * 0.98));
  }
  addFace(disc, '#232936', {});
  const hub = project3(pt(outer, cy, cz));
  if (hub && hub.scale * radius > 7)
    labels3.push({ kind: 'hub', x: hub.x, y: hub.y, r: hub.scale * radius * 0.27,
                   color: hubHex, depth: hub.depth });
}

/* ---------- road ribbon + terrain ---------- */
const C3 = {
  groundA: '#14504c', groundB: '#0f423f', snow: '#a9c6de', snowDark: '#7e9cbd',
  rumbleA: '#ff5a5a', rumbleB: '#f4f1e6', roadA: '#55648a', roadB: '#4b5a80',
  lane: '#8cf0ff', edge: '#ffd68c', stripA: '#35e0ff', stripB: '#ffb52e',
  boost: '#ffaa28', boostHot: '#fff0be',
};
function ribbonQuad(b1, b2, lat1, lat2, up1, up2, hex, opts) {
  const p = (b, lat, up) => {
    const cosB = Math.cos(b.bank), sinB = Math.sin(b.bank);
    const right = v3(Math.cos(b.h) * cosB, -sinB, -Math.sin(b.h) * cosB);
    const normal = v3(Math.cos(b.h) * sinB, cosB, -Math.sin(b.h) * sinB);
    return vAdd(b.c, vAdd(vScale(right, lat * ROAD_W), vScale(normal, up)));
  };
  addQuad(p(b1, lat1, up1), p(b1, lat2, up2), p(b2, lat2, up2), p(b2, lat1, up1), hex, opts);
}

function buildRoad3() {
  const bounds = frame3.bounds;
  for (let i = 0; i < bounds.length - 1; i++) {
    const b1 = bounds[i], b2 = bounds[i + 1], seg = b1.seg;
    const rel = b1.dist - player.dist;
    if (rel < -2200) continue;
    // Ground aprons + snow banks (extruded ridge beside the road).
    for (const side of [-1, 1]) {
      ribbonQuad(b1, b2, side * 1.16, side * 4.6, -30, -160,
                 seg.band ? C3.groundA : C3.groundB, { light: 0.92 });
      ribbonQuad(b1, b2, side * 1.17, side * 1.5, 0, 220, C3.snow, {});
      ribbonQuad(b1, b2, side * 1.5, side * 2.15, 220, -20, C3.snowDark, {});
      // Glowing guide strip on the bank crest.
      ribbonQuad(b1, b2, side * 1.44, side * 1.56, 226, 226,
                 (Math.floor(seg.index / 3) % 2) ? C3.stripA : C3.stripB,
                 { emissive: true, light: 1.15 });
      // Rumble strips.
      ribbonQuad(b1, b2, side * 1.0, side * 1.17, 2, 2,
                 seg.band ? C3.rumbleA : C3.rumbleB, { light: 1.0 });
      // Edge line.
      ribbonQuad(b1, b2, side * 0.965, side * 1.0, 5, 5, C3.edge,
                 { emissive: true, light: 1.05 });
    }
    // Road surface.
    ribbonQuad(b1, b2, -1, 1, 0, 0, seg.band ? C3.roadA : C3.roadB, { light: 1.0 });
    if (seg.index < 3) {  // chequered start line
      for (let c = 0; c < 8; c++) {
        const l1 = -1 + (2 * c) / 8, l2 = -1 + (2 * (c + 1)) / 8;
        ribbonQuad(b1, b2, l1, l2, 7, 7, (c + seg.index) % 2 ? '#14161f' : '#f6f6f2',
                   { light: 1.05 });
      }
    }
    if (seg.band) {
      for (const laneX of [-1 / 3, 1 / 3])
        ribbonQuad(b1, b2, laneX - 0.028, laneX + 0.028, 6, 6, C3.lane,
                   { emissive: true, light: 1.1 });
    }
    if (seg.boost) {
      const pulse = 0.75 + 0.45 * Math.sin(globalT * 9 - seg.index);
      for (const bx of [-0.45, 0.45]) {
        ribbonQuad(b1, b2, bx - 0.3, bx + 0.3, 8, 8, C3.boost,
                   { emissive: true, light: pulse });
        ribbonQuad(b1, b2, bx - 0.13, bx + 0.13, 11, 11, C3.boostHot,
                   { emissive: true, light: pulse + 0.25 });
      }
    }
  }
}

/* ---------- roadside solids ---------- */
const LANTERN_HEX = ['#ffb52e', '#ff7a9e', '#57d8ff'];
function hash01(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

function buildSprite3(spr, dist) {
  const base = roadPoint(dist, spr.offset, 0, true);
  const o = base.p, yaw = base.h;
  if (spr.kind === 'lantern') {
    const col = LANTERN_HEX[spr.hue % 3];
    addBox(o, yaw, 0, 580, 0, 52, 1160, 52, '#2a2038', {});
    addBox(o, yaw, 0, 60, 0, 240, 120, 240, '#39415a', {});
    addBox(o, yaw, 0, 1360, 0, 270, 360, 270, col, { emissive: true, light: 1.25 });
    addBox(o, yaw, 0, 1575, 0, 340, 70, 340, '#3a2a1c', {});
    addBox(o, yaw, 0, 1145, 0, 340, 70, 340, '#3a2a1c', {});
    const g = project3(v3(o.x, o.y + 1360, o.z));
    if (g) glows3.push({ x: g.x, y: g.y, r: 620 * g.scale, color: col, depth: g.depth });
  } else if (spr.kind === 'pine') {
    const s = spr.s || 1;
    addBox(o, yaw, 0, 260 * s, 0, 130 * s, 520 * s, 130 * s, '#4a3220', {});
    const layers = [[980, 420, 1500, '#14524a'], [760, 1150, 1350, '#176155'], [520, 1850, 1200, '#1c7261']];
    for (const [rad, baseY, hgt, col] of layers)
      addCone(v3(o.x, o.y + baseY * s, o.z), rad * s, hgt * s, col, 9, { phase: dist * 0.01 });
    addCone(v3(o.x, o.y + 2620 * s, o.z), 300 * s, 620 * s, '#e6f2ff', 9, { phase: dist * 0.01 });
  } else if (spr.kind === 'rock') {
    const s = spr.s || 1;
    addCone(o, 720 * s, 820 * s, '#5a6a86', 7, { squash: 0.8, phase: dist * 0.013 });
    addCone(v3(o.x, o.y + 480 * s, o.z), 420 * s, 420 * s, '#e8f2ff', 7,
            { squash: 0.8, phase: dist * 0.013 });
  } else if (spr.kind === 'sign') {
    addBox(o, yaw, 0, 620, 0, 56, 1240, 56, '#3c4458', {});
    addBox(o, yaw, 0, 1420, 0, 820, 520, 70, '#ffb52e', { emissive: true, light: 1.05 });
    const c = project3(v3(o.x, o.y + 1420, o.z));
    if (c && c.scale * 820 > 26)
      labels3.push({ kind: 'sign', x: c.x, y: c.y, s: c.scale * 820, dir: spr.dir || 1, depth: c.depth });
  } else if (spr.kind === 'flag') {
    const col = LANTERN_HEX[spr.hue % 3];
    addBox(o, yaw, 0, 900, 0, 40, 1800, 40, '#e8eefc', {});
    const wave = Math.sin(globalT * 6 + dist * 0.004) * 90;
    const right = v3(Math.cos(yaw), 0, -Math.sin(yaw));
    const top = v3(o.x, o.y + 1780, o.z);
    const tip = vAdd(top, vAdd(vScale(right, 640), v3(0, -120 + wave, 0)));
    const tip2 = vAdd(top, vAdd(vScale(right, 640), v3(0, -430 + wave, 0)));
    addQuad(top, tip, tip2, v3(o.x, o.y + 1330, o.z), col, { emissive: true, light: 1.1 });
  } else if (spr.kind === 'arch') {
    buildArch3(dist);
  }
}

function buildArch3(dist) {
  const centre = roadPoint(dist, 0, 0, true);
  const yaw = centre.h;
  for (const side of [-1, 1]) {
    const foot = roadPoint(dist, side * 1.22, 0, true).p;
    addBox(foot, yaw, 0, 1250, 0, 340, 2500, 340, '#232c4a', {});
    addBox(foot, yaw, 0, 1250, 0, 430, 180, 430, side < 0 ? '#ff4d6d' : '#35c4ff',
           { emissive: true, light: 1.1 });
    addBox(foot, yaw, 0, 90, 0, 560, 180, 560, '#39415a', {});
  }
  // Gradient beam in segments + banner face toward the camera.
  const beamCols = ['#ff4d6d', '#ff7847', '#ffb52e', '#ffe66d', '#8dffc8',
                    '#3ddc97', '#35c4ff', '#57d8ff', '#a06bff'];
  const top = roadPoint(dist, 0, 2680, true).p;
  for (let i = 0; i < 9; i++) {
    const lat = -1.22 + (i + 0.5) * (2.44 / 9);
    const segC = roadPoint(dist, lat, 2680, true).p;
    addBox(segC, yaw, 0, 0, 0, (2.44 / 9) * ROAD_W + 6, 640, 360, beamCols[i],
           { emissive: true, light: 1.12 });
  }
  const banner = project3(top);
  if (banner && banner.scale * ROAD_W > 90)
    labels3.push({ kind: 'arch', x: banner.x, y: banner.y, s: banner.scale * ROAD_W,
                   depth: banner.depth });
  for (let i = 0; i < 9; i++) {
    const lat = -1.05 + (i * 2.1) / 8;
    const hang = roadPoint(dist, lat, 2050, true).p;
    addBox(hang, yaw, 0, 190, 0, 36, 380, 36, '#14182c', {});
    addBox(hang, yaw, 0, 0, 0, 230, 300, 230, LANTERN_HEX[i % 3],
           { emissive: true, light: 1.3 });
    const g = project3(hang);
    if (g) glows3.push({ x: g.x, y: g.y, r: 460 * g.scale, color: LANTERN_HEX[i % 3], depth: g.depth });
  }
}

function buildMountains3() {
  const bounds = frame3.bounds;
  for (let i = 6; i < bounds.length - 4; i += 13) {
    const b = bounds[i];
    const rel = b.dist - player.dist;
    if (rel < 4000) continue;
    for (const side of [-1, 1]) {
      const h1 = hash01(b.seg.index * 3 + (side > 0 ? 7 : 13));
      if (h1 < 0.28) continue;
      const lat = side * (4.6 + h1 * 2.6);
      const base = roadPoint(b.dist, lat, -300, true).p;
      const radius = 3000 + h1 * 2400, height = 2700 + hash01(b.seg.index + 5) * 2100;
      addCone(base, radius, height, side < 0 ? '#1d3a5f' : '#23456b', 8,
              { phase: h1 * 3, squash: 0.85 });
      addCone(v3(base.x, base.y + height * 0.62, base.z), radius * 0.4, height * 0.4,
              '#d9ecfa', 8, { phase: h1 * 3, squash: 0.85 });
    }
  }
}

/* ---------- 3D kart model ---------- */
function buildKart3(r) {
  const rp = roadPoint(r.dist, r.x, 0);
  const o = rp.p;
  const yaw = rp.h + r.steerVis * 0.16 + (r.drifting ? r.driftDir * 0.42 : 0) +
              (r.spinT > 0 ? Math.sin((1.55 - r.spinT) * 10) * 1.4 : 0);
  const bounce = Math.abs(Math.sin(globalT * (7 + r.speed / 500) + r.idx * 2)) *
                 clamp(r.speed / MAX_SPEED, 0, 1) * 26;
  const org = v3(o.x, o.y + bounce, o.z);

  // Ground shadow quad hugging the banked road.
  const sh = (dOff, latOff) => roadPoint(r.dist + dOff, r.x + latOff, 9).p;
  addQuad(sh(-820, -0.3), sh(-820, 0.34), sh(820, 0.34), sh(820, -0.3),
          '#04081a', { alpha: 0.42, light: 1, depthBias: 90 });

  addBox(org, yaw, 0, 170, -40, 840, 200, 1360, r.dark, {});               // chassis
  addBox(org, yaw, 0, 400, -705, 720, 380, 90, r.color, {});               // rear panel
  addWedge(org, yaw, 0, 240, 430, 760, 330, 760, r.color, {});             // nose
  addBox(org, yaw, 0, 330, 60, 620, 260, 700, r.color, {});                // cockpit tub
  for (const side of [-1, 1]) {
    addBox(org, yaw, side * 400, 300, -120, 300, 280, 820, r.dark, {});    // side pods
    addBox(org, yaw, side * 400, 455, -120, 310, 36, 700, '#ffffff',
           { emissive: true, light: 1.05 });                               // pod stripe
  }
  addBox(org, yaw, 0, 520, -470, 580, 620, 150, '#2c3a5e',
         { localPitch: -0.16 });                                           // seat back
  addBox(org, yaw, 0, 590, -320, 450, 560, 320, r.color, {});              // torso
  addBox(org, yaw, 0, 760, -320, 470, 150, 340, '#ffffff', {});            // shoulders
  for (const side of [-1, 1])
    addBox(org, yaw, side * 270, 640, -90, 130, 130, 520, r.dark,
           { localYaw: -side * 0.34, localPitch: 0.35 });                 // arms
  // Steering wheel: torus approximated by a flattened ring of boxes.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    addBox(org, yaw, Math.cos(a) * 190, 640 + Math.sin(a) * 120, 60,
           90, 90, 60, '#141824', {});
  }
  // Spoiler.
  for (const side of [-1, 1]) {
    addBox(org, yaw, side * 270, 560, -730, 80, 340, 100, '#1c2338', {});
    addBox(org, yaw, side * 510, 760, -730, 56, 300, 380, '#141a2c', {});
  }
  addBox(org, yaw, 0, 790, -730, 1040, 76, 340, r.color,
         { localPitch: 0.22, emissive: true, light: 1.08 });
  // Exhausts.
  for (const side of [-1, 1])
    addBox(org, yaw, side * 190, 300, -760, 150, 150, 190, '#39415a', {});
  // Wheels.
  addWheel(org, yaw, -470, 225, 440, 225, 200, '#15181f', r.color);
  addWheel(org, yaw, 470, 225, 440, 225, 200, '#15181f', r.color);
  addWheel(org, yaw, -490, 285, -470, 285, 260, '#15181f', r.color);
  addWheel(org, yaw, 490, 285, -470, 285, 260, '#15181f', r.color);

  // Helmet + number plate + flames as camera-facing labels.
  const local = (lx, ly, lz) => {
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
    return v3(org.x + lx * cosY + lz * sinY, org.y + ly, org.z - lx * sinY + lz * cosY);
  };
  const helm = project3(local(0, 985, -320));
  if (helm) labels3.push({ kind: 'helmet', x: helm.x, y: helm.y, r: 205 * helm.scale,
                           racer: r, depth: helm.depth - 30 });
  const plate = project3(local(0, 430, -790));
  if (plate && plate.scale * 200 > 9)
    labels3.push({ kind: 'plate', x: plate.x, y: plate.y, r: 98 * plate.scale,
                   n: r.idx + 1, depth: plate.depth - 20 });
  if (r.boostT > 0) {
    for (const side of [-1, 1]) {
      const ex = project3(local(side * 190, 300, -880));
      if (ex) labels3.push({ kind: 'flame', x: ex.x, y: ex.y, s: ex.scale,
                             depth: ex.depth - 10 });
    }
  }
  if (r.starT > 0) {
    const c = project3(local(0, 560, -100));
    if (c) labels3.push({ kind: 'starring', x: c.x, y: c.y, r: 720 * c.scale, depth: c.depth - 40 });
  }
  return { origin: org, yaw };
}

/* ---------- entities ---------- */
function buildEntities3() {
  const playerWrapped = wrapDist(track, player.dist);
  for (const b of frame3.bounds) {
    const rel = b.dist - player.dist;
    if (rel < 650 || rel > DRAW_SEGS * SEG_LEN - 2000) continue;
    for (const spr of b.seg.sprites) buildSprite3(spr, b.dist);
  }
  // Item boxes: spinning translucent cubes.
  for (const row of track.itemRows) {
    let rel = row.dist - playerWrapped;
    if (rel < -SEG_LEN) rel += track.trackLen;
    if (rel < 0 || rel > DRAW_SEGS * SEG_LEN - 2000) continue;
    for (const box of row.boxes) {
      if (box.takenUntil > raceTime) continue;
      const dist = player.dist + rel;
      const bob = Math.sin(globalT * 3.4 + box.x * 4) * 70;
      const c = roadPoint(dist, box.x, 660 + bob, true);
      const spinYaw = globalT * 1.7 + box.x * 2;
      addBox(c.p, spinYaw, 0, 0, 0, 560, 560, 560, '#46beff',
             { alpha: 0.88, emissive: true, light: 1.18, bottom: true });
      addBox(c.p, spinYaw, 0, 0, 0, 590, 120, 590, '#a06bff',
             { alpha: 0.9, emissive: true, light: 1.1 });
      const s = project3(c.p);
      if (s) {
        glows3.push({ x: s.x, y: s.y, r: 640 * s.scale, color: '#6ee6ff', depth: s.depth });
        if (s.scale * 560 > 20)
          labels3.push({ kind: 'qmark', x: s.x, y: s.y, s: s.scale * 560, depth: s.depth - 60 });
      }
      const sh = (dOff, latOff) => roadPoint(dist + dOff, box.x + latOff, 9).p;
      addQuad(sh(-330, -0.16), sh(-330, 0.16), sh(330, 0.16), sh(330, -0.16),
              '#04081a', { alpha: 0.35, light: 1, depthBias: 90 });
    }
  }
  for (const s of shells) {
    const rel = s.dist - player.dist;
    if (rel < -400 || rel > DRAW_SEGS * SEG_LEN) continue;
    const p = roadPoint(s.dist, s.x, 300, true).p;
    const pr = project3(p);
    if (pr) labels3.push({ kind: 'icon', icon: 'shell', x: pr.x, y: pr.y,
                           s: clamp(620 * pr.scale, 8, 110), depth: pr.depth });
    const sh = (dOff, latOff) => roadPoint(s.dist + dOff, s.x + latOff, 9).p;
    addQuad(sh(-300, -0.14), sh(-300, 0.14), sh(300, 0.14), sh(300, -0.14),
            '#04081a', { alpha: 0.38, light: 1, depthBias: 90 });
  }
  for (const b of bananas) {
    const rel = b.dist - player.dist;
    if (rel < -400 || rel > DRAW_SEGS * SEG_LEN) continue;
    const p = roadPoint(b.dist, b.x, 260, true).p;
    const pr = project3(p);
    if (pr) labels3.push({ kind: 'icon', icon: 'banana', x: pr.x, y: pr.y,
                           s: clamp(560 * pr.scale, 8, 96), depth: pr.depth });
    const sh = (dOff, latOff) => roadPoint(b.dist + dOff, b.x + latOff, 9).p;
    addQuad(sh(-280, -0.13), sh(-280, 0.13), sh(280, 0.13), sh(280, -0.13),
            '#04081a', { alpha: 0.38, light: 1, depthBias: 90 });
  }
  // Rival karts (player kart built last for label ordering).
  for (const r of racers) {
    if (r.isPlayer) continue;
    const rel = r.dist - player.dist;
    if (rel < -900 || rel > DRAW_SEGS * SEG_LEN - 2000) continue;
    buildKart3(r);
    if (rel > 0 && state !== 'title') {
      const tag = project3(roadPoint(r.dist, r.x, 1620, true).p);
      if (tag && tag.scale * 900 > 46)
        labels3.push({ kind: 'nametag', x: tag.x, y: tag.y, racer: r, depth: tag.depth });
    }
  }
}

/* ---------- face rasterisation with near-plane clipping ---------- */
function drawFaces3() {
  faces3.sort((a, b) => b.depth - a.depth);
  const NEAR = 70;
  for (const f of faces3) {
    let poly = f.cam;
    // Sutherland–Hodgman clip against z >= NEAR.
    const clipped = [];
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i], prev = poly[(i + poly.length - 1) % poly.length];
      const curIn = cur.z >= NEAR, prevIn = prev.z >= NEAR;
      if (curIn !== prevIn) {
        const t = (NEAR - prev.z) / (cur.z - prev.z);
        clipped.push({ x: lerp(prev.x, cur.x, t), y: lerp(prev.y, cur.y, t), z: NEAR });
      }
      if (curIn) clipped.push(cur);
    }
    poly = clipped;
    if (poly.length < 3) continue;
    ctx.beginPath();
    for (let i = 0; i < poly.length; i++) {
      const sx = W / 2 + cam3.focal * poly[i].x / poly[i].z;
      const sy = H / 2 - cam3.focal * poly[i].y / poly[i].z;
      if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.globalAlpha = f.alpha;
    ctx.fillStyle = shade(f.hex, f.light, f.depth, f.emissive);
    ctx.fill();
    if (f.stroke) { ctx.strokeStyle = f.stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
  }
  ctx.globalAlpha = 1;
}

function drawGlows3() {
  glows3.sort((a, b) => b.depth - a.depth);
  for (const g of glows3) {
    if (g.r < 3) continue;
    const grad = ctx.createRadialGradient(g.x, g.y, 1, g.x, g.y, g.r);
    grad.addColorStop(0, g.color);
    grad.addColorStop(1, 'rgba(255,190,90,0)');
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawLabels3() {
  labels3.sort((a, b) => b.depth - a.depth);
  for (const l of labels3) {
    if (l.kind === 'hub') {
      ctx.fillStyle = '#cfd9ea';
      ctx.beginPath(); ctx.arc(l.x, l.y, l.r, 0, 6.29); ctx.fill();
      ctx.fillStyle = l.color;
      ctx.beginPath(); ctx.arc(l.x, l.y, l.r * 0.5, 0, 6.29); ctx.fill();
    } else if (l.kind === 'helmet') {
      const r = l.racer, hr = l.r;
      const g = ctx.createRadialGradient(l.x - hr * 0.35, l.y - hr * 0.4, hr * 0.2, l.x, l.y, hr * 1.25);
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.35, r.helmet); g.addColorStop(1, r.color);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(l.x, l.y, hr, 0, 6.29); ctx.fill();
      ctx.save();
      ctx.beginPath(); ctx.arc(l.x, l.y, hr, 0, 6.29); ctx.clip();
      ctx.fillStyle = r.stripe;
      ctx.fillRect(l.x - hr * 0.3, l.y - hr, hr * 0.6, hr * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.beginPath(); ctx.ellipse(l.x - hr * 0.42, l.y - hr * 0.45, hr * 0.3, hr * 0.16, -0.6, 0, 6.29); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = 'rgba(10,14,30,0.35)'; ctx.lineWidth = Math.max(1, hr * 0.05);
      ctx.beginPath(); ctx.arc(l.x, l.y, hr, 0, 6.29); ctx.stroke();
    } else if (l.kind === 'plate') {
      ctx.fillStyle = '#f6f8ff';
      ctx.beginPath(); ctx.arc(l.x, l.y, l.r, 0, 6.29); ctx.fill();
      ctx.fillStyle = '#1a2138';
      ctx.font = '900 ' + Math.max(8, Math.floor(l.r * 1.25)) + 'px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(l.n), l.x, l.y + 1);
    } else if (l.kind === 'flame') {
      const fl = (300 + Math.random() * 260) * l.s;
      const wdt = 110 * l.s;
      const g = ctx.createLinearGradient(0, l.y, 0, l.y + fl);
      g.addColorStop(0, '#fff6c8'); g.addColorStop(0.4, '#ffb52e'); g.addColorStop(1, 'rgba(255,90,40,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(l.x - wdt, l.y); ctx.lineTo(l.x, l.y + fl); ctx.lineTo(l.x + wdt, l.y);
      ctx.closePath(); ctx.fill();
    } else if (l.kind === 'starring') {
      const hue = (globalT * 540) % 360;
      ctx.strokeStyle = 'hsl(' + hue + ',100%,72%)';
      ctx.lineWidth = Math.max(2, l.r * 0.045);
      ctx.beginPath(); ctx.ellipse(l.x, l.y, l.r, l.r * 0.82, 0, 0, 6.29); ctx.stroke();
    } else if (l.kind === 'qmark') {
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 ' + Math.floor(l.s * 0.72) + 'px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(20,60,140,0.85)'; ctx.shadowBlur = l.s * 0.09;
      ctx.fillText('?', l.x, l.y + l.s * 0.03);
      ctx.shadowBlur = 0;
    } else if (l.kind === 'icon') {
      drawItemIcon(l.icon, l.x, l.y, l.s);
    } else if (l.kind === 'sign') {
      ctx.strokeStyle = '#40260a'; ctx.lineWidth = Math.max(2, l.s * 0.07);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const d = l.dir, s = l.s;
      ctx.beginPath();
      ctx.moveTo(l.x - d * s * 0.2, l.y - s * 0.16);
      ctx.lineTo(l.x + d * s * 0.08, l.y);
      ctx.lineTo(l.x - d * s * 0.2, l.y + s * 0.16);
      ctx.stroke();
    } else if (l.kind === 'arch') {
      ctx.fillStyle = 'rgba(16,22,44,0.92)';
      ctx.font = '900 ' + Math.floor(l.s * 0.34) + 'px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('LANTERN CIRCUIT', l.x, l.y);
    } else if (l.kind === 'nametag') {
      ctx.font = '800 15px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(l.racer.name).width + 20;
      ctx.fillStyle = 'rgba(8,14,34,0.66)';
      roundRect(l.x - tw / 2, l.y - 12, tw, 24, 12); ctx.fill();
      ctx.fillStyle = l.racer.color;
      ctx.beginPath(); ctx.arc(l.x - tw / 2 + 12, l.y, 5, 0, 6.29); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(l.racer.name, l.x + 7, l.y + 1);
    }
  }
}

/* Full 3D scene: sky is drawn by main.js first (horizon set from camera). */
let lastRenderTs = 0;
function renderScene3D() {
  const now = performance.now();
  const dt = lastRenderTs ? Math.min(0.05, (now - lastRenderTs) / 1000) : 0.016;
  lastRenderTs = now;
  buildFrame3();
  buildCamera3(dt);
  drawSky();
  faces3 = []; glows3 = []; labels3 = [];
  buildMountains3();
  buildRoad3();
  buildEntities3();
  buildKart3(player);
  drawFaces3();
  drawGlows3();
  drawLabels3();
  const ps = project3(roadPoint(player.dist, player.x, 420, true).p);
  if (ps) playerScreen = { x: ps.x, y: ps.y, w: 980 * ps.scale };
  // Boost speed streaks.
  if (player.boostT > 0) {
    ctx.strokeStyle = 'rgba(190,240,255,0.28)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    for (let i = 0; i < 14; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r0 = 330 + Math.random() * 190;
      const x0 = W / 2 + Math.cos(ang) * r0, y0 = H / 2 + Math.sin(ang) * r0 * 0.62;
      ctx.beginPath(); ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + Math.cos(ang) * 74, y0 + Math.sin(ang) * 46); ctx.stroke();
    }
  }
}
