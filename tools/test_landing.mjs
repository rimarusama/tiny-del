// node tools/test_landing.mjs : checks the landing model in app.js on a straight-in approach
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const block = src.slice(src.indexOf('/* ---------- landing model'), src.indexOf('\nfunction airlineName'));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const ENDS = [{ name: '27', x: 0, z: 0, ux: -1, uz: 0, hdg: Math.atan2(-1, 0), far: 2800 }]; // lands westward from x=0
const { approach, landing } = new Function('clamp', 'angDiff', 'ENDS', block + '; return { approach, landing };')(clamp, angDiff, ENDS);

const trk = 270 * Math.PI / 180;
const fix = { x: 5000, z: 120, agl: 300, gs: 70, trk, vr: -3.5, ground: false };
fix.app = approach(fix, false);
assert.ok(fix.app, 'captures a plane on final');
assert.equal(fix.app.r.name, '27');
assert.ok(!approach({ ...fix, trk: 0 }, false), 'ignores a crossing plane');
assert.ok(!approach({ ...fix, vr: 5 }, false), 'ignores a climbing plane');
assert.ok(!approach({ ...fix, ground: true, agl: 0, x: -800, z: 5, gs: 40 }, false), 'ignores a takeoff roll');
assert.ok(approach({ ...fix, ground: true, agl: 0, x: -800, z: 5, gs: 40 }, true), 'catches a late-reported landing roll');

const at0 = landing(fix, 0);
assert.ok(Math.abs(at0[0] - 5000) < 1 && Math.abs(at0[1] - 120) < 1 && at0[2] === 300 && at0[3] === 0, 'starts at the fix');
const tTouch = at0[4];
assert.ok(Math.abs(tTouch - 5350 / 70) < 0.01, 'touchdown time from distance and speed');
const mid = landing(fix, tTouch / 2);
assert.ok(mid[2] > 100 && mid[2] < 200 && mid[3] === 0, 'descends on the way in');
const roll = landing(fix, tTouch + 5);
assert.equal(roll[3], 1); assert.equal(roll[2], 0); assert.ok(Math.abs(roll[1]) < 1e-9, 'on the centreline after touchdown');
const end = landing(fix, tTouch + 200);
assert.equal(end[3], 2); assert.ok(end[0] >= -2800 + 150 - 1e-6, 'stops before the far end');
console.log('landing model ok');

// other airports take their runways from OSM: on Delhi's map that must find the same four runways, ends the right way round
{
  const fn = src.slice(src.indexOf('function osmRunways'), src.indexOf('// other airports: one camera view'));
  const D = JSON.parse(readFileSync(new URL('../data/del.json', import.meta.url), 'utf8'));
  const pairs = f => { const o = []; for (let i = 0; i < f.length; i += 2) o.push([f[i], -f[i + 1]]); return o; };
  const LAT = 28.5545, LON = 77.094, KX = Math.cos(LAT * Math.PI / 180) * 111320, KY = 110574, D2R = Math.PI / 180;
  const rws = new Function('pairs', 'angDiff', 'LAT', 'LON', 'KX', 'KY', 'D2R', fn + '; return osmRunways;')(pairs, angDiff, LAT, LON, KX, KY, D2R)(D);
  const names = rws.map(r => [r[0], r[1]].sort().join('/')).sort();
  assert.deepEqual(names, ['09/27', '10/28', '11L/29R', '11R/29L'], 'runway ends: ' + names);
  const r = rws.find(r => r[0] === '09' || r[1] === '09'), at09 = r[0] === '09' ? r.slice(2, 4) : r.slice(4, 6);
  assert.ok(Math.abs(at09[0] - 28.5705) < 0.003 && Math.abs(at09[1] - 77.088) < 0.003, 'runway 09 begins at the west end: ' + at09);
  console.log('osm runways ok');
}

// smoothing: after a correction the plane must never slide backwards or jump
{
  const a = src.indexOf('    if (f !== p.lastFix'), b = src.indexOf('p.agl = Math.max(0, pa + o[2]);') + 31;
  const step = new Function('p', 'f', 'px', 'pz', 'pa', 'dt', src.slice(a, b));
  const p = { x: 0, z: 0, agl: 100 }, gs = 70; let f = { gs }, t = 0, prev = 0, maxJump = 0;
  for (let i = 0; i < 600; i++, t += 1 / 60) {
    if (i === 120) f = { gs }; // a new fix says it was really 150 m further back
    const x = gs * t - (i >= 120 ? 150 : 0);
    step(p, f, x, 0, 100, 1 / 60);
    assert.ok(p.x >= prev - 1e-9, 'went backwards at frame ' + i); maxJump = Math.max(maxJump, p.x - prev); prev = p.x;
  }
  assert.ok(maxJump < gs / 60 * 1.01 + 1e-6, 'jumped ' + maxJump);
  assert.ok(Math.abs(p.x - (gs * t - 150)) < 1, 'caught up with the new fix');
  console.log('smoothing ok');
}
