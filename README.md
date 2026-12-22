# Aurora Kart: Lantern Circuit

[![make.fun · best-kart-racer-game-20261222-1600](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/xuning5618-png/makefun-kart-game/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/xuning5618-png/makefun-kart-game/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)

A pseudo-3D kart racer under the aurora: three laps against five AI rivals on
a lantern-lit circuit of hairpins, S-bends and boost pads. Drift through the
bends to charge a mini-turbo, smash item boxes for mushrooms, shells, bananas
and stars (the odds favour whoever is losing), and fight for the chequered
flag. Plain Canvas 2D, zero libraries, zero network, zero external assets —
every sound is synthesized with WebAudio.

## Play

Open `game/index.html` in a desktop browser, or serve it:

```
node serve.ts          # http://127.0.0.1:8138/
node main.ts           # build the make.fun dossier into ./out
```

## Controls

- **↑ / W** accelerate · **↓ / S** brake · **← → / A D** steer
- **SHIFT / X** drift — hold through a bend, release for a mini-turbo
  (blue sparks) or super mini-turbo (pink sparks)
- **SPACE / E** use item · **P** pause · **M** mute · **R** restart
- Touch buttons appear on coarse-pointer devices.

## Features

- Segment-based pseudo-3D road with hills, centrifugal drift, off-road
  slowdown, fog, parallax aurora/mountains, and a start gantry with lanterns.
- Full race structure: countdown, live position + rival gaps, lap timing and
  best lap, final-lap call, results table, minimap with all six racers.
- Five AI rivals with distinct pace, racing lines, banana avoidance,
  item use and capped rubber-banding.
- Position-weighted items: leaders draw bananas, the back of the field draws
  stars and mushrooms. Shells, banana slips, star rams and spin-outs included.
- Layered synth audio: speed-tracking engine, drift tyre noise, a driving
  bass/hat/arp loop, and one-shot SFX for every event.
- Attract mode behind the title screen and a first-lap tutorial prompt chain.

MIT licensed. Original code, art and sound — built for the make.fun
kart racer game bounty.
