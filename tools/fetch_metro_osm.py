"""Cut Delhi Metro map data out of an OpenStreetMap extract into data/raw/metro_osm.json.gz.

usage: fetch_metro_osm.py filtered.osm.pbf [more.osm.pbf ...]
The pbfs come from Geofabrik's India extract, cut to the NCR box and tag-filtered by .github/workflows/metro.yml.
Output mimics Overpass `out geom` JSON so tools/build_metro.py reads one format.
Buildings are kept only within BUILDING_R metres of a metro track or station.
"""
import gzip, json, math, sys
import osmium

BUILDING_R = 320
KEEP_TAGS = {"railway", "station", "subway", "public_transport", "name", "name:en", "colour", "ref", "route", "bridge", "tunnel",
             "layer", "level", "building", "building:levels", "height", "highway", "natural", "water", "waterway", "leisure",
             "landuse", "aeroway", "service", "type", "construction", "location", "network", "operator"}


def tags_of(o):
    return {t.k: t.v for t in o.tags if t.k in KEEP_TAGS}


class H(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.nodes, self.ways, self.rels, self.geom, self.seen = [], [], [], {}, set()  # files overlap: keep each object once

    def node(self, n):
        if ("n", n.id) in self.seen:
            return
        self.seen.add(("n", n.id))
        t = tags_of(n)
        if t.get("railway") in ("station", "halt") or t.get("public_transport") == "station":
            self.nodes.append({"type": "node", "id": n.id, "lat": n.location.lat, "lon": n.location.lon, "tags": t})

    def way(self, w):
        try:
            g = [{"lat": nd.location.lat, "lon": nd.location.lon} for nd in w.nodes]
        except osmium.InvalidLocationError:
            return
        if w.id in self.geom:
            return
        self.geom[w.id] = g
        t = tags_of(w)
        if t:
            self.ways.append({"type": "way", "id": w.id, "tags": t, "geometry": g})

    def relation(self, r):
        if ("r", r.id) in self.seen:
            return
        self.seen.add(("r", r.id))
        t = tags_of(r)
        mem = [{"type": {"n": "node", "w": "way", "r": "relation"}[m.type], "ref": m.ref, "role": m.role} for m in r.members]
        self.rels.append({"type": "relation", "id": r.id, "tags": t, "members": mem})


def main():
    h = H()
    for f in sys.argv[1:]:
        h.apply_file(f, locations=True)
    for r in h.rels:  # multipolygon members need their geometry, route members only their ids
        if r["tags"].get("type") == "multipolygon":
            for m in r["members"]:
                if m["type"] == "way" and m["ref"] in h.geom:
                    m["geometry"] = h.geom[m["ref"]]

    st = [n for n in h.nodes if n["tags"].get("station") in ("subway", "light_rail", "monorail") or n["tags"].get("subway") == "yes"]
    cell = 0.004
    grid = {}
    anchors = [(n["lat"], n["lon"]) for n in st]
    for w in h.ways:  # points every ~60 m along every metro track
        if w["tags"].get("railway") in ("subway", "light_rail", "monorail"):
            g = w["geometry"]
            for a, b in zip(g, g[1:]):
                k = max(1, int(math.hypot((b["lat"] - a["lat"]) * 110574, (b["lon"] - a["lon"]) * 97700) // 60))
                anchors += [(a["lat"] + (b["lat"] - a["lat"]) * i / k, a["lon"] + (b["lon"] - a["lon"]) * i / k) for i in range(k)]
    for lat, lon in anchors:
        grid.setdefault((int(lat / cell), int(lon / cell)), []).append({"lat": lat, "lon": lon})
    ky, kx = 110574.0, 111320.0 * math.cos(math.radians(28.6))

    def near_station(g):
        lat = sum(p["lat"] for p in g) / len(g); lon = sum(p["lon"] for p in g) / len(g)
        i, j = int(lat / cell), int(lon / cell)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for n in grid.get((i + di, j + dj), ()):
                    if math.hypot((lat - n["lat"]) * ky, (lon - n["lon"]) * kx) < BUILDING_R:
                        return True
        return False

    ways = [w for w in h.ways if "building" not in w["tags"] or w["tags"].get("railway") or near_station(w["geometry"])]
    out = {"elements": h.nodes + ways + h.rels}
    with gzip.open("data/raw/metro_osm.json.gz", "wt") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"stations {len(st)}, nodes {len(h.nodes)}, ways {len(ways)} of {len(h.ways)}, relations {len(h.rels)}")
    assert len(st) > 150, "too few metro stations: extract or filter is wrong"


if __name__ == "__main__":
    main()
