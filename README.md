# Tiny DEL

A tiny 3D version of Delhi's Indira Gandhi International Airport with real planes from live ADS-B data. You can watch a flight land, taxi to its gate and park.

- **Map:** runways, taxiways, aprons, terminals, jet bridges and about 19,000 buildings from OpenStreetMap (`data/del.json`). A GitHub Action refreshes it every Monday.
- **Planes:** `api/flights.js` merges the free [adsb.fi](https://adsb.fi) and [adsb.lol](https://adsb.lol) feeds within 40 nm of DEL. It runs as a Vercel edge function because those APIs don't allow browsers to call them directly.
- **Sky:** the sun follows real Delhi time (runway and taxiway lights come on after dark), and haze, pressure and wind come from [Open-Meteo](https://open-meteo.com).

## Run it

Import this repo on [Vercel](https://vercel.com/new) with no settings to change. Every push to `main` redeploys.

Locally: `npx vercel dev`, or serve the folder with any static server and open `index.html?sample=<file>` with a saved `api/flights` response.

Handy URL options: `?t=2026-12-14T20:00:00%2B05:30` previews another time of day, and `?api=<url>` points the page at another flights endpoint.

## Credits

Map data © OpenStreetMap contributors (ODbL). Flight data from adsb.fi and adsb.lol. Weather from Open-Meteo. Inspired by [Tiny BLR](https://tiny-blr.notacp.workers.dev).
