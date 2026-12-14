import { SolCalendarEntry } from './types';

/** Duration of one planetary Sol in simulation seconds (900s = 15 min sim time) */
export const SOL_DURATION_SEC = 900;

/** Mission starts at Sol 1, 08:30 local planetary time so sunlight is rising */
export const INITIAL_SIM_TIME = SOL_DURATION_SEC * (8.5 / 24);

/**
 * Direct-radio weather multiplier from dust opacity τ: 1× clear (rare) .. 50× max (rare).
 * Anchored to the dust cycle's percentiles: floor 0.04→1×, median 0.14→~4.5× (average),
 * 0.24→20× (bad), 0.30+→50× (max, top few % of Sols) — the draft's weather scale.
 */
export function weatherFactorFromDust(dustOpacity: number): number {
  const tau = Math.max(0.04, Math.min(0.3, dustOpacity));
  return Math.exp(((tau - 0.04) / 0.26) * Math.log(50));
}

/** Weather multiplier at a simulation time (dust is constant within a Sol) */
export function getWeatherFactor(simTime: number): number {
  const sol = Math.floor(Math.max(0, simTime) / SOL_DURATION_SEC) + 1;
  return weatherFactorFromDust(getDustOpacityForSol(sol));
}

export interface SolTimeInfo {
  sol: number; // 1-indexed
  hourOfSol: number; // 0..24
  fractionOfSol: number; // 0..1
  formattedClock: string; // e.g. "08:42"
  sunElevationRad: number; // -PI/2 .. PI/2
  sunAzimuthRad: number; // 0..2PI (east = 0, south = PI/2, west = PI)
  ambientInsolation: number; // 0..1 on flat ground
  dustOpacity: number; // 0..0.45
  isDaylight: boolean;
}

/** Seasonal/daily dust opacity per Sol (deterministic subtle planetary weather) */
export function getDustOpacityForSol(sol: number): number {
  // Gentle multi-sol dust cycle (peaks around Sol 5 and Sol 10)
  const wave = 0.14 + 0.12 * Math.sin((sol - 2.2) * 0.95) + 0.06 * Math.cos(sol * 1.7);
  return Math.max(0.04, Math.min(0.42, wave));
}

const PANEL_DUST_DEPOSITION_RATE = 0.00022;
const PANEL_DUST_WIND_CLEAR_RATE = 0.00012;

/** Afternoon gusts scouring rover panels, peaking at 14:24 local time. */
export function getPanelWindStrength(simTime: number): number {
  const time = Math.max(0, simTime);
  const solFraction = (time % SOL_DURATION_SEC) / SOL_DURATION_SEC;
  const gust = Math.max(0, Math.sin((solFraction - 0.35) * Math.PI * 2));
  return gust * gust;
}

/** Advances fractional panel coverage: airborne dust deposits, deterministic gusts clear it. */
export function advancePanelDust(panelDust: number, simTime: number, dt: number): number {
  const time = Math.max(0, simTime);
  const sol = Math.floor(time / SOL_DURATION_SEC) + 1;
  const deposition = getDustOpacityForSol(sol) * PANEL_DUST_DEPOSITION_RATE;
  const clearing = getPanelWindStrength(time) * PANEL_DUST_WIND_CLEAR_RATE;
  const nextDust = panelDust + (deposition - clearing) * Math.max(0, dt);
  return Math.max(0, Math.min(1, nextDust));
}

/** Daylight fraction slightly shifts across Sols (axial tilt progression) */
export function getDaylightShiftForSol(sol: number): number {
  return 0.045 * Math.sin((sol - 1) * 0.35);
}

/** Returns planetary solar state at a given simulation time */
export function getSolTimeInfo(simTime: number): SolTimeInfo {
  const safeT = Math.max(0, simTime);
  const solIndex = Math.floor(safeT / SOL_DURATION_SEC);
  const sol = solIndex + 1;
  const fractionOfSol = (safeT % SOL_DURATION_SEC) / SOL_DURATION_SEC;
  const hourOfSol = fractionOfSol * 24;

  const hh = Math.floor(hourOfSol);
  const mm = Math.floor((hourOfSol - hh) * 60);
  const formattedClock = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

  // Sun elevation peaks at 12:00 (fraction = 0.5)
  const seasonalBias = getDaylightShiftForSol(sol);
  const sinElev = -Math.cos(fractionOfSol * Math.PI * 2) * 0.88 + seasonalBias;
  const sunElevationRad = Math.asin(Math.max(-1, Math.min(1, sinElev)));

  // Azimuth travels East (0) -> South (PI/2) -> West (PI) during daytime
  const sunAzimuthRad = ((fractionOfSol - 0.25) * Math.PI * 2 + Math.PI * 2) % (Math.PI * 2);

  const dustOpacity = getDustOpacityForSol(sol);
  let ambientInsolation = 0;
  if (sunElevationRad > 0) {
    const sinH = Math.sin(sunElevationRad);
    // Atmospheric airmass extinction + dust attenuation
    const airmass = 1 / (sinH + 0.14);
    const atmTrans = Math.exp(-0.18 * (1 + dustOpacity * 2.4) * (airmass - 1));
    ambientInsolation = Math.max(0, Math.min(1, Math.pow(sinH, 0.85) * atmTrans * (1 - dustOpacity * 0.55)));
  }

  return {
    sol,
    hourOfSol,
    fractionOfSol,
    formattedClock,
    sunElevationRad,
    sunAzimuthRad,
    ambientInsolation,
    dustOpacity,
    isDaylight: sunElevationRad > 0.01,
  };
}

/**
 * Computes effective solar insolation [0..1] on a rover resting on a tilted terrain surface
 * with heightmap gradient (dhdx, dhdy).
 */
export function computeLocalSolarInsolation(
  simTime: number,
  dhdx: number,
  dhdy: number
): number {
  const solInfo = getSolTimeInfo(simTime);
  if (solInfo.ambientInsolation <= 0.0001) return 0;

  // Terrain surface normal (scale gradient into realistic physical slope)
  const slopeScale = 34;
  const nx = -dhdx * slopeScale;
  const ny = -dhdy * slopeScale;
  const nz = 1.0;
  const nLen = Math.hypot(nx, ny, nz);
  const ux = nx / nLen;
  const uy = ny / nLen;
  const uz = nz / nLen;

  // Sun unit vector
  const cosE = Math.cos(solInfo.sunElevationRad);
  const sx = cosE * Math.cos(solInfo.sunAzimuthRad);
  const sy = cosE * Math.sin(solInfo.sunAzimuthRad);
  const sz = Math.sin(solInfo.sunElevationRad);

  const dot = ux * sx + uy * sy + uz * sz;
  // Blend direct incidence (75%) + diffuse sky scatter (25%)
  const direct = Math.max(0, dot) / Math.max(0.12, sz);
  const aspectFactor = Math.max(0.2, Math.min(1.25, 0.25 + 0.75 * direct));

  return Math.max(0, Math.min(1, solInfo.ambientInsolation * aspectFactor));
}

/**
 * Builds a 24-hour insolation curve for a specific Sol (for Light Chart rendering).
 * `baseRttSec` is the weather-free RTT at the current link geometry; each hour scales it by that Sol's weather.
 */
export function sampleSolLightCurve(
  sol: number,
  samples = 96,
  baseRttSec = 10
): Array<{ hour: number; insolation: number; rtt: number }> {
  const baseTime = (sol - 1) * SOL_DURATION_SEC;
  const weather = weatherFactorFromDust(getDustOpacityForSol(sol));
  const out: Array<{ hour: number; insolation: number; rtt: number }> = [];
  for (let i = 0; i <= samples; i++) {
    const frac = i / samples;
    const t = baseTime + frac * SOL_DURATION_SEC;
    const info = getSolTimeInfo(t);
    out.push({
      hour: frac * 24,
      insolation: info.ambientInsolation,
      rtt: baseRttSec * weather,
    });
  }
  return out;
}

/** Generates multi-Sol Light Chart Calendar entries (link RTT at the current geometry × per-Sol weather) */
export function buildSolCalendar(startSol: number, count = 10, baseRttSec = 10): SolCalendarEntry[] {
  const entries: SolCalendarEntry[] = [];
  for (let s = startSol; s < startSol + count; s++) {
    const curve = sampleSolLightCurve(s, 48, baseRttSec);
    let dayPoints = 0;
    let peak = 0;

    for (const pt of curve) {
      if (pt.insolation > 0.02) dayPoints++;
      if (pt.insolation > peak) peak = pt.insolation;
    }

    const dust = getDustOpacityForSol(s);
    const condition: SolCalendarEntry['condition'] =
      dust > 0.28 ? 'DUST_VEIL' : dust > 0.17 ? 'LIGHT_HAZE' : 'CLEAR';

    entries.push({
      sol: s,
      daylightFraction: dayPoints / curve.length,
      peakSolarPct: Math.round(peak * 100),
      dustOpacity: dust,
      linkRttSec: baseRttSec * weatherFactorFromDust(dust),
      condition,
    });
  }
  return entries;
}
