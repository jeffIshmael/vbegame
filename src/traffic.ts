import * as THREE from "three";
import type { World } from "./world";
import type { Edge } from "./graph";
import { angDiff, yawOf, type Car } from "./car";
import { SHAPES, bodyMat, lightMat } from "./models";

interface Npc { on: boolean; kind: number; e: Edge; fwd: boolean; s: number; x: number; z: number; yaw: number; v: number; max: number; lane: number; hit: number; kx: number; kz: number; spin: number; wait: number; color: THREE.Color; next: { e: Edge; fwd: boolean } | null }
const KINDS = ["sedan", "van", "kei"] as const, PAINT = [0xf2f3f5, 0xd5d9de, 0x9aa3ad, 0x23262d, 0x23262d, 0xf2f3f5, 0x274a86, 0x8d1f2b, 0x3d6b57, 0xc7b79a];

/** Ambient cars that follow the road network near the player. */
export class Traffic {
  group = new THREE.Group(); cars: Npc[] = []; private body: THREE.InstancedMesh[]; private lights: THREE.InstancedMesh[]; private side: number; private seed = 99;
  constructor(private world: World, count: number) {
    this.side = world.city.driveSide === "left" ? -1 : 1;
    this.body = KINDS.map(k => new THREE.InstancedMesh(SHAPES[k].body, bodyMat, count)); this.lights = KINDS.map(k => new THREE.InstancedMesh(SHAPES[k].lights, lightMat, count));
    for (const m of [...this.body, ...this.lights]) { m.frustumCulled = false; m.count = 0; this.group.add(m); }
    for (let i = 0; i < count; i++) this.cars.push({ on: false, kind: i % 5 < 3 ? 0 : i % 5 === 3 ? 1 : 2, e: null!, fwd: true, s: 0, x: 0, z: 0, yaw: 0, v: 0, max: 9 + this.rnd() * 5, lane: this.rnd(), hit: 0, kx: 0, kz: 0, spin: 0, wait: 0, color: new THREE.Color(PAINT[Math.floor(this.rnd() * PAINT.length)]), next: null });
  }
  private rnd() { return (this.seed = (this.seed * 16807) % 2147483647) / 2147483647; }
  private pose(n: Npc, ahead: number) {
    let e = n.e, fwd = n.fwd, s = n.s + (fwd ? ahead : -ahead);
    if (s < 0 || s > e.len) { const over = s < 0 ? -s : s - e.len; if (!n.next) n.next = this.pick(e, fwd); if (n.next) { ({ e, fwd } = n.next); s = fwd ? Math.min(over, e.len) : Math.max(0, e.len - over); } else s = Math.max(0, Math.min(e.len, s)); }
    const p = this.world.graph.at(e, s), k = fwd ? 1 : -1, w = e.width; let off: number;
    if (e.oneway) off = w > 7.5 ? (n.lane < .5 ? -1 : 1) * w * .22 : 0; else off = this.side * (w > 11 ? w * (n.lane < .5 ? .15 : .36) : w * .23);
    return { x: p.x - p.dz * k * off, z: p.z + p.dx * k * off };
  }
  private pick(e: Edge, fwd: boolean) {
    const k = fwd ? e.b : e.a, i = fwd ? e.x.length - 1 : 0, j = fwd ? i - 1 : 1, dx = e.x[i] - e.x[j], dz = e.z[i] - e.z[j], l = Math.hypot(dx, dz) || 1; let best: { e: Edge; fwd: boolean } | null = null, score = -1;
    for (const o of this.world.graph.nodes.get(k) ?? []) for (const f of [true, false]) {
      if ((f ? o.a : o.b) !== k || (!f && o.oneway) || o === e || !o.route) continue; const a = f ? 0 : o.x.length - 1, b = f ? 1 : a - 1, ox = o.x[b] - o.x[a], oz = o.z[b] - o.z[a], c = (ox * dx + oz * dz) / l / (Math.hypot(ox, oz) || 1); if (c < -.6) continue;
      const q = (1.2 + c) * (o.cls < 5 ? 3 : 1) * (.25 + this.rnd()); if (q > score) { score = q; best = { e: o, fwd: f }; }
    }
    return best;
  }
  private spawn(n: Npc, p: Car, min: number) {
    const a = this.rnd() * 6.283, r = min + this.rnd() * (330 - min), edges = [...this.world.graph.near(p.x + Math.cos(a) * r, p.z + Math.sin(a) * r, 0)].filter(e => e.route && e.len > 12 && (e.cls < 5 || this.rnd() < .12)); if (!edges.length) return;
    n.e = edges[Math.floor(this.rnd() * edges.length)]; n.fwd = n.e.oneway || this.rnd() < .5; n.s = this.rnd() * n.e.len; n.next = null; const q = this.pose(n, 0), t = this.pose(n, 5); const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d < min || d > 380 || this.cars.some(o => o.on && o !== n && Math.hypot(o.x - q.x, o.z - q.z) < 11)) return;
    n.x = q.x; n.z = q.z; n.yaw = yawOf(t.x - q.x, t.z - q.z); n.v = n.max * .7; n.on = true; n.hit = 0; n.wait = 0; n.spin = 0;
  }
  /** Moves everyone. Returns how hard the player hit another car, in m/s. */
  step(dt: number, p: Car, others: Car[], first = false): number {
    let bump = 0;
    for (const n of this.cars) {
      if (!n.on) { this.spawn(n, p, first ? 35 : 130); continue; }
      const dp = Math.hypot(n.x - p.x, n.z - p.z); if (dp > 420 || !this.world.graph.nodes.has(n.e.a) || (n.wait > 9 && dp > 70) || (n.hit > 7 && dp > 40)) { n.on = false; continue; }
      if (n.hit > 0) { n.hit += dt; n.x += n.kx * dt; n.z += n.kz * dt; const f = Math.exp(-2.6 * dt); n.kx *= f; n.kz *= f; n.yaw += n.spin * dt; n.spin *= f; const w = this.world.wall(n.x, n.z, 1.2); if (w) { n.x += w.nx * w.depth; n.z += w.nz * w.depth; } }
      else {
        const fx = -Math.sin(n.yaw), fz = -Math.cos(n.yaw); let lim = n.max; const see = (x: number, z: number, v: number) => { const dx = x - n.x, dz = z - n.z, f = dx * fx + dz * fz, r = Math.abs(dx * -fz + dz * fx); if (f > 0 && f < 9 + n.v * 1.3 && r < 1.7) lim = Math.min(lim, Math.max(0, f < 7 ? 0 : v + (f - 7) * .5)); };
        if (n.wait < 6) for (const o of this.cars) if (o !== n && o.on) see(o.x, o.z, Math.max(0, -Math.sin(o.yaw) * fx - Math.cos(o.yaw) * fz) * o.v);
        see(p.x, p.z, Math.max(0, p.vx * fx + p.vz * fz)); for (const o of others) see(o.x, o.z, Math.max(0, o.vx * fx + o.vz * fz));
        const t = this.pose(n, 3.5 + n.v * .5), a = angDiff(yawOf(t.x - n.x, t.z - n.z) - n.yaw); lim = Math.min(lim, Math.max(3, n.max - Math.abs(a) * 9));
        n.v += Math.max(-9 * dt, Math.min(3 * dt, lim - n.v)); n.wait = n.v < .5 ? n.wait + dt : Math.max(0, n.wait - dt); n.yaw += Math.max(-2 * dt, Math.min(2 * dt, a * 4 * dt)) * Math.min(1, n.v / 3 + .2);
        n.x -= Math.sin(n.yaw) * n.v * dt; n.z -= Math.cos(n.yaw) * n.v * dt; const adv = n.v * dt * Math.max(.2, Math.cos(a)); n.s += n.fwd ? adv : -adv;
        if (n.s < 0 || n.s > n.e.len) { const nx = n.next ?? this.pick(n.e, n.fwd); if (!nx) { n.on = dp < 60; n.fwd = !n.fwd; n.s = Math.max(0, Math.min(n.e.len, n.s)); continue; } const over = n.s < 0 ? -n.s : n.s - n.e.len; n.e = nx.e; n.fwd = nx.fwd; n.s = nx.fwd ? Math.min(over, nx.e.len) : Math.max(0, nx.e.len - over); n.next = null; }
      }
      if (dp < 9) bump = Math.max(bump, this.touch(n, p)); for (const o of others) if (Math.abs(o.x - n.x) + Math.abs(o.z - n.z) < 9) this.touch(n, o);
    }
    return bump;
  }
  private touch(n: Npc, c: Car) {
    let hit = 0; const fx = -Math.sin(n.yaw), fz = -Math.cos(n.yaw);
    for (const a of [1.3, -1.3]) for (const b of [1.3, -1.3]) {
      const dx = c.x + c.fx * a - n.x - fx * b, dz = c.z + c.fz * a - n.z - fz * b, d = Math.hypot(dx, dz) || .01; if (d > 1.9) continue; const nx = dx / d, nz = dz / d, vx = n.hit ? n.kx : fx * n.v, vz = n.hit ? n.kz : fz * n.v, v = c.push(nx, nz, (1.9 - d) * .6, a, .1, vx, vz);
      n.x -= nx * (1.9 - d) * .4; n.z -= nz * (1.9 - d) * .4; if (v > 1.5) { n.kx = vx - nx * v * .75; n.kz = vz - nz * v * .75; n.spin += (nx * fz - nz * fx) * Math.sign(b) * Math.min(2.5, v * .22); n.hit = n.hit || .01; n.v = 0; } hit = Math.max(hit, v);
    }
    return hit;
  }
  draw() {
    const m = new THREE.Matrix4(), c = [0, 0, 0]; for (const n of this.cars) if (n.on) { m.makeRotationY(n.yaw).setPosition(n.x, 0, n.z); const i = c[n.kind]++; this.body[n.kind].setMatrixAt(i, m); this.body[n.kind].setColorAt(i, n.color); this.lights[n.kind].setMatrixAt(i, m); }
    c.forEach((k, i) => { for (const q of [this.body[i], this.lights[i]]) { q.count = k; q.instanceMatrix.needsUpdate = true; } const ic = this.body[i].instanceColor; if (ic) ic.needsUpdate = true; });
  }
}
