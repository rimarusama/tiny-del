"""Build data/metro.json for the Tiny Metro page from data/raw/metro_osm.json.gz (OpenStreetMap) and data/raw/dmrc_tt.json (timetable).

Coordinates are metres from ORIGIN (Rajiv Chowk): x east, y north.
Train paths are the timetable's shapes, resampled and snapped onto the OpenStreetMap track of the same line,
so trains ride on the drawn viaducts and take their height from them.
"""
import gzip, json, math, re, zlib
from collections import defaultdict

ORIGIN = (28.6328, 77.2197)
KX = math.cos(math.radians(ORIGIN[0])) * 111320.0
KY = 110574.0
DECK, TUNNEL = 11.0, -12.0
LINES = {"Red": "#e2231a", "Yellow": "#f2b705", "Blue": "#1f63c6", "Green": "#1fa34a", "Violet": "#7b3fa0", "Pink": "#ec6fa8",
         "Magenta": "#b5168c", "Gray": "#8e9399", "Orange": "#f08a1c", "Aqua": "#00a6b4", "Rapid": "#2b86c5", "Golden": "#c9a227"}


def P(lat, lon):
    return ((lon - ORIGIN[1]) * KX, (lat - ORIGIN[0]) * KY)


def simplify(pts, tol):
    if len(pts) < 3 or tol <= 0:
        return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = pts[a], pts[b]
        L = math.hypot(bx - ax, by - ay) or 1e-9
        best, bi = -1, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            d = abs((by - ay) * (px - ax) - (bx - ax) * (py - ay)) / L if L > 1e-6 else math.hypot(px - ax, py - ay)  # closed rings
            if d > best:
                best, bi = d, i
        if best > tol:
            keep[bi] = True; stack += [(a, bi), (bi, b)]
    return [p for p, k in zip(pts, keep) if k]


def flat(pts, nd=0):
    out = []
    for x, y in pts:
        out += [round(x, nd), round(y, nd)] if nd else [int(round(x)), int(round(y))]
    return out


def obb(ring):  # the box along a building's longest wall that encloses it
    i = max(range(len(ring)), key=lambda k: math.dist(ring[k], ring[k - 1]))
    (ax, ay), (bx, by) = ring[i - 1], ring[i]
    L = math.dist((ax, ay), (bx, by)) or 1
    ux, uy = (bx - ax) / L, (by - ay) / L
    us = [p[0] * ux + p[1] * uy for p in ring]; vs = [p[1] * ux - p[0] * uy for p in ring]
    return [(u * ux - v * uy, u * uy + v * ux) for u, v in ((min(us), min(vs)), (max(us), min(vs)), (max(us), max(vs)), (min(us), max(vs)))]


def delta(pts):  # first point, then steps: short numbers for the page to download
    out, px, py = [], 0, 0
    for x, y in pts:
        x, y = int(round(x)), int(round(y))
        out += [x - px, y - py]; px, py = x, y
    return out


def area(r):
    return abs(sum(r[i][0] * r[i - 1][1] - r[i - 1][0] * r[i][1] for i in range(len(r)))) / 2


def is_rrts(tags):  # Namo Bharat (Delhi-Meerut RRTS) is not the metro
    return bool(re.search(r"RRTS|RapidX|Namo Bharat|NCRTC", " ".join(tags.get(k, "") for k in ("name", "network", "operator", "ref"))))


def line_of(tags):
    s = " ".join(tags.get(k, "") for k in ("name", "name:en", "network"))
    if is_rrts(tags):
        return None
    for pat, ln in ((r"rapid ?metro", "Rapid"), (r"aqua|nmrc", "Aqua"), (r"airport", "Orange"), (r"grey|gray", "Gray")):
        if re.search(pat, s, re.I):
            return ln
    for k in LINES:
        if re.search(r"\b" + k + r"\b", s, re.I):
            return k
    return None


def norm(name):
    return re.sub(r"[^a-z0-9]", "", re.sub(r"\(.*?\)|metro station", "", name.lower()))


def level_of(t):
    layer = t.get("layer", "0")
    try:
        layer = int(float(layer.split(";")[0]))
    except ValueError:
        layer = 0
    if t.get("tunnel") in ("yes", "building_passage", "covered") or layer < 0 or t.get("location") == "underground":
        return -1
    if t.get("bridge") in ("yes", "viaduct") or layer > 0 or t.get("location") == "overground":
        return 1
    return 0


class Grid:  # nearest-segment lookups
    def __init__(self, cell=100.0):
        self.cell, self.g = cell, defaultdict(list)

    def add(self, a, b, item):
        c = self.cell
        for i in range(int(min(a[0], b[0]) // c) - 2, int(max(a[0], b[0]) // c) + 3):
            for j in range(int(min(a[1], b[1]) // c) - 2, int(max(a[1], b[1]) // c) + 3):
                self.g[(i, j)].append((a, b, item))

    def near(self, p, r, ok=lambda item: True):
        best = None
        for (a, b, item) in self.g.get((int(p[0] // self.cell), int(p[1] // self.cell)), ()):
            if not ok(item):
                continue
            dx, dy = b[0] - a[0], b[1] - a[1]
            L = dx * dx + dy * dy
            t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) if L else 0.0
            q = (a[0] + t * dx, a[1] + t * dy)
            d = math.hypot(p[0] - q[0], p[1] - q[1])
            if d <= r and (best is None or d < best[0]):
                best = (d, q, item, math.atan2(dx, dy))
        return best


def resample(pts, step):
    out = [pts[0]]
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        L = math.hypot(bx - ax, by - ay)
        n = max(1, int(L // step))
        out += [(ax + (bx - ax) * k / n, ay + (by - ay) * k / n) for k in range(1, n + 1)]
    return out


def main():
    els = json.load(gzip.open("data/raw/metro_osm.json.gz", "rt"))["elements"]
    tt = json.load(open("data/raw/dmrc_tt.json"))
    ways = {e["id"]: e for e in els if e["type"] == "way"}

    # which line each track belongs to, from the route relations
    way_line, rrts = {}, set()
    for e in els:
        if e["type"] == "relation" and e["tags"].get("route") in ("subway", "light_rail", "monorail"):
            if is_rrts(e["tags"]):
                rrts |= {m["ref"] for m in e["members"] if m["type"] == "way"}
                continue
            ln = line_of(e["tags"])
            if ln:
                for m in e["members"]:
                    if m["type"] == "way":
                        way_line.setdefault(m["ref"], ln)

    tracks, grid = [], Grid()
    for w in ways.values():
        t = w["tags"]
        if t.get("railway") not in ("subway", "light_rail", "monorail") or t.get("service") in ("yard", "siding", "spur") or w["id"] in rrts or is_rrts(t):
            continue
        pts = [P(g["lat"], g["lon"]) for g in w["geometry"]]
        ln = way_line.get(w["id"]) or line_of(t)
        lv = level_of(t)
        for a, b in zip(pts, pts[1:]):
            grid.add(a, b, (ln, lv))
        tracks.append([lv, ln, simplify(pts, 0.5)])
    line_names = list(LINES)

    stops = tt["stops"]
    st_ids = {}
    for r in tt["routes"]:
        for e in r["pattern"]:
            st_ids.setdefault(e[0], len(st_ids))
    plat = defaultdict(dict)  # stop id -> line -> (x, y, level, heading) where its trains stop

    # routes: resample the timetable shape every 15 m and snap it onto its own line's track
    routes = []
    for r in tt["routes"]:
        shp = [(P(a, b), d) for a, b, d in r["shape"]]
        pts, dist = [], []
        for (p0, d0), (p1, d1) in zip(shp, shp[1:]):
            L = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
            n = max(1, int(L // 15))
            for k in range(n):
                u = k / n
                pts.append((p0[0] + (p1[0] - p0[0]) * u, p0[1] + (p1[1] - p0[1]) * u)); dist.append(d0 + (d1 - d0) * u)
        pts.append(shp[-1][0]); dist.append(shp[-1][1])
        out_p, lv = [], []
        for p in pts:
            hit = grid.near(p, 60, lambda it, ln=r["line"]: it[0] == ln) or grid.near(p, 25)
            out_p.append(hit[1] if hit else p)
            lv.append(hit[2][1] if hit else None)
        # fill gaps, then turn levels into heights with ramps
        known = [v for v in lv if v is not None] or [0]
        prev = known[0]
        for i, v in enumerate(lv):
            prev = lv[i] = v if v is not None else prev
        hraw = [DECK if v > 0 else TUNNEL if v < 0 else 0.5 for v in lv]
        h = []
        for i in range(len(hraw)):
            lo, hi = i, i
            while lo > 0 and dist[i] - dist[lo - 1] < 160: lo -= 1
            while hi < len(hraw) - 1 and dist[hi + 1] - dist[i] < 160: hi += 1
            h.append(sum(hraw[lo:hi + 1]) / (hi - lo + 1))
        for e in r["pattern"]:  # where this route's trains stop at each station
            if r["line"] in plat[e[0]]:
                continue
            k = max(1, min(len(dist) - 1, next((i for i, d in enumerate(dist) if d >= e[3]), len(dist) - 1)))
            (ax, ay), (bx, by) = out_p[k - 1], out_p[k]
            u = max(0.0, min(1.0, (e[3] - dist[k - 1]) / ((dist[k] - dist[k - 1]) or 1)))
            hh = h[k - 1] + (h[k] - h[k - 1]) * u
            plat[e[0]][r["line"]] = (ax + (bx - ax) * u, ay + (by - ay) * u, 1 if hh > 5 else -1 if hh < -5 else 0, math.atan2(bx - ax, by - ay))
        keep = [0]  # thin out points on straight, level stretches
        for i in range(1, len(out_p) - 1):
            a, b, c = out_p[keep[-1]], out_p[i], out_p[i + 1]
            L = math.hypot(c[0] - a[0], c[1] - a[1]) or 1
            dev = abs((c[1] - a[1]) * (b[0] - a[0]) - (c[0] - a[0]) * (b[1] - a[1])) / L
            if dev > 0.4 or abs(h[i] - h[keep[-1]]) > 0.5 or dist[i] - dist[keep[-1]] > 400:
                keep.append(i)
        keep.append(len(out_p) - 1)
        frm, _, to = r["name"].partition(" to ")
        routes.append({"id": r["id"], "line": r["line"], "from": frm.strip(), "to": re.sub(r"\s*\(.*?\)", "", to).strip() or frm,
                       "st": [[st_ids[s[0]], s[1], s[2], s[3]] for s in r["pattern"]], "starts": r["starts"], "ids": r["ids"],
                       "p": flat([out_p[i] for i in keep], 1), "d": [round(dist[i], 1) for i in keep], "h": [round(h[i], 1) for i in keep]})

    # stations: the timetable's stops where their trains stop, plus newer OpenStreetMap stations the timetable lacks
    st_list = [None] * len(st_ids)
    for sid, i in st_ids.items():
        name, lat, lon = stops[sid]
        ps = list(plat[sid].values())
        p = (sum(q[0] for q in ps) / len(ps), sum(q[1] for q in ps) / len(ps)) if ps else P(lat, lon)
        st_list[i] = {"p": p, "name": name, "lines": sorted(plat[sid]), "level": ps[0][2] if ps else 0, "hdg": ps[0][3] if ps else 0.0,
                      "plat": [[round(q[0], 1), round(q[1], 1), q[2], round(q[3], 3)] for q in ps]}
    known = {norm(s["name"]) for s in st_list}
    for e in els:
        t = e.get("tags", {})
        if e["type"] != "node" or not (t.get("station") in ("subway", "light_rail", "monorail") or t.get("subway") == "yes") or is_rrts(t):
            continue
        name = re.sub(r"\s*metro station$", "", t.get("name:en") or t.get("name") or "", flags=re.I)
        p = P(e["lat"], e["lon"])
        if not re.search(r"[A-Za-z]", name) or norm(name) in known or any(math.hypot(p[0] - s["p"][0], p[1] - s["p"][1]) < 450 for s in st_list):
            continue
        hit = grid.near(p, 120, lambda it: it[0] is not None)
        if not hit:
            continue
        known.add(norm(name))
        st_list.append({"p": hit[1], "name": name, "lines": [hit[2][0]], "level": hit[2][1], "hdg": hit[3], "plat": [[round(hit[1][0], 1), round(hit[1][1], 1), hit[2][1], round(hit[3], 3)]]})

    # the city around it
    roads = {"major": [], "minor": []}
    water, green, rivers, rail, runways, buildings = [], [], [], [], [], []
    seen_b = set()
    for w in ways.values():
        t = w["tags"]
        g = w["geometry"]
        pts = [P(q["lat"], q["lon"]) for q in g]
        closed = len(g) > 3 and g[0] == g[-1]
        hw = t.get("highway")
        if hw in ("motorway", "trunk", "motorway_link", "trunk_link"):
            roads["major"].append(flat(simplify(pts, 3)))
        elif hw == "primary":
            roads["minor"].append(flat(simplify(pts, 3)))
        elif t.get("railway") == "rail":
            rail.append(flat(simplify(pts, 3)))
        elif t.get("aeroway") == "runway" and len(pts) > 1:
            (ax, ay), (bx, by) = pts[0], pts[-1]
            L = math.hypot(bx - ax, by - ay) or 1
            nx, ny = -(by - ay) / L * 25, (bx - ax) / L * 25
            runways.append(flat([(ax + nx, ay + ny), (bx + nx, by + ny), (bx - nx, by - ny), (ax - nx, ay - ny)]))
        elif t.get("waterway") == "river":
            rivers.append(flat(simplify(pts, 5)))
        elif "building" in t and closed:
            ring = pts[:-1]
            a = area(ring)
            c = (sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring))
            key = (round(c[0]), round(c[1]))
            if a < 15 or key in seen_b:
                continue
            seen_b.add(key)
            try:
                h = float(t.get("height", "").split()[0])
            except (ValueError, IndexError):
                lv = re.match(r"\d+", t.get("building:levels", ""))
                h = int(lv.group()) * 3.3 + 1 if lv else 7 + zlib.crc32(str(w["id"]).encode()) % 9
            box = obb(ring) if len(ring) > 4 else None
            shape = box if box and a < 2500 and a > 0.75 * area(box) else simplify(ring + [ring[0]], 1.0)[:-1]
            buildings.append([int(round(min(h, 150)))] + delta(shape))
        elif closed and (t.get("natural") == "water" or t.get("water")):
            ring = pts[:-1]
            if area(ring) > 4000:
                water.append([flat(simplify(ring + [ring[0]], 3)[:-1])])
        elif closed and (t.get("leisure") in ("park", "golf_course") or t.get("natural") == "wood" or t.get("landuse") == "forest"):
            ring = pts[:-1]
            if area(ring) > 15000:
                green.append([flat(simplify(ring + [ring[0]], 4)[:-1])])
    for e in els:  # multipolygon water and forest (the Yamuna, the Ridge)
        t = e.get("tags", {})
        if e["type"] != "relation" or t.get("type") != "multipolygon":
            continue
        dst = water if t.get("natural") == "water" else green if (t.get("leisure") == "park" or t.get("landuse") == "forest") else None
        if dst is None:
            continue
        outers = [[P(q["lat"], q["lon"]) for q in m["geometry"]] for m in e["members"] if m.get("role") != "inner" and m.get("geometry")]
        for ring in join(outers):
            if area(ring) > 15000:
                dst.append([flat(simplify(ring + [ring[0]], 4)[:-1])])

    out = {"origin": ORIGIN, "lines": LINES, "lineNames": line_names, "source": tt["source"],
           "tracks": [[lv, line_names.index(ln) if ln in LINES else -1] + flat(p, 1) for lv, ln, p in tracks],
           "stations": [[round(s["p"][0], 1), round(s["p"][1], 1), s["name"], s["level"], "|".join(s["lines"]), round(s["hdg"], 3), s["plat"]] for s in st_list],
           "routes": routes, "roads": roads, "water": water, "green": green, "rivers": rivers, "rail": rail, "runways": runways, "buildings": buildings}
    json.dump(out, open("data/metro.json", "w"), separators=(",", ":"))
    print({k: len(v) if isinstance(v, (list, dict)) else v for k, v in out.items() if k not in ("origin", "lines", "lineNames", "source")})
    no_line = sum(1 for t in tracks if t[1] is None)
    print("tracks without a line:", no_line, "of", len(tracks), "| stations by level:",
          {lv: sum(1 for s in st_list if s["level"] == lv) for lv in (-1, 0, 1)})


def join(parts):
    parts = [p[:] for p in parts if len(p) > 1]
    rings = []
    while parts:
        cur = parts.pop(0)
        changed = True
        while cur[0] != cur[-1] and changed:
            changed = False
            for i, w in enumerate(parts):
                if w[0] == cur[-1]: cur += w[1:]
                elif w[-1] == cur[-1]: cur += w[::-1][1:]
                elif w[-1] == cur[0]: cur = w + cur[1:]
                elif w[0] == cur[0]: cur = w[::-1] + cur[1:]
                else: continue
                parts.pop(i); changed = True; break
        if cur[0] == cur[-1] and len(cur) > 3:
            rings.append(cur[:-1])
    return rings


if __name__ == "__main__":
    main()
