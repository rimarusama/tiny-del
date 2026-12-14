"""Build data/metro.json for the Safar (Delhi Metro) page from data/raw/metro_osm.json.gz (OpenStreetMap) and data/raw/dmrc_tt.json (timetable).

Coordinates are metres from ORIGIN (Rajiv Chowk): x east, y north.
Train paths are the timetable's shapes, resampled and snapped onto the OpenStreetMap track of the same line,
so trains ride on the drawn viaducts and take their height from them.
"""
import bisect, gzip, heapq, json, math, re, zlib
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

    def cands(self, p, r):  # every track segment within r: (distance, nearest point, item)
        out = []
        for (a, b, item) in self.g.get((int(p[0] // self.cell), int(p[1] // self.cell)), ()):
            dx, dy = b[0] - a[0], b[1] - a[1]
            L = dx * dx + dy * dy
            t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) if L else 0.0
            q = (a[0] + t * dx, a[1] + t * dy)
            d = math.hypot(p[0] - q[0], p[1] - q[1])
            if d <= r:
                out.append((d, q, item))
        return out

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

    tracks, grid, track_ways = [], Grid(), []
    for w in ways.values():
        t = w["tags"]
        if t.get("railway") not in ("subway", "light_rail", "monorail") or t.get("service") in ("yard", "siding", "spur") or w["id"] in rrts or is_rrts(t):
            continue
        pts = [P(g["lat"], g["lon"]) for g in w["geometry"]]
        ln = way_line.get(w["id"]) or line_of(t)
        lv = level_of(t)
        for a, b in zip(pts, pts[1:]):
            grid.add(a, b, (ln, lv, w["id"]))
        tracks.append([lv, ln, simplify(pts, 0.5)])
        track_ways.append(w)
    line_names = list(LINES)

    stops = tt["stops"]
    st_ids = {}
    for r in tt["routes"]:
        for e in r["pattern"]:
            st_ids.setdefault(e[0], len(st_ids))
    plat = defaultdict(dict)  # stop id -> line -> (x, y, level, heading) where its trains stop

    # routes: follow the real OpenStreetMap tracks from station to station (the timetable's own shapes are
    # rough, often 100-300 m off). Shortest path on the track graph, preferring the route's own line and
    # the left-hand track, since Delhi Metro keeps left.
    nodes, coords, adj = {}, [], defaultdict(list)
    node_grid = defaultdict(list)
    for w in track_ways:
        ln, lv = way_line.get(w["id"]) or line_of(w["tags"]), level_of(w["tags"])
        ids = []
        for g in w["geometry"]:
            k = (round(g["lat"], 7), round(g["lon"], 7))
            if k not in nodes:
                nodes[k] = len(coords); coords.append(P(g["lat"], g["lon"]))
                node_grid[(int(coords[-1][0] // 100), int(coords[-1][1] // 100))].append(nodes[k])
            ids.append(nodes[k])
        for a, b in zip(ids, ids[1:]):
            if a == b:
                continue
            (ax, ay), (bx, by) = coords[a], coords[b]
            L = math.hypot(bx - ax, by - ay)
            m, u = ((ax + bx) / 2, (ay + by) / 2), ((bx - ax) / (L or 1), (by - ay) / (L or 1))
            side = 0.0  # where the parallel track is, seen going a -> b: < 0 on the right, so a -> b is the left-hand track
            for (c, d, it) in grid.g.get((int(m[0] // grid.cell), int(m[1] // grid.cell)), ()):
                if it[2] == w["id"]:
                    continue
                vl = math.hypot(d[0] - c[0], d[1] - c[1]) or 1
                if abs(u[0] * (d[0] - c[0]) / vl + u[1] * (d[1] - c[1]) / vl) < 0.94:
                    continue
                mx, my = (c[0] + d[0]) / 2, (c[1] + d[1]) / 2
                t = max(0.0, min(1.0, ((m[0] - c[0]) * (d[0] - c[0]) + (m[1] - c[1]) * (d[1] - c[1])) / (vl * vl)))
                qx, qy = c[0] + t * (d[0] - c[0]), c[1] + t * (d[1] - c[1])
                if math.hypot(qx - m[0], qy - m[1]) < 9:
                    side = u[0] * (qy - m[1]) - u[1] * (qx - m[0]); break
            adj[a].append((b, L, ln, lv, 1.0 if side <= 0 else 1.25))
            adj[b].append((a, L, ln, lv, 1.0 if side >= 0 else 1.25))

    for n in [n for n in range(len(coords)) if len(adj[n]) == 1]:  # heal small gaps where mapped tracks don't quite join
        (x, y), out_dir = coords[n], adj[n][0]
        best = None
        for i in range(int(x // 100) - 1, int(x // 100) + 2):
            for j in range(int(y // 100) - 1, int(y // 100) + 2):
                for m in node_grid.get((i, j), ()):
                    d = math.dist(coords[n], coords[m])
                    if m != n and m != out_dir[0] and d < 25 and (best is None or d < best[0]) and all(e[0] != m for e in adj[n]):
                        best = (d, m)
        if best:
            d, m = best; ln, lv = out_dir[2], out_dir[3]
            adj[n].append((m, d, ln, lv, 1.0)); adj[m].append((n, d, ln, lv, 1.0))

    osm_st = {}
    for e in els:
        t = e.get("tags", {})
        if e["type"] == "node" and (t.get("station") in ("subway", "light_rail", "monorail") or t.get("subway") == "yes") and not is_rrts(t):
            for nm in (t.get("name:en"), t.get("name")):
                if nm:
                    osm_st.setdefault(norm(nm), P(e["lat"], e["lon"]))

    def anchor(sid, line):  # where a station really is: its OpenStreetMap node if the names match, else the timetable's point
        name, lat, lon = stops[sid]
        for p in (osm_st.get(norm(name)), P(lat, lon)):
            if p and cands(p, line):
                return p, cands(p, line)
        p = osm_st.get(norm(name)) or P(lat, lon)
        return p, cands(p, line, 1500)

    def cands(p, line, r=320):
        out = []
        c = int(r // 100) + 1
        for i in range(int(p[0] // 100) - c, int(p[0] // 100) + c + 1):
            for j in range(int(p[1] // 100) - c, int(p[1] // 100) + c + 1):
                for n in node_grid.get((i, j), ()):
                    d = math.dist(p, coords[n])
                    if d < r:
                        out.append((n, d * 1.5 + (0 if any(e[2] == line for e in adj[n]) else 400)))
        return dict(sorted(out, key=lambda x: x[1])[:60])

    def leg(src, dst, line, bound, plain=False, turns=True):
        """Cheapest way along the tracks from src states {(node, came_from): cost} to any node in dst {node: penalty}.
        A train can't reverse or take a switch backwards, so turns sharper than ~70 degrees are not allowed."""
        best, back, heap = dict(src), {s: None for s in src}, [(c, s) for s, c in src.items()]
        heapq.heapify(heap)
        found, fc = None, math.inf
        while heap:
            c, st = heapq.heappop(heap)
            if c > best.get(st, math.inf):
                continue
            if c >= fc or c > bound:
                break
            n, pv = st
            if n in dst and c + dst[n] < fc:
                found, fc = st, c + dst[n]
            for m, L, ln, lv, f in adj[n]:
                if m == pv:
                    continue
                if turns and pv is not None:
                    (px, py), (nx, ny), (mx, my) = coords[pv], coords[n], coords[m]
                    a1, a2 = (nx - px, ny - py), (mx - nx, my - ny)
                    l1, l2 = math.hypot(*a1), math.hypot(*a2)
                    if l1 > 0.5 and l2 > 0.5 and (a1[0] * a2[0] + a1[1] * a2[1]) / (l1 * l2) < 0.34:
                        continue
                nc = c + L * (1 if plain else f) * (1 if ln == line else 1.6 if ln is None else 5)
                if nc < best.get((m, n), math.inf):
                    best[(m, n)] = nc; back[(m, n)] = st; heapq.heappush(heap, (nc, (m, n)))
        if found is None:
            return None
        path = [found]
        while back[path[-1]] is not None:
            path.append(back[path[-1]])
        return [st[0] for st in path[::-1]], found

    def edge_level(a, b):
        return next((e[3] for e in adj[a] if e[0] == b), 0)

    routes, misses = [], 0
    for r in tt["routes"]:
        line, pat = r["line"], r["pattern"]
        out_p, lv, dist, stop_d = [], [], [], []
        cur, came = None, None
        for k, e in enumerate(pat):
            target, dst = anchor(e[0], line)
            path = None
            if dst and cur is not None and k + 1 < len(pat):
                # look one station ahead, so the train takes the track that carries on to the next stop
                t2, d2 = anchor(pat[k + 1][0], line)
                ahead = leg({(cur, came): 0.0}, d2, line, 5 * math.dist(coords[cur], t2) + 6000) if d2 else None
                if ahead:
                    nodes = ahead[0]
                    i = min(range(len(nodes)), key=lambda i: math.dist(coords[nodes[i]], target))
                    seg_len = sum(math.dist(coords[a], coords[b]) for a, b in zip(nodes[:i], nodes[1:i + 1]))
                    if i > 0 and math.dist(coords[nodes[i]], target) < 200 and seg_len < 1.6 * max(math.dist(coords[cur], target), e[3] - pat[k - 1][3]) + 400:
                        dst = {nodes[i]: 0.0}
            if dst:
                src = {(cur, came): 0.0} if cur is not None else {}
                bound = 5 * math.dist(coords[cur], target) + 5000 if cur is not None else 0
                res = (([min(dst, key=dst.get)], (min(dst, key=dst.get), None)) if cur is None else leg(src, dst, line, bound))
                plen = lambda r_: sum(math.dist(coords[a], coords[b]) for a, b in zip(r_[0], r_[0][1:])) if r_ else math.inf
                if res and cur is not None and plen(res) > 1.6 * max(math.dist(coords[cur], target), e[3] - pat[k - 1][3]) + 400:
                    alt = leg(src, dst, line, bound, plain=True)  # a detour to reach the left-hand track: drop that preference here
                    if plen(alt) < plen(res):
                        res = alt
                if not res and cur is not None:  # a gap or a kink in the mapped track: allow it, unless it means a long detour
                    res = leg(src, dst, line, bound, turns=False)
                    if res and plen(res) > 1.6 * max(math.dist(coords[cur], target), e[3] - pat[k - 1][3]) + 400:
                        res = None
                path = res[0] if res else None
            if not path:  # no track joins these two stations here: go straight, and rejoin the tracks at the next one
                misses += 1; print("  no track:", line, stops[pat[k - 1][0]][0] if k else "-", "->", stops[e[0]][0])
                pts_leg, lvs = [target], [lv[-1] if lv else 0]
                cur, came = (min(dst, key=dst.get) if dst else None), None
            else:
                pts_leg = [coords[n] for n in (path if cur is None or not out_p else path[1:])]
                lvs = [edge_level(a, b) for a, b in zip(path, path[1:])]
                lvs = ([lvs[0] if lvs else (lv[-1] if lv else 0)] if cur is None or not out_p else []) + lvs
                cur, came = res[1]
            for p, v in zip(pts_leg, lvs):
                dist.append(dist[-1] + math.dist(out_p[-1], p) if out_p else 0.0); out_p.append(p); lv.append(v)
            stop_d.append(dist[-1])
        hraw = [DECK if v > 0 else TUNNEL if v < 0 else 0.5 for v in lv]
        h = []
        for i in range(len(hraw)):  # ramps between levels
            lo, hi = i, i
            while lo > 0 and dist[i] - dist[lo - 1] < 160: lo -= 1
            while hi < len(hraw) - 1 and dist[hi + 1] - dist[i] < 160: hi += 1
            h.append(sum(hraw[lo:hi + 1]) / (hi - lo + 1))
        for e, sd in zip(pat, stop_d):  # where this route's trains stop at each station
            k = max(1, min(len(dist) - 1, next((i for i, d in enumerate(dist) if d >= sd - 1e-6), len(dist) - 1)))
            (ax, ay), (bx, by) = out_p[k - 1], out_p[k]
            plat[e[0]].setdefault(line, []).append((out_p[k][0], out_p[k][1], 1 if h[k] > 5 else -1 if h[k] < -5 else 0, math.atan2(bx - ax, by - ay)))
        frm, _, to = r["name"].partition(" to ")
        routes.append({"id": r["id"], "line": line, "from": frm.strip(), "to": re.sub(r"\s*\(.*?\)", "", to).strip() or frm,
                       "st": [[st_ids[e[0]], e[1], e[2], round(sd, 1)] for e, sd in zip(pat, stop_d)], "starts": r["starts"], "ids": r["ids"],
                       "p": flat(out_p, 1), "d": [round(x, 1) for x in dist], "h": [round(x, 1) for x in h]})
    print("legs with no joining track:", misses)

    # The timetable runs branch services (Dwarka-Noida and Dwarka-Vaishali, the two Green branches) at the very same
    # minutes, which would stack two trains on one track. Real trains alternate, so slip the second by half a headway.
    for i, ra in enumerate(routes):
        for rb in routes[i + 1:]:
            if ra["line"] != rb["line"]:
                continue
            ob = {e[0]: e[2] for e in rb["st"]}
            common = [e for e in ra["st"] if e[0] in ob]
            if len(common) < 3 or [e[0] for e in common] != [e[0] for e in rb["st"] if e[0] in {c[0] for c in common}]:
                continue  # not the same direction over a shared stretch
            e = common[len(common) // 2]
            pa = sorted(t + e[2] for t in ra["starts"])
            pb = [t + ob[e[0]] for t in rb["starts"]]
            clash = sum(1 for t in pb if abs(pa[min(len(pa) - 1, bisect.bisect_left(pa, t))] - t) < 30)
            if clash > len(pb) / 2:
                gaps = sorted(b - a for a, b in zip(rb["starts"], rb["starts"][1:]))
                half = gaps[len(gaps) // 2] // 2 if gaps else 0
                rb["starts"] = [t + half for t in rb["starts"]]
                print(f"  {rb['line']} to {rb['to']}: moved {half}s off {ra['to']}")

    # stations: the timetable's stops where their trains stop, plus newer OpenStreetMap stations the timetable lacks
    st_list = [None] * len(st_ids)
    for sid, i in st_ids.items():
        name, lat, lon = stops[sid]
        ps = [(sum(q[0] for q in v) / len(v), sum(q[1] for q in v) / len(v), v[0][2], v[0][3]) for v in plat[sid].values()]  # both directions: centred between the tracks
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
