"""Compact the DMRC GTFS feed into data/raw/dmrc_tt.json for tools/build_metro.py.

usage: gtfs_to_tt.py <gtfs folder>
Source: Delhi Open Transit Data (otd.delhi.gov.in, DMRC static GTFS, Aug 2023), copied in several public GitHub repos.
Every trip of a route in that feed has the same stop offsets, so a route is one pattern plus its start times.
service_id is ignored: the feed's weekday/saturday split is patchy (some directions exist only on one day type).
"""
import csv, json, os, sys
from collections import defaultdict


def sec(t):
    h, m, s = map(int, t.split(":"))
    return h * 3600 + m * 60 + s


def main():
    d = sys.argv[1]
    rd = lambda f: csv.DictReader(open(os.path.join(d, f), encoding="utf-8-sig"))
    stops = {r["stop_id"]: [r["stop_name"].strip(), float(r["stop_lat"]), float(r["stop_lon"])] for r in rd("stops.txt")}
    routes = {r["route_id"]: r for r in rd("routes.txt")}
    trips = {r["trip_id"]: r for r in rd("trips.txt")}
    shapes = defaultdict(list)
    for r in rd("shapes.txt"):
        shapes[r["shape_id"]].append((int(r["shape_pt_sequence"]), float(r["shape_pt_lat"]), float(r["shape_pt_lon"]), float(r["shape_dist_traveled"] or 0)))
    times = defaultdict(list)
    for r in rd("stop_times.txt"):
        times[r["trip_id"]].append((int(r["stop_sequence"]), sec(r["arrival_time"]), sec(r["departure_time"]), r["stop_id"], float(r["shape_dist_traveled"] or 0)))

    out = {}
    for tid, st in times.items():
        st.sort()
        t0 = st[0][1]
        rid = trips[tid]["route_id"]
        pat = [[s[3], s[1] - t0, s[2] - t0, round(s[4], 1)] for s in st]
        o = out.get(rid)
        if o is None:
            name = routes[rid]["route_long_name"]
            line, _, rest = name.partition("_")
            sh = sorted(shapes[trips[tid]["shape_id"]])
            o = out[rid] = {"id": rid, "line": line.split("/")[0].title(), "name": rest.strip(), "pattern": pat, "starts": [],
                            "shape": [[round(a, 6), round(b, 6), round(c, 1)] for _, a, b, c in sh]}
        assert o["pattern"] == pat, f"route {rid} has more than one stop pattern"
        o["starts"].append((t0, int(tid)))
    for o in out.values():  # one trip per start time; the trip_id becomes the train's number on the page
        first = dict(sorted(o["starts"], reverse=True))
        o["starts"] = sorted(first)
        o["ids"] = [first[t] for t in o["starts"]]
    json.dump({"source": "Delhi Open Transit Data, DMRC static GTFS (Aug 2023)", "stops": stops, "routes": list(out.values())},
              open("data/raw/dmrc_tt.json", "w"), separators=(",", ":"))
    print(len(stops), "stops", len(out), "routes", sum(len(o["starts"]) for o in out.values()), "trips")


if __name__ == "__main__":
    main()
