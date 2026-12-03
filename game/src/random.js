// Seeded random numbers (mulberry32) plus a string->seed hash, so one seed
// always rebuilds the same track, rivals and pickups. One stream per system:
// changing the pickup generator must never shift the track layout.

export function createRandom(seed) {
  let a = seed | 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a hash: "race-7:track" -> a stable 32-bit seed for one stream. */
export function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A named stream off the run seed, e.g. streamFor(7, 'track'). */
export function streamFor(seed, name) {
  return createRandom(hashSeed(`${seed}:${name}`));
}
