// owns: link delay composition — direct radio formula now; space/drone channels land here next
// edit for: delay constants, obstacle curve, channel math

import { MAP_SIZE } from './types';
import { getWeatherFactor } from './solar';

/** One-way seconds for a message crossing the whole map in clear conditions (draft: 0..2s across map) */
export const FULL_MAP_ONE_WAY_SEC = 2;
/** Relief loss (dB) that doubles the obstacle term — a grazing small hill (~13dB) ≈ 2.2x (draft example) */
export const DB_PER_OBSTACLE_DOUBLING = 12;

const MAP_DIAG_PX = MAP_SIZE * Math.SQRT2;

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

/** Weather drift of the RTT trend at frozen geometry (s/s) */
export function getLinkRttTrendSec(simTime: number, geoRttSec: number): number {
	const dt = 2;
	return ((getWeatherFactor(simTime + dt) - getWeatherFactor(simTime - dt)) / (2 * dt)) * geoRttSec;
}
