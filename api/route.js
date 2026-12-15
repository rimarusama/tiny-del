// Where a flight is going: origin and destination by callsign, from adsbdb.com (free, keyless).
// Called once when someone opens a plane, cached for an hour.
export const config = { runtime: 'edge' };

export default async function handler(req) {
  const q = new URL(req.url).searchParams, cs = (q.get('cs') || '').trim().toUpperCase();
  const json = (body, s = 200) => new Response(JSON.stringify(body), { status: s, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 's-maxage=3600, stale-while-revalidate=86400' } });
  if (!/^[A-Z0-9]{3,8}$/.test(cs)) return json({ error: 'bad request' }, 400); // trust boundary
  try {
    const r = await fetch(`https://api.adsbdb.com/v0/callsign/${cs}`, { headers: { 'user-agent': 'udaan (github.com/rimarusama/tiny-del)' }, signal: AbortSignal.timeout(5000) });
    if (q.has('debug')) return json({ status: r.status, body: (await r.text()).slice(0, 1500) });
    const fr = r.ok ? (await r.json())?.response?.flightroute : null;
    if (!fr?.origin || !fr?.destination) return json({ route: null });
    const ap = a => ({ iata: a.iata_code, name: a.name, city: a.municipality });
    return json({ route: `${fr.origin.iata_code}-${fr.destination.iata_code}`, airports: [ap(fr.origin), ap(fr.destination)] });
  } catch { return json({ route: null }); }
}
