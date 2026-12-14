// node tools/test_metro.mjs : checks the timetable maths in metro/app.js against data/metro.json
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const src = readFileSync(new URL('../metro/app.js', import.meta.url), 'utf8');
const block = src.slice(src.indexOf('/* ---------- timetable'), src.indexOf('/* ---------- trains'));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const D = JSON.parse(readFileSync(new URL('../data/metro.json', import.meta.url), 'utf8'));
const pairs = f => { const o = []; for (let i = 0; i < f.length; i += 2) o.push([f[i], -f[i + 1]]); return o; };
const routes = D.routes.map(r => ({ ...r, pts: pairs(r.p), dur: r.st[r.st.length - 1][2] }));
const { pose, tripState, activeTrips } = new Function('clamp', 'routes', block + '; return { pose, tripState, activeTrips };')(clamp, routes);

const r = routes.find(x => x.line === 'Yellow' && x.st.length > 30);
const a = r.st[3], b = r.st[4];
assert.deepEqual([tripState(r, a[1] + 1).at, tripState(r, a[1] + 1).d], [3, a[3]], 'waits at a station between arrival and departure');
const mid = tripState(r, (a[2] + b[1]) / 2);
assert.ok(mid.at === -1 && mid.next === 4 && Math.abs(mid.d - (a[3] + b[3]) / 2) < 1, 'halfway in time is halfway in distance');
assert.ok(mid.v > 0 && tripState(r, a[2] + 0.5).v < mid.v / 10, 'pulls away slowly, fastest mid-way');
assert.equal(tripState(r, r.dur + 999).at, r.st.length - 1, 'stays at the last stop after arriving');
const p = pose(r, b[3], {}), stn = D.stations[b[0]];
assert.ok(Math.hypot(p.x - stn[0], p.z + stn[1]) < 250, 'the path passes through its stations');

const rush = activeTrips(9 * 3600), night = activeTrips(2 * 3600);
assert.ok(rush.length > 200, `about 300 trains in the morning rush, got ${rush.length}`);
assert.equal(night.length, 0, 'no trains at 2 am');
assert.ok(activeTrips(23.9 * 3600).length > 0 && activeTrips(0.3 * 3600).length > 0, 'late trains run past midnight');
console.log('metro timetable ok:', rush.length, 'trains at 9 am');
