'use strict';
/* Aurora Kart: Lantern Circuit — track construction and race data.
   The circuit is a ring of short segments; each carries a curve amount and a
   height. Rendering bends the road by accumulating curve offsets, so the
   "geometry" here is just the segment list plus roadside dressing. */

const SEG_LEN = 200;          // world units per segment
const RUMBLE = 3;             // segments per rumble-strip colour band
const ROAD_W = 2100;          // half-width of the road in world units
const TOTAL_LAPS = 3;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeIn = (a, b, t) => a + (b - a) * t * t;
const easeInOut = (a, b, t) => a + (b - a) * (-Math.cos(t * Math.PI) / 2 + 0.5);
const overlap = (x1, w1, x2, w2, pct) => {
  const half = (pct || 1) / 2;
  return !(x1 + w1 * half < x2 - w2 * half || x1 - w1 * half > x2 + w2 * half);
};

const RACERS = [
  { name: 'YOU',   color: '#ffb52e', dark: '#c47b12', helmet: '#fff3d6', stripe: '#ff7847' },
  { name: 'NOVA',  color: '#ff4d6d', dark: '#b81f42', helmet: '#ffe3ea', stripe: '#ff4d6d' },
  { name: 'PICO',  color: '#35c4ff', dark: '#1478b8', helmet: '#e2f6ff', stripe: '#35c4ff' },
  { name: 'MINT',  color: '#3ddc97', dark: '#1c9a66', helmet: '#e4fff2', stripe: '#3ddc97' },
  { name: 'VIOLET',color: '#a06bff', dark: '#6a38c9', helmet: '#f0e8ff', stripe: '#a06bff' },
  { name: 'EMBER', color: '#ff7a3c', dark: '#c04e16', helmet: '#ffecdf', stripe: '#ff7a3c' },
];

/* Item odds by race position (1st .. 6th): leaders mostly get bananas,
   the back of the field gets the comeback tools. */
const ITEM_TABLE = [
  ['banana', 'banana', 'banana', 'shell', 'mushroom'],
  ['banana', 'banana', 'shell', 'shell', 'mushroom'],
  ['banana', 'shell', 'shell', 'mushroom', 'mushroom'],
  ['shell', 'mushroom', 'mushroom', 'star', 'banana'],
  ['mushroom', 'mushroom', 'star', 'shell', 'star'],
  ['mushroom', 'star', 'star', 'mushroom', 'star'],
];
function rollItem(position, rng) {
  const row = ITEM_TABLE[clamp(position - 1, 0, 5)];
  return row[Math.floor((rng || Math.random)() * row.length)];
}

function buildTrack() {
  const segments = [];
  const rng = mulberry32(20261223);
  const lastY = () => (segments.length ? segments[segments.length - 1].p2.y : 0);

  function addSegment(curve, y) {
    const n = segments.length;
    segments.push({
      index: n,
      curve,
      p1: { y: lastY(), z: n * SEG_LEN },
      p2: { y, z: (n + 1) * SEG_LEN },
      band: Math.floor(n / RUMBLE) % 2,
      sprites: [],
      boost: false,
    });
  }
  function addRoad(enter, hold, leave, curve, y) {
    const startY = lastY();
    const total = enter + hold + leave;
    for (let n = 0; n < enter; n++)
      addSegment(easeIn(0, curve, n / enter), easeInOut(startY, y, n / total));
    for (let n = 0; n < hold; n++)
      addSegment(curve, easeInOut(startY, y, (enter + n) / total));
    for (let n = 0; n < leave; n++)
      addSegment(easeInOut(curve, 0, n / leave), easeInOut(startY, y, (enter + hold + n) / total));
  }
  const straight = (n, y) => addRoad(n, n, n, 0, y === undefined ? lastY() : y);

  /* Lantern Circuit layout: start straight under the arch, a gentle climb,
     an S-bend, a hairpin, a downhill sweeper, then home. Left and right
     curve totals roughly balance so the minimap closes into a loop. */
  straight(16, 0);                 // start / finish straight
  addRoad(28, 30, 28, 2.2, 900);   // gentle right, climbing
  straight(14);
  addRoad(30, 32, 30, -3.2, 200);  // left over the crest
  addRoad(24, 26, 24, 4.2, 700);   // S-bend right
  addRoad(24, 26, 24, -4.2, 300);  // S-bend left
  straight(16);                    // boost-pad straight
  addRoad(34, 38, 34, 5.6, 1500);  // hairpin right, steep climb
  addRoad(30, 34, 30, -3.0, -500); // downhill left sweeper
  straight(14);                    // item-row straight
  addRoad(38, 42, 38, -2.4, 500);  // long left sweeper
  addRoad(26, 28, 26, 3.6, 1100);  // right kink uphill
  straight(12);
  addRoad(32, 36, 32, -5.2, 100);  // hairpin left, dropping
  addRoad(28, 30, 28, 2.0, 600);   // gentle right
  addRoad(24, 26, 24, -1.6, 0);    // settle back to start height
  straight(10, 0);

  const trackLen = segments.length * SEG_LEN;

  // Roadside dressing: alternating lanterns, pines, curve warning signs.
  for (let n = 0; n < segments.length; n++) {
    const seg = segments[n];
    if (n % 6 === 0) {
      seg.sprites.push({ kind: 'lantern', offset: -1.62, hue: (n / 6) % 3 });
      seg.sprites.push({ kind: 'lantern', offset: 1.62, hue: (n / 6 + 1) % 3 });
    }
    if (n % 5 === 2 && rng() < 0.75) {
      const side = rng() < 0.5 ? -1 : 1;
      seg.sprites.push({ kind: 'pine', offset: side * (2.6 + rng() * 2.6), s: 0.8 + rng() * 0.9 });
    }
    if (n % 11 === 4 && rng() < 0.6) {
      const side = rng() < 0.5 ? -1 : 1;
      seg.sprites.push({ kind: 'rock', offset: side * (2.1 + rng() * 1.4), s: 0.6 + rng() * 0.8 });
    }
    // Warning sign where a strong curve begins.
    const ahead = segments[(n + 14) % segments.length];
    if (Math.abs(seg.curve) < 1 && Math.abs(ahead.curve) >= 3.4 && n % 7 === 0)
      seg.sprites.push({ kind: 'sign', offset: ahead.curve > 0 ? -1.5 : 1.5, dir: Math.sign(ahead.curve) });
  }
  segments[2].sprites.push({ kind: 'arch', offset: 0 });
  for (let n = 0; n < 10; n++) {
    segments[n].sprites.push({ kind: 'flag', offset: -1.45, hue: n % 3 });
    segments[n].sprites.push({ kind: 'flag', offset: 1.45, hue: (n + 1) % 3 });
  }

  // Boost pads on two straights (chevron strips, left+right pair).
  const boostAt = [0.435, 0.685];
  for (const f of boostAt) {
    const base = Math.floor(segments.length * f);
    for (let n = 0; n < 4; n++) segments[(base + n) % segments.length].boost = true;
  }

  // Item-box rows: three boxes across the road, five rows per lap.
  const itemRows = [0.07, 0.30, 0.53, 0.76, 0.92].map((f) => ({
    dist: Math.floor(segments.length * f) * SEG_LEN,
    boxes: [-0.62, 0, 0.62].map((x) => ({ x, takenUntil: 0 })),
  }));

  // Minimap outline: a schematic closed loop echoing the layout (start
  // straight at the bottom, hairpins top-right and left), sampled from a
  // Catmull-Rom spline through hand-placed control points.
  const ctrl = [
    [0.30, 0.92], [0.62, 0.94], [0.86, 0.82], [0.92, 0.58], [0.78, 0.42],
    [0.88, 0.22], [0.70, 0.08], [0.46, 0.14], [0.34, 0.30], [0.14, 0.26],
    [0.08, 0.48], [0.20, 0.66], [0.12, 0.84],
  ];
  const mapPts = [];
  const SAMPLES = 260;
  for (let i = 0; i < SAMPLES; i++) {
    const t = (i / SAMPLES) * ctrl.length;
    const i0 = Math.floor(t) % ctrl.length;
    const f = t - Math.floor(t);
    const p0 = ctrl[(i0 - 1 + ctrl.length) % ctrl.length];
    const p1 = ctrl[i0];
    const p2 = ctrl[(i0 + 1) % ctrl.length];
    const p3 = ctrl[(i0 + 2) % ctrl.length];
    const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * f +
      (2 * a - 5 * b + 4 * c - d) * f * f + (-a + 3 * b - 3 * c + d) * f * f * f);
    mapPts.push({ x: cr(p0[0], p1[0], p2[0], p3[0]), y: cr(p0[1], p1[1], p2[1], p3[1]) });
  }

  return { segments, trackLen, itemRows, mapPts };
}

function segmentAt(track, dist) {
  const n = track.segments.length;
  const idx = Math.floor(dist / SEG_LEN) % n;
  return track.segments[idx < 0 ? idx + n : idx];
}
function wrapDist(track, dist) {
  const L = track.trackLen;
  return ((dist % L) + L) % L;
}
