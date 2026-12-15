// Live aircraft around one Indian airport (?a=code from airports.json), merged from the free adsb.fi and adsb.lol feeds.
// Runs on Vercel's edge so the page can read it (those APIs send no CORS headers).
export const config = { runtime: 'edge' };

import AIRPORTS from '../airports.json';
const NM = 40;
const sources = (LAT, LON) => [
  ['adsb.fi', `https://opendata.adsb.fi/api/v2/lat/${LAT}/lon/${LON}/dist/${NM}`, j => j.aircraft],
  ['adsb.lol', `https://api.adsb.lol/v2/point/${LAT}/${LON}/${NM}`, j => j.ac],
];

async function pull([name, url, pick]) {
  const r = await fetch(url, {
    headers: { 'user-agent': 'tiny-del (github.com/rimarusama/tiny-del)' },
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error(`${name} ${r.status}`);
  return { name, list: pick(await r.json()) || [] };
}

export default async function handler(req) {
  const ap = AIRPORTS[new URL(req.url).searchParams.get('a')] || AIRPORTS.del; // only known airports, never raw coordinates
  const results = await Promise.allSettled(sources(ap.lat, ap.lon).map(pull));
  const byHex = new Map();
  const used = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    used.push(r.value.name);
    for (const a of r.value.list) {
      if (a.lat == null || a.lon == null || !a.hex) continue;
      const old = byHex.get(a.hex);
      if (!old || (a.seen_pos ?? 99) < (old.seen_pos ?? 99)) byHex.set(a.hex, a);
    }
  }
  const ac = [...byHex.values()].map(a => ({
    h: a.hex, f: (a.flight || '').trim(), t: a.t || '', r: a.r || '', c: a.category || '',
    lat: a.lat, lon: a.lon, alt: a.alt_baro ?? null, gs: a.gs ?? null,
    trk: a.track ?? a.true_heading ?? null, hdg: a.true_heading ?? null,
    vr: a.baro_rate ?? a.geom_rate ?? null, seen: a.seen_pos ?? a.seen ?? 0,
  }));
  const ok = used.length > 0;
  return new Response(JSON.stringify({ now: Date.now(), src: used, ac }), {
    status: ok ? 200 : 502,
    headers: {
      'content-type': 'application/json',
      // shared edge cache keeps us inside adsb.fi's one-request-a-second limit
      'cache-control': ok ? 'public, s-maxage=2, stale-while-revalidate=4' : 'no-store',
      'access-control-allow-origin': '*',
    },
  });
}
