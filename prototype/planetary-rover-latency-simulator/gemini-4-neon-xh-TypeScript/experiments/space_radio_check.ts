// owns: headless checks for planet-to-planet radio propagation and space weather
// edit for: orbital RTT bounds, 100x pacing scale and blackout share

import {
	getSpaceRadioConditions,
	getSpaceRadioPlotWindow,
	getSpaceWeatherFactor,
	roundTripAt,
	sampleSpaceRadioSeries,
	SPACE_EVOLUTION_TIME_SCALE,
	SPACE_SYNODIC_PERIOD_SIM_SEC,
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
const baseOppositionTime = 7.15;
const scaledOppositionTime = baseOppositionTime * SPACE_EVOLUTION_TIME_SCALE;
check('conjunction_rtt_10s', near(roundTripAt(0), 10));
check('opposition_rtt_20s', near(roundTripAt(scaledOppositionTime), 20, 0.02));
check('orbit_evolves_100x_slower', roundTripAt(7) < 10.1);

let minimumRtt = Infinity;
let maximumRtt = 0;
let minimumWeather = Infinity;
let maximumWeather = 0;
let maximumAvailableWeather = 0;
let highWeatherSamples = 0;
let connectedFiveX = false;
let blackouts = 0;
const samples = 100000;
const horizonSec = 500 * 900 * SPACE_EVOLUTION_TIME_SCALE;
for (let i = 0; i < samples; i++) {
	const conditions = getSpaceRadioConditions((i * horizonSec) / samples);
	minimumRtt = Math.min(minimumRtt, conditions.planetRttSec);
	maximumRtt = Math.max(maximumRtt, conditions.planetRttSec);
	minimumWeather = Math.min(minimumWeather, conditions.weatherFactor);
	maximumWeather = Math.max(maximumWeather, conditions.weatherFactor);
	if (!conditions.available) {
		blackouts++;
	} else {
		maximumAvailableWeather = Math.max(maximumAvailableWeather, conditions.weatherFactor);
		if (conditions.weatherFactor === 5) connectedFiveX = true;
		if (conditions.weatherFactor >= 4.5) highWeatherSamples++;
	}
}
const blackoutShare = blackouts / samples;
const highWeatherShare = highWeatherSamples / samples;
const sampled = sampleSpaceRadioSeries(
	420 * SPACE_EVOLUTION_TIME_SCALE,
	500 * SPACE_EVOLUTION_TIME_SCALE,
	80
);
const sampledGap = sampled.some((point) => !point.available && point.weatheredRttSec === Infinity);
const sampledPlanetFinite = sampled.every((point) => Number.isFinite(point.planetRttSec));
const current = getSpaceRadioConditions(318.75);
const plotNow = 10000;
const plotWindow = getSpaceRadioPlotWindow(plotNow);
const scaledBlackout = getSpaceRadioConditions(438 * SPACE_EVOLUTION_TIME_SCALE);
const unscaledTimeStillClear = getSpaceRadioConditions(438).available;

check(
	'synodic_period_repeats_geometry',
	near(roundTripAt(SPACE_SYNODIC_PERIOD_SIM_SEC), roundTripAt(0), 1e-6)
);
check('space_plot_two_periods_before', near((plotNow - plotWindow.startSec) / SPACE_SYNODIC_PERIOD_SIM_SEC, 2));
check('space_plot_one_period_after', near((plotWindow.endSec - plotNow) / SPACE_SYNODIC_PERIOD_SIM_SEC, 1));
check('orbital_rtt_bounds', minimumRtt >= 10 && maximumRtt <= 20.001, `${minimumRtt}..${maximumRtt}`);
check('space_weather_factor_bounds', minimumWeather >= 1 && maximumWeather <= 5.001, `${minimumWeather}..${maximumWeather}`);
check(
	'space_weather_5x_reachable_while_connected',
	connectedFiveX && maximumAvailableWeather === 5
);
check('space_weather_5x_tail_is_rare', highWeatherShare > 0 && highWeatherShare < 0.05, `${highWeatherShare}`);
check('space_weather_blackouts_rare', blackoutShare >= 0.01 && blackoutShare <= 0.03, `${blackoutShare}`);
check('space_weather_changes_100x_slower', !scaledBlackout.available && unscaledTimeStillClear);
check(
	'blackout_sets_infinite_delay',
	!scaledBlackout.available && scaledBlackout.totalRttSec === Infinity && scaledBlackout.weatherFactor === 5
);
check('space_conditions_repeatable', near(getSpaceWeatherFactor(1234), getSpaceWeatherFactor(1234)));
check('weathered_rtt_multiplies_baseline', near(current.totalRttSec, current.planetRttSec * current.weatherFactor));
check('series_marks_blackout_gaps', sampledGap);
check('series_keeps_baseline_during_blackout', sampledPlanetFinite);

console.log(
	`space_time_scale=${SPACE_EVOLUTION_TIME_SCALE}x space_period=${SPACE_SYNODIC_PERIOD_SIM_SEC.toFixed(1)}s ` +
		`space_min_rtt=${minimumRtt.toFixed(2)}s ` +
		`space_max_rtt=${maximumRtt.toFixed(2)}s space_weather_min=${minimumWeather.toFixed(2)}x ` +
		`space_weather_max=${maximumWeather.toFixed(2)}x space_weather_45plus_share=${highWeatherShare.toFixed(3)} ` +
		`space_blackout_share=${blackoutShare.toFixed(3)} ` +
		`pass=${failures === 0}`
);
if (failures > 0) process.exit(1);
