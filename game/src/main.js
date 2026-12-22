'use strict';
/* Aurora Kart: Lantern Circuit — a pseudo-3D kart racer.
   3 laps against 5 AI rivals on a lantern-lit aurora circuit: drift for
   mini-turbos, grab item boxes (odds weighted by position), fire shells,
   drop bananas, and chase the chequered flag. Pure Canvas 2D, no assets. */

const W = 1280, H = 800;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

function fitCanvas() {
  const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.style.width = Math.floor(W * scale) + 'px';
  canvas.style.height = Math.floor(H * scale) + 'px';
}
window.addEventListener('resize', fitCanvas); fitCanvas();
if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
  document.body.classList.add('coarse');

const track = buildTrack();
const CAM_H = 1180;
const CAM_DEPTH = 0.84;
const PLAYER_Z = CAM_H * CAM_DEPTH;
const DRAW_DIST = 175;
const MAX_SPEED = 7250;
const ACCEL = 3600, BRAKE = -9200, DECEL = -2400;
const OFFROAD_LIMIT = 3300, OFFROAD_DECEL = -6800;
const CENTRIFUGAL = 0.30;
const FINISH_DIST = TOTAL_LAPS * track.trackLen;

const keys = {};
let state = 'title';            // title | countdown | race | finished
let stateT = 0, raceTime = 0, countdownShown = 4;
let skyOffset = 0, hillOffset = 0, shake = 0, globalT = 0;
let message = '', messageT = 0, messageColor = '#ffffff';
let particles = [], floaters = [], shells = [], bananas = [];
let playerPos = 6, prevPos = 6, posFlashT = 0;
let lapStart = 0, lastLap = 0, bestLap = 0, lapCounted = 0;
let tutorialStep = 0;
const shotMode = new URLSearchParams(location.search).get('shot');

function makeRacer(i) {
  const def = RACERS[i];
  return {
    idx: i, name: def.name, color: def.color, dark: def.dark,
    helmet: def.helmet, stripe: def.stripe, isPlayer: i === 0,
    dist: 0, x: 0, speed: 0, skill: [1, 0.962, 0.944, 0.926, 0.908, 0.888][i],
    spinT: 0, boostT: 0, starT: 0, itemTimer: 7 + i * 2.3,
    wanderPhase: i * 1.7, finishTime: 0, steerVis: 0,
    item: null, rouletteT: 0, rouletteShown: null,
    drifting: false, driftCharge: 0, driftDir: 0,
  };
}
const racers = RACERS.map((_, i) => makeRacer(i));
const player = racers[0];

function resetGrid() {
  const grid = [
    { d: -1750, x: 0.38 }, { d: -450, x: -0.38 }, { d: -900, x: 0.38 },
    { d: -1350, x: -0.38 }, { d: -2200, x: -0.38 }, { d: -2650, x: 0.38 },
  ];
  racers.forEach((r, i) => {
    Object.assign(r, makeRacer(i));
    r.dist = grid[i].d; r.x = grid[i].x;
  });
  shells = []; bananas = []; particles = []; floaters = [];
  raceTime = 0; lapStart = 0; lastLap = 0; bestLap = 0; lapCounted = 0;
  playerPos = 5; prevPos = 5; tutorialStep = 0; message = ''; messageT = 0;
  for (const row of track.itemRows) for (const b of row.boxes) b.takenUntil = 0;
}
resetGrid();

function showMessage(text, color, dur) {
  message = text; messageColor = color || '#ffffff'; messageT = dur || 2.2;
}
function fmtTime(t) {
  if (!t || t < 0) return '--:--.-';
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
}
function ordinal(n) { return n + (['th', 'st', 'nd', 'rd'][((n % 100) > 10 && (n % 100) < 14) ? 0 : Math.min(n % 10, 4)] || 'th'); }

/* ---------------- input ---------------- */
const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ShiftLeft: 'drift', ShiftRight: 'drift', KeyX: 'drift',
  Space: 'item', KeyE: 'item', Enter: 'enter', KeyP: 'pause', KeyM: 'mute', KeyR: 'restart',
};
let paused = false;
window.addEventListener('keydown', (e) => {
  const k = KEYMAP[e.code];
  if (k) { keys[k] = true; if (['left', 'right', 'up', 'down', 'item'].includes(k)) e.preventDefault(); }
  KartAudio.unlock();
  if (k === 'enter' || k === 'item') confirmAction();
  if (k === 'mute') { KartAudio.setMuted(!KartAudio.muted); showMessage(KartAudio.muted ? 'SOUND OFF' : 'SOUND ON', '#bfe9ff', 1.1); }
  if (k === 'pause' && (state === 'race' || state === 'countdown')) paused = !paused;
  if (k === 'restart' && state !== 'title') startCountdown();
});
window.addEventListener('keyup', (e) => { const k = KEYMAP[e.code]; if (k) keys[k] = false; });
canvas.addEventListener('pointerdown', () => { KartAudio.unlock(); confirmAction(); });
document.querySelectorAll('.touch button').forEach((btn) => {
  const k = btn.dataset.k;
  const on = (e) => { e.preventDefault(); KartAudio.unlock(); keys[k] = true; if (k === 'item') confirmAction(); };
  const off = (e) => { e.preventDefault(); keys[k] = false; };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointercancel', off);
  btn.addEventListener('pointerleave', off);
});

function confirmAction() {
  if (state === 'title') startCountdown();
  else if (state === 'finished' && stateT > 0.8) startCountdown();
  else if (state === 'race') usePlayerItem();
}
function startCountdown() {
  resetGrid();
  state = 'countdown'; stateT = 0; countdownShown = 4; paused = false;
  KartAudio.setMusic(false);
}

/* ---------------- items ---------------- */
function spinRacer(r, cause) {
  if (r.starT > 0 || r.spinT > 0) return false;
  r.spinT = 1.55; r.drifting = false; r.driftCharge = 0;
  if (r.isPlayer) { shake = Math.max(shake, 9); KartAudio.spin(); showMessage(cause || 'SPIN OUT!', '#ff8fa3', 1.4); }
  else if (Math.abs(r.dist - player.dist) < 9000) KartAudio.hit();
  spawnBurst(r, '#ffd166', 16);
  return true;
}
function giveBoost(r, seconds, kind) {
  r.boostT = Math.max(r.boostT, seconds);
  if (r.isPlayer) {
    if (kind === 'mushroom') KartAudio.mushroom();
    else if (kind === 'pad') KartAudio.boostPad();
    else if (kind === 'drift') KartAudio.driftBoost(seconds > 1.2 ? 1 : 0);
  }
}
function usePlayerItem() {
  if (player.rouletteT > 0 || !player.item || player.spinT > 0) return;
  const item = player.item; player.item = null;
  if (item === 'mushroom') { giveBoost(player, 1.7, 'mushroom'); floater('MUSHROOM BOOST!', '#ff9d9d'); }
  else if (item === 'star') { player.starT = 6; KartAudio.star(); floater('STAR POWER!', '#ffe66d'); }
  else if (item === 'shell') {
    shells.push({ dist: player.dist + 900, x: player.x, speed: MAX_SPEED * 1.55, owner: 0, life: 6 });
    KartAudio.shellFire(); floater('SHELL AWAY!', '#8dffb0');
  } else if (item === 'banana') {
    bananas.push({ dist: player.dist - 800, x: player.x, owner: 0, age: 0 });
    KartAudio.bananaDrop(); floater('BANANA DROPPED', '#ffe66d');
  }
}
function aiUseItem(r) {
  const roll = Math.random();
  const ahead = racers.filter((o) => o !== r && o.dist > r.dist && o.dist - r.dist < 11000)
                      .sort((a, b) => a.dist - b.dist)[0];
  if (roll < 0.34) giveBoost(r, 1.5, 'ai');
  else if (roll < 0.52) r.starT = 5;
  else if (roll < 0.78 && ahead) {
    shells.push({ dist: r.dist + 900, x: r.x, speed: MAX_SPEED * 1.5, owner: r.idx, life: 6 });
    if (Math.abs(r.dist - player.dist) < 9000) KartAudio.shellFire();
  } else {
    bananas.push({ dist: r.dist - 800, x: r.x, owner: r.idx, age: 0 });
  }
}

/* ---------------- particles / floaters (screen space) ---------------- */
function spawnParticle(x, y, vx, vy, life, size, color, grav) {
  if (particles.length > 420) particles.shift();
  particles.push({ x, y, vx, vy, life, maxLife: life, size, color, grav: grav || 0 });
}
function spawnBurst(r, color, n) {
  const p = projectEntity(r.dist, r.x);
  if (!p) return;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 240;
    spawnParticle(p.x, p.y - p.w * 0.25, Math.cos(a) * sp, Math.sin(a) * sp - 90,
                  0.45 + Math.random() * 0.5, 3 + Math.random() * 6, color, 420);
  }
}
function floater(text, color) {
  floaters.push({ text, color, life: 1.5, y: H * 0.62 });
}

/* ---------------- update ---------------- */
function updatePlayer(dt, autopilot) {
  const seg = segmentAt(track, player.dist + PLAYER_Z);
  const speedPct = player.speed / MAX_SPEED;
  let steer = 0;
  if (autopilot) {
    const ahead = segmentAt(track, player.dist + PLAYER_Z + 5200);
    const target = clamp(-ahead.curve * 0.13, -0.62, 0.62);
    steer = clamp((target - player.x) * 2.4, -1, 1);
    keys.up = true;
  } else {
    if (keys.left) steer -= 1;
    if (keys.right) steer += 1;
  }
  player.steerVis = lerp(player.steerVis, steer, Math.min(1, dt * 9));

  // Drift: hold drift while steering at speed to charge a mini-turbo.
  const wantDrift = !autopilot && keys.drift && steer !== 0 && player.speed > MAX_SPEED * 0.42 &&
                    Math.abs(player.x) <= 1.05 && player.spinT <= 0;
  if (wantDrift && !player.drifting) { player.drifting = true; player.driftDir = steer; player.driftCharge = 0; }
  if (player.drifting) {
    if (!keys.drift || player.speed < MAX_SPEED * 0.3 || player.spinT > 0) {
      const tier = player.driftCharge >= 1.45 ? 2 : player.driftCharge >= 0.7 ? 1 : 0;
      if (tier > 0 && player.spinT <= 0) {
        giveBoost(player, tier === 2 ? 1.65 : 0.95, 'drift');
        floater(tier === 2 ? 'SUPER MINI-TURBO!' : 'MINI-TURBO!', tier === 2 ? '#ff9df5' : '#7ce7ff');
      }
      player.drifting = false; player.driftCharge = 0;
    } else {
      player.driftCharge += dt * (steer === player.driftDir ? 1.25 : 0.55);
      const tier = player.driftCharge >= 1.45 ? 2 : player.driftCharge >= 0.7 ? 1 : 0;
      const col = tier === 2 ? '#ff7df0' : tier === 1 ? '#57c8ff' : '#dfe9ff';
      spawnParticle(W / 2 + player.driftDir * -70 + (Math.random() - 0.5) * 60, H - 108,
                    -player.driftDir * (60 + Math.random() * 90), -30 - Math.random() * 70,
                    0.4 + Math.random() * 0.35, 5 + Math.random() * 8, col, -60);
      if (Math.random() < 0.75)
        spawnParticle(W / 2 + (Math.random() - 0.5) * 150, H - 96,
                      (Math.random() - 0.5) * 60, -14 - Math.random() * 30,
                      0.55, 10 + Math.random() * 12, 'rgba(220,232,255,0.5)', -40);
    }
  }

  const dx = dt * (player.drifting ? 2.85 : 2.15) * Math.max(0.25, speedPct);
  if (player.spinT <= 0) player.x += steer * dx;
  player.x -= dx * speedPct * seg.curve * CENTRIFUGAL * (player.drifting ? 0.45 : 1);
  player.x = clamp(player.x, -2.35, 2.35);

  let maxSpeed = MAX_SPEED * (player.boostT > 0 ? 1.34 : player.starT > 0 ? 1.17 : 1);
  const offroad = Math.abs(player.x) > 1.04;
  if (offroad && player.boostT <= 0) maxSpeed = Math.min(maxSpeed, OFFROAD_LIMIT);

  if (player.spinT > 0) {
    player.speed = Math.max(600, player.speed + BRAKE * 0.55 * dt);
  } else if (keys.up || autopilot) {
    player.speed += (player.boostT > 0 ? ACCEL * 1.9 : ACCEL) * dt;
  } else if (keys.down) {
    player.speed += BRAKE * dt;
  } else {
    player.speed += DECEL * dt;
  }
  if (offroad && player.speed > OFFROAD_LIMIT && player.boostT <= 0)
    player.speed += OFFROAD_DECEL * dt;
  player.speed = clamp(player.speed, 0, maxSpeed);
  if (offroad && player.speed > 900 && Math.random() < 0.8) {
    shake = Math.max(shake, 2.2);
    spawnParticle(W / 2 + (Math.random() - 0.5) * 170, H - 92,
                  (Math.random() - 0.5) * 130, -40 - Math.random() * 80,
                  0.5, 7 + Math.random() * 9, 'rgba(190,220,200,0.55)', 160);
  }

  player.dist += player.speed * dt;
  skyOffset += seg.curve * speedPct * dt * 0.55;
  hillOffset += seg.curve * speedPct * dt * 1.25;
}

function updateAI(r, dt, racing) {
  const seg = segmentAt(track, r.dist + 2600);
  let target = MAX_SPEED * r.skill;
  target *= 1 - Math.min(0.34, Math.abs(seg.curve) * 0.052 * (1.25 - r.skill));
  const gap = r.dist - player.dist;                       // rubber-banding, capped
  if (racing && state === 'race') target *= clamp(1 - gap / 620000, 0.952, 1.048);
  if (r.boostT > 0) target = MAX_SPEED * 1.3;
  if (r.starT > 0) target = Math.max(target, MAX_SPEED * 1.12);
  if (r.spinT > 0) target = 650;
  const rate = r.speed < target ? 3000 : 5200;
  r.speed += clamp(target - r.speed, -rate * dt, rate * dt);
  r.speed = Math.max(0, r.speed);

  const lineX = clamp(-seg.curve * 0.085, -0.55, 0.55);
  let targetX = lineX + Math.sin(globalT * 0.55 + r.wanderPhase) * 0.34;
  for (const b of bananas) {
    const ahead = b.dist - r.dist;
    if (ahead > 0 && ahead < 4200 && Math.abs(b.x - r.x) < 0.5)
      targetX = clamp(b.x + (r.x >= b.x ? 0.75 : -0.75), -0.85, 0.85);
  }
  r.steerVis = lerp(r.steerVis, clamp((targetX - r.x) * 1.6, -1, 1), Math.min(1, dt * 4));
  if (r.spinT <= 0) r.x += clamp(targetX - r.x, -dt * 1.05, dt * 1.05);
  r.x = clamp(r.x, -1.0, 1.0);
  r.dist += r.speed * dt;

  if (racing && state === 'race' && !r.finishTime) {
    r.itemTimer -= dt;
    if (r.itemTimer <= 0) { aiUseItem(r); r.itemTimer = 8 + Math.random() * 8; }
  }
  if (!r.finishTime && r.dist >= FINISH_DIST) r.finishTime = raceTime;
}

function updateEntities(dt) {
  for (const s of shells) {
    s.dist += s.speed * dt; s.life -= dt;
    for (const r of racers) {
      if (r.idx === s.owner || s.life <= 0) continue;
      if (Math.abs(s.dist - r.dist) < 720 && Math.abs(s.x - r.x) < 0.44) {
        if (spinRacer(r, 'SHELL HIT!')) s.life = 0;
        else if (r.starT > 0) s.life = 0;
      }
    }
  }
  shells = shells.filter((s) => s.life > 0);
  for (const b of bananas) {
    b.age += dt;
    for (const r of racers) {
      if (b.age < 0.6 && r.idx === b.owner) continue;
      if (Math.abs(b.dist - r.dist) < 560 && Math.abs(b.x - r.x) < 0.42) {
        if (spinRacer(r, 'BANANA SLIP!')) b.age = 999;
      }
    }
  }
  bananas = bananas.filter((b) => b.age < 900);

  // Kart-to-kart contact: bump, or a star-powered ram.
  for (const r of racers) {
    if (r.isPlayer) continue;
    const dd = r.dist - player.dist;
    if (Math.abs(dd) < 780 && Math.abs(r.x - player.x) < 0.46) {
      if (player.starT > 0 && r.spinT <= 0) { spinRacer(r); floater('STAR RAM!', '#ffe66d'); }
      else if (r.starT > 0 && player.spinT <= 0) spinRacer(player, 'STAR RAMMED!');
      else if (player.spinT <= 0 && r.spinT <= 0) {
        const push = player.x < r.x ? -1 : 1;
        player.x += push * dt * 1.7; r.x -= push * dt * 1.1;
        if (dd > 0) player.speed = Math.min(player.speed, r.speed + 500);
        if (Math.random() < dt * 7) KartAudio.bump();
        shake = Math.max(shake, 2.6);
      }
    }
  }

  // Item boxes + boost pads for the player.
  const lapBase = Math.floor(Math.max(0, player.dist) / track.trackLen) * track.trackLen;
  for (const row of track.itemRows) {
    for (const lapOff of [lapBase, lapBase + track.trackLen]) {
      const rowDist = lapOff + row.dist;
      if (Math.abs(rowDist - player.dist) < 620) {
        for (const box of row.boxes) {
          if (box.takenUntil <= raceTime && Math.abs(box.x - player.x) < 0.46 &&
              !player.item && player.rouletteT <= 0 && state === 'race') {
            box.takenUntil = raceTime + 9;
            player.rouletteT = 0.85; player.rouletteShown = 'mushroom';
            KartAudio.itemBox();
            spawnBurst(player, '#7ce7ff', 14);
          }
        }
      }
    }
  }
  const seg = segmentAt(track, player.dist);
  if (seg.boost && Math.abs(player.x) < 0.92 && player.boostT < 0.55 && state === 'race')
    giveBoost(player, 1.15, 'pad');

  if (player.rouletteT > 0) {
    player.rouletteT -= dt;
    const icons = ['mushroom', 'shell', 'banana', 'star'];
    const shown = icons[Math.floor(globalT * 13) % 4];
    if (shown !== player.rouletteShown) { player.rouletteShown = shown; KartAudio.rouletteTick(); }
    if (player.rouletteT <= 0) {
      player.item = rollItem(playerPos);
      player.rouletteShown = null;
      KartAudio.itemReady();
    }
  }
}

function updatePositions() {
  const sorted = [...racers].sort((a, b) => b.dist - a.dist);
  prevPos = playerPos;
  playerPos = sorted.indexOf(player) + 1;
  if (state === 'race' && playerPos < prevPos && raceTime > 2) {
    posFlashT = 1.2; KartAudio.overtake();
  }
  return sorted;
}

function update(dt) {
  globalT += dt;
  if (messageT > 0) messageT -= dt;
  if (posFlashT > 0) posFlashT -= dt;
  shake = Math.max(0, shake - dt * 26);
  for (const p of particles) {
    p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += p.grav * dt;
  }
  particles = particles.filter((p) => p.life > 0);
  for (const f of floaters) { f.life -= dt; f.y -= dt * 46; }
  floaters = floaters.filter((f) => f.life > 0);
  for (const r of racers) {
    if (r.spinT > 0) r.spinT -= dt;
    if (r.boostT > 0) r.boostT -= dt;
    if (r.starT > 0) r.starT -= dt;
  }
  if (paused) { KartAudio.engineOff(); return; }
  stateT += dt;

  if (state === 'title') {
    updatePlayer(dt, true);
    for (const r of racers) if (!r.isPlayer) updateAI(r, dt, false);
    updateEntities(dt);
    updatePositions();
    if (player.dist > track.trackLen * 0.82) resetGrid();
    KartAudio.update(dt, player.speed / MAX_SPEED, true, false);
    return;
  }

  if (state === 'countdown') {
    const remain = 3.6 - stateT;
    const shown = Math.ceil(remain - 0.6);
    if (shown !== countdownShown && shown >= 0) {
      countdownShown = shown;
      KartAudio.countBeep(shown === 0);
      if (shown === 0) showMessage('GO!', '#8dffb0', 1.1);
    }
    if (keys.up) player.speed = Math.min(900, player.speed + 2600 * dt);  // revving
    else player.speed = Math.max(0, player.speed - 2600 * dt);
    KartAudio.update(dt, 0.12 + (keys.up ? 0.3 : 0), !!keys.up, false);
    if (remain <= 0.6) {
      state = 'race'; stateT = 0; raceTime = 0; lapStart = 0;
      KartAudio.setMusic(true);
    }
    return;
  }

  if (state === 'race' || state === 'finished') {
    if (state === 'race') raceTime += dt;
    updatePlayer(dt, state === 'finished');
    for (const r of racers) if (!r.isPlayer) updateAI(r, dt, true);
    updateEntities(dt);
    updatePositions();

    const lapFloor = Math.floor(Math.max(0, player.dist) / track.trackLen);
    if (state === 'race' && lapFloor > lapCounted) {
      lapCounted = lapFloor;
      const lapTime = raceTime - lapStart; lapStart = raceTime;
      if (lapFloor >= 1 && lapFloor <= TOTAL_LAPS && lapTime > 5) {
        lastLap = lapTime;
        if (!bestLap || lapTime < bestLap) bestLap = lapTime;
      }
      if (lapFloor >= 1 && lapFloor < TOTAL_LAPS) {
        const final = lapFloor === TOTAL_LAPS - 1;
        showMessage(final ? 'FINAL LAP!' : 'LAP ' + (lapFloor + 1) + '  ·  ' + fmtTime(lapTime),
                    final ? '#ffe66d' : '#bfe9ff', 2.4);
        KartAudio.lap(final);
      }
    }
    if (state === 'race' && player.dist >= FINISH_DIST) {
      state = 'finished'; stateT = 0;
      player.finishTime = raceTime;
      const lapTime = raceTime - lapStart;
      if (lapTime > 5) {
        lastLap = lapTime;
        if (!bestLap || lapTime < bestLap) bestLap = lapTime;
      }
      KartAudio.finish(); KartAudio.setMusic(false);
      for (let i = 0; i < 130; i++)
        spawnParticle(Math.random() * W, -20 - Math.random() * 160,
                      (Math.random() - 0.5) * 90, 130 + Math.random() * 190,
                      2.2 + Math.random() * 1.6, 4 + Math.random() * 6,
                      ['#ffb52e', '#35c4ff', '#ff4d6d', '#3ddc97', '#a06bff'][i % 5], 130);
    }
    if (player.starT > 0 && Math.random() < 0.85)
      spawnParticle(W / 2 + (Math.random() - 0.5) * 190, H - 150 + Math.random() * 70,
                    (Math.random() - 0.5) * 70, -50 - Math.random() * 90,
                    0.6, 4 + Math.random() * 6,
                    ['#ffe66d', '#ff9df5', '#7ce7ff'][Math.floor(Math.random() * 3)], -30);
    KartAudio.update(dt, player.speed / MAX_SPEED, !!keys.up, player.drifting);
  }
}

/* ---------------- rendering ---------------- */
let projByIndex = new Map();
let horizonY = H * 0.42;

function project(p, camX, camY, camZ) {
  const dz = p.z - camZ;
  const scale = CAM_DEPTH / Math.max(1, dz);
  return {
    scale,
    x: W / 2 + scale * (p.x - camX) * (W / 2),
    y: H / 2 - scale * (p.y - camY) * (H / 2),
    w: scale * ROAD_W * (W / 2),
  };
}
function projectEntity(dist, x) {
  const rel = dist - player.dist;
  if (rel < -1600 || rel > DRAW_DIST * SEG_LEN) return null;
  const wrapped = wrapDist(track, dist);
  const idx = Math.floor(wrapped / SEG_LEN) % track.segments.length;
  const proj = projByIndex.get(idx);
  if (!proj) return null;
  const pct = (wrapped - idx * SEG_LEN) / SEG_LEN;
  const roadHalf = lerp(proj.w1, proj.w2, pct);
  return {
    x: lerp(proj.x1, proj.x2, pct) + x * roadHalf,
    y: lerp(proj.y1, proj.y2, pct),
    w: roadHalf, rel, clip: proj.clip,
  };
}

const STARS = (() => {
  const rng = mulberry32(777);
  return Array.from({ length: 170 }, () => ({
    x: rng() * W, y: rng() * H * 0.46, r: 0.6 + rng() * 1.7, tw: rng() * 6.28,
  }));
})();

function drawSky() {
  const g = ctx.createLinearGradient(0, 0, 0, H * 0.62);
  g.addColorStop(0, '#060a24'); g.addColorStop(0.45, '#10204d');
  g.addColorStop(0.78, '#1d3a63'); g.addColorStop(1, '#2a5a72');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  for (const s of STARS) {
    ctx.globalAlpha = 0.45 + 0.4 * Math.sin(globalT * 1.6 + s.tw);
    ctx.fillStyle = '#e8f6ff';
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Aurora ribbons.
  const ribbons = [
    { y: 66, amp: 30, col: 'rgba(64,255,190,', a: 0.30, sp: 0.32 },
    { y: 112, amp: 40, col: 'rgba(70,190,255,', a: 0.22, sp: 0.22 },
    { y: 44, amp: 22, col: 'rgba(190,110,255,', a: 0.16, sp: 0.42 },
  ];
  for (const rb of ribbons) {
    ctx.beginPath();
    for (let x = -40; x <= W + 40; x += 32) {
      const y = rb.y + Math.sin(x * 0.0042 + globalT * rb.sp + skyOffset * 2) * rb.amp +
                Math.sin(x * 0.011 - globalT * rb.sp * 1.7) * rb.amp * 0.35;
      if (x === -40) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let x = W + 40; x >= -40; x -= 32) {
      const y = rb.y + 74 + Math.sin(x * 0.0042 + globalT * rb.sp + skyOffset * 2) * rb.amp;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    const rg = ctx.createLinearGradient(0, rb.y - 30, 0, rb.y + 110);
    rg.addColorStop(0, rb.col + '0)'); rg.addColorStop(0.45, rb.col + rb.a + ')');
    rg.addColorStop(1, rb.col + '0)');
    ctx.fillStyle = rg; ctx.fill();
  }
  // Moon.
  const mx = W * 0.845 - (skyOffset * 26 % 60), my = 92;
  const glow = ctx.createRadialGradient(mx, my, 8, mx, my, 86);
  glow.addColorStop(0, 'rgba(240,248,255,0.5)'); glow.addColorStop(1, 'rgba(240,248,255,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(mx, my, 86, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#f4f8ff'; ctx.beginPath(); ctx.arc(mx, my, 30, 0, 6.29); ctx.fill();
  ctx.fillStyle = 'rgba(190,205,230,0.55)';
  ctx.beginPath(); ctx.arc(mx - 10, my - 6, 6, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.arc(mx + 9, my + 11, 4.5, 0, 6.29); ctx.fill();

  drawMountains(horizonY + 6, 128, '#16294f', skyOffset * 190, 0.9);
  drawMountains(horizonY + 14, 84, '#1b3a56', hillOffset * 190, 1.7);
}
function drawMountains(baseY, height, color, offset, seedScale) {
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(-60, baseY);
  const rng = mulberry32(Math.floor(seedScale * 1000));
  const peaks = [];
  for (let i = 0; i < 26; i++) peaks.push(0.35 + rng() * 0.85);
  const step = (W + 240) / 12;
  const shift = -((offset % step) + step) % step;
  for (let i = 0; i <= 14; i++) {
    const x = -120 + shift + i * step;
    const hgt = peaks[((i + Math.floor(offset / step)) % 26 + 26) % 26] * height;
    ctx.lineTo(x + step * 0.5, baseY - hgt);
    ctx.lineTo(x + step, baseY);
  }
  ctx.lineTo(W + 60, baseY); ctx.closePath(); ctx.fill();
  // Snow glints on the nearer range.
  if (height < 100) {
    ctx.fillStyle = 'rgba(220,240,255,0.5)';
    for (let i = 0; i <= 14; i++) {
      const x = -120 + shift + i * step + step * 0.5;
      const hgt = peaks[((i + Math.floor(offset / step)) % 26 + 26) % 26] * height;
      if (hgt > height * 0.72) {
        ctx.beginPath();
        ctx.moveTo(x - 13, baseY - hgt + 17); ctx.lineTo(x, baseY - hgt);
        ctx.lineTo(x + 13, baseY - hgt + 17); ctx.lineTo(x + 4, baseY - hgt + 12);
        ctx.lineTo(x - 3, baseY - hgt + 19); ctx.closePath(); ctx.fill();
      }
    }
  }
}

function poly(x1, y1, x2, y2, x3, y3, x4, y4, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4);
  ctx.closePath(); ctx.fill();
}

const COL = {
  groundA: '#123c3c', groundB: '#0e3338',
  rumbleA: '#ff5a5a', rumbleB: '#f4f1e6',
  roadA: '#3d4763', roadB: '#38415c',
  lane: 'rgba(140,240,255,0.9)', edge: 'rgba(255,214,140,0.95)',
  fog: 'rgba(24,38,78,',
};

function renderRoad() {
  const baseSeg = segmentAt(track, player.dist);
  const basePct = (wrapDist(track, player.dist) % SEG_LEN) / SEG_LEN;
  const playerSeg = segmentAt(track, player.dist + PLAYER_Z);
  const playerPct = ((wrapDist(track, player.dist + PLAYER_Z)) % SEG_LEN) / SEG_LEN;
  const playerY = lerp(playerSeg.p1.y, playerSeg.p2.y, playerPct);
  const maxY = H;
  let x = 0, dx = -(baseSeg.curve * basePct);
  projByIndex = new Map();
  const drawn = [];

  // Ground base below horizon.
  ctx.fillStyle = COL.groundB;
  ctx.fillRect(0, horizonY, W, H - horizonY);

  let clipY = maxY;
  for (let n = 0; n < DRAW_DIST; n++) {
    const seg = track.segments[(baseSeg.index + n) % track.segments.length];
    const looped = seg.index < baseSeg.index;
    const fog = Math.pow(n / DRAW_DIST, 2.1);
    const camZ = wrapDist(track, player.dist) - (looped ? track.trackLen : 0);
    const p1 = { x: 0, y: seg.p1.y, z: seg.p1.z };
    const p2 = { x: 0, y: seg.p2.y, z: seg.p2.z };
    const camX = player.x * ROAD_W;
    const a = project({ x: p1.x + x, y: p1.y, z: p1.z }, camX, playerY + CAM_H, camZ);
    const b = project({ x: p2.x + x + dx, y: p2.y, z: p2.z }, camX, playerY + CAM_H, camZ);
    x += dx; dx += seg.curve;
    if (a.y >= clipY || b.y >= a.y) {
      projByIndex.set(seg.index, { x1: a.x, y1: a.y, w1: a.w, x2: b.x, y2: b.y, w2: b.w, clip: clipY });
      continue;
    }
    const r1 = a.w / 7.5, r2 = b.w / 7.5;
    const l1 = a.w / 42, l2 = b.w / 42;
    // Ground band, rumble strips, road, edge glow, lane dashes.
    ctx.fillStyle = seg.band ? COL.groundA : COL.groundB;
    ctx.fillRect(0, b.y, W, a.y - b.y);
    poly(a.x - a.w - r1, a.y, a.x - a.w, a.y, b.x - b.w, b.y, b.x - b.w - r2, b.y,
         seg.band ? COL.rumbleA : COL.rumbleB);
    poly(a.x + a.w + r1, a.y, a.x + a.w, a.y, b.x + b.w, b.y, b.x + b.w + r2, b.y,
         seg.band ? COL.rumbleA : COL.rumbleB);
    poly(a.x - a.w, a.y, a.x + a.w, a.y, b.x + b.w, b.y, b.x - b.w, b.y,
         seg.band ? COL.roadA : COL.roadB);
    if (seg.index < 3) {  // chequered start line
      const cols = 8;
      for (let c = 0; c < cols; c++) {
        const fx1 = -1 + (2 * c) / cols, fx2 = -1 + (2 * (c + 1)) / cols;
        poly(a.x + fx1 * a.w, a.y, a.x + fx2 * a.w, a.y, b.x + fx2 * b.w, b.y, b.x + fx1 * b.w, b.y,
             (c + seg.index) % 2 ? '#14161f' : '#f6f6f2');
      }
    }
    poly(a.x - a.w, a.y, a.x - a.w + l1 * 2.2, a.y, b.x - b.w + l2 * 2.2, b.y, b.x - b.w, b.y, COL.edge);
    poly(a.x + a.w - l1 * 2.2, a.y, a.x + a.w, a.y, b.x + b.w, b.y, b.x + b.w - l2 * 2.2, b.y, COL.edge);
    if (seg.band) {
      for (const laneX of [-1 / 3, 1 / 3])
        poly(a.x + laneX * a.w - l1, a.y, a.x + laneX * a.w + l1, a.y,
             b.x + laneX * b.w + l2, b.y, b.x + laneX * b.w - l2, b.y, COL.lane);
    }
    if (seg.boost) {
      const pulse = 0.65 + 0.35 * Math.sin(globalT * 9 - seg.index);
      ctx.fillStyle = 'rgba(255,170,40,' + (0.55 * pulse) + ')';
      for (const bx of [-0.45, 0.45]) {
        poly(a.x + (bx - 0.3) * a.w, a.y, a.x + (bx + 0.3) * a.w, a.y,
             b.x + (bx + 0.3) * b.w, b.y, b.x + (bx - 0.3) * b.w, b.y, ctx.fillStyle);
      }
      ctx.fillStyle = 'rgba(255,240,190,' + (0.9 * pulse) + ')';
      for (const bx of [-0.45, 0.45]) {
        poly(a.x + (bx - 0.16) * a.w, a.y, a.x + bx * a.w, (a.y + b.y) / 2,
             a.x + (bx + 0.16) * a.w, a.y, a.x + bx * a.w, a.y - (a.y - b.y) * 0.32, ctx.fillStyle);
      }
    }
    if (fog > 0.02) {
      ctx.fillStyle = COL.fog + (fog * 0.88) + ')';
      ctx.fillRect(0, b.y, W, a.y - b.y);
    }
    projByIndex.set(seg.index, { x1: a.x, y1: a.y, w1: a.w, x2: b.x, y2: b.y, w2: b.w, clip: clipY });
    drawn.push(seg);
    clipY = a.y;
    horizonY = Math.min(horizonY, b.y);
  }
  return drawn;
}

const LANTERN_COLS = ['#ffb52e', '#ff7a9e', '#57d8ff'];
function drawSprite(kind, sx, sy, w, data) {
  if (kind === 'lantern') {
    const hgt = w * 0.62, col = LANTERN_COLS[data.hue % 3];
    ctx.strokeStyle = '#2a2038'; ctx.lineWidth = Math.max(1, w * 0.035);
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx, sy - hgt); ctx.stroke();
    const glow = ctx.createRadialGradient(sx, sy - hgt, 1, sx, sy - hgt, w * 0.34);
    glow.addColorStop(0, col); glow.addColorStop(1, 'rgba(255,190,90,0)');
    ctx.globalAlpha = 0.5; ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(sx, sy - hgt, w * 0.34, 0, 6.29); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.ellipse(sx, sy - hgt, w * 0.11, w * 0.145, 0, 0, 6.29); ctx.fill();
    ctx.strokeStyle = 'rgba(90,40,20,0.65)'; ctx.lineWidth = Math.max(1, w * 0.014);
    for (const f of [-0.55, 0, 0.55]) {
      ctx.beginPath();
      ctx.ellipse(sx, sy - hgt, Math.abs(f) * w * 0.11 + w * 0.012, w * 0.145, 0, 0, 6.29);
      ctx.stroke();
    }
    ctx.fillStyle = '#3a2a1c';
    ctx.fillRect(sx - w * 0.055, sy - hgt - w * 0.165, w * 0.11, w * 0.035);
    ctx.fillRect(sx - w * 0.055, sy - hgt + w * 0.13, w * 0.11, w * 0.035);
  } else if (kind === 'pine') {
    const s = data.s || 1, hgt = w * 1.15 * s;
    ctx.fillStyle = '#4a3220';
    ctx.fillRect(sx - w * 0.035 * s, sy - hgt * 0.18, w * 0.07 * s, hgt * 0.18);
    const layers = [[0.34, 0.12, '#14524a'], [0.27, 0.42, '#176155'], [0.19, 0.68, '#1c7261']];
    for (const [half, base, col] of layers) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(sx - w * half * s, sy - hgt * base);
      ctx.lineTo(sx, sy - hgt * (base + 0.42));
      ctx.lineTo(sx + w * half * s, sy - hgt * base);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(230,245,255,0.75)';
      ctx.beginPath();
      ctx.moveTo(sx - w * half * 0.4 * s, sy - hgt * (base + 0.27));
      ctx.lineTo(sx, sy - hgt * (base + 0.42));
      ctx.lineTo(sx + w * half * 0.4 * s, sy - hgt * (base + 0.27));
      ctx.lineTo(sx, sy - hgt * (base + 0.33));
      ctx.closePath(); ctx.fill();
    }
  } else if (kind === 'rock') {
    const s = data.s || 1;
    ctx.fillStyle = '#5a6a86';
    ctx.beginPath();
    ctx.moveTo(sx - w * 0.22 * s, sy); ctx.lineTo(sx - w * 0.1 * s, sy - w * 0.24 * s);
    ctx.lineTo(sx + w * 0.08 * s, sy - w * 0.3 * s); ctx.lineTo(sx + w * 0.24 * s, sy);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(235,245,255,0.8)';
    ctx.beginPath();
    ctx.moveTo(sx - w * 0.1 * s, sy - w * 0.24 * s); ctx.lineTo(sx + w * 0.08 * s, sy - w * 0.3 * s);
    ctx.lineTo(sx + w * 0.13 * s, sy - w * 0.2 * s); ctx.lineTo(sx - w * 0.02 * s, sy - w * 0.17 * s);
    ctx.closePath(); ctx.fill();
  } else if (kind === 'sign') {
    const hgt = w * 0.5;
    ctx.strokeStyle = '#3c4458'; ctx.lineWidth = Math.max(1, w * 0.03);
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx, sy - hgt); ctx.stroke();
    ctx.fillStyle = '#ffb52e';
    roundRect(sx - w * 0.19, sy - hgt - w * 0.17, w * 0.38, w * 0.24, w * 0.04); ctx.fill();
    ctx.strokeStyle = '#7a4a08'; ctx.lineWidth = Math.max(1, w * 0.018);
    roundRect(sx - w * 0.19, sy - hgt - w * 0.17, w * 0.38, w * 0.24, w * 0.04); ctx.stroke();
    ctx.fillStyle = '#40260a';
    ctx.beginPath();
    const d = data.dir || 1, cy = sy - hgt - w * 0.05;
    ctx.moveTo(sx + d * w * 0.13, cy);
    ctx.lineTo(sx + d * w * 0.02, cy - w * 0.075);
    ctx.lineTo(sx + d * w * 0.02, cy - w * 0.03);
    ctx.lineTo(sx - d * w * 0.13, cy - w * 0.03);
    ctx.lineTo(sx - d * w * 0.13, cy + w * 0.03);
    ctx.lineTo(sx + d * w * 0.02, cy + w * 0.03);
    ctx.lineTo(sx + d * w * 0.02, cy + w * 0.075);
    ctx.closePath(); ctx.fill();
  } else if (kind === 'flag') {
    const hgt = w * 0.78, col = LANTERN_COLS[data.hue % 3];
    ctx.strokeStyle = '#e8eefc'; ctx.lineWidth = Math.max(1, w * 0.022);
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx, sy - hgt); ctx.stroke();
    const wave = Math.sin(globalT * 6 + sx * 0.05) * w * 0.03;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(sx, sy - hgt);
    ctx.quadraticCurveTo(sx + w * 0.16, sy - hgt + w * 0.05 + wave, sx + w * 0.3, sy - hgt + w * 0.1 + wave);
    ctx.quadraticCurveTo(sx + w * 0.15, sy - hgt + w * 0.16, sx, sy - hgt + w * 0.2);
    ctx.closePath(); ctx.fill();
  } else if (kind === 'arch') {
    // Start gantry spanning the road: w is the road half-width here.
    const topY = sy - w * 1.02;
    ctx.fillStyle = '#232c4a';
    ctx.fillRect(sx - w * 1.18, topY, w * 0.13, sy - topY);
    ctx.fillRect(sx + w * 1.05, topY, w * 0.13, sy - topY);
    const grad = ctx.createLinearGradient(sx - w * 1.18, 0, sx + w * 1.18, 0);
    grad.addColorStop(0, '#ff4d6d'); grad.addColorStop(0.5, '#ffb52e'); grad.addColorStop(1, '#35c4ff');
    ctx.fillStyle = grad;
    roundRect(sx - w * 1.24, topY - w * 0.3, w * 2.48, w * 0.34, w * 0.06); ctx.fill();
    if (w > 60) {
      ctx.fillStyle = '#141a30';
      ctx.font = '900 ' + Math.floor(w * 0.21) + 'px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('LANTERN CIRCUIT', sx, topY - w * 0.125);
    }
    for (let i = 0; i < 9; i++) {
      const lx = sx - w * 1.05 + (i * w * 2.1) / 8;
      const col = LANTERN_COLS[i % 3];
      ctx.strokeStyle = 'rgba(20,24,44,0.8)'; ctx.lineWidth = Math.max(1, w * 0.012);
      ctx.beginPath(); ctx.moveTo(lx, topY + w * 0.04); ctx.lineTo(lx, topY + w * 0.13); ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.ellipse(lx, topY + w * 0.2, w * 0.055, w * 0.075, 0, 0, 6.29); ctx.fill();
    }
  }
}
function roundRect(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawKart(x, y, w, r, opts) {
  opts = opts || {};
  const h = w * 0.72;
  ctx.save();
  ctx.translate(x, y);
  const spin = r.spinT > 0 ? Math.sin((1.55 - r.spinT) * 9) * 0.9 : 0;
  const tilt = (opts.tilt || 0) + spin;
  ctx.rotate(tilt);
  // Shadow.
  ctx.fillStyle = 'rgba(4,8,20,0.42)';
  ctx.beginPath(); ctx.ellipse(0, -h * 0.015, w * 0.52, h * 0.1, 0, 0, 6.29); ctx.fill();
  if (r.starT > 0) {
    const hue = (globalT * 540) % 360;
    ctx.strokeStyle = 'hsl(' + hue + ',100%,72%)';
    ctx.lineWidth = Math.max(2, w * 0.03);
    ctx.beginPath(); ctx.ellipse(0, -h * 0.42, w * 0.58, h * 0.52, 0, 0, 6.29); ctx.stroke();
  }
  // Exhaust flames.
  if (r.boostT > 0 || opts.flame) {
    for (const fx of [-0.17, 0.17]) {
      const fl = h * (0.34 + Math.random() * 0.3);
      const fg = ctx.createLinearGradient(0, -h * 0.16, 0, -h * 0.16 + fl);
      fg.addColorStop(0, '#fff6c8'); fg.addColorStop(0.4, '#ffb52e'); fg.addColorStop(1, 'rgba(255,90,40,0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(w * fx - w * 0.055, -h * 0.16);
      ctx.lineTo(w * fx, -h * 0.16 + fl);
      ctx.lineTo(w * fx + w * 0.055, -h * 0.16);
      ctx.closePath(); ctx.fill();
    }
  }
  // Rear wheels.
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#15181f';
    roundRect(side * w * 0.5 - w * 0.115, -h * 0.34, w * 0.23, h * 0.34, w * 0.07); ctx.fill();
    ctx.fillStyle = '#2c3342';
    roundRect(side * w * 0.5 - w * 0.09, -h * 0.31, w * 0.18, h * 0.28, w * 0.055); ctx.fill();
    ctx.fillStyle = '#cfd9ea';
    ctx.beginPath(); ctx.arc(side * w * 0.5, -h * 0.17, w * 0.052, 0, 6.29); ctx.fill();
    ctx.fillStyle = r.color;
    ctx.beginPath(); ctx.arc(side * w * 0.5, -h * 0.17, w * 0.026, 0, 6.29); ctx.fill();
    // Front wheels peeking out.
    ctx.fillStyle = '#1b1f28';
    roundRect(side * w * 0.42 - w * 0.075, -h * 0.52, w * 0.15, h * 0.2, w * 0.05); ctx.fill();
  }
  // Body: nose cone, side pods, rear deck.
  const bodyGrad = ctx.createLinearGradient(0, -h * 0.72, 0, -h * 0.08);
  bodyGrad.addColorStop(0, r.color); bodyGrad.addColorStop(1, r.dark);
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(-w * 0.16, -h * 0.72);
  ctx.quadraticCurveTo(0, -h * 0.8, w * 0.16, -h * 0.72);
  ctx.lineTo(w * 0.34, -h * 0.42);
  ctx.lineTo(w * 0.44, -h * 0.3);
  ctx.lineTo(w * 0.4, -h * 0.1);
  ctx.quadraticCurveTo(0, -h * 0.02, -w * 0.4, -h * 0.1);
  ctx.lineTo(-w * 0.44, -h * 0.3);
  ctx.lineTo(-w * 0.34, -h * 0.42);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.beginPath();
  ctx.moveTo(-w * 0.1, -h * 0.7); ctx.lineTo(w * 0.02, -h * 0.7);
  ctx.lineTo(w * 0.1, -h * 0.4); ctx.lineTo(-w * 0.03, -h * 0.4);
  ctx.closePath(); ctx.fill();
  // Side pods + stripes.
  for (const side of [-1, 1]) {
    ctx.fillStyle = r.dark;
    roundRect(side * w * 0.3 - (side > 0 ? 0 : w * 0.16), -h * 0.36, w * 0.16, h * 0.2, w * 0.05); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(side * w * 0.38 - w * 0.012, -h * 0.34, w * 0.024, h * 0.16);
  }
  // Seat back.
  ctx.fillStyle = '#22283c';
  roundRect(-w * 0.21, -h * 0.62, w * 0.42, h * 0.34, w * 0.09); ctx.fill();
  // Driver torso + arms.
  ctx.fillStyle = r.dark;
  roundRect(-w * 0.16, -h * 0.66, w * 0.32, h * 0.3, w * 0.1); ctx.fill();
  ctx.strokeStyle = r.dark; ctx.lineWidth = w * 0.075; ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * w * 0.15, -h * 0.6);
    ctx.quadraticCurveTo(side * w * 0.27, -h * 0.52, side * w * 0.13, -h * 0.44);
    ctx.stroke();
  }
  // Steering wheel.
  ctx.strokeStyle = '#141824'; ctx.lineWidth = Math.max(1.5, w * 0.03);
  ctx.beginPath(); ctx.ellipse(0, -h * 0.47, w * 0.13, h * 0.075, 0, 0, 6.29); ctx.stroke();
  // Helmet.
  const hy = -h * 0.82, hr = w * 0.185;
  const helmGrad = ctx.createRadialGradient(-hr * 0.35, hy - hr * 0.4, hr * 0.2, 0, hy, hr * 1.25);
  helmGrad.addColorStop(0, '#ffffff'); helmGrad.addColorStop(0.35, r.helmet); helmGrad.addColorStop(1, r.color);
  ctx.fillStyle = helmGrad;
  ctx.beginPath(); ctx.arc(0, hy, hr, 0, 6.29); ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.arc(0, hy, hr, 0, 6.29); ctx.clip();
  ctx.fillStyle = r.stripe;
  ctx.fillRect(-hr * 0.3, hy - hr, hr * 0.6, hr * 2);
  ctx.fillStyle = 'rgba(18,26,48,0.88)';
  roundRect(-hr * 0.82, hy - hr * 0.18, hr * 1.64, hr * 0.42, hr * 0.2); ctx.fill();
  ctx.fillStyle = 'rgba(160,230,255,0.75)';
  roundRect(-hr * 0.7, hy - hr * 0.12, hr * 0.62, hr * 0.13, hr * 0.06); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(10,14,30,0.35)'; ctx.lineWidth = Math.max(1, w * 0.012);
  ctx.beginPath(); ctx.arc(0, hy, hr, 0, 6.29); ctx.stroke();
  // Spoiler.
  ctx.fillStyle = '#1c2338';
  ctx.fillRect(-w * 0.3, -h * 0.46, w * 0.05, h * 0.18);
  ctx.fillRect(w * 0.25, -h * 0.46, w * 0.05, h * 0.18);
  const wingGrad = ctx.createLinearGradient(-w * 0.48, 0, w * 0.48, 0);
  wingGrad.addColorStop(0, r.dark); wingGrad.addColorStop(0.5, r.color); wingGrad.addColorStop(1, r.dark);
  ctx.fillStyle = wingGrad;
  roundRect(-w * 0.48, -h * 0.55, w * 0.96, h * 0.11, w * 0.035); ctx.fill();
  ctx.fillStyle = '#141a2c';
  roundRect(-w * 0.5, -h * 0.61, w * 0.045, h * 0.22, w * 0.02); ctx.fill();
  roundRect(w * 0.455, -h * 0.61, w * 0.045, h * 0.22, w * 0.02); ctx.fill();
  // Number plate + exhausts.
  ctx.fillStyle = '#f6f8ff';
  ctx.beginPath(); ctx.arc(0, -h * 0.24, w * 0.085, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#1a2138';
  ctx.font = '900 ' + Math.max(8, Math.floor(w * 0.11)) + 'px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(r.idx + 1), 0, -h * 0.235);
  ctx.fillStyle = '#39415a';
  for (const fx of [-0.17, 0.17]) {
    ctx.beginPath(); ctx.ellipse(w * fx, -h * 0.14, w * 0.045, h * 0.045, 0, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#10141f';
    ctx.beginPath(); ctx.ellipse(w * fx, -h * 0.14, w * 0.028, h * 0.028, 0, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#39415a';
  }
  ctx.restore();
}

function drawItemIcon(kind, x, y, s) {
  ctx.save(); ctx.translate(x, y);
  if (kind === 'mushroom') {
    ctx.fillStyle = '#fff2dd';
    roundRect(-s * 0.24, -s * 0.02, s * 0.48, s * 0.44, s * 0.14); ctx.fill();
    ctx.fillStyle = '#e8d9bd';
    ctx.beginPath(); ctx.ellipse(0, s * 0.2, s * 0.13, s * 0.09, 0, 0, 6.29); ctx.fill();
    const g = ctx.createLinearGradient(0, -s * 0.55, 0, s * 0.05);
    g.addColorStop(0, '#ff7a6b'); g.addColorStop(1, '#d92b3a');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-s * 0.52, s * 0.02);
    ctx.quadraticCurveTo(-s * 0.5, -s * 0.55, 0, -s * 0.55);
    ctx.quadraticCurveTo(s * 0.5, -s * 0.55, s * 0.52, s * 0.02);
    ctx.quadraticCurveTo(0, s * 0.14, -s * 0.52, s * 0.02);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff';
    for (const [cx, cy, cr] of [[-0.26, -0.3, 0.13], [0.14, -0.42, 0.16], [0.32, -0.14, 0.1], [-0.05, -0.14, 0.09]]) {
      ctx.beginPath(); ctx.arc(cx * s, cy * s, cr * s, 0, 6.29); ctx.fill();
    }
  } else if (kind === 'shell') {
    const g = ctx.createRadialGradient(-s * 0.18, -s * 0.3, s * 0.1, 0, 0, s * 0.62);
    g.addColorStop(0, '#b8ffc9'); g.addColorStop(0.45, '#2fbf5f'); g.addColorStop(1, '#14703a');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(0, 0, s * 0.52, s * 0.44, 0, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#f4fff0';
    ctx.beginPath(); ctx.ellipse(0, s * 0.3, s * 0.5, s * 0.17, 0, 0, 6.29); ctx.fill();
    ctx.strokeStyle = 'rgba(10,80,40,0.7)'; ctx.lineWidth = s * 0.045;
    ctx.beginPath(); ctx.ellipse(0, -s * 0.05, s * 0.3, s * 0.25, 0, 0, 6.29); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-s * 0.3, -s * 0.05); ctx.lineTo(-s * 0.5, -s * 0.02); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(s * 0.3, -s * 0.05); ctx.lineTo(s * 0.5, -s * 0.02); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath(); ctx.ellipse(-s * 0.22, -s * 0.28, s * 0.13, s * 0.07, -0.6, 0, 6.29); ctx.fill();
  } else if (kind === 'banana') {
    ctx.lineCap = 'round';
    for (const [off, col, wd] of [[0, '#f7c948', 0.21], [-0.16, '#eab308', 0.16], [0.16, '#fde68a', 0.16]]) {
      ctx.strokeStyle = col; ctx.lineWidth = s * wd;
      ctx.beginPath();
      ctx.moveTo(off * s - s * 0.3, -s * 0.42);
      ctx.quadraticCurveTo(off * s - s * 0.34, s * 0.3, off * s + s * 0.3, s * 0.42);
      ctx.stroke();
    }
    ctx.strokeStyle = '#7c5a12'; ctx.lineWidth = s * 0.09;
    ctx.beginPath(); ctx.moveTo(-s * 0.3, -s * 0.42); ctx.lineTo(-s * 0.38, -s * 0.56); ctx.stroke();
  } else if (kind === 'star') {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? s * 0.58 : s * 0.27;
      const px = Math.cos(ang) * rad, py = Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    const g = ctx.createLinearGradient(0, -s * 0.58, 0, s * 0.58);
    g.addColorStop(0, '#fff3a3'); g.addColorStop(1, '#ffb52e');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#c47b12'; ctx.lineWidth = s * 0.04; ctx.stroke();
    ctx.fillStyle = '#5c3a06';
    ctx.beginPath(); ctx.arc(-s * 0.13, -s * 0.05, s * 0.045, 0, 6.29); ctx.fill();
    ctx.beginPath(); ctx.arc(s * 0.13, -s * 0.05, s * 0.045, 0, 6.29); ctx.fill();
    ctx.strokeStyle = '#5c3a06'; ctx.lineWidth = s * 0.04;
    ctx.beginPath(); ctx.arc(0, s * 0.06, s * 0.13, 0.25, Math.PI - 0.25); ctx.stroke();
  }
  ctx.restore();
}

function drawItemBox(x, y, s) {
  const bob = Math.sin(globalT * 3.4 + x * 0.02) * s * 0.08;
  ctx.save(); ctx.translate(x, y + bob);
  ctx.rotate(Math.sin(globalT * 2.2 + x * 0.01) * 0.14);
  const glow = ctx.createRadialGradient(0, 0, s * 0.1, 0, 0, s * 0.95);
  glow.addColorStop(0, 'rgba(110,230,255,0.55)'); glow.addColorStop(1, 'rgba(110,230,255,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0, s * 0.95, 0, 6.29); ctx.fill();
  const g = ctx.createLinearGradient(-s / 2, -s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(190,245,255,0.95)');
  g.addColorStop(0.5, 'rgba(70,190,255,0.9)');
  g.addColorStop(1, 'rgba(150,110,255,0.92)');
  ctx.fillStyle = g;
  roundRect(-s / 2, -s / 2, s, s, s * 0.18); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = Math.max(1.5, s * 0.05);
  roundRect(-s / 2, -s / 2, s, s, s * 0.18); ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 ' + Math.floor(s * 0.72) + 'px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(20,60,140,0.8)'; ctx.shadowBlur = s * 0.08;
  ctx.fillText('?', 0, s * 0.04);
  ctx.restore();
}

function renderEntities(drawnSegs) {
  const items = [];
  const playerWrapped = wrapDist(track, player.dist);
  for (const seg of drawnSegs) {
    let rel = seg.index * SEG_LEN - playerWrapped;
    if (rel < -SEG_LEN) rel += track.trackLen;
    if (rel < 0 || rel > DRAW_DIST * SEG_LEN) continue;
    for (const spr of seg.sprites)
      items.push({ rel, kind: 'sprite', spr, dist: player.dist + rel });
  }
  for (const row of track.itemRows) {
    let rel = row.dist - playerWrapped;
    if (rel < -SEG_LEN) rel += track.trackLen;
    if (rel < 0 || rel > DRAW_DIST * SEG_LEN) continue;
    for (const box of row.boxes)
      if (box.takenUntil <= raceTime)
        items.push({ rel, kind: 'box', x: box.x, dist: player.dist + rel });
  }
  for (const r of racers) {
    if (r.isPlayer || r.dist - player.dist < 260) continue;
    items.push({ rel: r.dist - player.dist, kind: 'kart', r, dist: r.dist });
  }
  for (const s of shells) items.push({ rel: s.dist - player.dist, kind: 'shell', x: s.x, dist: s.dist });
  for (const b of bananas) items.push({ rel: b.dist - player.dist, kind: 'banana', x: b.x, dist: b.dist });
  items.sort((a, b) => b.rel - a.rel);

  for (const it of items) {
    if (it.kind === 'sprite') {
      const p = projectEntity(it.dist, it.spr.offset);
      if (!p || p.w < 3) continue;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W, Math.max(0, p.clip)); ctx.clip();
      if (it.spr.kind === 'arch') drawSprite('arch', p.x, p.y, p.w, it.spr);
      else drawSprite(it.spr.kind, p.x, p.y, clamp(p.w * 0.44, 4, 250), it.spr);
      ctx.restore();
    } else if (it.kind === 'box') {
      const p = projectEntity(it.dist, it.x);
      if (!p || p.w < 6) continue;
      const s = clamp(p.w * 0.34, 8, 120);
      drawItemBox(p.x, p.y - s * 0.85, s);
    } else if (it.kind === 'kart') {
      const p = projectEntity(it.dist, it.r.x);
      if (!p || p.w < 4) continue;
      const kw = clamp(p.w * 0.44, 6, 300);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W, Math.max(0, p.clip + kw * 0.2)); ctx.clip();
      drawKart(p.x, p.y, kw, it.r, { tilt: it.r.steerVis * 0.1 });
      ctx.restore();
      if (kw > 74 && it.rel > 0 && state !== 'title') {
        ctx.font = '800 15px "Segoe UI", system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const tw = ctx.measureText(it.r.name).width + 18;
        ctx.fillStyle = 'rgba(8,14,34,0.66)';
        roundRect(p.x - tw / 2, p.y - kw * 0.86 - 13, tw, 24, 12); ctx.fill();
        ctx.fillStyle = it.r.color;
        ctx.beginPath(); ctx.arc(p.x - tw / 2 + 12, p.y - kw * 0.86 - 1, 5, 0, 6.29); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(it.r.name, p.x + 7, p.y - kw * 0.86);
      }
    } else if (it.kind === 'shell') {
      const p = projectEntity(it.dist, it.x);
      if (!p || p.w < 4) continue;
      const s = clamp(p.w * 0.3, 6, 92);
      ctx.fillStyle = 'rgba(4,8,20,0.4)';
      ctx.beginPath(); ctx.ellipse(p.x, p.y, s * 0.5, s * 0.14, 0, 0, 6.29); ctx.fill();
      drawItemIcon('shell', p.x, p.y - s * 0.42, s);
    } else if (it.kind === 'banana') {
      const p = projectEntity(it.dist, it.x);
      if (!p || p.w < 4) continue;
      const s = clamp(p.w * 0.26, 5, 76);
      ctx.fillStyle = 'rgba(4,8,20,0.4)';
      ctx.beginPath(); ctx.ellipse(p.x, p.y, s * 0.42, s * 0.12, 0, 0, 6.29); ctx.fill();
      drawItemIcon('banana', p.x, p.y - s * 0.4, s);
    }
  }
}

function panel(x, y, w, h, alpha) {
  ctx.fillStyle = 'rgba(8,14,36,' + (alpha === undefined ? 0.62 : alpha) + ')';
  roundRect(x, y, w, h, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(140,220,255,0.35)'; ctx.lineWidth = 1.5;
  roundRect(x, y, w, h, 16); ctx.stroke();
}
function hudText(text, x, y, size, color, align, weight) {
  ctx.font = (weight || 800) + ' ' + size + 'px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = color || '#ffffff';
  ctx.fillText(text, x, y);
}

function drawMinimap(x, y, size) {
  panel(x, y, size, size, 0.5);
  const pad = 16, inner = size - pad * 2;
  ctx.strokeStyle = 'rgba(160,225,255,0.85)'; ctx.lineWidth = 5; ctx.lineJoin = 'round';
  ctx.beginPath();
  track.mapPts.forEach((p, i) => {
    const px = x + pad + p.x * inner, py = y + pad + p.y * inner;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.closePath(); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.6;
  ctx.stroke();
  // Start tick.
  const s0 = track.mapPts[0];
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x + pad + s0.x * inner - 5, y + pad + s0.y * inner - 2, 10, 4);
  const sorted = [...racers].sort((a, b) => a.dist - b.dist);
  for (const r of sorted) {
    const frac = wrapDist(track, r.dist) / track.trackLen;
    const pt = track.mapPts[Math.floor(frac * track.mapPts.length) % track.mapPts.length];
    const px = x + pad + pt.x * inner, py = y + pad + pt.y * inner;
    ctx.fillStyle = r.color;
    ctx.beginPath(); ctx.arc(px, py, r.isPlayer ? 7 : 5.5, 0, 6.29); ctx.fill();
    ctx.strokeStyle = r.isPlayer ? '#ffffff' : 'rgba(6,10,26,0.8)';
    ctx.lineWidth = r.isPlayer ? 2.6 : 1.4;
    ctx.beginPath(); ctx.arc(px, py, r.isPlayer ? 7 : 5.5, 0, 6.29); ctx.stroke();
  }
}

function drawHUD() {
  const lap = clamp(Math.floor(Math.max(0, player.dist) / track.trackLen) + 1, 1, TOTAL_LAPS);
  // Top-left: lap + times.
  panel(22, 20, 252, 104);
  hudText('LAP', 42, 48, 19, '#8fd8ff');
  hudText(lap + ' / ' + TOTAL_LAPS, 104, 50, 38, '#ffffff');
  hudText('TIME  ' + fmtTime(raceTime), 42, 88, 19, '#d9ecff');
  hudText('BEST  ' + fmtTime(bestLap), 162, 88, 19, '#ffe66d');
  // Lap progress pips.
  for (let i = 0; i < TOTAL_LAPS; i++) {
    ctx.fillStyle = i < lap - 1 ? '#3ddc97' : i === lap - 1 ? '#ffb52e' : 'rgba(255,255,255,0.25)';
    ctx.beginPath(); ctx.arc(226 + i * 20 - 20, 48, 7, 0, 6.29); ctx.fill();
  }
  // Top-centre: position.
  const pop = posFlashT > 0 ? 1 + posFlashT * 0.16 : 1;
  panel(W / 2 - 108, 20, 216, 104);
  ctx.save();
  ctx.translate(W / 2, 64); ctx.scale(pop, pop);
  hudText(ordinal(playerPos), 0, -8, 56, playerPos === 1 ? '#ffe66d' : '#ffffff', 'center', 900);
  ctx.restore();
  hudText('of 6 racers', W / 2, 104, 16, '#8fd8ff', 'center', 700);
  // Rival gap readout under position.
  const sorted = [...racers].sort((a, b) => b.dist - a.dist);
  const ahead = sorted[playerPos - 2], behind = sorted[playerPos];
  let gapText = '';
  if (ahead) gapText = ahead.name + ' +' + ((ahead.dist - player.dist) / Math.max(2400, player.speed)).toFixed(1) + 's';
  if (behind) gapText += (gapText ? '   ·   ' : '') + behind.name + ' -' +
    ((player.dist - behind.dist) / Math.max(2400, behind.speed)).toFixed(1) + 's';
  if (gapText) {
    panel(W / 2 - 150, 134, 300, 34, 0.5);
    hudText(gapText, W / 2, 152, 16, '#d9ecff', 'center', 700);
  }
  // Top-right: minimap.
  drawMinimap(W - 196, 20, 174);
  // Bottom-left: item slot.
  panel(22, H - 148, 126, 126, 0.68);
  hudText('ITEM', 85, H - 128, 15, '#8fd8ff', 'center');
  const shownItem = player.rouletteT > 0 ? player.rouletteShown : player.item;
  if (shownItem) {
    if (player.rouletteT <= 0) {
      const pulse = 0.5 + 0.5 * Math.sin(globalT * 6);
      ctx.strokeStyle = 'rgba(255,230,109,' + (0.45 + pulse * 0.5) + ')';
      ctx.lineWidth = 3;
      roundRect(30, H - 140, 110, 110, 14); ctx.stroke();
    }
    drawItemIcon(shownItem, 85, H - 76, 68);
  } else {
    hudText('?', 85, H - 84, 52, 'rgba(190,220,255,0.35)', 'center', 900);
  }
  hudText(player.item ? 'SPACE to use' : 'hit a ? box', 85, H - 34, 14, '#bfe9ff', 'center', 700);
  // Bottom-right: speedometer.
  const kmh = Math.round((player.speed / MAX_SPEED) * 186);
  const cx = W - 112, cy = H - 96, rad = 74;
  panel(W - 202, H - 188, 180, 166, 0.6);
  ctx.lineWidth = 13; ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath(); ctx.arc(cx, cy, rad, Math.PI * 0.78, Math.PI * 2.22); ctx.stroke();
  const frac = clamp(player.speed / (MAX_SPEED * 1.34), 0, 1);
  const grad = ctx.createLinearGradient(cx - rad, cy, cx + rad, cy);
  grad.addColorStop(0, '#35c4ff'); grad.addColorStop(0.65, '#3ddc97'); grad.addColorStop(1, '#ffb52e');
  ctx.strokeStyle = grad;
  ctx.beginPath(); ctx.arc(cx, cy, rad, Math.PI * 0.78, Math.PI * (0.78 + 1.44 * frac)); ctx.stroke();
  hudText(String(kmh), cx, cy - 4, 46, '#ffffff', 'center', 900);
  hudText('km/h', cx, cy + 32, 16, '#8fd8ff', 'center', 700);
  if (player.boostT > 0) hudText('BOOST!', cx, cy + 56, 17, '#ffb52e', 'center', 900);
  else if (player.starT > 0) hudText('STAR ' + player.starT.toFixed(0) + 's', cx, cy + 56, 17, '#ffe66d', 'center', 900);
  // Drift charge bar above the player kart.
  if (player.drifting) {
    const tier = player.driftCharge >= 1.45 ? 2 : player.driftCharge >= 0.7 ? 1 : 0;
    const bw = 210, bx = W / 2 - bw / 2, by = H - 42;
    ctx.fillStyle = 'rgba(8,14,36,0.65)';
    roundRect(bx, by, bw, 16, 8); ctx.fill();
    ctx.fillStyle = tier === 2 ? '#ff7df0' : tier === 1 ? '#57c8ff' : '#dfe9ff';
    roundRect(bx + 2, by + 2, (bw - 4) * clamp(player.driftCharge / 1.45, 0, 1), 12, 6); ctx.fill();
    hudText(tier === 2 ? 'SUPER TURBO READY — RELEASE!' : tier === 1 ? 'MINI-TURBO READY — RELEASE!' : 'DRIFTING…',
            W / 2, by - 16, 16, '#ffffff', 'center', 900);
  }
  // Tutorial prompts, first lap only.
  if (state === 'race' && lap === 1 && raceTime < 26) {
    let tip = '';
    if (raceTime < 4) tip = 'Hold  ↑ / W  to accelerate — steer with  ← →';
    else if (raceTime < 10) tip = 'Hold SHIFT while steering through a bend to drift';
    else if (raceTime < 16) tip = 'Release SHIFT after the sparks turn blue for a mini-turbo';
    else if (raceTime < 22) tip = 'Drive through ? boxes, then press SPACE to use the item';
    if (tip) {
      const tw = ctx.measureText(tip).width;
      ctx.font = '700 19px "Segoe UI", system-ui, sans-serif';
      const w2 = ctx.measureText(tip).width + 44;
      panel(W / 2 - w2 / 2, H - 66, w2, 42, 0.66);
      hudText(tip, W / 2, H - 44, 19, '#eaf7ff', 'center', 700);
    }
  }
  hudText('P pause · M mute · R restart', W - 24, 212, 14, 'rgba(200,230,255,0.75)', 'right', 600);
}

function drawCenterMessage() {
  if (state === 'countdown') {
    const remain = 3.6 - stateT;
    const n = Math.ceil(remain - 0.6);
    if (n >= 1 && n <= 3) {
      const phase = (remain - 0.6) % 1;
      const scale = 1 + (1 - phase) * 0.35;
      ctx.save();
      ctx.translate(W / 2, H * 0.36); ctx.scale(scale, scale);
      ctx.font = '900 150px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(8,14,36,0.55)';
      ctx.beginPath(); ctx.arc(0, 0, 104, 0, 6.29); ctx.fill();
      ctx.strokeStyle = '#ffb52e'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(0, 0, 104, 0, 6.29); ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(n), 0, 6);
      ctx.restore();
      hudText(keys.up ? 'REV IT!' : 'Hold ↑ to rev', W / 2, H * 0.36 + 140, 24, '#ffe66d', 'center', 900);
    }
    return;
  }
  if (messageT > 0 && message) {
    const alpha = clamp(messageT / 0.45, 0, 1);
    ctx.save(); ctx.globalAlpha = alpha;
    ctx.font = '900 64px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 4;
    ctx.fillStyle = messageColor;
    ctx.fillText(message, W / 2, H * 0.3);
    ctx.restore();
  }
  for (const f of floaters) {
    ctx.save(); ctx.globalAlpha = clamp(f.life / 0.6, 0, 1);
    ctx.font = '900 30px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 10;
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, W / 2, f.y);
    ctx.restore();
  }
}

function drawTitle() {
  ctx.fillStyle = 'rgba(5,8,26,0.34)';
  ctx.fillRect(0, 0, W, H);
  const titleY = 128;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '900 104px "Segoe UI", system-ui, sans-serif';
  const grad = ctx.createLinearGradient(W / 2 - 420, 0, W / 2 + 420, 0);
  grad.addColorStop(0, '#57d8ff'); grad.addColorStop(0.45, '#8dffc8');
  grad.addColorStop(0.75, '#ffe66d'); grad.addColorStop(1, '#ff9d6b');
  ctx.shadowColor = 'rgba(0,0,0,0.75)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 6;
  ctx.fillStyle = grad;
  ctx.fillText('AURORA KART', W / 2, titleY);
  ctx.shadowBlur = 12;
  ctx.font = '900 40px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('L A N T E R N   C I R C U I T', W / 2, titleY + 74);
  ctx.shadowBlur = 0;
  hudText('3 laps · 5 rivals · drift turbos · shells, bananas & stars',
          W / 2, titleY + 118, 21, '#cfeaff', 'center', 700);
  // Feature chips.
  const chips = ['🏁 3-LAP GRAND PRIX', '🌀 DRIFT MINI-TURBO', '? ITEM BOXES', '⭐ STAR POWER'];
  ctx.font = '800 16px "Segoe UI", system-ui, sans-serif';
  let totalW = 0;
  const widths = chips.map((c) => ctx.measureText(c).width + 34);
  totalW = widths.reduce((a, b) => a + b, 0) + (chips.length - 1) * 12;
  let cx = W / 2 - totalW / 2;
  chips.forEach((c, i) => {
    panel(cx, titleY + 142, widths[i], 38, 0.66);
    hudText(c, cx + widths[i] / 2, titleY + 162, 16, '#eaf7ff', 'center', 800);
    cx += widths[i] + 12;
  });
  // Controls card.
  panel(W / 2 - 330, H - 212, 660, 128, 0.72);
  hudText('↑ / W  accelerate      ↓ / S  brake      ← → / A D  steer', W / 2, H - 182, 20, '#ffffff', 'center', 800);
  hudText('SHIFT  drift (release for turbo)      SPACE  use item', W / 2, H - 146, 20, '#ffffff', 'center', 800);
  const pulse = 0.72 + 0.28 * Math.sin(globalT * 4.4);
  ctx.save(); ctx.globalAlpha = pulse;
  hudText('▶  PRESS ENTER OR CLICK TO RACE', W / 2, H - 104, 27, '#ffe66d', 'center', 900);
  ctx.restore();
}

function drawResults() {
  ctx.fillStyle = 'rgba(5,8,26,0.45)';
  ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 350, 108, 700, 520, 0.86);
  const sorted = [...racers].sort((a, b) => b.dist - a.dist);
  const myPos = sorted.indexOf(player) + 1;
  hudText(myPos === 1 ? '🏆  CHAMPION!' : 'FINISH — ' + ordinal(myPos).toUpperCase() + ' PLACE',
          W / 2, 162, 48, myPos === 1 ? '#ffe66d' : '#ffffff', 'center', 900);
  hudText('Lantern Circuit · ' + TOTAL_LAPS + ' laps · your best lap ' + fmtTime(bestLap),
          W / 2, 204, 19, '#8fd8ff', 'center', 700);
  sorted.forEach((r, i) => {
    const y = 258 + i * 52;
    if (r.isPlayer) {
      ctx.fillStyle = 'rgba(255,181,46,0.2)';
      roundRect(W / 2 - 318, y - 23, 636, 46, 12); ctx.fill();
      ctx.strokeStyle = 'rgba(255,210,100,0.8)'; ctx.lineWidth = 2;
      roundRect(W / 2 - 318, y - 23, 636, 46, 12); ctx.stroke();
    }
    hudText(ordinal(i + 1), W / 2 - 282, y, 26, i === 0 ? '#ffe66d' : '#d9ecff', 'left', 900);
    ctx.fillStyle = r.color;
    ctx.beginPath(); ctx.arc(W / 2 - 196, y, 13, 0, 6.29); ctx.fill();
    ctx.fillStyle = r.helmet;
    ctx.beginPath(); ctx.arc(W / 2 - 196, y - 3, 7.5, 0, 6.29); ctx.fill();
    hudText(r.name, W / 2 - 168, y, 25, '#ffffff', 'left', 900);
    let timeText;
    if (r.finishTime) timeText = fmtTime(r.finishTime);
    else {
      const gap = (FINISH_DIST - r.dist) / Math.max(2600, r.speed);
      timeText = '+' + gap.toFixed(1) + 's';
    }
    hudText(timeText, W / 2 + 282, y, 25, '#d9ecff', 'right', 800);
  });
  const pulse = 0.72 + 0.28 * Math.sin(globalT * 4.4);
  ctx.save(); ctx.globalAlpha = pulse;
  hudText('ENTER — RACE AGAIN', W / 2, 592, 25, '#ffe66d', 'center', 900);
  ctx.restore();
}

function render() {
  horizonY = H * 0.44;
  ctx.save();
  if (shake > 0.2)
    ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  drawSky();
  const drawn = renderRoad();
  renderEntities(drawn);
  // Player kart.
  const bounce = Math.sin(globalT * (6 + player.speed / 420)) * clamp(player.speed / MAX_SPEED, 0, 1) * 3.2;
  const tilt = player.steerVis * 0.13 + (player.drifting ? player.driftDir * 0.24 : 0);
  if (state !== 'title' || shotMode === 'title')
    drawKart(W / 2, H - 52 + bounce, 318, player, { tilt, flame: player.boostT > 0 });
  else
    drawKart(W / 2, H - 52 + bounce, 318, player, { tilt, flame: player.boostT > 0 });
  // Boost speed streaks.
  if (player.boostT > 0) {
    ctx.strokeStyle = 'rgba(190,240,255,0.5)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    for (let i = 0; i < 14; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r0 = 330 + Math.random() * 190;
      const x0 = W / 2 + Math.cos(ang) * r0, y0 = H / 2 + Math.sin(ang) * r0 * 0.62;
      ctx.beginPath(); ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + Math.cos(ang) * 74, y0 + Math.sin(ang) * 46); ctx.stroke();
    }
  }
  // Particles.
  for (const p of particles) {
    ctx.save();
    ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 6.29); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
  // Vignette.
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(2,4,16,0.42)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);

  if (state === 'title') drawTitle();
  else if (state === 'finished') { drawHUD(); drawResults(); }
  else { drawHUD(); drawCenterMessage(); }
  if (paused) {
    ctx.fillStyle = 'rgba(5,8,26,0.5)'; ctx.fillRect(0, 0, W, H);
    hudText('PAUSED', W / 2, H / 2 - 20, 64, '#ffffff', 'center', 900);
    hudText('P to resume · R to restart', W / 2, H / 2 + 34, 22, '#bfe9ff', 'center', 700);
  }
}

/* ---------------- shot setups (for screenshots / playtests) ---------------- */
function setupShot(mode) {
  if (mode === 'title') {
    resetGrid();
    state = 'title';
    player.dist = -7600; player.x = 0.05;
  } else if (mode === 'race' || mode === 'drift') {
    resetGrid();
    state = 'race'; raceTime = 74.2; lapCounted = 1; lapStart = 38.5; bestLap = 36.8;
    const base = track.trackLen + track.trackLen * 0.40;
    player.dist = base; player.x = mode === 'drift' ? 0.34 : -0.12;
    player.speed = MAX_SPEED * 0.94;
    player.item = 'mushroom';
    const aiAt = [5200, 2600, -2400, -5600, -9200];
    racers.forEach((r, i) => {
      if (i === 0) return;
      r.dist = base + aiAt[i - 1];
      r.x = [-0.42, 0.36, -0.3, 0.44, -0.15][i - 1];
      r.speed = MAX_SPEED * r.skill;
    });
    shells.push({ dist: base + 6800, x: 0.1, speed: MAX_SPEED * 1.5, owner: 0, life: 5 });
    bananas.push({ dist: base + 12500, x: -0.35, owner: 2, age: 3 });
    if (mode === 'drift') {
      player.drifting = true; player.driftDir = 1; player.driftCharge = 1.15;
      player.boostT = 0;
      for (let i = 0; i < 46; i++)
        spawnParticle(W / 2 - 80 + (Math.random() - 0.5) * 190, H - 96 - Math.random() * 36,
                      -90 - Math.random() * 130, -20 - Math.random() * 80,
                      0.5 + Math.random() * 0.4, 5 + Math.random() * 10,
                      i % 3 ? '#57c8ff' : 'rgba(225,238,255,0.65)', -40);
    } else {
      player.boostT = 0.9;
    }
    updatePositions();
  } else if (mode === 'finish') {
    resetGrid();
    state = 'finished'; raceTime = 112.4; bestLap = 36.8; lastLap = 37.5;
    player.dist = FINISH_DIST + 3000; player.finishTime = 112.4; player.speed = 5200;
    const gaps = [0, 0, 9800, 16500, 24800, 33500];
    racers.forEach((r, i) => {
      if (i === 0) return;
      if (i === 1) { r.dist = FINISH_DIST + 5200; r.finishTime = 110.9; }
      else r.dist = FINISH_DIST - gaps[i];
      r.speed = MAX_SPEED * r.skill;
      r.x = [-0.4, 0.35, -0.25, 0.42][i - 1];
    });
    for (let i = 0; i < 90; i++)
      spawnParticle(Math.random() * W, Math.random() * H * 0.55,
                    (Math.random() - 0.5) * 70, 60 + Math.random() * 130,
                    2.4, 4 + Math.random() * 6,
                    ['#ffb52e', '#35c4ff', '#ff4d6d', '#3ddc97', '#a06bff'][i % 5], 110);
    updatePositions();
  }
}
if (shotMode) setupShot(shotMode);

/* ---------------- main loop ---------------- */
let lastTs = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  if (!lastTs) lastTs = ts;
  let dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;
  if (shotMode && state !== 'title') dt = Math.min(dt, 0.016);
  if (!shotMode) update(dt);
  else { globalT += dt; for (const p of particles) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += p.grav * dt; } }
  render();
}
requestAnimationFrame(frame);

/* Debug / headless-playtest hooks (not used in normal play). */
window.__kart = {
  get state() { return state; },
  get player() { return { dist: player.dist, speed: player.speed, x: player.x, pos: playerPos, item: player.item }; },
  get raceTime() { return raceTime; },
  get bestLap() { return bestLap; },
  get racers() { return racers.map((r) => ({ name: r.name, dist: r.dist, speed: r.speed, x: r.x })); },
  trackLen: track.trackLen,
  segments: track.segments.length,
  start() { startCountdown(); },
  simulate(seconds) {
    // Autopilot the player at full throttle for balance checks.
    const saved = { ...keys };
    if (state === 'title' || state === 'finished') startCountdown();
    let t = 0;
    while (t < seconds && state !== 'finished') {
      if (state === 'countdown') { stateT = 3.6; }
      const ahead = segmentAt(track, player.dist + PLAYER_Z + 5200);
      const target = clamp(-ahead.curve * 0.13, -0.62, 0.62);
      keys.left = player.x > target + 0.04;
      keys.right = player.x < target - 0.04;
      keys.up = true; keys.down = false;
      keys.drift = Math.abs(ahead.curve) > 3.1 && player.speed > MAX_SPEED * 0.5;
      update(1 / 60);
      t += 1 / 60;
    }
    Object.assign(keys, saved);
    return { state, raceTime, pos: playerPos, dist: player.dist,
             finishDist: FINISH_DIST, bestLap,
             order: [...racers].sort((a, b) => b.dist - a.dist).map((r) => r.name) };
  },
};
