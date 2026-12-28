import { NOROUTE, ONEWAY, type Roads } from "./tile";

export interface Edge { id: number; x: Float32Array; z: Float32Array; s: Float32Array; len: number; width: number; cls: number; oneway: boolean; route: boolean; a: number; b: number }
export interface Spot { edge: Edge; s: number; dist: number; x: number; z: number; dx: number; dz: number }
export interface Path { x: number[]; z: number[]; s: number[]; len: number; complete: boolean }
const key = (x: number, z: number) => (Math.round(x * 4) + 100000) * 200000 + Math.round(z * 4) + 100000;
const CELL = 100, ck = (x: number, z: number) => (Math.floor(x / CELL) + 2048) * 4096 + Math.floor(z / CELL) + 2048;
const SPEED = [20, 16, 15, 13, 11, 8, 7, 5];

/** The drivable network of every loaded tile. */
export class Graph {
  nodes = new Map<number, Edge[]>(); private cells = new Map<number, Set<Edge>>(); private byTile = new Map<string, Edge[]>(); private n = 0;

  addTile(id: string, r: Roads, cx: number, cz: number, unit: number) {
    const list: Edge[] = [];
    for (let i = 0, p = 0; i < r.count.length; p += r.count[i++]) {
      if (r.flags[i] & 2) continue; const n = r.count[i], x = new Float32Array(n), z = new Float32Array(n), s = new Float32Array(n);
      for (let k = 0; k < n; k++) { x[k] = r.xy[(p + k) * 2] * unit + cx; z[k] = r.xy[(p + k) * 2 + 1] * unit + cz; if (k) s[k] = s[k - 1] + Math.hypot(x[k] - x[k - 1], z[k] - z[k - 1]); }
      if (s[n - 1] < .2) continue;
      const e: Edge = { id: this.n++, x, z, s, len: s[n - 1], width: r.width[i] / 10, cls: r.cls[i], oneway: !!(r.flags[i] & ONEWAY), route: !(r.flags[i] & NOROUTE), a: key(x[0], z[0]), b: key(x[n - 1], z[n - 1]) };
      list.push(e); for (const k of new Set([e.a, e.b])) { const o = this.nodes.get(k); if (o) o.push(e); else this.nodes.set(k, [e]); }
      this.each(e, c => { let q = this.cells.get(c); if (!q) this.cells.set(c, q = new Set()); q.add(e); });
    }
    this.byTile.set(id, list);
  }
  removeTile(id: string) {
    for (const e of this.byTile.get(id) ?? []) {
      for (const k of new Set([e.a, e.b])) { const o = this.nodes.get(k)?.filter(q => q !== e); if (o?.length) this.nodes.set(k, o); else this.nodes.delete(k); }
      this.each(e, c => this.cells.get(c)?.delete(e));
    }
    this.byTile.delete(id);
  }
  private each(e: Edge, f: (c: number) => void) {
    const seen = new Set<number>();
    for (let i = 1; i < e.x.length; i++) { const l = e.s[i] - e.s[i - 1], n = Math.ceil(l / 40) || 1; for (let k = 0; k <= n; k++) seen.add(ck(e.x[i - 1] + (e.x[i] - e.x[i - 1]) * k / n, e.z[i - 1] + (e.z[i] - e.z[i - 1]) * k / n)); }
    seen.forEach(f);
  }
  near(x: number, z: number, r: number) { const out = new Set<Edge>(); for (let i = -r; i <= r; i += CELL) for (let j = -r; j <= r; j += CELL) this.cells.get(ck(x + i, z + j))?.forEach(e => out.add(e)); return out; }
  at(e: Edge, s: number) {
    let i = 1; while (i < e.s.length - 1 && e.s[i] < s) i++; const l = e.s[i] - e.s[i - 1] || 1, t = Math.max(0, Math.min(1, (s - e.s[i - 1]) / l));
    return { x: e.x[i - 1] + (e.x[i] - e.x[i - 1]) * t, z: e.z[i - 1] + (e.z[i] - e.z[i - 1]) * t, dx: (e.x[i] - e.x[i - 1]) / l, dz: (e.z[i] - e.z[i - 1]) / l };
  }
  /** Closest point on the road network. */
  snap(x: number, z: number, ok: (e: Edge) => boolean = () => true, r = 100): Spot | null {
    let best: Spot | null = null;
    for (const e of this.near(x, z, r)) if (ok(e)) for (let i = 1; i < e.x.length; i++) {
      const dx = e.x[i] - e.x[i - 1], dz = e.z[i] - e.z[i - 1], l = e.s[i] - e.s[i - 1] || 1e-6, t = Math.max(0, Math.min(1, ((x - e.x[i - 1]) * dx + (z - e.z[i - 1]) * dz) / (l * l))), px = e.x[i - 1] + dx * t, pz = e.z[i - 1] + dz * t, d = Math.hypot(x - px, z - pz);
      if (!best || d < best.dist) best = { edge: e, s: e.s[i - 1] + l * t, dist: d, x: px, z: pz, dx: dx / l, dz: dz / l };
    }
    return best;
  }
  /** Quickest legal route. If the goal's tile is not loaded yet, goes as close as it can. */
  route(from: Spot, to: { x: number; z: number; spot?: Spot | null }, hx = 0, hz = 0): Path | null {
    type N = { k: number; g: number; f: number; prev: N | null; e: Edge; fwd: boolean };
    const goal = to.spot ?? null, H = (x: number, z: number) => Math.hypot(x - to.x, z - to.z) / 15, heap: N[] = [], done = new Map<number, number>(); let best: N | null = null, bestH = 1e18, final: N | null = null, finalCost = 1e18;
    const push = (n: N) => { let i = heap.push(n) - 1; while (i) { const p = (i - 1) >> 1; if (heap[p].f <= n.f) break; heap[i] = heap[p]; i = p; } heap[i] = n; };
    const pop = () => { const t = heap[0], n = heap.pop()!; if (heap.length) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1].f < heap[c].f) c++; if (heap[c].f >= n.f) break; heap[i] = heap[c]; i = c; } heap[i] = n; } return t; };
    const pos = (e: Edge, fwd: boolean) => fwd ? [e.x[e.x.length - 1], e.z[e.z.length - 1]] : [e.x[0], e.z[0]];
    const step = (e: Edge, fwd: boolean, g: number, prev: N | null, from0?: number) => {
      const v = SPEED[e.cls]; const s0 = from0 ?? (fwd ? 0 : e.len);
      if (goal && goal.edge === e && (fwd ? goal.s >= s0 : goal.s <= s0)) { const c = g + Math.abs(goal.s - s0) / v; if (c < finalCost) { finalCost = c; final = { k: 0, g: c, f: c, prev, e, fwd }; } }
      const [x, z] = pos(e, fwd), k = fwd ? e.b : e.a, G = g + Math.abs((fwd ? e.len : 0) - s0) / v + .6; if ((done.get(k) ?? 1e18) <= G) return; push({ k, g: G, f: G + H(x, z), prev, e, fwd });
    };
    const E = from.edge, dot = from.dx * hx + from.dz * hz; step(E, true, dot < -.3 ? 6 : 0, null, from.s); if (!E.oneway) step(E, false, dot > .3 ? 6 : 0, null, from.s);
    for (let it = 0; heap.length && it < 30000; it++) {
      const n = pop(); if (n.g >= finalCost) break; if ((done.get(n.k) ?? 1e18) <= n.g) continue; done.set(n.k, n.g);
      const h = n.f - n.g; if (h < bestH) { bestH = h; best = n; }
      for (const e of this.nodes.get(n.k) ?? []) { if (e === n.e || !e.route) continue; if (e.a === n.k) step(e, true, n.g, n); if (e.b === n.k && !e.oneway) step(e, false, n.g, n); }
    }
    const end = final ?? best; if (!end) return null;
    const chain: N[] = []; for (let n: N | null = end; n; n = n.prev) chain.push(n); chain.reverse();
    const x: number[] = [from.x], z: number[] = [from.z];
    chain.forEach((n, i) => { const e = n.e, s0 = i ? (n.fwd ? 0 : e.len) : from.s, s1 = final && i === chain.length - 1 ? goal!.s : n.fwd ? e.len : 0; const ks = [...e.s.keys()]; if (!n.fwd) ks.reverse(); for (const k of ks) if (n.fwd ? e.s[k] > s0 && e.s[k] < s1 : e.s[k] < s0 && e.s[k] > s1) { x.push(e.x[k]); z.push(e.z[k]); } const p = this.at(e, s1); x.push(p.x); z.push(p.z); });
    const s = [0]; for (let i = 1; i < x.length; i++) s.push(s[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]));
    return { x, z, s, len: s[s.length - 1], complete: !!final };
  }
}
export function pathAt(p: Path, s: number) { let i = 1; while (i < p.s.length - 1 && p.s[i] < s) i++; const l = p.s[i] - p.s[i - 1] || 1, t = Math.max(0, Math.min(1, (s - p.s[i - 1]) / l)); return { x: p.x[i - 1] + (p.x[i] - p.x[i - 1]) * t, z: p.z[i - 1] + (p.z[i] - p.z[i - 1]) * t, dx: (p.x[i] - p.x[i - 1]) / l, dz: (p.z[i] - p.z[i - 1]) / l }; }
/** Where along the path a point is, searching near the last known position. */
export function pathSnap(p: Path, x: number, z: number, s0: number, ahead = 90) {
  let best = 1e9, s = s0; for (let i = 1; i < p.s.length; i++) { if (p.s[i] < s0 - 25) continue; if (p.s[i - 1] > s0 + ahead) break; const dx = p.x[i] - p.x[i - 1], dz = p.z[i] - p.z[i - 1], l2 = dx * dx + dz * dz || 1e-6, t = Math.max(0, Math.min(1, ((x - p.x[i - 1]) * dx + (z - p.z[i - 1]) * dz) / l2)), d = Math.hypot(x - p.x[i - 1] - dx * t, z - p.z[i - 1] - dz * t); if (d < best) { best = d; s = p.s[i - 1] + Math.sqrt(l2) * t; } }
  return { s, dist: best };
}
