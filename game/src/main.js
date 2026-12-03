// Boot and the one loop: input is read every frame, the world advances in
// fixed 1/60 s steps (several in a slow frame, none in a fast one), and the
// renderer paints what is there. The game moves between four screens:
// title, race, paused and results.
//
// ?seed=N fixes the track and the rivals. ?shot=title|start|action|finish
// (with &seed=N) stages that scene instead of running the loop, paints it
// twice and sets window.__shotReady for a screenshot. A staged shot never
// leaves the world frozen for a real game: without ?shot= the world is
// created fresh and unfrozen.
import { SAVE_KEY, STEP } from './config.js';
import { createWorld, EVENT_FINISH, EVENT_HIT, EVENT_LAP, EVENT_OIL, EVENT_OVERTAKE, EVENT_PICKUP } from './world.js';
import { ACTION_CONFIRM, ACTION_MUTE, ACTION_NEW_TRACK, ACTION_PAUSE, ACTION_RESTART, createInput } from './input.js';
import { createAudio } from './audio.js';
import { createRenderer, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE } from './render.js';
import { stageShot } from './shots.js';

/** The longest frame the loop catches up on; a longer stall (a hidden tab) is dropped, not replayed. */
const MAX_FRAME = 0.25;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : 1;

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const world = createWorld(seed);
const renderer = createRenderer(canvas);
const audio = createAudio(seed);

function readBest() {
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return { bestFinish: 0, bestLap: 0, bestScore: 0, races: 0 };
    const data = JSON.parse(raw);
    if (data.version !== 1) return { bestFinish: 0, bestLap: 0, bestScore: 0, races: 0 };
    return {
      bestFinish: Number.isFinite(data.bestFinish) ? data.bestFinish : 0,
      bestLap: Number.isFinite(data.bestLap) ? data.bestLap : 0,
      bestScore: Number.isFinite(data.bestScore) ? data.bestScore : 0,
      races: Number.isFinite(data.races) ? data.races : 0,
    };
  } catch {
    return { bestFinish: 0, bestLap: 0, bestScore: 0, races: 0 };
  }
}

function saveBest(best) {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify({ version: 1, ...best }));
  } catch {
    // Storage can be off (private windows): records then last this visit only.
  }
}

function runShot(name) {
  const scene = stageShot(name, world);
  let painted = 0;
  function paint() {
    renderer.draw(world.state, scene.screen, scene.best);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const input = createInput(canvas);
  let screen = SCREEN_TITLE;
  let best = readBest();
  let accumulator = 0;
  let last = performance.now();
  let lastCountdownBeep = -1;
  let muted = false;

  // Screen readers (and anyone watching the page's text) hear screen changes.
  function announce(message) {
    status.textContent = message;
  }

  function startRace() {
    world.reset();
    accumulator = 0;
    screen = SCREEN_PLAY;
    lastCountdownBeep = -1;
    announce('Balapan dimulai. 3 lap, finis 3 besar.');
  }

  function toTitle() {
    world.reset();
    screen = SCREEN_TITLE;
    announce('Nitro Circuit. Tekan Enter atau klik Mulai Balap.');
  }

  function finishRace() {
    screen = SCREEN_OVER;
    const player = world.state.cars[0];
    const next = { ...best };
    next.races = best.races + 1;
    if (player.position > 0 && (next.bestFinish === 0 || player.position < next.bestFinish)) next.bestFinish = player.position;
    if (player.bestLap > 0 && (next.bestLap === 0 || player.bestLap < next.bestLap)) next.bestLap = player.bestLap;
    if (world.state.score > next.bestScore) next.bestScore = world.state.score;
    best = next;
    saveBest(best);
    audio.engineOff();
    audio.finish();
    announce(`Finis posisi ${player.position} dari 6. Skor ${world.state.score}.`);
  }

  /** Convert a click in CSS pixels to 1280x720 view coordinates. */
  function toView(click) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = VIEW_WIDTH / rect.width;
    const scaleY = VIEW_HEIGHT / rect.height;
    return { x: click.x * scaleX, y: click.y * scaleY };
  }

  function handleClick(click) {
    if (!click) return;
    audio.unlock();
    const p = toView(click);
    const buttons = renderer.buttonRects(screen);
    for (const b of buttons) {
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
        audio.click();
        if (b.id === 'start' || b.id === 'again') startRace();
        else if (b.id === 'title') toTitle();
        else if (b.id === 'newtrack') newTrack();
        return;
      }
    }
    if (screen === SCREEN_TITLE) startRace();
  }

  function newTrack() {
    // A fresh procedural circuit: advance the seed and rebuild the world.
    const nextSeed = world.state.seed + 1;
    const fresh = createWorld(nextSeed);
    world.state = fresh.state;
    world.reset = fresh.reset;
    world.step = fresh.step;
    world.reset();
    announce(`Trek baru #${nextSeed}. Tekan Enter untuk balapan.`);
  }

  function handleActions() {
    const actions = input.takeActions();
    if (actions & ACTION_MUTE) {
      muted = !muted;
      audio.setMuted(muted);
      announce(muted ? 'Suara mati.' : 'Suara hidup.');
    }
    if (screen === SCREEN_TITLE) {
      if (actions & ACTION_CONFIRM) { audio.unlock(); startRace(); }
      else if (actions & ACTION_NEW_TRACK) newTrack();
    } else if (screen === SCREEN_PLAY) {
      if (actions & ACTION_PAUSE) {
        screen = SCREEN_PAUSED;
        audio.engineOff();
        announce('Jeda.');
      } else if (actions & ACTION_RESTART) startRace();
    } else if (screen === SCREEN_PAUSED) {
      if (actions & ACTION_PAUSE || actions & ACTION_CONFIRM) {
        screen = SCREEN_PLAY;
        announce('Lanjut balapan.');
      } else if (actions & ACTION_RESTART) startRace();
    } else if (screen === SCREEN_OVER) {
      if (actions & ACTION_CONFIRM) startRace();
      else if (actions & ACTION_RESTART) toTitle();
    }
    handleClick(input.takeClick());
  }

  function handleEvents(events) {
    if (events & EVENT_HIT) {
      audio.bump();
      renderer.addShake(0.45);
    }
    if (events & EVENT_OIL) {
      audio.oil();
      renderer.addShake(0.25);
    }
    if (events & EVENT_PICKUP) audio.pickup();
    if (events & EVENT_LAP) audio.lap();
    if (events & EVENT_OVERTAKE) audio.overtake();
    if (events & EVENT_FINISH) finishRace();
  }

  function step() {
    const state = world.state;
    if (screen === SCREEN_TITLE) return;
    if (screen !== SCREEN_PLAY) return;
    if (state.phase === 'countdown') {
      const n = Math.ceil(state.countdown);
      if (n !== lastCountdownBeep && n >= 1 && n <= 3) {
        lastCountdownBeep = n;
        audio.countdown(false);
      }
    }
    const events = world.step(STEP, input.drive());
    if (state.phase === 'race' && state.countdown === 0 && lastCountdownBeep !== 0) {
      lastCountdownBeep = 0;
      audio.go();
    }
    handleEvents(events);
    const player = state.cars[0];
    audio.engine(Math.min(1, Math.abs(player.speed) / 520), player.nitroHeld);
    renderer.decayShake(STEP);
  }

  function frame(now) {
    requestAnimationFrame(frame);
    accumulator += Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    handleActions();
    if (screen === SCREEN_PLAY) {
      while (accumulator >= STEP && screen === SCREEN_PLAY) {
        step();
        accumulator -= STEP;
      }
    } else {
      accumulator = 0;
    }
    renderer.draw(world.state, screen, best);
  }

  // Leaving the tab pauses a running game rather than letting rivals race on.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      audio.engineOff();
      announce('Jeda.');
    }
  });

  announce('Nitro Circuit. Tekan Enter atau klik Mulai Balap.');
  requestAnimationFrame(frame);
}

// View size for click conversion (matches config VIEW).
const VIEW_WIDTH = 1280;
const VIEW_HEIGHT = 720;

if (shot) runShot(shot);
else runGame();
