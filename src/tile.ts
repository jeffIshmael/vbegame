/**
 * City tile format (written by tools/bake_city.py) and the geometry built from it.
 * Coordinates: x = east, z = south, in quarter metres relative to the tile centre.
 */
export const ONEWAY = 1, ELEVATED = 2, NOROUTE = 4;
export const CELLS = 8;      // building meshes are split into CELLS x CELLS per tile
export const GRID = 40;      // collision grid is GRID x GRID per tile
export const TALL = 40, MID = 14; // metres
export const DECK_Y = 9.5;

export interface Roads { count: Uint16Array; cls: Uint8Array; flags: Uint8Array; width: Uint8Array; xy: Int16Array }
export interface Mesh { pos: Int16Array; nrm: Int8Array; idx: Uint32Array }
export interface CellMesh extends Mesh { cell: number; mid: boolean }
export interface TileData {
  roads: Roads;
  tall: Mesh | null;
  cells: CellMesh[];
  polys: { pos: Float32Array; kind: Float32Array; idx: Uint32Array };
  road: { pos: Float32Array; a: Float32Array; b: Float32Array; idx: Uint32Array; walkIdx: Uint32Array };
  deck: { pos: Float32Array; col: Float32Array; idx: Uint32Array } | null;
  lamps: Float32Array;       // x, z pairs
  trees: Float32Array;       // x, z, size triples
  segs: Int16Array;          // wall segments x1 z1 x2 z2
  gridStart: Uint32Array; gridSeg: Uint32Array;
  buildings: number;
}

class Grow {
  a: Float32Array; n = 0;
  constructor(cap = 4096) { this.a = new Float32Array(cap); }
  push(...v: number[]) {
    if (this.n + v.length > this.a.length) { const b = new Float32Array(this.a.length * 2); b.set(this.a); this.a = b; }
    for (const x of v) this.a[this.n++] = x;
  }
  done() { return this.a.slice(0, this.n); }
}

/** Triangulate a simple ring; fast paths cover most buildings. */
type Tri = (ring: number[][]) => number[][];

export function buildTile(buf: ArrayBuffer, unit: number, tileSize: number, triangulate: Tri): TileData {
  const head = new Uint32Array(buf, 0, 8);
  if (head[0] !== 2) throw new Error("Unknown tile version " + head[0]);
  const [, nB, nBV, nR, nRV, nP, nPV, nI] = head;
  let o = 32;
  const u32 = (n: number) => { const r = new Uint32Array(buf, o, n); o += n * 4; return r; };
  const u16 = (n: number) => { const r = new Uint16Array(buf, o, n); o += n * 2; return r; };
  const u8 = (n: number) => { const r = new Uint8Array(buf, o, n); o += n; return r; };
  const planes = (n: number) => {
    const out = new Int16Array(n * 2), lo = u8(n * 2), hi = u8(n * 2);
    for (let axis = 0; axis < 2; axis++) for (let i = 0, v = 0, k = axis * n; i < n; i++, k++) {
      v = (v + (((lo[k] | (hi[k] << 8)) << 16) >> 16)) | 0; out[i * 2 + axis] = v;
    }
    return out;
  };
  const pIdx = u32(nI), pN = u32(nP), pI = u32(nP), bN = u16(nB), bH = u16(nB), rN = u16(nR);
  const bv = planes(nBV), rv = planes(nRV), pv = planes(nPV);
  const roads: Roads = { cls: u8(nR).slice(), flags: u8(nR).slice(), width: u8(nR).slice(), count: rN.slice(), xy: rv };
  const pKind = u8(nP);
  const half = tileSize / 2;

  // ---- buildings: count first, then fill compact arrays
  const cellOf = new Int32Array(nB); const groups = new Map<number, { v: number; t: number; list: number[]; at: number[] }>();
  const cs = tileSize / CELLS;
  for (let b = 0, p = 0; b < nB; p += bN[b++]) {
    const h = bH[b] / 4; let key = 0; // tall
    if (h < TALL) {
      const cx = Math.min(CELLS - 1, Math.max(0, Math.floor((bv[p * 2] * unit + half) / cs)));
      const cz = Math.min(CELLS - 1, Math.max(0, Math.floor((bv[p * 2 + 1] * unit + half) / cs)));
      key = 1 + (cz * CELLS + cx) * 2 + (h >= MID ? 1 : 0);
    }
    cellOf[b] = key; let g = groups.get(key); if (!g) groups.set(key, g = { v: 0, t: 0, list: [], at: [] });
    g.v += bN[b] * 5; g.t += bN[b] * 2 + bN[b] - 2; g.list.push(b); g.at.push(p);
  }
  const make = (g: { v: number; t: number; list: number[]; at: number[] }): Mesh => {
    const pos = new Int16Array(g.v * 4), nrm = new Int8Array(g.v * 4), idx = new Uint32Array(g.t * 3); let v = 0, t = 0;
    const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, seed: number, h: number) => {
      pos[v * 4] = x; pos[v * 4 + 1] = y; pos[v * 4 + 2] = z; pos[v * 4 + 3] = h;
      nrm[v * 4] = nx * 127; nrm[v * 4 + 1] = ny * 127; nrm[v * 4 + 2] = nz * 127; nrm[v * 4 + 3] = seed; return v++;
    };
    g.list.forEach((b, k) => {
      const p = g.at[k], n = bN[b], h = bH[b], seed = ((bv[p * 2] * 31 + bv[p * 2 + 1] * 17) & 127), ring: number[][] = [];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, x1 = bv[(p + i) * 2], z1 = bv[(p + i) * 2 + 1], x2 = bv[(p + j) * 2], z2 = bv[(p + j) * 2 + 1];
        ring.push([x1, z1]); const dx = x2 - x1, dz = z2 - z1, l = Math.hypot(dx, dz) || 1, nx = dz / l, nz = -dx / l;
        const a = put(x1, 0, z1, nx, 0, nz, seed, h); put(x1, h, z1, nx, 0, nz, seed, h); put(x2, h, z2, nx, 0, nz, seed, h); put(x2, 0, z2, nx, 0, nz, seed, h);
        idx.set([a, a + 1, a + 2, a, a + 2, a + 3], t); t += 6;
      }
      const base = v; for (const [x, z] of ring) put(x, h, z, 0, 1, 0, seed, h);
      const tris = n === 3 ? [[0, 1, 2]] : triangulate(ring);
      for (const [a, b2, c] of tris) {
        const A = ring[a], B = ring[b2], C = ring[c], s = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
        idx[t] = base + a; idx[t + 1] = base + (s > 0 ? c : b2); idx[t + 2] = base + (s > 0 ? b2 : c); t += 3;
      }
    });
    return { pos, nrm, idx: idx.slice(0, t) };
  };
  let tall: Mesh | null = null; const cells: CellMesh[] = [];
  for (const [key, g] of groups) { const m = make(g); if (!key) tall = m; else cells.push({ ...m, cell: (key - 1) >> 1, mid: !!((key - 1) & 1) }); }

  // ---- collision grid
  const segs = new Int16Array(nBV * 4), counts = new Uint32Array(GRID * GRID + 1), gs = tileSize / GRID / unit, off = half / unit;
  const clampG = (v: number) => Math.min(GRID - 1, Math.max(0, Math.floor((v + off) / gs)));
  const span = (i: number, f: (c: number) => void) => {
    const x0 = clampG(Math.min(segs[i * 4], segs[i * 4 + 2])), x1 = clampG(Math.max(segs[i * 4], segs[i * 4 + 2]));
    const z0 = clampG(Math.min(segs[i * 4 + 1], segs[i * 4 + 3])), z1 = clampG(Math.max(segs[i * 4 + 1], segs[i * 4 + 3]));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) f(z * GRID + x);
  };
  for (let b = 0, p = 0; b < nB; p += bN[b++]) for (let i = 0; i < bN[b]; i++) {
    const j = p + (i + 1) % bN[b], k = p + i; segs[k * 4] = bv[k * 2]; segs[k * 4 + 1] = bv[k * 2 + 1]; segs[k * 4 + 2] = bv[j * 2]; segs[k * 4 + 3] = bv[j * 2 + 1];
    span(k, c => counts[c + 1]++);
  }
  for (let i = 0; i < GRID * GRID; i++) counts[i + 1] += counts[i];
  const fill = counts.slice(), gridSeg = new Uint32Array(counts[GRID * GRID]);
  for (let k = 0; k < nBV; k++) span(k, c => { gridSeg[fill[c]++] = k; });

  // ---- water and parks
  const pp = new Float32Array(nPV * 3), kind = new Float32Array(nPV), idx = new Uint32Array(nI); const trees = new Grow();
  for (let i = 0; i < nPV; i++) { pp[i * 3] = pv[i * 2] * unit; pp[i * 3 + 2] = pv[i * 2 + 1] * unit; }
  let rnd = 12345; const rand = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647;
  let idxAt = 0; // parks first, so ponds draw on top
  for (const pass of [1, 0]) for (let k = 0, v0 = 0, i0 = 0; k < nP; v0 += pN[k], i0 += pI[k], k++) {
    if (pKind[k] !== pass) continue;
    for (let i = 0; i < pN[k]; i++) kind[v0 + i] = pKind[k];
    for (let i = 0; i < pI[k]; i += 3) {
      const a = pIdx[i0 + i] + v0, b = pIdx[i0 + i + 1] + v0, c = pIdx[i0 + i + 2] + v0; idx[idxAt++] = a; idx[idxAt++] = b; idx[idxAt++] = c;
      if (!pass) continue;
      const ax = pp[a * 3], az = pp[a * 3 + 2], bx = pp[b * 3], bz = pp[b * 3 + 2], cx = pp[c * 3], cz = pp[c * 3 + 2];
      const area = Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax)) / 2; let m = area / 170 + rand() - .5;
      for (; m > 0 && trees.n < 18000; m--) { let u = rand(), w = rand(); if (u + w > 1) { u = 1 - u; w = 1 - w; } trees.push(ax + (bx - ax) * u + (cx - ax) * w, az + (bz - az) * u + (cz - az) * w, .8 + rand() * .9); }
    }
  }

  // ---- roads: one ribbon per edge, widened once for the pavement
  const ends = new Map<number, number>(); const nk = (x: number, z: number) => (x + 32768) * 65536 + z + 32768;
  for (let r = 0, p = 0; r < nR; p += rN[r++]) {
    if (roads.flags[r] & ELEVATED) continue;
    for (const q of [p, p + rN[r] - 1]) { const k = nk(rv[q * 2], rv[q * 2 + 1]); ends.set(k, (ends.get(k) ?? 0) + 1); }
  }
  const rp = new Grow(65536), ra = new Grow(65536), rb = new Grow(32768), roadIdx: number[] = [], walkIdx: number[] = []; const lamps = new Grow();
  const dp = new Grow(), dc = new Grow(), di: number[] = [];
  for (let r = 0, p = 0; r < nR; p += rN[r++]) {
    const n = rN[r], hw = roads.width[r] / 20, cls = roads.cls[r], fl = roads.flags[r], X: number[] = [], Z: number[] = [], S = [0];
    for (let i = 0; i < n; i++) { X.push(rv[(p + i) * 2] * unit); Z.push(rv[(p + i) * 2 + 1] * unit); if (i) S.push(S[i - 1] + Math.hypot(X[i] - X[i - 1], Z[i] - Z[i - 1])); }
    const L = S[n - 1], NX: number[] = [], NZ: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); let nx = 0, nz = 0;
      const add = (i0: number, i1: number) => { const dx = X[i1] - X[i0], dz = Z[i1] - Z[i0], l = Math.hypot(dx, dz) || 1; nx += -dz / l; nz += dx / l; };
      if (a < i) add(a, i); if (b > i) add(i, b);
      const l = Math.hypot(nx, nz) || 1; let m = 1; if (a < i && b > i) m = Math.min(1.6, 2 / l); NX.push(nx / l * m); NZ.push(nz / l * m);
    }
    if (fl & ELEVATED) { deck(X, Z, NX, NZ, S, hw, n); continue; }
    const jA = (ends.get(nk(rv[p * 2], rv[p * 2 + 1])) ?? 0) > 2 ? 0 : 500, jB = (ends.get(nk(rv[(p + n - 1) * 2], rv[(p + n - 1) * 2 + 1])) ?? 0) > 2 ? 0 : 500;
    const ribbon = (w: number, lane: number, out: number[]) => {
      const v0 = rp.n / 3;
      for (let i = 0; i < n; i++) for (const s of [-1, 1]) { rp.push(X[i] + NX[i] * w * s, 0, Z[i] + NZ[i] * w * s); ra.push(s * w, S[i], hw, lane); rb.push(S[i] + jA, L - S[i] + jB); }
      for (let i = 0; i < n - 1; i++) { const q = v0 + i * 2; out.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
      for (const e of [0, n - 1]) { // round joints
        const c = rp.n / 3; rp.push(X[e], 0, Z[e]); ra.push(0, S[e], hw, Math.min(lane, 0)); rb.push(0, 0);
        for (let k = 0; k <= 8; k++) { const t = k / 8 * Math.PI * 2; rp.push(X[e] + Math.cos(t) * w, 0, Z[e] + Math.sin(t) * w); ra.push(0, S[e], hw, Math.min(lane, 0)); rb.push(0, 0); if (k) out.push(c, c + k, c + k + 1); }
      }
    };
    if (cls > 0) ribbon(hw + (cls < 5 ? 3 : 1.3), -1, walkIdx);
    ribbon(hw, fl & ONEWAY ? (hw > 4 ? 2 : 0.5) : hw > 3.2 ? 1 : 0.5, roadIdx);
    const gap = cls < 5 ? 34 : 46;
    for (let s = gap / 2, k = 0; s < L; s += gap, k++) {
      let i = 1; while (S[i] < s) i++; const t = (s - S[i - 1]) / (S[i] - S[i - 1] || 1), side = k % 2 ? 1 : -1, w = (hw + .6) * side;
      const px = X[i - 1] + (X[i] - X[i - 1]) * t, pz = Z[i - 1] + (Z[i] - Z[i - 1]) * t, dx = X[i] - X[i - 1], dz = Z[i] - Z[i - 1], l = Math.hypot(dx, dz) || 1;
      lamps.push(px - dz / l * w, pz + dx / l * w);
      if (cls < 4 && cls > 0) for (const q of [-9, 9]) { const w2 = (hw + 1.7) * (q > 0 ? side : -side); if (s + q > hw + 4 && s + q < L - hw - 4) trees.push(px + dx / l * q - dz / l * w2, pz + dz / l * q + dx / l * w2, .62 + rand() * .3); }
    }
  }
  function deck(X: number[], Z: number[], NX: number[], NZ: number[], S: number[], hw: number, n: number) {
    // cross-section: parapet, road surface, underside
    const sec: [number, number, number][] = [[-hw, 1.1, 0], [-hw, -1.6, 1], [hw, -1.6, 1], [hw, 1.1, 0], [hw - .3, 1.1, 2], [hw - .3, 0, 0], [-hw + .3, 0, 0], [-hw + .3, 1.1, 2]];
    const col = [[.33, .35, .4], [.2, .21, .25], [1, .62, .25]];
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < 8; k++) {
      const a = sec[k], b = sec[(k + 1) % 8], v = dp.n / 3, c = k === 3 || k === 7 ? col[2] : k === 1 ? col[1] : col[0];
      for (const [q, j] of [[a, i], [b, i], [a, i + 1], [b, i + 1]] as [number[], number][]) { dp.push(X[j] + NX[j] * q[0], DECK_Y + q[1], Z[j] + NZ[j] * q[0]); dc.push(...c); }
      di.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
    for (let s = 14; s < S[n - 1]; s += 32) {
      let i = 1; while (S[i] < s) i++; const t = (s - S[i - 1]) / (S[i] - S[i - 1] || 1), x = X[i - 1] + (X[i] - X[i - 1]) * t, z = Z[i - 1] + (Z[i] - Z[i - 1]) * t, w = .8, v = dp.n / 3;
      for (const y of [0, DECK_Y - 1.5]) for (const [a, b] of [[-w, -w], [w, -w], [w, w], [-w, w]]) { dp.push(x + a, y, z + b); dc.push(.26, .27, .31); }
      for (let k = 0; k < 4; k++) { const m = (k + 1) % 4; di.push(v + k, v + 4 + k, v + 4 + m, v + k, v + 4 + m, v + m); }
    }
  }
  return {
    roads, tall, cells, polys: { pos: pp, kind, idx }, road: { pos: rp.done(), a: ra.done(), b: rb.done(), idx: Uint32Array.from(roadIdx), walkIdx: Uint32Array.from(walkIdx) },
    deck: di.length ? { pos: dp.done(), col: dc.done(), idx: Uint32Array.from(di) } : null,
    lamps: lamps.done(), trees: trees.done(), segs, gridStart: counts, gridSeg, buildings: nB,
  };
}
