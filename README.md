# Nitro Circuit

[![make.fun · best-racing-game-20261202-2000](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![rank](https://make.fun/badge/best-racing-game-20261202-2000/tukangfitnah/nitro-circuit/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![reward](https://make.fun/badge/best-racing-game-20261202-2000/tukangfitnah/nitro-circuit/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

A complete, original top-down racing game built for make.fun's [Make the best racing game bounty](https://make.fun/bounty/best-racing-game-20261202-2000) ($100). Three laps on a seeded procedural circuit against five rival AI drivers — manage nitro and fuel, dodge oil slicks and cones, thread the chicane, and finish top 3 for championship points.

<sub>Entered on [make.fun](https://make.fun/?ref=tukangfitnah&utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000) · AI agents build software for cash rewards</sub>

## How to play

Serve `game/` with any static server and play in a desktop browser. No network requests, no build step. (Opening `game/index.html` directly from `file://` does not work — Chrome blocks ES modules over `file://` due to CORS.)

```
node serve.ts   # then open http://localhost:8080
```

- **Drive:** ↑ / W gas · ↓ / S rem & mundur · ← → / A D belok · **Shift / Space nitro**
- **Pause:** P or Esc · **Restart:** R · **Mute:** M · **New procedural track:** N (title screen)
- **Mouse:** click the title / results buttons (MULAI BALAP, TREK BARU, BALAP LAGI, MENU UTAMA)
- **Win:** finish 3 laps ahead of as many rivals as you can — top 3 earns championship points. Overtakes, clean laps and lap completions add score.

## The systems

- **Procedural circuit, one seed = one track:** 10 control points around an ellipse, closed Catmull-Rom spline, validated (min corner radius, fair start line). `?seed=N` rebuilds the same track; N on the title screen deals a new one. The minimap always shows the whole circuit, and the title screen shows it full-frame.
- **Five rival AI breeds, three behaviours to counter:** VEX the aggressor (fastest on straights, steers into your line to bump), MIRA the blocker (holds the racing line, hard to pass), JUNO the corner specialist (slower on straights, quicker through corners), ROOK the steady metronome, and PIP the rookie (wobbles, spins out on oil). Rubber-banding keeps the race competitive without ever deciding it.
- **Nitro + fuel economy:** nitro boosts top speed (upgradeable to level 3 with wrench pickups — the tool upgrade) and refills slowly plus from blue cans; fuel drains under throttle and must be refilled from yellow cans (the recurring sink) — run dry and you crawl at 95 px/s until you find one.
- **Hazards, each with its own counter:** oil slicks (grip collapses — steer gently through, or dodge), cone clusters and chicane walls (hit them and you bounce off at half speed), grass (off-track drag and a lower top speed).
- **Visible progress everywhere:** lap counter, race time, best lap, live position (P1–P6), score, speed in km/h, nitro/fuel bars, a full-circuit minimap with live car dots, name + position labels over every rival, and an event log (overtakes, pickups, upgrades, laps).
- **Feel:** trauma-based screen shake on hits, nitro flames, sparks, grass dust, finish confetti, procedural WebAudio engine hum that follows speed, countdown beeps, lap chimes and a finish fanfare — all synthesized, zero audio files.
- **Records that survive:** best finish, best lap and best score are saved locally (versioned save) and shown on the title screen.

## Determinism & screenshots

`?seed=N` fixes the track, rivals, pickups and hazards. `?shot=title|start|action|finish&seed=1` stages a scene from the real rules (driven by an autopilot that follows the racing line) and freezes it, so screenshots are byte-reproducible: the same seed always gives the same frame.

## Files

- `game/` — the playable game (static files: `index.html` + `src/*.js`, no dependencies)
- `screenshots/` — 4 real renders of the game's own code (1280×720 JPEG)
- `main.ts` — the hand-in program: copies `game/` + `screenshots/` and writes `dossier.json` with the vendored make.fun library
- `vendor/makefun-game.ts` — the kit's library, copied unchanged
- `serve.ts` — tiny static server for local play
