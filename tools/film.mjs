#!/usr/bin/env node
// Films a level being played, for the README: real pointer input, the game's own clock stepped frame by frame.
//   node tools/film.mjs [--stage 0] [--out docs/screens/play.gif] [--w 390 --h 780] [--width 270] [--every 5] [--colors 96] [--dither none]
// The throws are the stage's stored solution, made with the pointer the way a player makes them: press, pull back,
// let go. One picture is taken every `every` frames of the game (60 a second), so the film runs at 60 / every
// pictures a second, and rests on its last picture before it starts over.
// Needs Chrome (see tools/lib/browser.mjs) and ffmpeg. The frames are left in artifacts/visual/film/.
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
import { startServer, launch, ROOT } from './lib/browser.mjs';

const flags = {}; for (let i = 2; i < process.argv.length; i += 2) flags[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const W = +(flags.w || 390), H = +(flags.h || 780), stage = +(flags.stage || 0), every = +(flags.every || 5), width = +(flags.width || 270), colors = +(flags.colors || 96);
const out = path.resolve(ROOT, flags.out || 'docs/screens/play.gif'), dir = path.join(ROOT, 'artifacts/visual/film');
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });

const srv = await startServer(), browser = await launch('webgl');
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 }), page = await ctx.newPage();
await page.addInitScript(() => { globalThis.__TERD_TEST__ = true; globalThis.__TERD_BACKEND__ = 'webgl'; });
await page.goto(srv.origin + '/dist/index.html');
await page.evaluate(async () => { await globalThis.__terd.ready; });
const T = (fn, arg) => page.evaluate(fn, arg);
let n = 0;
const snap = async () => { fs.writeFileSync(path.join(dir, `f${String(n++).padStart(4, '0')}.jpg`), await page.screenshot({ type: 'jpeg', quality: 93 })); };
/** Steps the game `frames` frames, taking a picture every `every`. */
const roll = async (frames) => { let s = null; for (let i = 0; i < frames; i += every) { s = await T((k) => globalThis.__terd.frame(k), every); await snap(); } return s; };

await T((i) => { globalThis.__terd.goto(i); globalThis.__terd.skipIntro(); }, stage);
await T(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
await roll(20);
const shots = await T(() => globalThis.__terd.solution());
for (const shot of shots) {
  let s = await T(() => globalThis.__terd.state());
  if (s.phase !== 'aim' && s.phase !== 'ready') break;
  if (shot.kind != null && s.kind !== shot.kind) { const tile = page.locator('#ammo-' + shot.kind); if (await tile.count()) { await tile.click(); await roll(12); } }
  // press, pull back and down to the shot's angle and power, hold a moment, let go
  const sx = Math.round(W * 0.62), sy = Math.round(H * 0.42);
  await page.mouse.move(sx, sy); await page.mouse.down();
  const range = (await T(() => globalThis.__terd.aim())).maxPx;
  const ex = sx - shot.power * range * Math.cos(shot.angle), ey = sy + shot.power * range * Math.sin(shot.angle);
  for (let i = 1; i <= 9; i += 1) { const k = 1 - (1 - i / 9) ** 2; await page.mouse.move(sx + (ex - sx) * k, sy + (ey - sy) * k); await roll(every); }
  await roll(18);
  await page.mouse.up();
  // the flight, the special move on the frame the solution names, and what falls afterwards
  let tapAt = Number.isInteger(shot.tapFrame) && shot.tapFrame >= 0 ? shot.tapFrame : -1;
  for (let f = 0; f < 900; f += every) {
    if (tapAt >= f && tapAt < f + every) {                                  // the tap falls among this picture's frames
      if (tapAt > f) await T((k) => globalThis.__terd.frame(k), tapAt - f);
      await page.mouse.click(Math.round(W * 0.5), Math.round(H * 0.4));
      s = await T((k) => globalThis.__terd.frame(k), f + every - tapAt);
      await snap(); tapAt = -1;
    } else s = await roll(every);
    if (s.result || s.phase === 'aim' || s.phase === 'ready') break;
  }
  await roll(16);
  if (s.result) break;
}
// the cheer, then the sheet: until its stars are lit and the score has stopped counting, and a moment more
for (let f = 0, still = 0, last = ''; f < 900 && still < 20; f += every) {
  await roll(every);
  const now = await T(() => { const sheet = document.getElementById('result'); return sheet.hidden ? '' : `${document.querySelectorAll('#rating .star.on').length}:${document.getElementById('final-score').textContent}`; });
  still = now && now === last ? still + every : 0; last = now;
}
await roll(30);
const end = await T(() => globalThis.__terd.state());
await browser.close(); srv.close && srv.close();

fs.mkdirSync(path.dirname(out), { recursive: true });
const fps = 60 / every, dither = flags.dither || 'none';
const filter = `scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=${dither}:diff_mode=rectangle`;
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(dir, 'f%04d.jpg'), '-vf', filter, '-final_delay', '250', out]);
console.log(`${path.relative(ROOT, out)}: ${n} pictures at ${fps} a second (${(n / fps).toFixed(1)} s), ${(fs.statSync(out).size / 1e6).toFixed(2)} MB; the game ended ${end.result ? (end.result.won ? `won with ${end.result.stars} stars` : 'lost') : 'unfinished'}`);
