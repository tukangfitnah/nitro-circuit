// Procedural WebAudio sound: no audio files, everything is synthesized.
// One AudioContext, unlocked on the first user gesture; SFX are short
// oscillator/noise bursts, the engine is a sawtooth whose pitch follows
// speed, and the music is a quiet pentatonic loop that adapts to the race.
// Pitch variation uses the game's seeded RNG stream (presentation only,
// never simulation state). Mute is a gain, not a rebuild.
import { createRandom } from './random.js';

export function createAudio(seed) {
  const rng = createRandom(seed ^ 0x5eed);
  let ctx = null;
  let master = null;
  let sfxBus = null;
  let musicBus = null;
  let engineOsc = null;
  let engineGain = null;
  let muted = false;
  let musicTimer = null;
  let musicStep = 0;

  // Pentatonic loop, one note per beat; the root lifts when the player leads.
  const SCALE = [0, 3, 5, 7, 10, 12, 15];
  const MELODY = [0, 2, 4, 3, 5, 4, 2, 1, 0, 2, 5, 6, 5, 3, 2, 0];

  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended') void ctx.resume();
      return true;
    }
    try {
      const AC = window.AudioContext ?? window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -8;
      limiter.ratio.value = 12;
      master.connect(limiter);
      limiter.connect(ctx.destination);
      sfxBus = ctx.createGain();
      sfxBus.gain.value = 0.8;
      sfxBus.connect(master);
      musicBus = ctx.createGain();
      musicBus.gain.value = 0.22;
      musicBus.connect(master);
      // Engine hum: sawtooth + lowpass, pitch driven by speed each frame.
      engineOsc = ctx.createOscillator();
      engineOsc.type = 'sawtooth';
      engineOsc.frequency.value = 55;
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 420;
      engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      engineOsc.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(sfxBus);
      engineOsc.start();
      return true;
    } catch {
      return false;
    }
  }

  function tone(freq, dur, type, vol, when = 0) {
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(sfxBus);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  function noiseBurst(dur, vol, filterFreq) {
    if (!ctx) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = (rng() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(filter);
    filter.connect(g);
    g.connect(sfxBus);
    src.start();
  }

  function startMusic() {
    if (!ctx || musicTimer !== null) return;
    musicTimer = window.setInterval(() => {
      if (muted || !ctx) return;
      const degree = MELODY[musicStep % MELODY.length];
      musicStep += 1;
      const midi = 57 + SCALE[degree % SCALE.length] + 12 * Math.floor(degree / SCALE.length);
      const freq = 440 * Math.pow(2, (midi - 69) / 12);
      const t0 = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.5, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.42);
      osc.connect(g);
      g.connect(musicBus);
      osc.start(t0);
      osc.stop(t0 + 0.45);
    }, 240);
  }

  return {
    /** Call on the first gesture; safe to call repeatedly. */
    unlock() {
      if (ensure()) startMusic();
    },
    setMuted(value) {
      muted = value;
      if (master) master.gain.value = value ? 0 : 0.5;
    },
    isMuted() {
      return muted;
    },
    /** Engine pitch follows speed 0..1 (call every frame while racing). */
    engine(speed01, boosting) {
      if (!ctx || !engineOsc) return;
      const target = 55 + speed01 * 165 + (boosting ? 40 : 0);
      engineOsc.frequency.setTargetAtTime(target, ctx.currentTime, 0.06);
      engineGain.gain.setTargetAtTime(muted ? 0 : 0.05 + speed01 * 0.05, ctx.currentTime, 0.1);
    },
    engineOff() {
      if (engineGain) engineGain.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
    },
    countdown(final) {
      if (!ctx) return;
      tone(final ? 880 : 440, 0.16, 'square', 0.25);
    },
    go() {
      if (!ctx) return;
      tone(660, 0.1, 'square', 0.25);
      tone(990, 0.3, 'square', 0.25, 0.09);
    },
    bump() {
      noiseBurst(0.12, 0.5, 300);
      tone(90, 0.12, 'sine', 0.5);
    },
    pickup() {
      tone(740, 0.09, 'sine', 0.3);
      tone(1108, 0.14, 'sine', 0.3, 0.07);
    },
    upgrade() {
      tone(523, 0.1, 'triangle', 0.35);
      tone(659, 0.1, 'triangle', 0.35, 0.08);
      tone(784, 0.18, 'triangle', 0.35, 0.16);
    },
    oil() {
      noiseBurst(0.3, 0.35, 900);
    },
    lap() {
      tone(784, 0.12, 'triangle', 0.35);
      tone(1046, 0.2, 'triangle', 0.35, 0.1);
    },
    overtake() {
      tone(988, 0.08, 'sine', 0.28);
    },
    finish() {
      const notes = [523, 659, 784, 1046, 784, 1046];
      notes.forEach((f, i) => tone(f, 0.22, 'triangle', 0.35, i * 0.11));
    },
    click() {
      tone(600, 0.05, 'sine', 0.2);
    },
  };
}
