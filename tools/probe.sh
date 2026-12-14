#!/bin/bash
# Temporary: check which flight APIs answer browsers (CORS) and what they return.
O="Origin: https://rimarusama.github.io"
for u in \
  "https://api.adsb.lol/v2/point/28.5562/77.1000/25" \
  "https://api.airplanes.live/v2/point/28.5562/77.1000/25" \
  "https://opendata.adsb.fi/api/v2/lat/28.5562/lon/77.1000/dist/25" \
  "https://opensky-network.org/api/states/all?lamin=28.3&lomin=76.8&lamax=28.8&lomax=77.4"; do
  echo "=== GET $u"
  curl -s -m 30 -D - -o /tmp/b -H "$O" "$u" | grep -i -E "^HTTP|access-control|content-type|ratelimit|retry"
  head -c 2500 /tmp/b; echo
done
R="https://api.adsb.lol/api/0/routeset"
echo "=== OPTIONS $R"
curl -s -m 30 -D - -o /dev/null -X OPTIONS -H "$O" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: content-type" "$R" | grep -i -E "^HTTP|access-control"
echo "=== POST $R"
curl -s -m 30 -D - -o /tmp/b -H "$O" -H "Content-Type: application/json" -d '{"planes":[{"callsign":"IGO2134","lat":28.55,"lng":77.1},{"callsign":"AIC101","lat":28.55,"lng":77.1}]}' "$R" | grep -i -E "^HTTP|access-control"
head -c 1500 /tmp/b; echo
