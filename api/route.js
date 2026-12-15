// Where a flight is going: origin and destination by callsign, from adsb.lol's route database (free, keyless).
// Called once when someone opens a plane, cached for an hour.
export const config = { runtime: 'edge' };

export default async function handler(req) {
  const q = new URL(req.url).searchParams, cs = (q.get('cs') || '').trim().toUpperCase();
  const lat = +q.get('lat'), lon = +q.get('lon');
  const json = (body, s) => new Response(JSON.stringify(body), { status: s, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 's-maxage=3600, stale-while-revalidate=86400' } });
  if (!/^[A-Z0-9]{3,8}$/.test(cs) || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return json({ error: 'bad request' }, 400); // trust boundary
  try {
    const r = await fetch('https://api.adsb.lol/api/0/routeset', {
      method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'udaan (github.com/rimarusama/tiny-del)' },
      body: JSON.stringify({ planes: [{ callsign: cs, lat, lng: lon }] }), signal: AbortSignal.timeout(5000),
    });
    if (q.has('debug')) return json({ status: r.status, body: (await r.text()).slice(0, 1500) }, 200);
    if (!r.ok) return json({ route: null }, 200);
    const [x] = await r.json();
    if (!x || !x.airports || x.plausible === false) return json({ route: null }, 200);
    return json({ route: x._airport_codes_iata || null, airports: x.airports.map(a => ({ iata: a.iata, name: a.name, city: a.location })) }, 200);
  } catch { return json({ route: null }, 200); }
}
