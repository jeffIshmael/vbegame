"""Bake one city into streamable tiles.

Usage: python tools/bake_city.py --name Tokyo --lat 35.6812 --lon 139.7671 --out public/city/tokyo
Source: Overture Maps (ODbL where derived from OpenStreetMap). The tile format is described in src/tile.ts.
"""
import argparse, gzip, json, math, os, time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
import mapbox_earcut as earcut
import numpy as np, pandas as pd, shapely
import pyarrow as pa, pyarrow.compute as pc, pyarrow.fs as fs, pyarrow.parquet as pq
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

BUCKET, RELEASE = "overturemaps-us-west-2", "2026-12-16.0"
TILE = 2000.0          # metres
UNIT = 0.25            # metres per stored integer
RADIUS = 16000.0
WIDTH = {"motorway": (11, 11), "trunk": (18, 11), "primary": (16, 10), "secondary": (13, 8.5),
         "tertiary": (9.5, 6.5), "unclassified": (6.5, 5.5), "residential": (6, 5), "living_street": (5, 4.5)}
CLASSES = list(WIDTH)
ONEWAY, ELEVATED, NOROUTE = 1, 2, 4


def s3():
    kw = {}
    if os.environ.get("HTTPS_PROXY"):
        kw["proxy_options"] = os.environ["HTTPS_PROXY"]
        ca = os.path.expanduser("~/.ccr/ca-bundle.crt")
        if os.path.exists(ca): kw["tls_ca_file_path"] = ca
    return fs.S3FileSystem(anonymous=True, region="us-west-2", **kw)


def fetch(theme, typ, cols, box, cache):
    """Read only the row groups that overlap the box."""
    path = os.path.join(cache, f"{typ}.parquet")
    if os.path.exists(path): return pq.read_table(path)
    w, s, e, n = box; F = s3()
    files = [f.path for f in F.get_file_info(fs.FileSelector(f"{BUCKET}/release/{RELEASE}/theme={theme}/type={typ}")) if f.size]
    def one(p):
        f = pq.ParquetFile(p, filesystem=F); md = f.metadata
        ix = {md.schema.column(i).path: i for i in range(md.num_columns)}
        def hit(i):
            g = md.row_group(i); st = lambda k: g.column(ix["bbox." + k]).statistics
            return st("xmin").min <= e and st("xmax").max >= w and st("ymin").min <= n and st("ymax").max >= s
        rg = [i for i in range(md.num_row_groups) if hit(i)]
        if not rg: return None
        t = f.read_row_groups(rg, columns=cols + ["geometry", "bbox"]); b = t["bbox"]; q = lambda k: pc.struct_field(b, k)
        m = pc.and_(pc.and_(pc.less(q("xmin"), e), pc.greater(q("xmax"), w)), pc.and_(pc.less(q("ymin"), n), pc.greater(q("ymax"), s)))
        return t.filter(m).select(cols + ["geometry"])
    with ThreadPoolExecutor(24) as ex: ts = [t for t in ex.map(one, files) if t is not None and len(t)]
    t = pa.concat_tables(ts, promote_options="permissive"); pq.write_table(t, path); return t


def split_planes(a):
    """Delta-code integer pairs and separate low and high bytes, which gzips far better."""
    d = np.diff(a.astype(np.int32), axis=0, prepend=0).astype(np.int16).view(np.uint16)
    return (d & 255).astype(np.uint8).T.tobytes() + (d >> 8).astype(np.uint8).T.tobytes()


def write_tile(job):
    path, bn, bh, bv, rn, rc, rf, rw, rv, pk, pn, pi, pv, pidx = job
    head = np.array([2, len(bn), len(bv), len(rn), len(rv), len(pk), len(pv), len(pidx)], np.uint32)
    raw = b"".join([head.tobytes(), pidx.astype(np.uint32).tobytes(), pn.astype(np.uint32).tobytes(), pi.astype(np.uint32).tobytes(),
                    bn.astype(np.uint16).tobytes(), bh.astype(np.uint16).tobytes(), rn.astype(np.uint16).tobytes(),
                    split_planes(bv), split_planes(rv), split_planes(pv),
                    rc.astype(np.uint8).tobytes(), rf.astype(np.uint8).tobytes(), rw.astype(np.uint8).tobytes(), pk.astype(np.uint8).tobytes()])
    z = gzip.compress(raw, 9, mtime=0)
    with open(path, "wb") as f: f.write(z)
    return len(z)


def main():
    ap = argparse.ArgumentParser()
    for k, t in (("name", str), ("lat", float), ("lon", float), ("out", str)): ap.add_argument("--" + k, type=t, required=True)
    ap.add_argument("--side", default="left"); ap.add_argument("--cache", default="cache"); a = ap.parse_args()
    t0 = time.time(); log = lambda *x: print(f"[{time.time()-t0:5.0f}s]", *x, flush=True)
    os.makedirs(a.cache, exist_ok=True); os.makedirs(a.out, exist_ok=True)
    ky = 111320.0; kx = ky * math.cos(math.radians(a.lat)); r = RADIUS + 200
    box = (a.lon - r / kx, a.lat - r / ky, a.lon + r / kx, a.lat + r / ky)
    # x = east, y = south, so it maps straight onto the engine's x/z ground plane
    proj = lambda g: shapely.transform(g, lambda c: np.stack([(c[:, 0] - a.lon) * kx, -(c[:, 1] - a.lat) * ky], 1))
    geo = lambda t: proj(shapely.from_wkb(np.array(t["geometry"].to_pylist(), dtype=object)))

    seg = fetch("transportation", "segment", ["class", "subtype", "connectors", "road_flags", "access_restrictions"], box, a.cache)
    bld = fetch("buildings", "building", ["height", "num_floors", "is_underground"], box, a.cache)
    wat = fetch("base", "water", ["subtype"], box, a.cache)
    use = fetch("base", "land_use", ["subtype", "class"], box, a.cache)
    log("fetched", len(seg), "segments", len(bld), "buildings", len(wat), "water", len(use), "land use")

    # ---- roads: split at connectors so every edge runs junction to junction
    df = seg.select(["class", "subtype", "connectors", "road_flags", "access_restrictions"]).to_pylist(); g = geo(seg)
    node_xy, edges = {}, []
    for row, line in zip(df, g):
        c = row["class"]
        if row["subtype"] != "road" or c not in WIDTH or line.geom_type != "LineString": continue
        flags = set(v for f in row["road_flags"] or [] for v in f["values"] or [])
        if flags & {"is_tunnel", "is_under_construction", "is_abandoned"}: continue
        fl = 0; back = False
        for x in row["access_restrictions"] or []:
            w = x.get("when") or {}
            if x["access_type"] == "denied" and w.get("heading") in ("backward", "forward") and not w.get("mode") and not w.get("during") and not w.get("vehicle"):
                fl |= ONEWAY; back = w["heading"] == "forward"
        if c == "motorway" and "is_bridge" in flags: fl |= ELEVATED
        xy = shapely.get_coordinates(line); d = np.r_[0, np.cumsum(np.hypot(*np.diff(xy, axis=0).T))]
        if d[-1] < 0.5: continue
        cs = sorted((k["at"] * d[-1], k["connector_id"]) for k in row["connectors"])
        for (p, ca), (q, cb) in zip(cs, cs[1:]):
            if q - p < 0.3 or ca == cb: continue
            mid = xy[(d > p + .05) & (d < q - .05)]
            pt = lambda s: np.array([np.interp(s, d, xy[:, 0]), np.interp(s, d, xy[:, 1])])
            A = node_xy.setdefault(ca, np.round(pt(p) / UNIT) * UNIT); B = node_xy.setdefault(cb, np.round(pt(q) / UNIT) * UNIT)
            pts = np.vstack([A, mid, B]); 
            if len(pts) > 2: pts = shapely.get_coordinates(shapely.simplify(shapely.linestrings(pts), 0.35))
            if back: pts = pts[::-1]; ca2, cb2 = cb, ca
            else: ca2, cb2 = ca, cb
            m = pts[len(pts) // 2]
            if np.hypot(*m) > RADIUS: continue
            edges.append((ca2, cb2, CLASSES.index(c), fl, WIDTH[c][fl & 1], pts))
    ids = {k: i for i, k in enumerate({k for e in edges for k in e[:2]})}
    src, dst = [], []
    for x, y, _, f, *_ in edges:
        if f & ELEVATED: continue
        src.append(ids[x]); dst.append(ids[y])
        if not f & ONEWAY: src.append(ids[y]); dst.append(ids[x])
    _, lab = connected_components(coo_matrix((np.ones(len(src)), (src, dst)), shape=(len(ids),) * 2), connection="strong")
    big = np.bincount(lab).argmax()
    edges = [(x, y, c, f | (0 if lab[ids[x]] == big == lab[ids[y]] and not f & ELEVATED else NOROUTE), w, p) for x, y, c, f, w, p in edges]
    log(len(edges), "road edges,", sum(not e[3] & NOROUTE for e in edges), "routable")

    # ---- buildings: keep them off the carriageway
    under = np.array([bool(x) for x in bld["is_underground"].to_pylist()])
    h = bld["height"].to_pandas().to_numpy(float); fl_ = bld["num_floors"].to_pandas().to_numpy(float)
    h = np.where(np.isnan(h), fl_ * 3.4 + 1, h); G = geo(bld)
    part, idx = shapely.get_parts(G, return_index=True)
    ok = (shapely.get_type_id(part) == 3) & ~under[idx]; part, h = part[ok], h[idx][ok]
    part = shapely.polygons(shapely.get_exterior_ring(part))
    area = shapely.area(part); cen = shapely.get_coordinates(shapely.centroid(part))
    ok = (area > 14) & (np.hypot(*cen.T) < RADIUS); part, h, area, cen = part[ok], h[ok], area[ok], cen[ok]
    part = shapely.make_valid(shapely.simplify(part, 0.5)); 
    ground = [e for e in edges if not e[3] & ELEVATED]
    lines = shapely.linestrings(np.vstack([e[5] for e in ground]), indices=np.repeat(np.arange(len(ground)), [len(e[5]) for e in ground]))
    bufs = shapely.buffer(lines, np.array([e[4] / 2 for e in ground]) * 0.92, quad_segs=2, cap_style="round")
    ri, bi = shapely.STRtree(part).query(bufs, predicate="intersects")
    drop = np.zeros(len(part), bool)
    cross = shapely.intersects(lines[ri], part[bi]); drop[bi[cross]] = True
    keep = ~drop[bi]; ri, bi = ri[keep], bi[keep]; order = np.argsort(bi, kind="stable"); ri, bi = ri[order], bi[order]
    u, st = np.unique(bi, return_index=True); cut = np.array([shapely.union_all(b) for b in np.split(bufs[ri], st[1:])], dtype=object)
    part[u] = shapely.difference(part[u], cut); log("roads cleared:", drop.sum(), "buildings dropped,", len(u), "trimmed")
    pp, ix = shapely.get_parts(part, return_index=True)
    ok = (shapely.get_type_id(pp) == 3) & (shapely.area(pp) > 12) & ~drop[ix]; pp, ix = pp[ok], ix[ok]
    known = ~np.isnan(h); cell = lambda s: (np.floor(cen[:, 0] / s) * 4099 + np.floor(cen[:, 1] / s)).astype(int)
    local = pd.Series(np.where(known & (h < 60), h, np.nan)).groupby(cell(300)).transform("median").to_numpy()
    dens = pd.Series(area).groupby(cell(300)).transform("sum").to_numpy() / 9e4
    rng = np.random.default_rng(7); guess = 5.5 + np.sqrt(area) * 0.28 * (0.6 + dens) + rng.gamma(2, 1.3, len(area))
    guess = np.where(np.isnan(local), guess, 0.45 * guess + 0.55 * local * rng.uniform(.7, 1.3, len(area))); guess = np.where(area < 60, np.minimum(guess, 9), guess)
    H = np.clip(np.where(known, h, np.minimum(guess, 60)), 3, 900)[ix]
    pp = shapely.get_exterior_ring(shapely.orient_polygons(pp)); nv = shapely.get_num_coordinates(pp) - 1
    log(len(pp), "building shapes,", f"{known.mean():.0%} with a mapped height")

    # ---- water and parks
    polys = []
    for kind, t, mask in ((0, wat, None), (1, use, {"park", "golf", "cemetery", "horticulture"})):
        gg = geo(t); sub = np.array(t["subtype"].to_pylist(), dtype=object); m = shapely.get_type_id(gg) % 3 == 0
        if mask: m &= np.array([s in mask for s in sub])
        gg = shapely.make_valid(shapely.clip_by_rect(shapely.make_valid(gg[m]), -RADIUS - 900, -RADIUS - 900, RADIUS + 900, RADIUS + 900))
        gg = shapely.simplify(gg[shapely.area(gg) > 60], 0.8); polys.append((kind, shapely.make_valid(gg)))

    # ---- tiles
    n = int(RADIUS // TILE) + 1; tile_of = lambda p: np.floor(p / TILE).astype(int)
    bt = tile_of(cen[ix]); bkey = bt[:, 0] * 1000 + bt[:, 1]
    rt = {}
    for e in edges:
        m = e[5][len(e[5]) // 2]; rt.setdefault(tuple(tile_of(m)), []).append(e)
    trees = [(k, gg, shapely.STRtree(gg)) for k, gg in polys]; jobs, names = [], []
    bo = np.argsort(bkey, kind="stable"); bks, bst = np.unique(bkey[bo], return_index=True); groups = dict(zip(bks, np.split(bo, bst[1:])))
    E2 = np.zeros((0, 2)); E1 = np.zeros(0)
    for tx in range(-n, n):
        for ty in range(-n, n):
            ox, oy = (tx + .5) * TILE, (ty + .5) * TILE; q = lambda v: np.round((v - [ox, oy]) / UNIT).astype(int)
            if np.hypot(ox, oy) > RADIUS + TILE * .75: continue
            b = groups.get(tx * 1000 + ty, np.zeros(0, int))
            if len(b):
                co, ci = shapely.get_coordinates(pp[b], return_index=True); last = np.r_[ci[1:] != ci[:-1], True]; bv = q(co[~last])
            else: bv = E2
            rs = sorted(rt.get((tx, ty), []), key=lambda e: -e[2])
            tb = shapely.box(tx * TILE, ty * TILE, (tx + 1) * TILE, (ty + 1) * TILE); pk, pn, pi, pv, pidx = [], [], [], [], []
            for kind, gg, tree in trees:
                hit = tree.query(tb, predicate="intersects")
                if not len(hit): continue
                for s in shapely.get_parts(shapely.union_all(shapely.intersection(gg[hit], tb))):
                    if s.geom_type != "Polygon" or s.area < 40: continue
                    rings = [shapely.get_coordinates(x)[:-1] for x in [s.exterior, *[i for i in s.interiors]]]
                    v = np.vstack(rings); tri = earcut.triangulate_float64(v, np.cumsum([len(x) for x in rings]).astype(np.uint32))
                    pk.append(kind); pn.append(len(v)); pi.append(len(tri)); pv.append(q(v)); pidx.append(tri)
            if not len(b) and not rs and not pk: continue
            name = f"{tx}_{ty}"; names.append([tx, ty])
            jobs.append((os.path.join(a.out, name + ".bin"), nv[b], np.round(H[b] * 4), bv, np.array([len(e[5]) for e in rs]), np.array([e[2] for e in rs]),
                         np.array([e[3] for e in rs]), np.array([e[4] * 10 for e in rs]), np.vstack([q(e[5]) for e in rs]) if rs else E2,
                         np.array(pk), np.array(pn), np.array(pi), np.vstack(pv) if pv else E2, np.concatenate(pidx) if pidx else E1))
    with ProcessPoolExecutor() as ex: sizes = list(ex.map(write_tile, jobs, chunksize=4))
    json.dump({"name": a.name, "lat": a.lat, "lon": a.lon, "radius": RADIUS, "tile": TILE, "unit": UNIT, "driveSide": a.side, "release": RELEASE,
               "attribution": "© OpenStreetMap contributors, Overture Maps Foundation", "tiles": names}, open(os.path.join(a.out, "city.json"), "w"))
    log(len(jobs), "tiles", f"{sum(sizes)/1e6:.1f} MB total, largest {max(sizes)/1e3:.0f} KB")

if __name__ == "__main__": main()
