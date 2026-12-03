// Drawing only: the world's state and the current screen in, pixels out.
// The camera follows the player car (world units = view pixels at zoom 1);
// the title screen instead shows the whole circuit fitted to the view.
// Canvas text for the HUD and panels; no DOM, no allocation per frame
// beyond a few small cached label strings.
import { CAR, FONT, PALETTE, RACE, TRACK, VIEW } from './config.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';

const LAP_NAMES = ['LAP 1/3', 'LAP 2/3', 'LAP 3/3'];
const BUTTON_H = 56;

function fmtTime(t) {
  if (!Number.isFinite(t) || t <= 0) return '--:--.--';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}

function kmh(speedPx) {
  return Math.round(Math.abs(speedPx) * 0.42);
}

export function createRenderer(canvas) {
  const context = canvas.getContext('2d');
  const view = { scale: 1, x: 0, y: 0 };
  let decor = null; // { track, trees: [{x,y,r,shade}] } — rebuilt per track
  let shake = 0; // trauma 0..1, decays in real time

  function resize() {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(window.innerWidth * ratio);
    const height = Math.round(window.innerHeight * ratio);
    canvas.width = width;
    canvas.height = height;
    view.scale = Math.min(width / VIEW.width, height / VIEW.height);
    view.x = (width - VIEW.width * view.scale) / 2;
    view.y = (height - VIEW.height * view.scale) / 2;
  }

  const fonts = new Map();
  function text(value, x, y, size, color, align, baseline = 'alphabetic') {
    if (!fonts.has(size)) fonts.set(size, `700 ${size}px ${FONT}`);
    context.font = fonts.get(size);
    context.fillStyle = color;
    context.textAlign = align;
    context.textBaseline = baseline;
    context.fillText(value, x, y);
  }
  function textPlain(value, x, y, size, color, align, baseline = 'alphabetic') {
    if (!fonts.has(`p${size}`)) fonts.set(`p${size}`, `400 ${size}px ${FONT}`);
    context.font = fonts.get(`p${size}`);
    context.fillStyle = color;
    context.textAlign = align;
    context.textBaseline = baseline;
    context.fillText(value, x, y);
  }

  function roundRect(x, y, w, h, r) {
    context.beginPath();
    context.moveTo(x + r, y);
    context.arcTo(x + w, y, x + w, y + h, r);
    context.arcTo(x + w, y + h, x, y + h, r);
    context.arcTo(x, y + h, x, y, r);
    context.arcTo(x, y, x + w, y, r);
    context.closePath();
  }

  function panel(x, y, w, h) {
    context.fillStyle = PALETTE.panel;
    roundRect(x, y, w, h, 12);
    context.fill();
    context.strokeStyle = PALETTE.panelBorder;
    context.lineWidth = 1;
    context.stroke();
  }

  function buildDecor(track) {
    // Deterministic decoration: trees scattered outside the asphalt.
    // A tiny LCG seeded from the track length so the same track draws the same trees.
    let s = (Math.round(track.length) * 2654435761) >>> 0;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const trees = [];
    const b = track.bounds;
    for (let i = 0; i < 260; i += 1) {
      const x = b.minX - 120 + rnd() * (b.maxX - b.minX + 240);
      const y = b.minY - 120 + rnd() * (b.maxY - b.minY + 240);
      let near = false;
      for (let k = 0; k < track.pts.length; k += 8) {
        const p = track.pts[k];
        const dx = p.x - x;
        const dy = p.y - y;
        if (dx * dx + dy * dy < (track.halfWidth + 46) * (track.halfWidth + 46)) { near = true; break; }
      }
      if (!near) trees.push({ x, y, r: 10 + rnd() * 14, shade: rnd() });
    }
    decor = { track, trees };
  }

  function drawGrass(cam) {
    // Mowing stripes: bands in world space, deterministic, no per-frame cost.
    context.fillStyle = PALETTE.grass;
    context.fillRect(cam.x - 40, cam.y - 40, VIEW.width + 80, VIEW.height + 80);
    context.fillStyle = PALETTE.grassDark;
    const band = 130;
    const startBand = Math.floor((cam.y - 40) / band);
    for (let i = startBand; i < startBand + Math.ceil((VIEW.height + 80) / band) + 1; i += 1) {
      if (i % 2 === 0) context.fillRect(cam.x - 40, i * band, VIEW.width + 80, band);
    }
    if (!decor) return;
    for (const t of decor.trees) {
      if (t.x < cam.x - 60 || t.x > cam.x + VIEW.width + 60 || t.y < cam.y - 60 || t.y > cam.y + VIEW.height + 60) continue;
      context.fillStyle = t.shade < 0.5 ? PALETTE.grassDark : PALETTE.grassLight;
      context.beginPath();
      context.arc(t.x, t.y, t.r, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = 'rgba(0,0,0,0.18)';
      context.beginPath();
      context.arc(t.x - t.r * 0.25, t.y - t.r * 0.25, t.r * 0.55, 0, Math.PI * 2);
      context.fill();
    }
  }

  function traceTrack(track) {
    context.beginPath();
    context.moveTo(track.pts[0].x, track.pts[0].y);
    for (let i = 1; i < track.pts.length; i += 1) context.lineTo(track.pts[i].x, track.pts[i].y);
    context.closePath();
  }

  function drawTrack(track) {
    // White edge, then asphalt, then the dashed centre line.
    context.lineJoin = 'round';
    context.lineCap = 'round';
    traceTrack(track);
    context.strokeStyle = PALETTE.asphaltEdge;
    context.lineWidth = track.halfWidth * 2 + 10;
    context.stroke();
    traceTrack(track);
    context.strokeStyle = PALETTE.asphalt;
    context.lineWidth = track.halfWidth * 2;
    context.stroke();
    traceTrack(track);
    context.strokeStyle = PALETTE.asphaltCenter;
    context.lineWidth = 4;
    context.setLineDash([26, 34]);
    context.stroke();
    context.setLineDash([]);
    // Start / finish: a checkered band across the track at sample 0.
    const p = track.pts[0];
    const nx = Math.cos(p.angle + Math.PI / 2);
    const ny = Math.sin(p.angle + Math.PI / 2);
    const fx = Math.cos(p.angle);
    const fy = Math.sin(p.angle);
    const cols = 8;
    const rows = 2;
    const cellW = (track.halfWidth * 2) / cols;
    const cellH = 12;
    for (let c = 0; c < cols; c += 1) {
      for (let r = 0; r < rows; r += 1) {
        const lx = -track.halfWidth + c * cellW;
        const ly = -cellH + r * cellH;
        context.fillStyle = (c + r) % 2 === 0 ? '#f2f2f2' : '#151515';
        context.fillRect(p.x + nx * lx + fx * ly, p.y + ny * lx + fy * ly, cellW + 1, cellH + 1);
      }
    }
  }

  function drawOil(oils, cam) {
    for (const o of oils) {
      if (o.x < cam.x - 60 || o.x > cam.x + VIEW.width + 60 || o.y < cam.y - 60 || o.y > cam.y + VIEW.height + 60) continue;
      context.fillStyle = PALETTE.oil;
      context.beginPath();
      context.ellipse(o.x, o.y, o.r, o.r * 0.62, 0.5, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = 'rgba(120,90,255,0.25)';
      context.beginPath();
      context.ellipse(o.x - 4, o.y - 3, o.r * 0.45, o.r * 0.25, 0.5, 0, Math.PI * 2);
      context.fill();
    }
  }

  function drawPickups(pickups, cam) {
    for (const p of pickups) {
      if (!p.active) continue;
      if (p.x < cam.x - 60 || p.x > cam.x + VIEW.width + 60 || p.y < cam.y - 60 || p.y > cam.y + VIEW.height + 60) continue;
      context.beginPath();
      context.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      context.fillStyle = p.kind === 'fuel' ? 'rgba(255,207,61,0.25)' : p.kind === 'wrench' ? 'rgba(67,209,124,0.25)' : 'rgba(55,200,245,0.25)';
      context.fill();
      context.lineWidth = 2;
      context.strokeStyle = p.kind === 'fuel' ? PALETTE.fuel : p.kind === 'wrench' ? PALETTE.good : PALETTE.nitro;
      context.stroke();
      if (p.kind === 'nitro') {
        text('N', p.x, p.y + 7, 20, PALETTE.nitro, 'center');
      } else if (p.kind === 'fuel') {
        text('F', p.x, p.y + 7, 20, PALETTE.fuel, 'center');
      } else {
        text('⚙', p.x, p.y + 7, 18, PALETTE.good, 'center');
      }
    }
  }

  function drawBarriers(barriers, cam) {
    for (const b of barriers) {
      if (b.x < cam.x - 60 || b.x > cam.x + VIEW.width + 60 || b.y < cam.y - 60 || b.y > cam.y + VIEW.height + 60) continue;
      if (b.kind === 'cone') {
        context.fillStyle = PALETTE.cone;
        context.beginPath();
        context.moveTo(b.x, b.y - 11);
        context.lineTo(b.x + 9, b.y + 8);
        context.lineTo(b.x - 9, b.y + 8);
        context.closePath();
        context.fill();
        context.fillStyle = '#fff';
        context.fillRect(b.x - 6, b.y - 1, 12, 4);
      } else {
        context.fillStyle = PALETTE.barrier;
        context.fillRect(b.x - 14, b.y - 6, 28, 12);
        context.fillStyle = '#151515';
        context.fillRect(b.x - 14, b.y - 6, 7, 12);
        context.fillRect(b.x, b.y - 6, 7, 12);
      }
    }
  }

  function drawCar(car, showLabel) {
    // Shadow.
    context.fillStyle = 'rgba(0,0,0,0.35)';
    context.beginPath();
    context.ellipse(car.x + 3, car.y + 4, CAR.length / 2, CAR.width / 2, car.angle, 0, Math.PI * 2);
    context.fill();
    context.save();
    context.translate(car.x, car.y);
    context.rotate(car.angle);
    // Body.
    context.fillStyle = car.color;
    roundRect(-CAR.length / 2, -CAR.width / 2, CAR.length, CAR.width, 6);
    context.fill();
    context.strokeStyle = car.isPlayer ? '#ffffff' : 'rgba(0,0,0,0.45)';
    context.lineWidth = car.isPlayer ? 2.5 : 1.5;
    context.stroke();
    // Nose stripe + cockpit + rear wing.
    context.fillStyle = 'rgba(255,255,255,0.85)';
    context.fillRect(CAR.length / 2 - 8, -CAR.width / 2 + 3, 4, CAR.width - 6);
    context.fillStyle = 'rgba(10,14,22,0.85)';
    roundRect(-4, -CAR.width / 2 + 4, 12, CAR.width - 8, 3);
    context.fill();
    context.fillStyle = 'rgba(10,14,22,0.7)';
    context.fillRect(-CAR.length / 2 - 1, -CAR.width / 2 - 1, 4, CAR.width + 2);
    // Headlights.
    context.fillStyle = '#fff8c0';
    context.fillRect(CAR.length / 2 - 2, -CAR.width / 2 + 2, 3, 4);
    context.fillRect(CAR.length / 2 - 2, CAR.width / 2 - 6, 3, 4);
    context.restore();
    if (showLabel) {
      const label = `${car.name} · P${car.position}`;
      context.font = `700 15px ${FONT}`;
      const w = context.measureText(label).width + 16;
      const lx = car.x - w / 2;
      const ly = car.y - CAR.width / 2 - 30;
      context.fillStyle = 'rgba(10,14,22,0.78)';
      roundRect(lx, ly, w, 22, 6);
      context.fill();
      text(label, car.x, ly + 16, 15, '#ffffff', 'center');
    }
  }

  function drawParticles(particles, cam) {
    for (const p of particles) {
      if (!p.active) continue;
      if (p.x < cam.x - 40 || p.x > cam.x + VIEW.width + 40 || p.y < cam.y - 40 || p.y > cam.y + VIEW.height + 40) continue;
      context.globalAlpha = Math.max(0, p.life / p.max);
      context.fillStyle = p.color;
      context.beginPath();
      context.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  function drawMinimap(state) {
    const track = state.track;
    const b = track.bounds;
    const w = 232;
    const h = 148;
    const x = VIEW.width - w - 16;
    const y = 16;
    panel(x, y, w, h);
    textPlain('SIRKUIT', x + 12, y + 20, 13, PALETTE.muted, 'left');
    const sx = (w - 24) / (b.maxX - b.minX);
    const sy = (h - 40) / (b.maxY - b.minY);
    const s = Math.min(sx, sy);
    const ox = x + 12 + ((w - 24) - (b.maxX - b.minX) * s) / 2;
    const oy = y + 28 + ((h - 40) - (b.maxY - b.minY) * s) / 2;
    context.beginPath();
    for (let i = 0; i < track.pts.length; i += 1) {
      const px = ox + (track.pts[i].x - b.minX) * s;
      const py = oy + (track.pts[i].y - b.minY) * s;
      if (i === 0) context.moveTo(px, py);
      else context.lineTo(px, py);
    }
    context.closePath();
    context.strokeStyle = '#7d838d';
    context.lineWidth = 5;
    context.stroke();
    context.strokeStyle = '#c9cdd4';
    context.lineWidth = 2;
    context.stroke();
    for (const car of state.cars) {
      const px = ox + (car.x - b.minX) * s;
      const py = oy + (car.y - b.minY) * s;
      context.fillStyle = car.color;
      context.beginPath();
      context.arc(px, py, car.isPlayer ? 6 : 4.5, 0, Math.PI * 2);
      context.fill();
      if (car.isPlayer) {
        context.strokeStyle = '#fff';
        context.lineWidth = 2;
        context.stroke();
      }
    }
  }

  function drawHud(state, screen) {
    const player = state.cars[0];
    const lap = Math.min(player.lap, RACE.laps);
    // Top-left: lap, time, best lap.
    panel(16, 16, 250, 108);
    text(LAP_NAMES[lap - 1] ?? `LAP ${lap}/${RACE.laps}`, 30, 48, 26, PALETTE.text, 'left');
    textPlain(`WAKTU  ${fmtTime(state.raceTime)}`, 30, 78, 17, PALETTE.muted, 'left');
    textPlain(`LAP TERBAIK  ${fmtTime(player.bestLap)}`, 30, 104, 17, PALETTE.muted, 'left');
    // Top-centre: position + score + championship target.
    panel(VIEW.width / 2 - 165, 16, 330, 108);
    text(`P${player.position}/6`, VIEW.width / 2, 62, 40, player.position <= 3 ? PALETTE.good : PALETTE.text, 'center');
    textPlain(`SKOR  ${state.score}`, VIEW.width / 2, 92, 17, PALETTE.gold, 'center');
    textPlain('TARGET: FINIS 3 BESAR = POIN KEJUARAAN', VIEW.width / 2, 114, 13, PALETTE.muted, 'center');
    drawMinimap(state);
    // Bottom-right: speed.
    panel(VIEW.width - 216, VIEW.height - 104, 200, 88);
    text(`${kmh(player.speed)}`, VIEW.width - 116, VIEW.height - 44, 44, PALETTE.text, 'center');
    textPlain('km/jam', VIEW.width - 116, VIEW.height - 24, 15, PALETTE.muted, 'center');
    // Bottom-centre: nitro + fuel bars.
    const bw = 340;
    const bx = VIEW.width / 2 - bw / 2;
    const by = VIEW.height - 96;
    panel(bx - 14, by - 10, bw + 28, 82);
    // Nitro bar.
    textPlain(`NITRO  Lv${player.nitroLevel}`, bx, by + 16, 15, PALETTE.nitro, 'left');
    context.fillStyle = 'rgba(255,255,255,0.14)';
    roundRect(bx, by + 22, bw, 12, 6);
    context.fill();
    context.fillStyle = PALETTE.nitro;
    roundRect(bx, by + 22, Math.max(0, (bw * player.nitro) / 100), 12, 6);
    context.fill();
    // Fuel bar.
    const fuelLow = player.fuel < 25;
    textPlain('BAHAN BAKAR', bx, by + 52, 15, fuelLow ? PALETTE.bad : PALETTE.fuel, 'left');
    context.fillStyle = 'rgba(255,255,255,0.14)';
    roundRect(bx, by + 58, bw, 12, 6);
    context.fill();
    context.fillStyle = fuelLow && Math.floor(state.raceTime * 4) % 2 === 0 ? PALETTE.bad : PALETTE.fuel;
    roundRect(bx, by + 58, Math.max(0, (bw * player.fuel) / 100), 12, 6);
    context.fill();
    if (player.fuel <= 0) {
      text('TANGKI KOSONG — CARI KALENG F (KUNING)!', VIEW.width / 2, VIEW.height - 116, 18, PALETTE.bad, 'center');
    }
    if (player.offTrack && screen === SCREEN_PLAY) {
      text('OFF TRACK — RUMPUT MELAMBATKANMU', VIEW.width / 2, 148, 18, PALETTE.bad, 'center');
    }
    // Bottom-left: event log.
    const log = state.events.slice(-4);
    for (let i = 0; i < log.length; i += 1) {
      const e = log[i];
      const color = e.kind === 'overtake' || e.kind === 'upgrade' ? PALETTE.good : e.kind === 'lap' || e.kind === 'finish' ? PALETTE.gold : PALETTE.text;
      textPlain(e.text, 20, VIEW.height - 96 + i * 22, 15, color, 'left');
    }
    // Controls hint, below the lap panel so it never overlaps the HUD.
    textPlain('↑ gas · ↓ rem · ← → belok · SHIFT nitro · P jeda · M suara', 20, 146, 14, 'rgba(238,241,245,0.75)', 'left');
  }

  function drawCountdown(state) {
    if (state.phase !== 'countdown') return;
    const n = Math.ceil(state.countdown);
    const label = n >= 1 && n <= 3 ? String(n) : 'GO!';
    context.fillStyle = 'rgba(10,14,22,0.45)';
    context.fillRect(0, 0, VIEW.width, VIEW.height);
    text(label, VIEW.width / 2, VIEW.height / 2 + 30, 110, n >= 1 ? PALETTE.bad : PALETTE.good, 'center');
    textPlain('Siap-siap…', VIEW.width / 2, VIEW.height / 2 + 80, 20, PALETTE.text, 'center');
  }

  function buttonRects(screen) {
    if (screen === SCREEN_TITLE) {
      return [
        { id: 'start', x: VIEW.width / 2 - 230, y: 508, w: 220, h: BUTTON_H, label: '▶  MULAI BALAP' },
        { id: 'newtrack', x: VIEW.width / 2 + 10, y: 508, w: 220, h: BUTTON_H, label: 'TREK BARU (N)' },
      ];
    }
    if (screen === SCREEN_OVER) {
      return [
        { id: 'again', x: VIEW.width / 2 - 230, y: 516, w: 220, h: BUTTON_H, label: '↻  BALAP LAGI' },
        { id: 'title', x: VIEW.width / 2 + 10, y: 516, w: 220, h: BUTTON_H, label: 'MENU UTAMA' },
      ];
    }
    return [];
  }

  function drawButton(b, primary) {
    context.fillStyle = primary ? '#ff7a1a' : 'rgba(255,255,255,0.12)';
    roundRect(b.x, b.y, b.w, b.h, 10);
    context.fill();
    context.strokeStyle = primary ? '#ffb37a' : 'rgba(255,255,255,0.35)';
    context.lineWidth = 1.5;
    context.stroke();
    text(b.label, b.x + b.w / 2, b.y + 36, 21, '#ffffff', 'center');
  }

  function drawTitle(state, best) {
    // Whole-circuit overview behind the title panel.
    const track = state.track;
    const b = track.bounds;
    const pad = 90;
    const s = Math.min((VIEW.width - pad * 2) / (b.maxX - b.minX), (VIEW.height - 260) / (b.maxY - b.minY));
    const ox = VIEW.width / 2 - ((b.maxX + b.minX) / 2) * s;
    const oy = 300 - ((b.maxY + b.minY) / 2) * s;
    context.save();
    context.translate(ox, oy);
    context.scale(s, s);
    context.fillStyle = PALETTE.grass;
    context.fillRect(b.minX - 400, b.minY - 400, (b.maxX - b.minX) + 800, (b.maxY - b.minY) + 800);
    drawTrack(track);
    for (const car of state.cars) drawCar(car, false);
    context.restore();
    // Title panel.
    context.fillStyle = 'rgba(10,14,22,0.62)';
    context.fillRect(0, 0, VIEW.width, 240);
    text('NITRO CIRCUIT', VIEW.width / 2, 96, 72, '#ffffff', 'center');
    textPlain('Balapan 3 lap · 6 mobil · nitro, bahan bakar & jebakan oli', VIEW.width / 2, 140, 20, PALETTE.gold, 'center');
    textPlain('Kalahkan VEX, MIRA, JUNO, ROOK & PIP — finis 3 besar untuk poin kejuaraan.', VIEW.width / 2, 172, 17, PALETTE.text, 'center');
    textPlain('↑ gas · ↓ rem/mundur · ← → belok · SHIFT nitro · P jeda · M suara', VIEW.width / 2, 204, 16, PALETTE.muted, 'center');
    const buttons = buttonRects(SCREEN_TITLE);
    drawButton(buttons[0], true);
    drawButton(buttons[1], false);
    const bestLine = best && (best.bestFinish > 0 || best.bestScore > 0)
      ? `Rekor: finis terbaik P${best.bestFinish || '—'} · lap terbaik ${fmtTime(best.bestLap)} · skor terbaik ${best.bestScore}`
      : 'Belum ada rekor — jadilah yang pertama finis 3 besar!';
    textPlain(bestLine, VIEW.width / 2, 596, 17, PALETTE.muted, 'center');
    textPlain(`Trek #${state.seed} — tekan N untuk trek prosedural baru`, VIEW.width / 2, 626, 15, PALETTE.muted, 'center');
    textPlain('Enter / klik MULAI BALAP untuk start', VIEW.width / 2, 664, 16, PALETTE.gold, 'center');
  }

  function drawPaused() {
    context.fillStyle = 'rgba(10,14,22,0.6)';
    context.fillRect(0, 0, VIEW.width, VIEW.height);
    panel(VIEW.width / 2 - 260, VIEW.height / 2 - 110, 520, 220);
    text('JEDA', VIEW.width / 2, VIEW.height / 2 - 28, 48, PALETTE.text, 'center');
    textPlain('Tekan P / Esc untuk lanjut · R untuk mulai ulang', VIEW.width / 2, VIEW.height / 2 + 22, 18, PALETTE.muted, 'center');
    textPlain('M: suara on/off', VIEW.width / 2, VIEW.height / 2 + 52, 16, PALETTE.muted, 'center');
  }

  function drawResults(state, best) {
    const player = state.cars[0];
    const order = [...state.cars].sort((a, b) => b.progress - a.progress);
    context.fillStyle = 'rgba(10,14,22,0.68)';
    context.fillRect(0, 0, VIEW.width, VIEW.height);
    const pw = 640;
    const ph = 540;
    const px = VIEW.width / 2 - pw / 2;
    const py = VIEW.height / 2 - ph / 2;
    panel(px, py, pw, ph);
    const title = player.position === 1 ? 'JUARA! 🏆' : player.position <= 3 ? `PODIUM — P${player.position}!` : `FINIS P${player.position}`;
    text(title, VIEW.width / 2, py + 62, 44, player.position <= 3 ? PALETTE.gold : PALETTE.text, 'center');
    textPlain(`Skor akhir ${state.score}  ·  Waktu ${fmtTime(state.raceTime)}  ·  Lap terbaik ${fmtTime(player.bestLap)}`, VIEW.width / 2, py + 96, 18, PALETTE.muted, 'center');
    for (let i = 0; i < order.length; i += 1) {
      const car = order[i];
      const y = py + 138 + i * 40;
      const time = car.finished ? fmtTime(car.finishTime) : `+${fmtTime(Math.max(0, state.raceTime - (car.finishTime || state.raceTime)))}`;
      const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
      textPlain(`${medal}  ${car.name}`, VIEW.width / 2 - 260, y, 20, car.isPlayer ? PALETTE.gold : PALETTE.text, 'left');
      textPlain(car.finished ? time : 'belum finis', VIEW.width / 2 + 260, y, 20, PALETTE.muted, 'right');
      if (car.isPlayer) {
        context.strokeStyle = PALETTE.gold;
        context.lineWidth = 1.5;
        roundRect(VIEW.width / 2 - 272, y - 26, 544, 32, 8);
        context.stroke();
      }
    }
    const bestLine = best && best.bestFinish > 0
      ? `Rekor tersimpan: finis terbaik P${best.bestFinish} · lap terbaik ${fmtTime(best.bestLap)} · skor ${best.bestScore}`
      // M-3 fix: the staged finish shot never saves a record (stageShot
      // passes best {0,0,0}), so claiming "Rekor pertamamu tersimpan!"
      // was false. A live finish always sets bestFinish first, so this
      // line only shows on staged shots.
      : 'Finis balapan untuk mencatat rekor pertamamu!';
    textPlain(bestLine, VIEW.width / 2, py + 398, 16, PALETTE.muted, 'center');
    const buttons = buttonRects(SCREEN_OVER);
    drawButton(buttons[0], true);
    drawButton(buttons[1], false);
    textPlain('Enter / klik BALAP LAGI', VIEW.width / 2, py + 508, 15, PALETTE.gold, 'center');
  }

  /** Paint one frame. `screen` is title/play/paused/over; `best` is the saved records. */
  function draw(state, screen, best) {
    if (decor === null || decor.track !== state.track) buildDecor(state.track);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = PALETTE.backdrop;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    if (screen === SCREEN_TITLE) {
      drawTitle(state, best);
      return;
    }
    // Camera follows the player, with trauma shake (visual only).
    const player = state.cars[0];
    const shx = shake > 0 ? (Math.sin(performance.now() * 0.09) * 9 + Math.sin(performance.now() * 0.043) * 6) * shake * shake : 0;
    const shy = shake > 0 ? (Math.cos(performance.now() * 0.077) * 9 + Math.sin(performance.now() * 0.051) * 6) * shake * shake : 0;
    const cam = { x: player.x - VIEW.width / 2 + shx, y: player.y - VIEW.height / 2 + shy };
    context.save();
    context.translate(-cam.x, -cam.y);
    drawGrass(cam);
    drawTrack(state.track);
    drawOil(state.oils, cam);
    drawPickups(state.pickups, cam);
    drawBarriers(state.barriers, cam);
    // Cars, sorted so the player draws last (on top).
    const sorted = [...state.cars].sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0));
    for (const car of sorted) drawCar(car, screen === SCREEN_PLAY);
    drawParticles(state.particles, cam);
    context.restore();
    drawHud(state, screen);
    drawCountdown(state);
    if (screen === SCREEN_PAUSED) drawPaused();
    else if (screen === SCREEN_OVER) drawResults(state, best);
  }

  function addShake(amount) {
    shake = Math.min(1, shake + amount);
  }
  function decayShake(dt) {
    shake = Math.max(0, shake - dt * 1.4);
  }

  resize();
  window.addEventListener('resize', resize);
  return { draw, addShake, decayShake, buttonRects, view };
}
