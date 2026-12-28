import { ShapeUtils, Vector2 } from "three";
import { buildTile } from "./tile";

const tri = (ring: number[][]) => ShapeUtils.triangulateShape(ring.map(([x, z]) => new Vector2(x, z)), []);

self.onmessage = async (e: MessageEvent<{ id: string; url: string; unit: number; tile: number }>) => {
  const { id, url, unit, tile } = e.data;
  try {
    const res = await fetch(url); if (!res.ok) throw new Error(`${res.status} for ${url}`);
    let buf = await res.arrayBuffer();
    const b = new Uint8Array(buf); // some hosts unpack gzip for us, so look before unpacking
    if (b[0] === 0x1f && b[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    const data = buildTile(buf, unit, tile, tri);
    const move = new Set<ArrayBuffer>();
    const walk = (o: unknown) => { if (ArrayBuffer.isView(o)) move.add(o.buffer as ArrayBuffer); else if (o && typeof o === "object") Object.values(o).forEach(walk); };
    walk(data); (self as unknown as Worker).postMessage({ id, data }, [...move]);
  } catch (err) { (self as unknown as Worker).postMessage({ id, error: String(err) }); }
};
