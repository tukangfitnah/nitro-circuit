// Nitro Circuit — the rules and state, with no drawing and no browser in it:
// the seeded circuit, 6 cars, lap/position tracking, nitro + fuel economy,
// pickups, oil, barriers, particles. step() advances one fixed step and
// returns what happened as bit flags, so the caller can react without the
// world knowing about screens or sound. Nothing here allocates after
// createWorld returns (pools are preallocated).
import { BREEDS, CAR, PARTICLES, PLAYER, RACE, SPAWNS, STEP, TRACK } from './config.js';
import { streamFor } from './random.js';
import { buildTrack, curveAhead, indexAt, nearest, pointAt, validateTrack } from './track.js';

export const EVENT_LAP = 1;
export const EVENT_FINISH = 2;
export const EVENT_OVERTAKE = 4;
export const EVENT_PICKUP = 8;
export const EVENT_HIT = 16;
export const EVENT_OIL = 32;
export const EVENT_NITRO = 64;

const TAU = Math.PI * 2;

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Steer around barriers ahead: zones of barriers within 150 px are merged
 * into blocked lateral intervals (a cone cluster is one interval, a chicane
 * gate is two intervals with a gap in the middle), and the target lateral
 * is moved to the nearest clear side. One pass per interval — dodging cone
 * by cone oscillates, because the dodge for one cone can steer back into
 * the next cone of the same cluster.
 */
export function dodgeBarriers(lateral, carLat, carS, barriers, trackLength) {
  const zones = [];
  for (const bar of barriers) {
    let ds = bar.s - carS;
    if (ds < -trackLength / 2) ds += trackLength;
    if (ds < 0 || ds > 200) continue;
    zones.push([bar.lateral - 40, bar.lateral + 40]);
  }
  if (zones.length === 0) return lateral;
  zones.sort((a, b) => a[0] - b[0]);
  const intervals = [];
  for (const z of zones) {
    const last = intervals[intervals.length - 1];
    if (last && z[0] <= last[1]) last[1] = Math.max(last[1], z[1]);
    else intervals.push([z[0], z[1]]);
  }
  const maxLat = TRACK.halfWidth - 26;
  for (const [lo, hi] of intervals) {
    const center = (lo + hi) / 2;
    const targetIn = lateral >= lo && lateral <= hi;
    // B-1 fix: the car itself may already be INSIDE the blocked interval
    // (slid there on oil, came out of the chicane, dodged another car)
    // while its target is outside it. The old code only dodged when the
    // target was inside or the path from outside crossed the edge, so it
    // returned the target unchanged and the car drove straight into the
    // first cone of the cluster — then collideBarriers() pinned it at
    // ~3 km/h and stuck-recovery backed it into the same geometry
    // forever. A car inside an interval is dodged to the nearest clear
    // side whatever its target is.
    const carIn = carLat >= lo && carLat <= hi;
    const pathCrosses = (carLat < lo && lateral > lo) || (carLat > hi && lateral < hi);
    if (!targetIn && !carIn && !pathCrosses) continue;
    // Dodge to the near side of the interval. Clamp to the track first: a
    // dodge 1 px past the edge (e.g. 43 vs max 42) is still clear of the
    // interval and must NOT flip the car to the opposite side.
    let dodge = clamp(carLat <= center ? lo - 6 : hi + 6, -maxLat, maxLat);
    if (dodge >= lo && dodge <= hi) {
      dodge = clamp(carLat <= center ? hi + 6 : lo - 6, -maxLat, maxLat);
    }
    lateral = dodge;
  }
  return lateral;
}

export function createWorld(seed) {
  const rngTrack = streamFor(seed, 'track');
  const rngSpawns = streamFor(seed, 'spawns');
  const rngAi = streamFor(seed, 'ai');
  const rngFx = streamFor(seed, 'fx');
  const track = buildTrack(rngTrack);
  const validation = validateTrack(track);

  const cars = [];
  for (let i = 0; i < RACE.cars; i += 1) {
    const breed = i === 0 ? null : BREEDS[i - 1];
    cars.push({
      isPlayer: i === 0,
      breed,
      name: i === 0 ? PLAYER.name : breed.name,
      color: i === 0 ? PLAYER.color : breed.color,
      x: 0, y: 0, angle: 0, vx: 0, vy: 0,
      speed: 0, // forward speed along heading
      index: 0, s: 0, totalS: 0, progress: 0, lap: 1,
      position: i + 1,
      fuel: 100, nitro: 75, nitroLevel: 1,
      nitroHeld: false, nitroTimer: 0,
      oilTimer: 0, offTrack: false,
      bumpCooldown: 0, hitThisLap: false,
      lapStart: 0, lapTimes: [], bestLap: 0,
      finished: false, finishTime: 0,
      targetLateral: 0, aiSteer: 0,
      gridSlot: 0, playerAhead: false,
      stuckTimer: 0, reverseTimer: 0,
    });
  }

  // Pickups, oil slicks, barriers: placed on the track by seeded stream.
  const pickups = [];
  function placeOnTrack(frac, lateral) {
    const s = frac * track.length;
    const p = pointAt(track, s);
    const nx = Math.cos(p.angle + Math.PI / 2);
    const ny = Math.sin(p.angle + Math.PI / 2);
    return { x: p.x + nx * lateral, y: p.y + ny * lateral };
  }
  for (let i = 0; i < SPAWNS.nitroCans; i += 1) {
    const at = placeOnTrack(0.08 + i * 0.15 + rngSpawns() * 0.04, (rngSpawns() * 2 - 1) * 40);
    pickups.push({ kind: 'nitro', x: at.x, y: at.y, active: true, r: 18 });
  }
  for (let i = 0; i < SPAWNS.fuelCans; i += 1) {
    const at = placeOnTrack(0.16 + i * 0.15 + rngSpawns() * 0.04, (rngSpawns() * 2 - 1) * 40);
    pickups.push({ kind: 'fuel', x: at.x, y: at.y, active: true, r: 18 });
  }
  for (let i = 0; i < SPAWNS.wrenches; i += 1) {
    const at = placeOnTrack(0.3 + i * 0.42, (rngSpawns() * 2 - 1) * 30);
    pickups.push({ kind: 'wrench', x: at.x, y: at.y, active: true, r: 18 });
  }
  const oils = [];
  for (let i = 0; i < SPAWNS.oilSlicks; i += 1) {
    const at = placeOnTrack(0.22 + i * 0.2 + rngSpawns() * 0.05, (rngSpawns() * 2 - 1) * 45);
    oils.push({ x: at.x, y: at.y, r: 26 });
  }
  // Cone clusters + the narrow chicane (two barrier walls squeezing the track).
  // Each cluster is THREE cones in a line ALONG the track (same lateral,
  // 45 px apart in s), not across it: a cross-track line of cones spans
  // most of the track width, so a car must swing ~90 px sideways in the
  // 150 px before it — it arrives late, clips a cone, and wedges. A line
  // along the track only needs a ~45 px sidestep, and the cones cannot
  // pinch a car between them. The clusters stay clear of the chicane
  // (frac 0.62): a wall gate and a cone line 80 px apart is a slalom no
  // driver can thread at speed.
  const barriers = [];
  const coneFracs = [0.1, 0.27, 0.44, 0.72, 0.88];
  for (let i = 0; i < SPAWNS.coneClusters; i += 1) {
    const frac = coneFracs[i] + rngSpawns() * 0.02;
    const side = rngSpawns() < 0.5 ? -1 : 1;
    const lat = side * (35 + rngSpawns() * 20);
    const s = frac * track.length;
    const p = pointAt(track, s);
    const nx = Math.cos(p.angle + Math.PI / 2);
    const ny = Math.sin(p.angle + Math.PI / 2);
    for (const ds of [0, 45, 90]) {
      const q = pointAt(track, s + ds);
      barriers.push({ kind: 'cone', x: q.x + nx * lat, y: q.y + ny * lat, r: 13, s: s + ds, lateral: lat });
    }
  }
  {
    const at = placeOnTrack(SPAWNS.chicaneAt, 0);
    const p = pointAt(track, SPAWNS.chicaneAt * track.length);
    const nx = Math.cos(p.angle + Math.PI / 2);
    const ny = Math.sin(p.angle + Math.PI / 2);
    // One gate, walls at ±60 (inner edges ±44): an 88 px gap a car threads
    // at speed, not a corridor to get wedged in.
    barriers.push({ kind: 'wall', x: at.x + nx * 60, y: at.y + ny * 60, r: 16, s: SPAWNS.chicaneAt * track.length, lateral: 60 });
    barriers.push({ kind: 'wall', x: at.x - nx * 60, y: at.y - ny * 60, r: 16, s: SPAWNS.chicaneAt * track.length, lateral: -60 });
  }

  // Particle pool (preallocated, no allocation in step()).
  const particles = [];
  for (let i = 0; i < PARTICLES; i += 1) {
    particles.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 3, color: '#ffffff' });
  }
  function spawnParticle(x, y, vx, vy, life, size, color) {
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      if (p.active) continue;
      p.active = true;
      p.x = x; p.y = y; p.vx = vx; p.vy = vy;
      p.life = life; p.max = life; p.size = size; p.color = color;
      return;
    }
  }
  function burst(x, y, count, speed, life, size, color) {
    for (let i = 0; i < count; i += 1) {
      const a = rngFx() * TAU;
      const v = speed * (0.4 + rngFx() * 0.6);
      spawnParticle(x, y, Math.cos(a) * v, Math.sin(a) * v, life * (0.6 + rngFx() * 0.4), size, color);
    }
  }

  const state = {
    seed, track, validation, cars, pickups, oils, barriers, particles,
    phase: 'countdown', // 'countdown' | 'race' | 'done'
    countdown: 3.2,
    raceTime: 0,
    score: 0,
    events: [], // { text, kind, t } — last 5, for the HUD log
    finishOrder: [],
    frozen: false,
  };

  function logEvent(text, kind) {
    state.events.push({ text, kind, t: state.raceTime });
    if (state.events.length > 5) state.events.shift();
  }

  function placeOnGrid(car, slot) {
    const row = Math.floor(slot / 2);
    const side = slot % 2 === 0 ? -1 : 1;
    const s = track.length - 80 - row * 130;
    const p = pointAt(track, s);
    const nx = Math.cos(p.angle + Math.PI / 2);
    const ny = Math.sin(p.angle + Math.PI / 2);
    car.x = p.x + nx * side * 38;
    car.y = p.y + ny * side * 38;
    car.angle = p.angle;
    car.vx = 0; car.vy = 0; car.speed = 0;
    car.index = indexAt(track, s);
    car.s = s;
    car.totalS = s - track.length; // grid sits just before the line: progress starts negative
    car.progress = car.totalS;
    car.gridSlot = slot;
    car.lap = 1;
    car.position = slot + 1;
    car.fuel = 100; car.nitro = 75; car.nitroLevel = 1;
    car.nitroHeld = false; car.nitroTimer = 0;
    car.oilTimer = 0; car.offTrack = false;
    car.bumpCooldown = 0; car.hitThisLap = false;
    car.playerAhead = false;
    car.overtakeAt = -99;
    car.lapStart = 0; car.lapTimes = []; car.bestLap = 0;
    car.finished = false; car.finishTime = 0;
  }

  function reset() {
    for (let i = 0; i < cars.length; i += 1) placeOnGrid(cars[i], RACE.cars - 1 - i);
    // Player starts last (slot 5), rivals ahead in breed order.
    for (const p of pickups) p.active = true;
    for (const p of particles) p.active = false;
    state.phase = 'countdown';
    state.countdown = 3.2;
    state.raceTime = 0;
    state.score = 0;
    state.events.length = 0;
    state.finishOrder.length = 0;
    state.frozen = false;
    logEvent('Lampu start menyala — 3 lap, finis 3 besar!', 'info');
  }

  function topSpeedFor(car) {
    // M-5: the player gets a small top-speed edge (1.02) — the baseline
    // autopilot is a cautious driver, and P1 has to feel attainable for a
    // human who uses nitro well. ROOK was nerfed separately (0.99 → 0.93).
    let top = CAR.topSpeed * (car.isPlayer ? 1.02 : car.breed.topMult);
    if (car.nitroHeld && car.nitro > 0) top *= 1 + RACE.nitroTopBonus[car.nitroLevel];
    if (car.fuel <= 0) top = Math.min(top, 95);
    if (car.offTrack) top *= CAR.grassTopMult;
    return top;
  }

  function aiControl(car, dt) {
    const b = car.breed;
    const lookAhead = TRACK.lookAheadMin + Math.min(1, car.speed / CAR.topSpeed) * (TRACK.lookAheadMax - TRACK.lookAheadMin);
    // Corner ahead -> target speed; the corner specialist keeps more speed.
    const curve = curveAhead(track, car.s, lookAhead * 2.2);
    const cornerFactor = clamp(1.55 - curve * 260, 0.5, 1.05) * b.cornerMult;
    // Rubber-band: stay within a competitive window of the player, bounded.
    const player = cars[0];
    const band = clamp((player.progress - car.progress) / track.length, -0.07, 0.07);
    const targetSpeed = CAR.topSpeed * b.topMult * cornerFactor * (1 + band);
    // Lateral target: breed line + avoid the car ahead + Vex bumps the player.
    let lateral = b.lineOffset;
    const ahead = nearestCarAhead(car, 170);
    if (ahead && Math.abs(ahead.lateral - carLateral(car)) < 44) {
      lateral += ahead.lateral > carLateral(car) ? -46 : 46;
    }
    if (b.id === 'vex' && Math.abs(player.progress - car.progress) < 90 && Math.abs(playerLateral() - carLateral(car)) < 60) {
      lateral = playerLateral(); // the aggressor steers into the player's line
    }
    // Dodge barriers (cones, chicane walls) as merged intervals.
    lateral = dodgeBarriers(lateral, carLateral(car), car.s, barriers, track.length);
    lateral = clamp(lateral, -TRACK.halfWidth + 26, TRACK.halfWidth - 26);
    car.targetLateral = lateral;
    const target = pointAt(track, car.s + lookAhead);
    const nx = Math.cos(target.angle + Math.PI / 2);
    const ny = Math.sin(target.angle + Math.PI / 2);
    const tx = target.x + nx * lateral;
    const ty = target.y + ny * lateral;
    const want = Math.atan2(ty - car.y, tx - car.x);
    let steer = clamp(angleDiff(want, car.angle) * 2.4, -1, 1);
    if (rngAi() < b.erratic) steer += (rngAi() * 2 - 1) * b.erratic; // the rookie wobbles
    steer = clamp(steer, -1, 1);
    let throttle = 1;
    let brake = 0;
    if (car.speed > targetSpeed * 1.06) { throttle = 0; brake = 0.7; }
    // Only lift off when actually closing fast on the car ahead; a car
    // cruising 50 px behind at the same speed keeps its pace instead of
    // accordion-braking into the pack. (M-1: gap 60 → 70, closing 60 → 80
    // — the launch pack braked itself into a crawl.)
    if (ahead && ahead.gap < 70 && car.speed - ahead.car.speed > 80) { throttle = 0.3; brake = 0.4; }
    // Nitro on long straights when behind.
    car.nitroTimer -= dt;
    let nitro = false;
    if (curve < 0.0012 && car.nitro > 35 && car.progress < player.progress + 40 && rngAi() < b.nitroUse * dt * 1.4) {
      car.nitroTimer = 1.1;
    }
    if (car.nitroTimer > 0 && car.nitro > 0) nitro = true;
    return { throttle, brake, steer, nitro };
  }

  function carLateral(car) {
    const p = track.pts[car.index];
    const nx = Math.cos(p.angle + Math.PI / 2);
    const ny = Math.sin(p.angle + Math.PI / 2);
    return (car.x - p.x) * nx + (car.y - p.y) * ny;
  }

  /**
   * The clear lateral to escape to when wedged: the side dodgeBarriers()
   * would pick for the nearest barrier ahead whose blocked interval
   * contains the car. Null when no barrier is near (a pile-up, not a
   * cone wedge) — then the reverse just backs straight out.
   */
  function escapeLateralFor(car) {
    const myLat = carLateral(car);
    let best = null;
    for (const bar of barriers) {
      let ds = bar.s - car.s;
      if (ds < -track.length / 2) ds += track.length;
      if (ds < 0 || ds > 250) continue;
      if (myLat < bar.lateral - 40 || myLat > bar.lateral + 40) continue;
      if (!best || ds < best.ds) best = { ds, lat: bar.lateral };
    }
    if (!best) return null;
    // The escape side dodgeBarriers() would pick: the nearer edge of the
    // interval, flipping to the far side when the near side is past the
    // track edge.
    const lo = best.lat - 40;
    const hi = best.lat + 40;
    const maxLat = TRACK.halfWidth - 26;
    let escape = clamp(myLat <= best.lat ? lo - 6 : hi + 6, -maxLat, maxLat);
    if (escape >= lo && escape <= hi) escape = clamp(myLat <= best.lat ? hi + 6 : lo - 6, -maxLat, maxLat);
    return escape;
  }

  /**
   * Steering while reversing out of a wedge. The heading is aimed
   * slightly PAST the track direction, toward the side opposite the
   * escape: reversing along that heading carries the car backward AND
   * toward the clear side. This replaces the old fixed ±0.9 reverse
   * steer, whose sign was backwards for the escape (a car wedged pointing
   * 44° toward the escape side drifted to lat −103, deep in the grass,
   * during one reverse — diagnosed seed 15 VEX) and which spun the car
   * ~110° so it re-wedged on the next approach. Steering authority is
   * negative while reversing, so the P-controller's sign is flipped.
   */
  function reverseSteer(car) {
    const myLat = carLateral(car);
    const esc = car.reverseEscape ?? null;
    const bias = esc === null ? 0 : -0.25 * Math.sign(esc - myLat);
    const want = track.pts[car.index].angle + bias;
    return -clamp(angleDiff(want, car.angle) * 2.0, -1, 1);
  }
  function playerLateral() {
    return carLateral(cars[0]);
  }
  function nearestCarAhead(car, maxGap) {
    let best = null;
    for (const other of cars) {
      if (other === car) continue;
      const gap = other.progress - car.progress;
      if (gap > 0 && gap < maxGap) {
        if (!best || gap < best.gap) best = { car: other, gap, lateral: carLateral(other) };
      }
    }
    return best;
  }

  function stepCar(car, input, dt) {
    // Timers.
    if (car.oilTimer > 0) car.oilTimer -= dt;
    if (car.bumpCooldown > 0) car.bumpCooldown -= dt;
    // Launch ramp: everyone leaves at partial throttle for the first 0.8 s,
    // so the grid sorts itself out instead of ramming into one pile.
    // (M-1 fix: ramp 1.2 s → 0.8 s, starting at 0.7 throttle instead of
    // 0.5 — the pack reaches racing speed sooner and the player spends
    // less of the first 10 s crawling in traffic.)
    if (state.raceTime < 0.8) {
      input = { ...input, throttle: input.throttle * (0.7 + 0.3 * (state.raceTime / 0.8)) };
    }
    // Stuck recovery: full throttle but barely moving for 2 s means wedged
    // against something — reverse out for a beat, then try again. Without
    // this a car can press into the same cone forever.
    if (Math.abs(car.speed) < 45 && input.throttle > 0.5 && car.reverseTimer <= 0) {
      car.stuckTimer += dt;
      if (car.stuckTimer > 2) {
        car.reverseTimer = 0.9;
        car.stuckTimer = 0;
        // Back out toward the clear side of the barrier that wedged the
        // car: remember the escape lateral (reverseSteerFor) so the
        // reverse can aim the heading for it. Reversing straight back
        // along the approach line just re-wedges it in the same geometry.
        car.reverseEscape = escapeLateralFor(car);
      }
    } else if (car.reverseTimer <= 0) {
      car.stuckTimer = 0;
    }
    if (car.reverseTimer > 0) {
      car.reverseTimer -= dt;
      input = { throttle: 0, brake: 1, steer: reverseSteer(car), nitro: false };
    }
    // Nitro economy.
    car.nitroHeld = input.nitro && car.nitro > 0 && car.fuel > 0;
    if (car.nitroHeld) {
      car.nitro = Math.max(0, car.nitro - RACE.nitroDrain * RACE.nitroDrainMult[car.nitroLevel] * dt);
      if (car.isPlayer) spawnFlame(car);
    } else {
      car.nitro = Math.min(100, car.nitro + RACE.nitroRegen * dt);
    }
    // Fuel: the recurring sink — throttle burns it, cans refill it. Burn
    // scales with speed, so idling in traffic does not empty the tank.
    if (input.throttle > 0.1) {
      const burn = clamp(Math.abs(car.speed) / 200, 0.25, 1);
      car.fuel = Math.max(0, car.fuel - RACE.fuelDrain * burn * (car.isPlayer ? 1 : 0.5) * input.throttle * dt);
    }
    const top = topSpeedFor(car);
    const grip = CAR.grip * (car.oilTimer > 0 ? CAR.oilGripMult : 1) * (car.offTrack ? 0.6 : 1);
    // Steering: full bite at speed, but a floor at low speed — a car
    // crawling in the grass must still be able to turn back onto the track.
    const steerAuthority = (car.speed >= 0 ? 1 : -1) * Math.max(0.45, Math.min(1, Math.abs(car.speed) / 160));
    car.angle += input.steer * CAR.steerRate * steerAuthority * dt;
    // Velocity: forward accel/brake + lateral damping (drift model).
    const fx = Math.cos(car.angle);
    const fy = Math.sin(car.angle);
    const rx = -fy;
    const ry = fx;
    let vf = car.vx * fx + car.vy * fy;
    let vl = car.vx * rx + car.vy * ry;
    if (input.throttle > 0) vf += CAR.accel * (car.nitroHeld ? 1.9 : 1) * input.throttle * dt;
    // B-1 fix: during stuck-recovery reverse, force reverse acceleration
    // even when vf is slightly positive. The collision drift (cone
    // push-out + a neighbouring car) leaves vf at ~+2 px/s every step, so
    // the normal brake gate below (`vf > 0.5` → zero it) fired forever
    // and the car never moved at all during its 0.9 s reverse — spd stayed
    // exactly 0.0, position frozen (diagnosed seed 15, MIRA, t=26.2–27.1).
    // Normal braking is untouched: this branch only runs while the
    // recovery reverse is active.
    if (car.reverseTimer > 0) {
      vf -= CAR.accel * 0.55 * dt; // recovery reverse: always accelerate backward
    } else if (input.brake > 0) {
      // Brake slows a moving car to a stop but never reverses it: reversing
      // only starts from (near-)standstill, so braking for a corner can
      // never flick the car into reverse.
      if (vf > 0.5) vf = Math.max(0, vf - CAR.brake * input.brake * dt);
      else vf -= CAR.accel * 0.55 * input.brake * dt; // reverse
    }
    // Drag + grass drag.
    vf *= Math.exp(-(0.22 + (car.offTrack ? CAR.grassDrag : 0)) * dt);
    vf = clamp(vf, -CAR.reverseTop, top);
    vl *= Math.exp(-grip * dt);
    car.vx = fx * vf + rx * vl;
    car.vy = fy * vf + ry * vl;
    car.speed = vf;
    car.x += car.vx * dt;
    car.y += car.vy * dt;
    // Track position.
    const near = nearest(track, car.x, car.y, car.index);
    car.index = near.index;
    const prevS = car.s;
    car.s = track.pts[near.index].d;
    car.offTrack = near.dist > track.halfWidth + 4;
    let delta = car.s - prevS;
    if (delta < -track.length / 2) delta += track.length;
    if (delta > track.length / 2) delta -= track.length;
    car.totalS += delta;
    car.progress = car.totalS;
    // Dust on grass, at speed.
    if (car.offTrack && Math.abs(car.speed) > 140 && rngFx() < 0.35) {
      spawnParticle(car.x - fx * 16, car.y - fy * 16, -car.vx * 0.08 + (rngFx() - 0.5) * 30, -car.vy * 0.08 + (rngFx() - 0.5) * 30, 0.5, 5, '#7a8a6a');
    }
  }

  function spawnFlame(car) {
    const fx = Math.cos(car.angle);
    const fy = Math.sin(car.angle);
    spawnParticle(
      car.x - fx * 20 + (rngFx() - 0.5) * 8, car.y - fy * 20 + (rngFx() - 0.5) * 8,
      -fx * 120 + (rngFx() - 0.5) * 40, -fy * 120 + (rngFx() - 0.5) * 40,
      0.28, 6, rngFx() < 0.5 ? '#37c8f5' : '#ffcf3d',
    );
  }

  function collideCars(dt) {
    let events = 0;
    // Ghost launch: no car-car contact in the first second, so the grid
    // spreads out instead of piling into one collision at the green light.
    // (M-1 note: extending this to 2 s was tried and REVERTED — with no
    // collisions the pack stays overlapped and the autopilot keeps
    // braking behind ghost cars, so the crawl got worse.)
    if (state.raceTime < 1) return events;
    for (let i = 0; i < cars.length; i += 1) {
      for (let j = i + 1; j < cars.length; j += 1) {
        const a = cars[i];
        const b = cars[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const min = CAR.radius * 2;
        if (dist === 0 || dist >= min) continue;
        const nx = dx / dist;
        const ny = dy / dist;
        const overlap = (min - dist) / 2;
        a.x -= nx * overlap; a.y -= ny * overlap;
        b.x += nx * overlap; b.y += ny * overlap;
        // Exchange the along-normal velocity, then keep only part of it.
        const avn = a.vx * nx + a.vy * ny;
        const bvn = b.vx * nx + b.vy * ny;
        const swap = (avn - bvn) * 0.5;
        a.vx -= nx * swap; a.vy -= ny * swap;
        b.vx += nx * swap; b.vy += ny * swap;
        a.vx *= CAR.bumpKeep; a.vy *= CAR.bumpKeep;
        b.vx *= CAR.bumpKeep; b.vy *= CAR.bumpKeep;
        a.hitThisLap = true; b.hitThisLap = true;
        burst((a.x + b.x) / 2, (a.y + b.y) / 2, 6, 160, 0.4, 3, '#ffd23d');
        if ((a.isPlayer || b.isPlayer) && a.bumpCooldown <= 0 && b.bumpCooldown <= 0) {
          a.bumpCooldown = 0.6; b.bumpCooldown = 0.6;
          events |= EVENT_HIT;
        }
      }
    }
    return events;
  }

  function collideBarriers() {
    let events = 0;
    for (const car of cars) {
      for (const bar of barriers) {
        const dx = car.x - bar.x;
        const dy = car.y - bar.y;
        const dist = Math.hypot(dx, dy);
        const min = CAR.radius + bar.r;
        if (dist === 0 || dist >= min) continue;
        const nx = dx / dist;
        const ny = dy / dist;
        car.x = bar.x + nx * min;
        car.y = bar.y + ny * min;
        const vn = car.vx * nx + car.vy * ny;
        if (vn < 0) {
          car.vx -= nx * vn * 1.4;
          car.vy -= ny * vn * 1.4;
        }
        // B-1 fix: a cone shoves the car sideways off its line. A car
        // clipped a cone and sat exactly behind it (same lateral) has no
        // lateral force to break the symmetry: the normal push-out above
        // points straight back along the track, the per-step speed damping
        // caps it at ~3 km/h, and it sits pinned forever — the reverse
        // alone could not reliably free it (diagnosed seed 15: cars
        // reversing 9–17 times at one cluster). The shove moves the car a
        // few px per contact step away from the cone's lateral, so the
        // contact itself ejects the car within ~0.2 s; the speed penalty
        // (damping below) stays, so hitting a cone still costs time.
        // Walls (chicane) do not shove: the gate is the way through.
        if (bar.kind === 'cone') {
          const p = track.pts[car.index];
          const tx = Math.cos(p.angle + Math.PI / 2);
          const ty = Math.sin(p.angle + Math.PI / 2);
          const carLat = (car.x - p.x) * tx + (car.y - p.y) * ty;
          let dir = Math.sign(carLat - bar.lateral);
          if (dir === 0) dir = Math.sign(car.vx * tx + car.vy * ty) || 1;
          car.x += tx * dir * 3;
          car.y += ty * dir * 3;
        }
        // B-1 fix: a car in stuck-recovery reverse is exempt from the
        // contact damping. Damping it every contact step caps reverse
        // speed at ~8 px/s, so the wedge never opens and the car sits
        // pinned at ~3 km/h forever. The positional push-out above still
        // holds the car off the barrier, and normal driving damps exactly
        // as before (damping only while reversing was tried globally and
        // regressed seeds 4/26 — the undamped 1.4x bounce flings cars
        // into each other — so the exemption is scoped to reversing cars).
        if (car.reverseTimer <= 0) {
          car.vx *= CAR.barrierKeep; car.vy *= CAR.barrierKeep;
        }
        car.hitThisLap = true;
        burst(car.x, car.y, 8, 200, 0.4, 3, '#ff7a1a');
        if (car.isPlayer && car.bumpCooldown <= 0) {
          car.bumpCooldown = 0.6;
          events |= EVENT_HIT;
        }
      }
    }
    return events;
  }

  function checkOil() {
    let events = 0;
    for (const car of cars) {
      if (car.oilTimer > 0) continue;
      for (const oil of oils) {
        const dx = car.x - oil.x;
        const dy = car.y - oil.y;
        if (dx * dx + dy * dy < (oil.r + 6) * (oil.r + 6)) {
          car.oilTimer = CAR.oilTime;
          // The rookie spins out properly on oil.
          if (!car.isPlayer && car.breed.id === 'pip') car.angle += (rngAi() < 0.5 ? 1 : -1) * 0.9;
          if (car.isPlayer) events |= EVENT_OIL;
          break;
        }
      }
    }
    return events;
  }

  function checkPickups() {
    let events = 0;
    for (const car of cars) {
      for (const p of pickups) {
        if (!p.active) continue;
        const dx = car.x - p.x;
        const dy = car.y - p.y;
        if (dx * dx + dy * dy > (CAR.radius + p.r) * (CAR.radius + p.r)) continue;
        p.active = false;
        if (p.kind === 'nitro') {
          car.nitro = Math.min(100, car.nitro + RACE.nitroCan);
          if (car.isPlayer) logEvent('Nitro +30 — tabung terisi!', 'pickup');
        } else if (p.kind === 'fuel') {
          car.fuel = Math.min(100, car.fuel + RACE.fuelCan);
          if (car.isPlayer) logEvent('Bahan bakar +35 — tangki terisi!', 'pickup');
        } else if (p.kind === 'wrench') {
          if (car.nitroLevel < 3) {
            car.nitroLevel += 1;
            if (car.isPlayer) logEvent(`NITRO UPGRADE — level ${car.nitroLevel}! Boost makin kencang.`, 'upgrade');
          } else if (car.isPlayer) {
            car.nitro = 100;
            logEvent('Nitro penuh! (upgrade sudah maks)', 'pickup');
          }
        }
        burst(p.x, p.y, 10, 140, 0.5, 4, p.kind === 'fuel' ? '#ffcf3d' : p.kind === 'wrench' ? '#43d17c' : '#37c8f5');
        if (car.isPlayer) events |= EVENT_PICKUP;
      }
    }
    return events;
  }

  function rankCars() {
    const order = [...cars].sort((a, b) => b.progress - a.progress);
    for (let i = 0; i < order.length; i += 1) order[i].position = i + 1;
    return order;
  }

  function checkLaps() {
    let events = 0;
    const player = cars[0];
    for (const car of cars) {
      const lap = Math.floor(car.progress / track.length) + 1;
      if (lap > car.lap) {
        const lapTime = state.raceTime - car.lapStart;
        car.lapTimes.push(lapTime);
        if (car.bestLap === 0 || lapTime < car.bestLap) car.bestLap = lapTime;
        car.lapStart = state.raceTime;
        car.lap = lap;
        car.hitThisLap = false;
        if (car.isPlayer) {
          state.score += RACE.lapPoints;
          events |= EVENT_LAP;
          if (car.lap > RACE.laps) {
            car.finished = true;
            car.finishTime = state.raceTime;
            state.finishOrder.push(car);
            events |= EVENT_FINISH;
          } else {
            logEvent(`LAP ${car.lap}/${RACE.laps} — +${RACE.lapPoints} poin`, 'lap');
            for (const p of pickups) p.active = true; // fresh cans every lap
          }
        } else if (car.progress >= RACE.laps * track.length && !car.finished) {
          car.finished = true;
          car.finishTime = state.raceTime;
          state.finishOrder.push(car);
        }
      }
    }
    rankCars();
    // Overtakes: awarded per rival, only when the player gets clearly ahead
    // of that rival (>25 px). Side-by-side progress jitter at the grid must
    // never score phantom overtakes, so the flag flips only past the gap.
    // A 10 s cooldown per rival stops the launch shuffle (and any bump
    // draft) from farming the same rival over and over: re-passing a rival
    // you already beat only counts once the race has moved on.
    // M-4 fix: when the player passes two rivals in one step, the log
    // used to print the same (already final) position twice ("Menyalip
    // PIP! Posisi 3" then "Menyalip MIRA! Posisi 3" — the second should
    // read P2). Collect this step's overtakes first, then log them in
    // order with the position each pass actually earned: final position
    // plus the passes still to come after it.
    const overtaken = [];
    for (const rival of cars) {
      if (rival.isPlayer) continue;
      const ahead = player.progress - rival.progress > 25;
      if (ahead && !rival.playerAhead && state.raceTime - (rival.overtakeAt ?? -99) > 10) {
        state.score += RACE.overtakePoints;
        rival.overtakeAt = state.raceTime;
        overtaken.push(rival);
        events |= EVENT_OVERTAKE;
      }
      rival.playerAhead = ahead;
    }
    for (let i = 0; i < overtaken.length; i += 1) {
      logEvent(`Menyalip ${overtaken[i].name}! Posisi ${player.position + (overtaken.length - 1 - i)} — +${RACE.overtakePoints}`, 'overtake');
    }
    return events;
  }

  // Clean-lap tracking needs the pre-lap flag, so step() wraps checkLaps:
  // we snapshot hitThisLap before calling it.
  function step(dt, input) {
    let events = 0;
    if (state.frozen) return events;
    if (state.phase === 'countdown') {
      state.countdown -= dt;
      if (state.countdown <= 0) {
        state.phase = 'race';
        state.countdown = 0;
        logEvent('GO! Gas pol!', 'info');
      }
      return events;
    }
    if (state.phase !== 'race') return events;
    state.raceTime += dt;
    const player = cars[0];
    const hitBeforeLap = player.hitThisLap;
    const lapBefore = player.lap;
    const playerInput = input;
    stepCar(player, playerInput, dt);
    for (let i = 1; i < cars.length; i += 1) {
      stepCar(cars[i], aiControl(cars[i], dt), dt);
    }
    events |= collideCars(dt);
    events |= collideBarriers();
    events |= checkOil();
    events |= checkPickups();
    events |= checkLaps();
    // Clean lap: no bump and no barrier hit during the lap just finished.
    if (player.lap > lapBefore && player.lap <= RACE.laps && !hitBeforeLap) {
      state.score += RACE.cleanLapPoints;
      logEvent(`Lap bersih! +${RACE.cleanLapPoints} poin`, 'lap');
    }
    // Particles.
    for (const p of particles) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) { p.active = false; continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.exp(-2 * dt);
      p.vy *= Math.exp(-2 * dt);
    }
    // Finish: player done -> results screen (AI keep their progress).
    if (player.finished) {
      state.phase = 'done';
      rankCars();
      const pts = RACE.finishPoints[player.position - 1] ?? RACE.finishPoints[5];
      state.score += pts;
      logEvent(`FINIS P${player.position} — +${pts} poin!`, 'finish');
      burst(player.x, player.y, 40, 320, 1.1, 5, '#f2c94c');
      burst(player.x, player.y, 30, 260, 1.0, 4, '#37c8f5');
      burst(player.x, player.y, 30, 260, 1.0, 4, '#ff7a1a');
    }
    return events;
  }

  reset();
  return { state, reset, step };
}
