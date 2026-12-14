// owns: headless checks for planet-to-planet radio propagation and space weather
// edit for: orbital RTT bounds, weather calibration and blackout share

import {
	getSpaceRadioConditions,
	getSpaceWeatherFactor,
	roundTripAt,
	sampleSpaceRadioSeries,
} from '../src/sim/radio';

let failures = 0;
function check(name: string, condition: boolean, detail = ''): void {
	if (condition) {
		console.log(`ok ${name}`);
	} else {
		failures++;
		console.log(`FAIL ${name} ${detail}`);
	}
}

const near = (a: number, b: number, eps = 0.01): boolean => Math.abs(a - b) <= eps;
check('conjunction_rtt_10s', near(roundTripAt(0), 10));
check('opposition_rtt_20s', near(roundTripAt(7), 20, 0.02));

let minimumRtt = Infinity;
let maximumRtt = 0;
let minimumWeather = Infinity;
let maximumWeather = 0;
let blackouts = 0;
const samples = 100000;
const horizonSec = 500 * 900;
for (let i = 0; i < samples; i++) {
	const conditions = getSpaceRadioConditions((i * horizonSec) / samples);
	minimumRtt = Math.min(minimumRtt, conditions.planetRttSec);
	maximumRtt = Math.max(maximumRtt, conditions.planetRttSec);
	minimumWeather = Math.min(minimumWeather, conditions.weatherFactor);
	maximumWeather = Math.max(maximumWeather, conditions.weatherFactor);
	if (!conditions.available) blackouts++;
}
const blackoutShare = blackouts / samples;
const sampled = sampleSpaceRadioSeries(420, 500, 80);
const sampledGap = sampled.some((point) => !point.available && point.weatheredRttSec === Infinity);
const sampledPlanetFinite = sampled.every((point) => Number.isFinite(point.planetRttSec));
const current = getSpaceRadioConditions(318.75);

check('orbital_rtt_bounds', minimumRtt >= 10 && maximumRtt <= 20.001, `${minimumRtt}..${maximumRtt}`);
check('space_weather_factor_bounds', minimumWeather >= 1 && maximumWeather <= 5.001, `${minimumWeather}..${maximumWeather}`);
check('space_weather_blackouts_rare', blackoutShare >= 0.01 && blackoutShare <= 0.03, `${blackoutShare}`);
check('blackout_sets_infinite_delay', !getSpaceRadioConditions(438).available && getSpaceRadioConditions(438).totalRttSec === Infinity);
check('space_conditions_repeatable', near(getSpaceWeatherFactor(1234), getSpaceWeatherFactor(1234)));
check('weathered_rtt_multiplies_baseline', near(current.totalRttSec, current.planetRttSec * current.weatherFactor));
check('series_marks_blackout_gaps', sampledGap);
check('series_keeps_baseline_during_blackout', sampledPlanetFinite);

console.log(
	`space_min_rtt=${minimumRtt.toFixed(2)}s space_max_rtt=${maximumRtt.toFixed(2)}s ` +
		`space_weather_min=${minimumWeather.toFixed(2)}x space_weather_max=${maximumWeather.toFixed(2)}x ` +
		`space_blackout_share=${blackoutShare.toFixed(3)} pass=${failures === 0}`
);
if (failures > 0) process.exit(1);
