"""Download Delhi Metro map data from Overpass into data/raw/metro_osm.json.gz (input for tools/build_metro.py)."""
import gzip, json, sys, time, urllib.parse, urllib.request

BBOX = "28.30,76.88,28.82,77.56"  # S,W,N,E: Bahadurgarh to Greater Noida, Ballabhgarh to Samaypur Badli
QUERY = f"""[out:json][timeout:600][maxsize:1073741824][bbox:{BBOX}];
(
  way["railway"~"^(subway|light_rail|monorail)$"];
  way["railway"="construction"]["construction"~"^(subway|light_rail)$"];
  relation["route"~"^(subway|light_rail|monorail)$"];
  node["railway"~"^(station|halt)$"]["station"~"^(subway|light_rail|monorail)$"];
  node["public_transport"="station"]["subway"="yes"];
)->.metro;
.metro out geom qt;
node.metro["railway"~"^(station|halt)$"]->.st;
(
  way["building"](around.st:200);
  way["railway"="platform"](around.st:250);
  way["highway"~"^(motorway|trunk|primary|motorway_link|trunk_link)$"];
  way["natural"="water"]; relation["natural"="water"]; way["waterway"~"^(river|canal)$"];
  way["leisure"~"^(park|golf_course)$"]; way["natural"="wood"]; way["landuse"="forest"]; relation["landuse"="forest"]; relation["leisure"="park"];
  way["aeroway"~"^(runway|aerodrome)$"];
  way["railway"="rail"]["service"!~"."];
);
out geom qt;"""

MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]


def main():
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    for attempt in range(3):
        for url in MIRRORS:
            try:
                req = urllib.request.Request(url, body, {"User-Agent": "tiny-del/1.0 (github.com/rimarusama/tiny-del)"})
                raw = urllib.request.urlopen(req, timeout=900).read()
                data = json.loads(raw)
                n = len(data.get("elements", []))
                if n < 1000:
                    raise ValueError(f"only {n} elements: {data.get('remark', '')}")
                with gzip.open("data/raw/metro_osm.json.gz", "wt") as f:
                    json.dump(data, f, separators=(",", ":"))
                print(f"ok {url}: {n} elements, {len(raw) // 1024} KB")
                return
            except Exception as e:
                print(f"fail {url} try {attempt}: {e}", file=sys.stderr)
                time.sleep(15)
    sys.exit("all Overpass mirrors failed")


if __name__ == "__main__":
    main()
