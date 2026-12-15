"""Turn data/osm_<code>.json (raw Overpass) into data/<code>.json: compact local-metre geometry for the page.

Coordinates are metres from ORIGIN, x = east, y = north, rounded to 0.1 m (airport) or 1 m (city).
"""
import json, math, re, sys, zlib

CODE = sys.argv[1] if len(sys.argv) > 1 else "del"
_AP = json.load(open("airports.json"))[CODE]
ORIGIN = (_AP["lat"], _AP["lon"])
KX = math.cos(math.radians(ORIGIN[0])) * 111320.0
KY = 110574.0
LIMIT = 5600  # keep features whose points fall within this many metres of the origin


def P(lat, lon):
    return ((lon - ORIGIN[1]) * KX, (lat - ORIGIN[0]) * KY)


def simplify(pts, tol):
    if len(pts) < 4 or tol <= 0:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]; bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        L = math.hypot(dx, dy) or 1e-9
        best, bi = -1, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            d = abs(dy * (px - ax) - dx * (py - ay)) / L if L > 1e-6 else math.hypot(px - ax, py - ay)
            if d > best:
                best, bi = d, i
        if best > tol:
            keep[bi] = True
            stack += [(a, bi), (bi, b)]
    return [p for p, k in zip(pts, keep) if k]


def flat(pts, nd):
    out = []
    for x, y in pts:
        out += [round(x, nd), round(y, nd)] if nd else [int(round(x)), int(round(y))]
    return out


def ring_of(geom):
    pts = [P(g["lat"], g["lon"]) for g in geom]
    if len(pts) > 2 and pts[0] == pts[-1]:
        pts = pts[:-1]
    return pts


def join_rings(ways):
    """Join open member ways into closed rings."""
    ways = [w[:] for w in ways if len(w) > 1]
    rings = []
    while ways:
        cur = ways.pop(0)
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, w in enumerate(ways):
                if w[0] == cur[-1]:
                    cur += w[1:]
                elif w[-1] == cur[-1]:
                    cur += w[::-1][1:]
                elif w[-1] == cur[0]:
                    cur = w + cur[1:]
                elif w[0] == cur[0]:
                    cur = w[::-1] + cur[1:]
                else:
                    continue
                ways.pop(i)
                changed = True
                break
        if len(cur) > 3:
            rings.append(cur)
    return rings


def polygons(e):
    """Return list of (outer, [holes]) in local metres for a closed way or multipolygon relation."""
    if e["type"] == "way":
        g = e.get("geometry") or []
        if len(g) < 4 or (g[0]["lat"], g[0]["lon"]) != (g[-1]["lat"], g[-1]["lon"]):
            return []
        return [(ring_of(g), [])]
    outers, inners = [], []
    for m in e.get("members", []):
        if m.get("type") != "way" or not m.get("geometry"):
            continue
        (inners if m.get("role") == "inner" else outers).append([(g["lat"], g["lon"]) for g in m["geometry"]])
    res = []
    for r in join_rings(outers):
        res.append(([P(*q) for q in r[:-1]] if r[0] == r[-1] else [P(*q) for q in r], []))
    holes = [[P(*q) for q in r[:-1]] for r in join_rings(inners) if r[0] == r[-1]]
    for h in holes:  # attach each hole to the outer that contains its first point
        for o, hs in res:
            if inside(h[0], o):
                hs.append(h)
                break
    return res


def inside(p, ring):
    x, y = p
    c = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]; xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-12) + xi:
            c = not c
        j = i
    return c


def area(ring):
    return abs(sum(ring[i][0] * ring[i - 1][1] - ring[i - 1][0] * ring[i][1] for i in range(len(ring)))) / 2


def near(pts):
    return any(abs(x) < LIMIT and abs(y) < LIMIT for x, y in pts)


def num(s):
    m = re.match(r"\s*([\d.]+)", s or "")
    return float(m.group(1)) if m else None


AREA_CLASS = [
    ("water", lambda t: t.get("natural") == "water" or "water" in t or t.get("landuse") == "reservoir"),
    ("wood", lambda t: t.get("natural") in ("wood", "scrub") or t.get("landuse") == "forest"),
    ("park", lambda t: t.get("leisure") in ("park", "garden", "golf_course", "pitch")),
    ("grass", lambda t: t.get("landuse") in ("grass", "meadow", "greenfield", "farmland", "village_green") or t.get("natural") == "grassland"),
    ("parking", lambda t: t.get("amenity") == "parking"),
    ("urban", lambda t: t.get("landuse") in ("residential", "commercial", "retail", "industrial", "construction", "education", "civic", "religious", "brownfield", "railway", "military")),
]
ROAD_W = {"motorway": 22, "trunk": 18, "primary": 14, "secondary": 11, "tertiary": 9, "motorway_link": 8, "trunk_link": 8,
          "primary_link": 7, "residential": 5, "unclassified": 5}


def main():
    els = json.load(open(f"data/osm_{CODE}.json"))["elements"]
    aerodrome = []
    for e in els:
        if e.get("tags", {}).get("aeroway") == "aerodrome":
            aerodrome += [o for o, _ in polygons(e)]

    def airside(pt):
        return any(inside(pt, r) for r in aerodrome)

    out = {"origin": ORIGIN, "aerodrome": [flat(simplify(r, 2), 0) for r in aerodrome],
           "areas": {}, "aprons": [], "runways": [], "taxiways": [], "roads": {}, "rail": [], "drains": [],
           "buildings": [], "bridges": [], "stands": [], "labels": [], "socks": [], "taxirefs": []}

    seen_b, seen_l = set(), set()

    def add_poly(bucket, polys, tol, nd):
        for o, holes in polys:
            if len(o) < 3 or not near(o):
                continue
            item = [flat(simplify(o + [o[0]], tol)[:-1], nd)] + [flat(simplify(h + [h[0]], tol)[:-1], nd) for h in holes if len(h) > 2]
            bucket.append(item)

    for e in els:
        t = e.get("tags", {})
        aw = t.get("aeroway")
        g = e.get("geometry") or []
        if e["type"] == "node":
            x, y = P(e["lat"], e["lon"])
            if aw == "parking_position":
                out["stands"].append([round(x, 1), round(y, 1), t.get("ref", "")])
            elif aw == "windsock":
                out["socks"].append([round(x, 1), round(y, 1)])
            continue
        if aw in ("runway", "stopway") and e["type"] == "way":
            pts = [P(q["lat"], q["lon"]) for q in g]
            out["runways"].append({"w": num(t.get("width")) or 45, "s": aw == "stopway", "ref": t.get("ref", ""), "p": flat(simplify(pts, 0.3), 1)})
        elif aw in ("taxiway", "taxilane") and e["type"] == "way":
            pts = [P(q["lat"], q["lon"]) for q in g]
            if near(pts):
                out["taxiways"].append({"w": num(t.get("width")) or (12 if aw == "taxilane" else 23), "p": flat(simplify(pts, 0.4), 1)})
                ref = (t.get("ref") or "").strip()
                if ref and len(ref) <= 4:  # one sign per taxiway, halfway along it
                    L = [0.0]
                    for a, b in zip(pts, pts[1:]):
                        L.append(L[-1] + math.dist(a, b))
                    k = next(i for i, d in enumerate(L) if d >= L[-1] / 2)
                    x, y = pts[k]
                    if L[-1] > 60 and not any(r[2] == ref and math.dist((r[0], r[1]), (x, y)) < 350 for r in out["taxirefs"]):
                        out["taxirefs"].append([round(x), round(y), ref])
        elif aw == "parking_position" and e["type"] == "way" and len(g) > 1:
            a, b = P(g[0]["lat"], g[0]["lon"]), P(g[-1]["lat"], g[-1]["lon"])
            out["stands"].append([round(a[0], 1), round(a[1], 1), t.get("ref", ""), round(b[0], 1), round(b[1], 1)])
        elif aw == "jet_bridge":
            pts = [P(q["lat"], q["lon"]) for q in g]
            out["bridges"].append(flat(pts, 1))
        elif aw == "apron":
            add_poly(out["aprons"], polygons(e), 0.4, 1)
        elif "building" in t or aw in ("terminal", "hangar"):
            b = t.get("building", "yes")
            for o, _ in polygons(e):
                if len(o) < 3 or not near(o) or area(o) < 12:
                    continue
                c = (sum(p[0] for p in o) / len(o), sum(p[1] for p in o) / len(o))
                key = (round(c[0]), round(c[1]), round(area(o)))
                if key in seen_b:  # building relations often repeat their member ways
                    continue
                seen_b.add(key)
                air = airside(c)
                h = num(t.get("height"))
                lv = num(t.get("building:levels"))
                kind = 0
                if aw == "terminal":
                    kind, dh = 1, 22
                elif aw == "hangar" or b == "hangar":
                    kind, dh = 2, 18
                elif b == "storage_tank":
                    kind, dh = 3, 10
                elif air:
                    kind, dh = 2, 9
                elif b in ("apartments", "hotel", "office", "commercial"):
                    dh = 18
                elif b in ("roof", "shed", "toilets", "garage"):
                    dh = 4
                else:
                    dh = 7 + (zlib.crc32(str(e["id"]).encode()) % 9)  # 7-15 m: Delhi's 2-4 storey blocks
                h = h or (lv * 3.3 + 1 if lv else dh)
                out["buildings"].append([round(min(h, 120), 1), kind] + flat(simplify(o + [o[0]], 0.4 if air else 0.7)[:-1], 1 if air else 0))
                name = re.sub(r"\s*\(.*\)|\s+(Domestic|International)$", "", t.get("name", ""))
                if aw == "terminal" and name and name not in seen_l:
                    seen_l.add(name)
                    out["labels"].append([round(c[0]), round(c[1]), name])
        elif t.get("highway") in ROAD_W and e["type"] == "way":
            pts = [P(q["lat"], q["lon"]) for q in g]
            if near(pts):
                out["roads"].setdefault(t["highway"], []).append(flat(simplify(pts, 1.0), 0))
        elif t.get("railway") in ("rail", "subway", "light_rail") and e["type"] == "way" and t.get("tunnel") != "yes" and t.get("layer", "0")[:1] != "-":
            pts = [P(q["lat"], q["lon"]) for q in g]
            if near(pts):
                out["rail"].append(flat(simplify(pts, 1.0), 0))
        elif t.get("waterway") in ("canal", "drain", "river") and e["type"] == "way" and t.get("tunnel") not in ("yes", "culvert"):
            pts = [P(q["lat"], q["lon"]) for q in g]
            if near(pts):
                out["drains"].append({"w": 8 if t["waterway"] != "drain" else 4, "p": flat(simplify(pts, 1.0), 0)})
        else:
            for cls, test in AREA_CLASS:
                if test(t):
                    add_poly(out["areas"].setdefault(cls, []), polygons(e), 1.0, 0)
                    break

    out["roads"]["_w"] = ROAD_W
    json.dump(out, open(f"data/{CODE}.json", "w"), separators=(",", ":"))
    s = {k: (len(v) if isinstance(v, list) else {kk: len(vv) for kk, vv in v.items() if kk != "_w"}) for k, v in out.items() if k != "origin"}
    print(s)


if __name__ == "__main__":
    main()
