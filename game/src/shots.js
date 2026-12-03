// The screenshot scenes behind ?shot=title|start|action|finish. Each one
// plays the real rules forward from a fresh world for a fixed number of
// steps, steered by a simple autopilot (follow the centreline, brake for
// corners, nitro on straights, dodge the car ahead and the oil), so the
// frame is what a real race looks like and the same seed always gives the
// same frame.
import { CAR, STEP, TRACK } from './config.js';
import { dodgeBarriers } from './world.js';
import { curveAhead, pointAt } from './track.js';
import { SCREEN_OVER, SCREEN_PLAY, SCREEN_TITLE } from './render.js';

const START_SECONDS = 10;
const ACTION_SECONDS = 34;
const FINISH_LIMIT_SECONDS = 300;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Autopilot for the player's car: same racing line the AI uses, plus oil dodging. Exported for headless tests. */
export function autopilot(state) {
  const track = state.track;
  const car = state.cars[0];
  const lookAhead = 90 + Math.min(1, car.speed / CAR.topSpeed) * 90;
  const curve = curveAhead(track, car.s, lookAhead * 2.2);
  const targetSpeed = CAR.topSpeed * clamp(1.55 - curve * 260, 0.5, 1.05);
  let lateral = 0;
  // The player's own lateral, for dodging: defined once, used below.
  const myLat = (() => {
    const q = track.pts[car.index];
    const mx = Math.cos(q.angle + Math.PI / 2);
    const my = Math.sin(q.angle + Math.PI / 2);
    return (car.x - q.x) * mx + (car.y - q.y) * my;
  })();
  // Dodge the car directly ahead.
  for (const other of state.cars) {
    if (other.isPlayer) continue;
    const gap = other.progress - car.progress;
    if (gap > 0 && gap < 170) {
      const p = track.pts[other.index];
      const nx = Math.cos(p.angle + Math.PI / 2);
      const ny = Math.sin(p.angle + Math.PI / 2);
      const otherLat = (other.x - p.x) * nx + (other.y - p.y) * ny;
      if (Math.abs(otherLat - myLat) < 46) lateral = otherLat > myLat ? -46 : 46;
    }
  }
  // Dodge oil slicks near the target point.
  const target = pointAt(track, car.s + lookAhead);
  for (const oil of state.oils) {
    const dx = oil.x - target.x;
    const dy = oil.y - target.y;
    if (dx * dx + dy * dy < 130 * 130) {
      const nx = Math.cos(target.angle + Math.PI / 2);
      const ny = Math.sin(target.angle + Math.PI / 2);
      const oilLat = (oil.x - target.x) * nx + (oil.y - target.y) * ny;
      lateral = oilLat > 0 ? -44 : 44;
    }
  }
  // Dodge barriers (cones, chicane walls) as merged intervals, so dodging
  // one cone of a cluster never steers the car into the next cone.
  lateral = dodgeBarriers(lateral, myLat, car.s, state.barriers, track.length);
  lateral = clamp(lateral, -TRACK.halfWidth + 26, TRACK.halfWidth - 26);
  const nx = Math.cos(target.angle + Math.PI / 2);
  const ny = Math.sin(target.angle + Math.PI / 2);
  const tx = target.x + nx * lateral;
  const ty = target.y + ny * lateral;
  const want = Math.atan2(ty - car.y, tx - car.x);
  const steer = clamp(angleDiff(want, car.angle) * 2.4, -1, 1);
  let throttle = 1;
  let brake = 0;
  if (car.speed > targetSpeed * 1.06) { throttle = 0; brake = 0.7; }
  // Lift off when closing fast on the car ahead, instead of ramming the
  // pack at the launch — the same rule the AI uses. (M-1: gap 90 → 70,
  // closing 60 → 80 — the old threshold braked the launch into a crawl.)
  for (const other of state.cars) {
    if (other.isPlayer) continue;
    const gap = other.progress - car.progress;
    if (gap > 0 && gap < 70 && car.speed - other.speed > 80) { throttle = 0.3; brake = 0.4; break; }
  }
  const nitro = curve < 0.0012 && car.nitro > 30;
  return { throttle, brake, steer, nitro };
}

/**
 * Set `world` to the named scene and return the screen to draw over it and
 * the best score to show. Any unknown name is the title scene.
 */
export function stageShot(name, world) {
  world.reset();
  if (name !== 'start' && name !== 'action' && name !== 'finish') {
    return { screen: SCREEN_TITLE, best: { bestFinish: 0, bestLap: 0, bestScore: 0 } };
  }
  const seconds = name === 'start' ? START_SECONDS : name === 'action' ? ACTION_SECONDS : FINISH_LIMIT_SECONDS;
  const state = world.state;
  for (let index = 0; index < seconds / STEP; index += 1) {
    world.step(STEP, autopilot(state));
    if (state.phase === 'done') break;
    if (name !== 'finish' && state.phase === 'race' && state.raceTime >= seconds) break;
  }
  if (name === 'finish' && state.phase !== 'done') {
    // The autopilot should finish 3 laps well inside the limit; if it did
    // not, the results panel still shows the standings by progress.
    state.phase = 'done';
  }
  return { screen: state.phase === 'done' ? SCREEN_OVER : SCREEN_PLAY, best: { bestFinish: 0, bestLap: 0, bestScore: 0 } };
}
