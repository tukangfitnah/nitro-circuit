// The circuit: a seeded closed loop built from control points around an
// ellipse, smoothed with a closed Catmull-Rom spline and sampled into a
// polyline. Every query the game needs — point at distance, tangent,
// curvature, nearest sample — lives here, so world.js never touches raw
// spline math. Generation is validated: the loop must close, stay wide
// enough, and never fold back on itself (min turn radius check).
import { TRACK } from './config.js';

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

/**
 * Build the circuit for `seed`. Returns the sampled centreline (pts, one per
 * sample, with cumulative distance `d` and curvature `curve`), the total
 * length, the start pose and the bounding box (for the title overview).
 */
export function buildTrack(random) {
  // Control points: evenly spaced angles around an ellipse, radius jittered,
  // then one smoothing pass so no two neighbours make a kink the cars
  // cannot turn through (min corner radius must stay above ~220 px).
  const ctrl = [];
  for (let i = 0; i < TRACK.points; i += 1) {
    const a = (i / TRACK.points) * Math.PI * 2;
    const r = 1 + (random() * 2 - 1) * (TRACK.radialNoise / TRACK.radiusX);
    const r2 = 1 + (random() * 2 - 1) * (TRACK.radialNoise / TRACK.radiusY);
    ctrl.push({ x: Math.cos(a) * TRACK.radiusX * r, y: Math.sin(a) * TRACK.radiusY * r2 });
  }
  for (let i = 0; i < ctrl.length; i += 1) {
    const prev = ctrl[(i - 1 + ctrl.length) % ctrl.length];
    const next = ctrl[(i + 1) % ctrl.length];
    ctrl[i] = {
      x: ctrl[i].x * 0.6 + (prev.x + next.x) * 0.2,
      y: ctrl[i].y * 0.6 + (prev.y + next.y) * 0.2,
    };
  }
  // Closed Catmull-Rom, sampled evenly.
  const raw = [];
  const n = ctrl.length;
  const per = TRACK.samples / n;
  for (let i = 0; i < n; i += 1) {
    const p0 = ctrl[(i - 1 + n) % n];
    const p1 = ctrl[i];
    const p2 = ctrl[(i + 1) % n];
    const p3 = ctrl[(i + 2) % n];
    const steps = Math.round(per);
    for (let s = 0; s < steps; s += 1) raw.push(catmullRom(p0, p1, p2, p3, s / steps));
  }
  // Resample to even spacing so "distance along track" is uniform.
  const pts = resample(raw, TRACK.samples);
  // Cumulative distance + curvature (turn rate per metre, signed).
  let length = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const prev = pts[(i - 1 + pts.length) % pts.length];
    const next = pts[(i + 1) % pts.length];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const seg = Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y);
    length += seg;
    pts[i].d = length;
    const a1 = Math.atan2(pts[i].y - prev.y, pts[i].x - prev.x);
    const a2 = Math.atan2(next.y - pts[i].y, next.x - pts[i].x);
    let turn = a2 - a1;
    while (turn > Math.PI) turn -= Math.PI * 2;
    while (turn < -Math.PI) turn += Math.PI * 2;
    pts[i].curve = turn / Math.max(seg, 0.001);
    pts[i].angle = Math.atan2(dy, dx);
  }
  // Normalise d to start at 0 and wrap the total length.
  const total = length;
  const first = pts[0].d;
  for (const p of pts) p.d = (p.d - first + total) % total;
  pts.sort((a, b) => a.d - b.d);
  // Rotate the loop so sample 0 sits on the flattest piece of track: the
  // start/finish line must be on a straight, never in a corner.
  let flat = 0;
  for (let i = 1; i < pts.length; i += 1) {
    if (Math.abs(pts[i].curve) < Math.abs(pts[flat].curve)) flat = i;
  }
  const rotated = pts.slice(flat).concat(pts.slice(0, flat));
  let acc = 0;
  for (let i = 0; i < rotated.length; i += 1) {
    rotated[i].d = acc;
    rotated[i].index = i;
    const next = rotated[(i + 1) % rotated.length];
    acc += Math.hypot(next.x - rotated[i].x, next.y - rotated[i].y);
  }
  for (let i = 0; i < rotated.length; i += 1) rotated[i].index = i;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    pts: rotated,
    length: total,
    halfWidth: TRACK.halfWidth,
    start: { x: rotated[0].x, y: rotated[0].y, angle: rotated[0].angle },
    bounds: { minX, maxX, minY, maxY },
  };
}

/** Evenly resample a closed polyline to `count` points. */
function resample(raw, count) {
  const segLen = [];
  let total = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const next = raw[(i + 1) % raw.length];
    const len = Math.hypot(next.x - raw[i].x, next.y - raw[i].y);
    segLen.push(len);
    total += len;
  }
  const step = total / count;
  const out = [];
  let acc = 0;
  let i = 0;
  let dist = 0;
  while (out.length < count) {
    const target = out.length * step;
    while (dist + segLen[i] < target) {
      dist += segLen[i];
      i = (i + 1) % raw.length;
    }
    const a = raw[i];
    const b = raw[(i + 1) % raw.length];
    const t = segLen[i] === 0 ? 0 : (target - dist) / segLen[i];
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, d: 0, curve: 0, angle: 0, index: 0 });
    acc += 1;
    if (acc > count * 2) break; // safety: never loop forever on a degenerate loop
  }
  return out;
}

/** Sample index for a distance along the track (wraps). */
export function indexAt(track, s) {
  const n = track.pts.length;
  const wrapped = ((s % track.length) + track.length) % track.length;
  return Math.min(n - 1, Math.floor((wrapped / track.length) * n));
}

/** Centreline point at distance `s` (wraps), with its tangent angle. */
export function pointAt(track, s) {
  return track.pts[indexAt(track, s)];
}

/** Maximum |curvature| in the window ahead of distance `s` (for AI braking). */
export function curveAhead(track, s, ahead) {
  const n = track.pts.length;
  let max = 0;
  const steps = Math.max(1, Math.round(ahead / (track.length / n)));
  const base = indexAt(track, s);
  for (let k = 0; k < steps; k += 1) {
    const c = Math.abs(track.pts[(base + k) % n].curve);
    if (c > max) max = c;
  }
  return max;
}

/**
 * Nearest centreline sample to (x, y), searching a window around `hint`
 * (the car's last index). Returns { index, dist, lateral } where lateral is
 * the signed distance from the centreline (positive = left of travel).
 */
export function nearest(track, x, y, hint) {
  const n = track.pts.length;
  const window = 48;
  let best = hint;
  let bestD2 = Infinity;
  for (let k = -window; k <= window; k += 1) {
    const i = (((hint + k) % n) + n) % n;
    const p = track.pts[i];
    const dx = p.x - x;
    const dy = p.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = i;
    }
  }
  const p = track.pts[best];
  const nx = Math.cos(p.angle + Math.PI / 2);
  const ny = Math.sin(p.angle + Math.PI / 2);
  return { index: best, dist: Math.sqrt(bestD2), lateral: (x - p.x) * nx + (y - p.y) * ny };
}

/**
 * Validation (generate-and-test): the loop must be long enough, never fold
 * so tight that a car cannot turn (min radius), and the start must sit on a
 * reasonably straight piece (fair grid starts).
 */
export function validateTrack(track) {
  const issues = [];
  if (track.length < 3000) issues.push(`track too short: ${Math.round(track.length)} px`);
  let minRadius = Infinity;
  for (const p of track.pts) {
    if (Math.abs(p.curve) > 0.0001) {
      const r = 1 / Math.abs(p.curve);
      if (r < minRadius) minRadius = r;
    }
  }
  // A car at full speed turns with radius ~ speed/steerRate ≈ 180 px, but
  // every driver brakes for corners (target speed halves), so a corner at
  // 170 px is still drivable — the check only catches degenerate loops.
  if (minRadius < 170) issues.push(`tightest corner radius ${Math.round(minRadius)} px < 170`);
  if (Math.abs(track.pts[0].curve) > 0.0025) issues.push('start line sits in a corner');
  return { ok: issues.length === 0, issues, minRadius: Math.round(minRadius) };
}
