// Automatic play test: a bot plays the built game at high speed in a hidden browser and must win.
// Usage: npm run build && npm run playtest -- [--game id] [--seeds 1,2,3] [--shots] [--size 1280x720] [--touch]
import { chromium } from "playwright-core"; import { preview } from "vite"; import { mkdirSync } from "node:fs";
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i < 0 ? d : process.argv[i + 1] ?? true; }, has = k => process.argv.includes("--" + k);
const game = arg("game", "night-taxi-tokyo"), seeds = String(arg("seeds", "1,2,3")).split(","), [w, h] = String(arg("size", "1280x720")).split("x").map(Number), tag = arg("tag", "");
const server = await preview({ preview: { port: 0 }, logLevel: "error" }), url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, channel: process.env.CHROME ? undefined : "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let failed = 0; if (has("shots")) mkdirSync("shots", { recursive: true });
const run = async seed => {
  const page = await browser.newPage({ viewport: { width: w, height: h }, hasTouch: has("touch"), isMobile: has("touch") }), errors = []; page.on("pageerror", e => errors.push(String(e))); page.on("console", m => { if (m.type() === "error" && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const t0 = Date.now(); await page.goto(`${url}?game=${game}&seed=${seed}&bot=1&ratio=1`); await page.waitForFunction(() => window.vbegame || !document.getElementById("error").hidden, null, { timeout: 90000 });
  if (!await page.evaluate(() => !!window.vbegame)) { console.log("did not start:", await page.textContent("#error")); failed++; return; }
  await page.evaluate(() => { window.vbegame.manual = true; }); const loaded = Date.now() - t0; let log = [], shot = 0, r;
  const snap = async n => { if (!has("shots") || seed !== seeds[0]) return; await page.evaluate(() => { const g = window.vbegame; for (let i = 0; i < 20; i++) { g.step(1 / 120); } g.view(1, 1); g.view(1 / 60, 1); }); const { data } = await (await page.context().newCDPSession(page)).send("Page.captureScreenshot", { format: "jpeg", quality: 88 }); (await import("node:fs")).writeFileSync(`shots/${tag}${n}.jpg`, Buffer.from(data, "base64")); };
  for (let k = 0; k < 90; k++) {
    r = await page.evaluate(async () => {
      const a = window.vbegame, t = performance.now(); let n = 0; const g = a.game();
      for (; n < 600 && g.phase !== "won" && g.phase !== "lost"; n++) { a.step(1 / 120); if (n % 30 === 0) a.world.update(g.car.x, g.car.z); if (n % 240 === 0) await new Promise(r => setTimeout(r)); }
      return { ms: (performance.now() - t) / n, phase: g.phase, left: Math.round(g.left), money: g.money, fares: g.fares, police: g.police.length, kmh: Math.round(g.car.speed * 3.6), target: g.target.name, dist: Math.round(Math.hypot(g.car.x - g.target.x, g.car.z - g.target.z)), route: g.path && Math.round(g.path.len - g.along), stats: g.stats, cars: a.traffic.cars.filter(c => c.on).length, x: Math.round(g.car.x), z: Math.round(g.car.z), time: g.time };
    });
    log.push(r); if (k % 3 === 0) await snap(String(shot++).padStart(2, "0")); if (r.phase === "won" || r.phase === "lost") break;
  }
  if (has("verbose")) for (const l of log) console.log(` ${l.time.toFixed(0)}s left ${l.left} ${l.phase} ${l.target} d=${l.dist} route=${l.route} ${l.kmh}km/h ¥${l.money} police ${l.police} cars ${l.cars} at ${l.x},${l.z} ${l.ms.toFixed(2)}ms`);
  const ok = r.phase === "won" && !errors.length; if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} seed ${seed}: ${r.phase}, ${r.money} earned, ${r.fares} fares, ${r.left}s left, ${r.stats.crashes} crashes, ${r.stats.busts} busts, top ${Math.round(r.stats.top * 3.6)} km/h, loaded in ${loaded} ms, ${r.ms.toFixed(2)} ms per step`); for (const e of new Set(errors)) console.log("  error:", e); await page.close();
};
if (has("shots")) await run(seeds[0]); else await Promise.all(seeds.map(run));
await browser.close(); await server.close(); process.exit(failed ? 1 : 0);
