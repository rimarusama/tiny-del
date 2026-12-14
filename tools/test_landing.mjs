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
