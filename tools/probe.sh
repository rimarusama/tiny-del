#!/bin/bash
# Temporary: check which flight endpoints answer browsers (CORS) and what they return.
O="Origin: https://rimarusama.github.io"
F="https://opendata.adsb.fi/api/v2/lat/28.5562/lon/77.1000/dist/25"
E=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=''))" "$F")
for u in \
  "https://adsb.lol/re-api/?circle=28.5562,77.1000,40" \
  "https://globe.adsb.fi/re-api/?circle=28.5562,77.1000,40" \
  "https://api.adsb.lol/v2/lat/28.5562/lon/77.1000/dist/25" \
  "https://api.codetabs.com/v1/proxy/?quest=$F" \
  "https://api.allorigins.win/raw?url=$E" \
  "https://corsproxy.io/?url=$E" \
  "https://api.cors.lol/?url=$F" \
  "https://api.open-meteo.com/v1/forecast?latitude=28.56&longitude=77.1&current=pressure_msl,visibility,cloud_cover,is_day" ; do
  echo "=== GET $u"
  curl -s -m 30 -D - -o /tmp/b -H "$O" -H "Referer: https://rimarusama.github.io/tiny-del/" "$u" | grep -i -E "^HTTP|access-control-allow-origin|content-type"
  head -c 400 /tmp/b; echo
done
