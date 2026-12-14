// owns: direct, messenger-drone and planet-to-planet radio timing models
// edit for: delay formulas, weather bands and channel propagation

import { MAP_SIZE } from './types';
import { getWeatherFactor } from './solar';

/** One-way seconds for a message crossing the whole map in clear conditions (draft: 0..2s across map) */
export const FULL_MAP_ONE_WAY_SEC = 2;
/** Relief loss (dB) that doubles the obstacle term — a grazing small hill (~13dB) ≈ 2.2x (draft example) */
export const DB_PER_OBSTACLE_DOUBLING = 12;
/** Messenger-drone one-way flight across the map diagonal (plan 0.6) */
export const MESSENGER_DRONE_FULL_MAP_ONE_WAY_SEC = 50;

const MAP_DIAG_PX = MAP_SIZE * Math.SQRT2;
export const SPACE_EVOLUTION_TIME_SCALE = 100;
const SPACE_WEATHER_MAX_INDEX = 0.92;
const SPACE_WEATHER_BLACKOUT_INDEX = 0.93;
const SPACE_INNER_RADIUS_AU = 1;
const SPACE_OUTER_RADIUS_AU = 3;
const SPACE_OUTER_PERIOD_SEC = 60;
const SPACE_INNER_PERIOD_SEC =
	SPACE_OUTER_PERIOD_SEC * Math.pow(SPACE_INNER_RADIUS_AU / SPACE_OUTER_RADIUS_AU, 1.5);
export const SPACE_SYNODIC_PERIOD_SIM_SEC =
	SPACE_EVOLUTION_TIME_SCALE / (1 / SPACE_INNER_PERIOD_SEC - 1 / SPACE_OUTER_PERIOD_SEC);
const SPACE_SIGNAL_SPEED_AU_PER_SEC = 0.4;

/** Drone flight time scales linearly with the launch-time distance from the base. */
export function getMessengerDroneOneWaySec(distPx: number): number {
	return MESSENGER_DRONE_FULL_MAP_ONE_WAY_SEC * (distPx / MAP_DIAG_PX);
}

/** Delay multiplier from terrain relief: 1x clear LOS, steep growth as the ray buries behind ridges */
export function getObstacleFactor(reliefLossDb: number): number {
	return Math.pow(2, reliefLossDb / DB_PER_OBSTACLE_DOUBLING);
}

/** Direct-radio one-way delay: distance x weather x obstacle. Geometry frozen at send time. */
export function getDirectOwltSec(distPx: number, weatherFactor: number, reliefLossDb: number): number {
	return (
		FULL_MAP_ONE_WAY_SEC *
		(distPx / MAP_DIAG_PX) *
		weatherFactor *
		getObstacleFactor(reliefLossDb)
	);
}

/** Planet-to-planet round trip; orbital separation evolves 100x slower than mission time. */
export function roundTripAt(simTime: number): number {
	const spaceTime = simTime / SPACE_EVOLUTION_TIME_SCALE;
	const innerAngle = (2 * Math.PI * spaceTime) / SPACE_INNER_PERIOD_SEC;
	const outerAngle = (2 * Math.PI * spaceTime) / SPACE_OUTER_PERIOD_SEC;
	const separationAu = Math.sqrt(
		SPACE_INNER_RADIUS_AU ** 2 + SPACE_OUTER_RADIUS_AU ** 2 -
			2 * SPACE_INNER_RADIUS_AU * SPACE_OUTER_RADIUS_AU * Math.cos(innerAngle - outerAngle)
	);
	return (2 * separationAu) / SPACE_SIGNAL_SPEED_AU_PER_SEC;
}

function spaceWeatherIndexAt(simTime: number): number {
	const spaceTime = simTime / SPACE_EVOLUTION_TIME_SCALE;
	const index =
		0.5 +
		0.5 *
			(0.62 * Math.sin(spaceTime / 257 + 0.3) +
				0.25 * Math.sin(spaceTime / 83 + 2.1) +
				0.13 * Math.sin(spaceTime / 29 + 4.4));
	return Math.max(0, Math.min(1, index));
}

function spaceWeatherFactorFromIndex(index: number): number {
	return 1 + 4 * Math.pow(Math.min(1, index / SPACE_WEATHER_MAX_INDEX), 8);
}

/** Mostly clear space weather, growing to 5x immediately before the rare blackout band. */
export function getSpaceWeatherFactor(simTime: number): number {
	return spaceWeatherFactorFromIndex(spaceWeatherIndexAt(simTime));
}

export function isSpaceLinkAvailable(simTime: number): boolean {
	return spaceWeatherIndexAt(simTime) < SPACE_WEATHER_BLACKOUT_INDEX;
}

export interface SpaceRadioConditions {
	planetRttSec: number;
	weatherFactor: number;
	totalRttSec: number;
	available: boolean;
}

export function getSpaceRadioConditions(simTime: number): SpaceRadioConditions {
	const planetRttSec = roundTripAt(simTime);
	const weatherIndex = spaceWeatherIndexAt(simTime);
	const weatherFactor = spaceWeatherFactorFromIndex(weatherIndex);
	const available = weatherIndex < SPACE_WEATHER_BLACKOUT_INDEX;
	return {
		planetRttSec,
		weatherFactor,
		totalRttSec: available ? planetRttSec * weatherFactor : Infinity,
		available,
	};
}

export function getSpaceRadioOneWaySec(simTime: number): number {
	return getSpaceRadioConditions(simTime).totalRttSec / 2;
}

/** Two orbital periods of history and one of forecast keep the RTT chart focused around now. */
export function getSpaceRadioPlotWindow(simTime: number): { startSec: number; endSec: number } {
	return {
		startSec: simTime - 2 * SPACE_SYNODIC_PERIOD_SIM_SEC,
		endSec: simTime + SPACE_SYNODIC_PERIOD_SIM_SEC,
	};
}

/** Samples both planet-only and weathered round-trip series for the shared latency plot. */
export function sampleSpaceRadioSeries(
	tStart: number,
	tEnd: number,
	samples = 120
): Array<{ timeSec: number; planetRttSec: number; weatheredRttSec: number; available: boolean }> {
	const series: Array<{
		timeSec: number;
		planetRttSec: number;
		weatheredRttSec: number;
		available: boolean;
	}> = [];
	for (let i = 0; i <= samples; i++) {
		const timeSec = tStart + ((tEnd - tStart) * i) / samples;
		const conditions = getSpaceRadioConditions(timeSec);
		series.push({
			timeSec,
				planetRttSec: conditions.planetRttSec,
				weatheredRttSec: conditions.totalRttSec,
				available: conditions.available,
		});
	}
	return series;
}

/** Weather drift of the RTT trend at frozen geometry (s/s) */
export function getLinkRttTrendSec(simTime: number, geoRttSec: number): number {
	const dt = 2;
	return ((getWeatherFactor(simTime + dt) - getWeatherFactor(simTime - dt)) / (2 * dt)) * geoRttSec;
}
