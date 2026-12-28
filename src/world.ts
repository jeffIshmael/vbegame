import * as THREE from "three";
import { buildMeshes, disposeMeshes, type TileMeshes } from "./meshes";
import { Graph } from "./graph";
import { GRID, type TileData } from "./tile";
import { tree } from "./models";
import type { Look } from "./look";

export interface City { name: string; lat: number; lon: number; radius: number; tile: number; unit: number; driveSide: "left" | "right"; attribution: string; tiles: [number, number][] }
interface Tile { ix: number; iz: number; cx: number; cz: number; state: "loading" | "ready" | "failed"; data?: TileData; mesh?: TileMeshes; retry?: number }
export interface Hit { nx: number; nz: number; depth: number }

/** Streams city tiles around a point and answers questions about walls and roads. */
export class World {
  group = new THREE.Group(); graph = new Graph(); tiles = new Map<string, Tile>(); have: Set<string>; range = 1; buildings = 0;
  private workers: Worker[]; private next = 0; private props = 0; private px = 1e9; private pz = 1e9;
  trees: THREE.InstancedMesh; posts: THREE.InstancedMesh;

  constructor(public city: City, private base: string, private look: Look) {
    this.have = new Set(city.tiles.map(t => t.join("_")));
    this.workers = Array.from({ length: Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) }, () => {
      const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }); w.onmessage = e => this.ready(e.data); return w;
    });
    this.trees = new THREE.InstancedMesh(tree(), new THREE.MeshLambertMaterial({ color: look.tree, vertexColors: true }), 700);
    const post = new THREE.CylinderGeometry(.07, .12, 7.2, 5, 1, true); post.translate(0, 3.6, 0);
    this.posts = new THREE.InstancedMesh(post, new THREE.MeshLambertMaterial({ color: 0x59616e }), 500);
    for (const m of [this.trees, this.posts]) { m.frustumCulled = false; m.count = 0; this.group.add(m); }
  }
  toWorld(lat: number, lon: number) { return { x: (lon - this.city.lon) * 111320 * Math.cos(this.city.lat * Math.PI / 180), z: -(lat - this.city.lat) * 111320 }; }

  /** Ask for tiles near a point. Returns how many of the closest ones are still missing. */
  update(x: number, z: number): number {
    const T = this.city.tile, load = 1500 * this.range + 200, drop = load + 900; let missing = 0;
    const r = Math.ceil(load / T), cx = Math.floor(x / T), cz = Math.floor(z / T), want: [number, string, number, number][] = [];
    for (let i = cx - r; i <= cx + r; i++) for (let j = cz - r; j <= cz + r; j++) {
      const k = i + "_" + j; if (!this.have.has(k)) continue;
      const d = this.dist(i, j, x, z); if (d > load) continue; const t = this.tiles.get(k);
      if (d < 450 && t?.state !== "ready") missing++;
      if (!t || (t.state === "failed" && performance.now() > t.retry!)) want.push([d, k, i, j]);
    }
    want.sort((a, b) => a[0] - b[0]);
    for (const [, k, i, j] of want) {
      this.tiles.set(k, { ix: i, iz: j, cx: (i + .5) * T, cz: (j + .5) * T, state: "loading" });
      this.workers[this.next++ % this.workers.length].postMessage({ id: k, url: new URL(`${this.base}${k}.bin`, location.href).href, unit: this.city.unit, tile: T });
    }
    for (const [k, t] of this.tiles) if (t.state === "ready" && this.dist(t.ix, t.iz, x, z) > drop) {
      this.group.remove(t.mesh!.group); disposeMeshes(t.mesh!); this.graph.removeTile(k); this.buildings -= t.data!.buildings; this.tiles.delete(k);
    }
    for (const t of this.tiles.values()) if (t.mesh) for (const c of t.mesh.cells) {
      const d = Math.hypot(t.cx + c.x - x, t.cz + c.z - z) - 177; c.mesh.visible = d < (c.mid ? 950 : 480) * this.range;
    }
    if (Math.hypot(x - this.px, z - this.pz) > 35 || this.props !== this.tiles.size) { this.px = x; this.pz = z; this.props = this.tiles.size; this.scatter(x, z); }
    return missing;
  }
  private dist(i: number, j: number, x: number, z: number) { const T = this.city.tile; return Math.hypot(Math.max(i * T - x, 0, x - (i + 1) * T), Math.max(j * T - z, 0, z - (j + 1) * T)); }
  private ready(m: { id: string; data?: TileData; error?: string }) {
    const t = this.tiles.get(m.id); if (!t) return;
    if (!m.data) { console.warn("Tile failed", m.id, m.error); t.state = "failed"; t.retry = performance.now() + 4000; return; }
    t.data = m.data; t.mesh = buildMeshes(m.data, this.city, this.look); t.mesh.group.position.set(t.cx, 0, t.cz); t.state = "ready"; this.props = -1;
    this.group.add(t.mesh.group); this.graph.addTile(m.id, m.data.roads, t.cx, t.cz, this.city.unit); this.buildings += m.data.buildings;
  }
  private scatter(x: number, z: number) {
    const m = new THREE.Matrix4(); let a = 0, b = 0;
    for (const t of this.tiles.values()) {
      if (!t.data || this.dist(t.ix, t.iz, x, z) > 270) continue; const tr = t.data.trees, l = t.data.lamps;
      for (let i = 0; i < tr.length && a < 700; i += 3) { const X = tr[i] + t.cx, Z = tr[i + 1] + t.cz; if ((X - x) ** 2 + (Z - z) ** 2 < 260 ** 2) { const s = tr[i + 2]; m.makeRotationY(i).scale(new THREE.Vector3(s, s, s)).setPosition(X, 0, Z); this.trees.setMatrixAt(a++, m); } }
      for (let i = 0; i < l.length && b < 500; i += 2) { const X = l[i] + t.cx, Z = l[i + 1] + t.cz; if ((X - x) ** 2 + (Z - z) ** 2 < 230 ** 2) this.posts.setMatrixAt(b++, m.makeTranslation(X, 0, Z)); }
    }
    this.trees.count = a; this.posts.count = b; this.trees.instanceMatrix.needsUpdate = this.posts.instanceMatrix.needsUpdate = true;
  }

  /** Push a circle out of any building wall it touches. */
  wall(x: number, z: number, r: number): Hit | null {
    const T = this.city.tile, u = this.city.unit, gs = T / GRID; let best: Hit | null = null;
    const gx0 = Math.floor((x - r) / gs), gx1 = Math.floor((x + r) / gs), gz0 = Math.floor((z - r) / gs), gz1 = Math.floor((z + r) / gs);
    for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) {
      const ix = Math.floor(gx / GRID), iz = Math.floor(gz / GRID), t = this.tiles.get(ix + "_" + iz); if (!t?.data) continue;
      const c = (gz - iz * GRID) * GRID + gx - ix * GRID, d = t.data, lx = (x - t.cx) / u, lz = (z - t.cz) / u, R = r / u;
      for (let i = d.gridStart[c]; i < d.gridStart[c + 1]; i++) {
        const k = d.gridSeg[i] * 4, x1 = d.segs[k], z1 = d.segs[k + 1], dx = d.segs[k + 2] - x1, dz = d.segs[k + 3] - z1, l2 = dx * dx + dz * dz; if (!l2) continue;
        const s = Math.max(0, Math.min(1, ((lx - x1) * dx + (lz - z1) * dz) / l2)), ex = lx - x1 - dx * s, ez = lz - z1 - dz * s, dist = Math.hypot(ex, ez), l = Math.sqrt(l2), ox = dz / l, oz = -dx / l;
        const inside = ex * ox + ez * oz < 0; if (inside ? (s === 0 || s === 1 || dist > R * 1.4) : dist >= R) continue;
        const depth = (inside ? R + dist : R - dist) * u; if (best && best.depth >= depth) continue;
        best = inside || dist < 1e-3 ? { nx: ox, nz: oz, depth } : { nx: ex / dist, nz: ez / dist, depth };
      }
    }
    return best;
  }
}
