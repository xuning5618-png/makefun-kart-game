'use strict';
/* Aurora Kart — all sound synthesized with WebAudio, zero assets.
   Layers: engine (saw + sub through a lowpass, pitch follows speed),
   drift tyre noise, a driving bass/hat/arp music loop, and one-shot SFX. */
const KartAudio = (() => {
  let ctx = null, master = null, engineOsc = null, engineSub = null,
      engineGain = null, engineFilter = null, driftGain = null,
      muted = false, musicTimer = 0, musicStep = 0, musicOn = false;

  function ensure() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.9;
    master.connect(ctx.destination);
    // Engine voice, always running, gain follows throttle/speed.
    engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass'; engineFilter.frequency.value = 500; engineFilter.Q.value = 2;
    engineGain = ctx.createGain(); engineGain.gain.value = 0;
    engineOsc = ctx.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 70;
    engineSub = ctx.createOscillator(); engineSub.type = 'square'; engineSub.frequency.value = 35;
    const subGain = ctx.createGain(); subGain.gain.value = 0.55;
    engineOsc.connect(engineFilter); engineSub.connect(subGain); subGain.connect(engineFilter);
    engineFilter.connect(engineGain); engineGain.connect(master);
    engineOsc.start(); engineSub.start();
    // Drift noise loop.
    const len = ctx.sampleRate;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.8;
    driftGain = ctx.createGain(); driftGain.gain.value = 0;
    noise.connect(bp); bp.connect(driftGain); driftGain.connect(master);
    noise.start();
    return true;
  }

  function tone(freq, dur, type, vol, slideTo, delay) {
    if (!ctx) return;
    const t0 = ctx.currentTime + (delay || 0);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
    g.gain.setValueAtTime(vol || 0.2, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(master); o.start(t0); o.stop(t0 + dur + 0.02);
  }

  function noiseBurst(dur, vol, freq, delay) {
    if (!ctx) return;
    const t0 = ctx.currentTime + (delay || 0);
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 900; f.Q.value = 0.7;
    const g = ctx.createGain(); g.gain.value = vol || 0.25;
    src.connect(f); f.connect(g); g.connect(master); src.start(t0);
  }

  const BASS = [110, 0, 110, 0, 130.8, 0, 110, 0, 98, 0, 98, 0, 146.8, 0, 164.8, 0];
  const ARP = [440, 523.3, 659.3, 880, 659.3, 523.3, 587.3, 739.99,
               440, 523.3, 659.3, 880, 1046.5, 880, 659.3, 523.3];

  function musicTick(dt) {
    if (!ctx || !musicOn) return;
    musicTimer -= dt;
    if (musicTimer > 0) return;
    musicTimer = 0.205;
    const s = musicStep % 16;
    if (BASS[s]) tone(BASS[s], 0.19, 'triangle', 0.30);
    if (s % 4 === 2) noiseBurst(0.05, 0.10, 7000);          // hat
    if (s % 8 === 0) tone(55, 0.22, 'sine', 0.5, 38);       // kick
    if (musicStep % 2 === 0) tone(ARP[s], 0.16, 'square', 0.045);
    musicStep++;
  }

  return {
    unlock() { ensure(); },
    setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : 0.9; },
    get muted() { return muted; },
    setMusic(on) { musicOn = on; },
    update(dt, speedPct, throttle, drifting) {
      if (!ctx) return;
      const rpm = 62 + speedPct * 235 + (throttle ? 14 : 0);
      engineOsc.frequency.setTargetAtTime(rpm, ctx.currentTime, 0.05);
      engineSub.frequency.setTargetAtTime(rpm / 2, ctx.currentTime, 0.05);
      engineFilter.frequency.setTargetAtTime(420 + speedPct * 1900, ctx.currentTime, 0.08);
      engineGain.gain.setTargetAtTime(0.028 + speedPct * 0.075 + (throttle ? 0.02 : 0), ctx.currentTime, 0.09);
      driftGain.gain.setTargetAtTime(drifting ? 0.11 : 0, ctx.currentTime, 0.06);
      musicTick(dt);
    },
    engineOff() { if (ctx) { engineGain.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
                             driftGain.gain.setTargetAtTime(0, ctx.currentTime, 0.05); } },
    countBeep(final) { tone(final ? 880 : 440, final ? 0.55 : 0.18, 'square', 0.16); },
    itemBox() { tone(1318, 0.12, 'sine', 0.2); tone(1760, 0.2, 'sine', 0.18, null, 0.07); },
    rouletteTick() { tone(990 + Math.random() * 440, 0.05, 'square', 0.05); },
    itemReady() { [784, 988, 1319].forEach((f, i) => tone(f, 0.16, 'triangle', 0.2, null, i * 0.07)); },
    mushroom() { tone(392, 0.35, 'sawtooth', 0.14, 1175); noiseBurst(0.4, 0.16, 1600); },
    shellFire() { tone(1568, 0.28, 'square', 0.10, 523); },
    bananaDrop() { tone(660, 0.16, 'sine', 0.16, 330); },
    star() { [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, 0.22, 'square', 0.09, null, i * 0.08)); },
    hit() { noiseBurst(0.3, 0.4, 500); tone(180, 0.35, 'sawtooth', 0.22, 60); },
    spin() { tone(880, 0.7, 'triangle', 0.16, 220); },
    bump() { noiseBurst(0.12, 0.25, 350); tone(120, 0.15, 'sine', 0.25, 70); },
    boostPad() { tone(523, 0.3, 'sawtooth', 0.13, 1568); noiseBurst(0.3, 0.14, 2200); },
    driftBoost(tier) { tone(tier ? 659 : 523, 0.32, 'sawtooth', 0.14, tier ? 1760 : 1319); noiseBurst(0.35, 0.15, 1800); },
    lap(final) { (final ? [659, 880, 1109, 1319] : [659, 880, 1109]).forEach((f, i) =>
                   tone(f, 0.28, 'triangle', 0.22, null, i * 0.11)); },
    finish() { [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) =>
                 tone(f, 0.42, 'triangle', 0.24, null, i * 0.16)); },
    overtake() { tone(1047, 0.14, 'triangle', 0.14); tone(1319, 0.2, 'triangle', 0.14, null, 0.09); },
  };
})();
