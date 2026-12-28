import type { World } from "./world";
import { pathAt, pathSnap, type Path } from "./graph";

export interface Input { throttle: number; brake: number; steer: number; hand: boolean }
export interface CarSpec { top: number; accel: number; grip: number } // m/s, m/s², m/s²
export const angDiff = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export const yawOf = (dx: number, dz: number) => Math.atan2(-dx, -dz);

/** Arcade car physics on a flat ground plane. Yaw 0 points north; positive steer turns right. */
export class Car {
  x = 0; z = 0; yaw = 0; vx = 0; vz = 0; steer = 0; spin = 0; slip = 0; impact = 0; roll = 0; pitch = 0; wheel = 0; hitX = 0; hitZ = 0;
  constructor(public spec: CarSpec) {}
  get fx() { return -Math.sin(this.yaw); } get fz() { return -Math.cos(this.yaw); }
  get speed() { return this.vx * this.fx + this.vz * this.fz; }
  place(x: number, z: number, yaw: number) { this.x = x; this.z = z; this.yaw = yaw; this.vx = this.vz = this.spin = this.steer = 0; }
  step(dt: number, i: Input, world: World, drag = 0) {
    const fx = this.fx, fz = this.fz, rx = -fz, rz = fx; let f = this.vx * fx + this.vz * fz, r = this.vx * rx + this.vz * rz; const { top, accel, grip } = this.spec, f0 = f;
    this.steer += Math.max(-dt * 5, Math.min(dt * 5, i.steer - this.steer));
    if (i.throttle > 0) f += (f < 0 ? 16 : accel * Math.max(0, 1 - (f / top) ** 2)) * i.throttle * dt;
    if (i.brake > 0) f = f > .4 ? Math.max(0, f - 17 * i.brake * dt) : Math.max(-9, f - 6 * i.brake * dt);
    if (i.hand) f -= Math.sign(f) * Math.min(Math.abs(f), 5.5 * dt);
    f -= f * (.035 + drag) * dt; if (!i.throttle && !i.brake) f -= Math.sign(f) * Math.min(Math.abs(f), 1.6 * dt);
    const v = Math.abs(f), lock = .58 / (1 + v * .055), g = grip * (i.hand ? 1.25 : 1); let want = f * Math.tan(this.steer * lock) / 2.6; const cap = g / Math.max(v, 3); want = Math.max(-cap, Math.min(cap, want)); if (i.hand && v > 6) want *= 1.45;
    this.spin += (want - this.spin) * Math.min(1, dt * (i.hand ? 5 : 11)); this.yaw -= this.spin * dt;
    r *= Math.exp(-(i.hand ? 1.3 : 7.5) * dt); this.slip = Math.abs(r);
    const nx = this.fx, nz = this.fz; // velocity keeps its direction for a moment as the nose turns, which is the drift
    const k = i.hand ? .25 : .8, ax = fx + (nx - fx) * k, az = fz + (nz - fz) * k; this.vx = ax * f + rx * r; this.vz = az * f + rz * r;
    this.x += this.vx * dt; this.z += this.vz * dt; this.impact = 0; this.wheel += f * dt / .33;
    this.roll += ((this.spin * f) * -.0045 - this.roll) * Math.min(1, dt * 7); this.pitch += ((f - f0) / dt * .0032 - this.pitch) * Math.min(1, dt * 7);
    for (const o of [1.35, -1.35]) for (let n = 0; n < 2; n++) {
      const cx = this.x + this.fx * o, cz = this.z + this.fz * o, h = world.wall(cx, cz, .98); if (!h) break; this.push(h.nx, h.nz, h.depth, o, .25);
    }
  }
  /** Resolve a contact at offset o along the body. */
  push(nx: number, nz: number, depth: number, o: number, bounce: number, ovx = 0, ovz = 0) {
    this.x += nx * depth; this.z += nz * depth; const vn = (this.vx - ovx) * nx + (this.vz - ovz) * nz; if (vn >= 0) return 0;
    this.vx -= nx * vn * (1 + bounce); this.vz -= nz * vn * (1 + bounce); const t = 1 - Math.min(.25, -vn * .015); this.vx *= t; this.vz *= t;
    this.yaw += (this.fx * nz - this.fz * nx) * -Math.sign(o) * Math.min(.05, -vn * .006); this.impact = Math.max(this.impact, -vn); this.hitX = nx; this.hitZ = nz; return -vn;
  }
}

/** Follows a path. Used by the police and by the test bot. */
export class Driver {
  s = 0; stuck = 0;
  input: Input = { throttle: 0, brake: 0, steer: 0, hand: false };
  follow(c: Car, p: Path, dt: number, max: number, stopAtEnd: boolean, lane = 1.6): number {
    const at = pathSnap(p, c.x, c.z, this.s); this.s = at.s; const v = Math.max(0, c.speed), look = this.s + 5.5 + v * .42, t = pathAt(p, look);
    let tx = t.x + t.dz * lane, tz = t.z - t.dx * lane; // left-hand side
    this.aim(c, tx, tz, dt); let limit = max; const h = pathAt(p, this.s);
    for (let d = 6; d < 90; d += 7) { const q = pathAt(p, this.s + d), a = Math.abs(angDiff(yawOf(q.dx, q.dz) - yawOf(h.dx, h.dz))); if (a > .3) limit = Math.min(limit, Math.sqrt(Math.max(5.5, 21 - a * 11) ** 2 + 2 * 9 * Math.max(0, d - 9))); }
    if (stopAtEnd) limit = Math.min(limit, Math.sqrt(2 * 8 * Math.max(0, p.len - this.s - 2)));
    if (Math.abs(angDiff(yawOf(tx - c.x, tz - c.z) - c.yaw)) > .9) limit = Math.min(limit, 6);
    this.pace(v, limit); return at.dist;
  }
  aim(c: Car, tx: number, tz: number, dt: number) {
    const a = angDiff(yawOf(tx - c.x, tz - c.z) - c.yaw); this.input.steer = Math.max(-1, Math.min(1, -a * 2.6));
    if (this.stuck < 0) { this.stuck += dt; this.input.steer *= -1; } else if (Math.abs(c.speed) < 1.2 && this.input.throttle > .3) { if ((this.stuck += dt) > 1.1) this.stuck = -1.3; } else this.stuck = Math.max(0, this.stuck - dt);
  }
  pace(v: number, limit: number) { if (this.stuck < 0) { this.input.throttle = 0; this.input.brake = 1; return; } this.input.throttle = v < limit ? Math.min(1, (limit - v) * .5 + .15) : 0; this.input.brake = v > limit + 1 ? Math.min(1, (v - limit) * .25) : 0; }
}
