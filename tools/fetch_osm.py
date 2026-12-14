"""Download OpenStreetMap features around Delhi IGI airport from Overpass into data/osm.json."""
import json, sys, time, urllib.parse, urllib.request

BBOX = "28.522,77.040,28.598,77.150"  # S,W,N,E around VIDP
QUERY = f"""[out:json][timeout:180][bbox:{BBOX}];
(
  way["aeroway"]; relation["aeroway"];
  node["aeroway"~"gate|parking_position|windsock|holding_position"];
  way["building"]; relation["building"];
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|residential|unclassified)$"];
  way["railway"~"^(rail|subway|light_rail)$"];
  way["landuse"]; relation["landuse"];
  way["natural"~"^(water|wood|scrub|grassland|tree_row)$"]; relation["natural"="water"];
  way["leisure"~"^(park|golf_course|pitch|garden)$"];
  way["amenity"="parking"];
  way["water"]; way["waterway"~"^(canal|drain|river)$"];
);
out geom qt;"""

MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]

def main():
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    for url in MIRRORS:
        for attempt in range(2):
            try:
                req = urllib.request.Request(url, body, {"User-Agent": "tiny-del/1.0 (github.com/rimarusama/tiny-del)"})
                raw = urllib.request.urlopen(req, timeout=240).read()
                data = json.loads(raw)
                n = len(data.get("elements", []))
                if n < 100:
                    raise ValueError(f"only {n} elements")
                with open("data/osm.json", "w") as f:
                    json.dump(data, f, separators=(",", ":"))
                print(f"ok {url}: {n} elements, {len(raw)//1024} KB")
                return
            except Exception as e:
                print(f"fail {url} try {attempt}: {e}", file=sys.stderr)
                time.sleep(20)
    sys.exit("all Overpass mirrors failed")

if __name__ == "__main__":
    main()
