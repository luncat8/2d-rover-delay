// owns: headless anchor checks for the direct-radio delay model (plan 0.3)
// edit for: weather / obstacle / distance anchor expectations

import { getWeatherFactor, weatherFactorFromDust } from '../src/sim/solar';
import {
  getDirectOwltSec,
  getMessengerDroneOneWaySec,
  getObstacleFactor,
} from '../src/sim/radio';

const approx = (a: number, b: number, eps = 0.05): boolean => Math.abs(a - b) <= eps;

// weather anchors from the draft, aligned to the dust cycle percentiles:
// clear 1x (bottom), average 4x (median), bad ~20x (upper), max 50x (rare peak)
const wxClear = weatherFactorFromDust(0.04);
const wxAvg = weatherFactorFromDust(0.14);
const wxBad = weatherFactorFromDust(0.24);
const wxMax = weatherFactorFromDust(0.3);

// obstacle anchors: clear LOS = 1x, grazing small hill (~13dB) ~2.2x (draft example ~2.1)
const obsClear = getObstacleFactor(0);
const obsHill = getObstacleFactor(13.4);

// distance anchors: full map span = 2s one-way in clear conditions
const diag = 512 * Math.SQRT2;
const owltFullClear = getDirectOwltSec(diag, 1, 0);
const owltHalfAvg = getDirectOwltSec(diag / 2, wxAvg, 0);
const droneFull = getMessengerDroneOneWaySec(diag);
const droneHalf = getMessengerDroneOneWaySec(diag / 2);

// weather stays in [1, 50] across 500 Sols; clear stays the exception, max stays rare
let wxMin = Infinity;
let wxMaxSeen = 0;
let clearSamples = 0;
let maxSamples = 0;
const samples = 20000;
const horizonSec = 500 * 900;
for (let i = 0; i < samples; i++) {
	const w = getWeatherFactor((i * horizonSec) / samples);
	wxMin = Math.min(wxMin, w);
	wxMaxSeen = Math.max(wxMaxSeen, w);
	if (w < 1.5) clearSamples++;
	if (w >= 49) maxSamples++;
}
const clearShare = clearSamples / samples;
const maxShare = maxSamples / samples;

const pass =
	approx(wxClear, 1, 0.01) &&
	approx(wxAvg, 4.5, 0.5) &&
	approx(wxBad, 20, 1.5) &&
	approx(wxMax, 50, 0.5) &&
	approx(obsClear, 1, 0.01) &&
	obsHill > 2 &&
	obsHill < 2.4 &&
	approx(owltFullClear, 2, 0.01) &&
	approx(owltHalfAvg, 4.5, 0.3) &&
	approx(droneFull, 50, 0.01) &&
	approx(droneHalf, 25, 0.01) &&
	wxMin >= 1 &&
	wxMaxSeen <= 50 &&
	wxMaxSeen >= 49 &&
	clearShare < 0.3 &&
	maxShare < 0.08;

console.log(
	`wx_clear=${wxClear.toFixed(2)} wx_avg=${wxAvg.toFixed(2)} wx_bad=${wxBad.toFixed(2)} ` +
		`wx_max=${wxMax.toFixed(2)} wx_year_min=${wxMin.toFixed(2)} wx_year_max=${wxMaxSeen.toFixed(2)} ` +
		`wx_clear_share=${clearShare.toFixed(3)} wx_max_share=${maxShare.toFixed(3)} ` +
		`obs_0db=${obsClear.toFixed(2)} obs_13db=${obsHill.toFixed(2)} ` +
		`owlt_full_clear=${owltFullClear.toFixed(2)}s owlt_half_avg=${owltHalfAvg.toFixed(2)}s ` +
		`drone_full=${droneFull.toFixed(2)}s drone_half=${droneHalf.toFixed(2)}s pass=${pass}`
);
if (!pass) process.exit(1);
