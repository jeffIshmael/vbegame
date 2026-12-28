import type { Game } from "./game";
import { angDiff } from "./car";

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export class Hud {
  private map = $<HTMLCanvasElement>("map"); private g = this.map.getContext("2d")!; private t = 0; private noteAt = 0; private cache = new Map<string, string>();
  private set(id: string, v: string) { if (this.cache.get(id) !== v) { this.cache.set(id, v); $(id).textContent = v; } }
  reset() { this.cache.clear(); this.t = 0; this.noteAt = 0; $("note").className = ""; }
  update(g: Game, dt: number, guideYaw: number) {
    const m = g.spec.mission, s = Math.ceil(g.left); this.set("clock", `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`); $("clock").classList.toggle("low", s <= 20);
    this.set("money", m.currency + g.money.toLocaleString("en")); this.set("goal", `of ${m.currency}${m.target.toLocaleString("en")}`); $("bar").style.transform = `scaleX(${Math.min(1, g.money / m.target)})`;
    this.set("speed", String(Math.round(Math.abs(g.car.speed) * 3.6)));
    const left = g.path ? Math.max(0, g.path.len - g.along) + (g.path.complete ? 0 : Math.hypot(g.target.x - g.path.x.at(-1)!, g.target.z - g.path.z.at(-1)!)) : Math.hypot(g.car.x - g.target.x, g.car.z - g.target.z);
    this.set("what", g.phase === "drop" ? "Drop off at" : "Pick up"); this.set("where", g.target.name); this.set("dist", left < 1000 ? `${Math.round(left / 10) * 10} m` : `${(left / 1000).toFixed(1)} km`); if (left < 45 && Math.abs(g.car.speed) > 4.5) this.set("dist", "Slow down and stop");
    $("arrow").style.transform = `rotate(${-angDiff(g.guide() - guideYaw)}rad)`; $("chase").hidden = !g.police.length; $("bust").style.transform = `scaleX(${Math.min(1, g.bust / 2.2)})`;
    const n = g.notes.shift(); if (n) { $("note").textContent = n.text; $("note").className = "on " + n.kind; this.noteAt = 3; } else if ((this.noteAt -= dt) < 0) $("note").className = "";
    if ((this.t -= dt) < 0) { this.t = .1; this.draw(g); }
  }
  private draw(g: Game) {
    const c = this.g, W = this.map.width, k = W / 460, car = g.car; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, W); c.save(); c.beginPath(); c.arc(W / 2, W / 2, W / 2 - 2, 0, 7); c.clip(); c.fillStyle = "#0b1230"; c.fillRect(0, 0, W, W);
    c.translate(W / 2, W * .62); c.rotate(car.yaw); c.scale(k, k); c.translate(-car.x, -car.z); c.lineCap = c.lineJoin = "round"; const e = [...g.world.graph.near(car.x, car.z, 300)];
    for (const [big, col] of [[false, "#33406f"], [true, "#6474b8"]] as [boolean, string][]) { c.strokeStyle = col; c.lineWidth = big ? 11 : 5; c.beginPath(); for (const q of e) if (q.cls < 5 === big) { c.moveTo(q.x[0], q.z[0]); for (let i = 1; i < q.x.length; i++) c.lineTo(q.x[i], q.z[i]); } c.stroke(); }
    if (g.path) { c.strokeStyle = "#36e0c8"; c.lineWidth = 10; c.beginPath(); c.moveTo(car.x, car.z); for (let i = 0; i < g.path.x.length; i++) if (g.path.s[i] > g.along) c.lineTo(g.path.x[i], g.path.z[i]); c.stroke(); }
    const dot = (x: number, z: number, col: string, r: number) => { const dx = x - car.x, dz = z - car.z, d = Math.hypot(dx, dz), q = Math.min(1, 205 / (d || 1)); c.fillStyle = col; c.strokeStyle = "#fff"; c.lineWidth = 4; c.beginPath(); c.arc(car.x + dx * q, car.z + dz * q, r, 0, 7); c.fill(); c.stroke(); };
    dot(g.target.x, g.target.z, g.phase === "drop" ? "#36e0c8" : "#ff5fa2", 14); for (const p of g.police) dot(p.car.x, p.car.z, Math.floor(g.time * 4) % 2 ? "#ff3048" : "#3d7bff", 11); c.restore();
    c.save(); c.translate(W / 2, W * .62); c.scale(k, k); c.fillStyle = "#ffd22e"; c.strokeStyle = "#0b1230"; c.lineWidth = 4; c.beginPath(); c.moveTo(0, -20); c.lineTo(13, 14); c.lineTo(0, 7); c.lineTo(-13, 14); c.closePath(); c.fill(); c.stroke(); c.restore();
  }
}
