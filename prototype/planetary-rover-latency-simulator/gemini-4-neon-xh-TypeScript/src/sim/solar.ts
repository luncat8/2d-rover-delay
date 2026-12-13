import { SolCalendarEntry } from './types';

/** Duration of one planetary Sol in simulation seconds (900s = 15 min sim time) */
export const SOL_DURATION_SEC = 900;

/** Mission starts at Sol 1, 08:30 local planetary time so sunlight is rising */
export const INITIAL_SIM_TIME = SOL_DURATION_SEC * (8.5 / 24);

/**
 * Computes Round Trip Time (RTT) in seconds, smoothly drifting between 10s and 100s.
 * Changes slowly enough that |d(OWLT)/dt| << 1, ensuring realistic causal signal ordering.
 */
export function getRoundTripDelay(simTime: number): number {
  // Primary slow orbital sweep (period ~1800s = 2 Sols) + gentle libration
  const phase1 = (simTime / 1800) * Math.PI * 2 - 0.55;
  const phase2 = (simTime / 4300) * Math.PI * 2 + 0.8;
  // Blend to stay strictly inside [10, 100]
  const raw = 0.5 + 0.42 * Math.sin(phase1) + 0.08 * Math.cos(phase2);
  const clamped = Math.max(0, Math.min(1, raw));
  return 10 + clamped * 90;
}

/** One-way light time (half of RTT), between 5s and 50s */
export function getOneWayDelay(simTime: number): number {
  return getRoundTripDelay(simTime) * 0.5;
}

/** Rate of change of RTT (s/s) to show increasing/decreasing trend */
export function getRttTrend(simTime: number): number {
  const dt = 2;
  return (getRoundTripDelay(simTime + dt) - getRoundTripDelay(simTime - dt)) / (2 * dt);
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

/** Builds a 24-hour insolation curve for a specific Sol (for Light Chart rendering) */
export function sampleSolLightCurve(sol: number, samples = 96): Array<{ hour: number; insolation: number; rtt: number }> {
  const baseTime = (sol - 1) * SOL_DURATION_SEC;
  const out: Array<{ hour: number; insolation: number; rtt: number }> = [];
  for (let i = 0; i <= samples; i++) {
    const frac = i / samples;
    const t = baseTime + frac * SOL_DURATION_SEC;
    const info = getSolTimeInfo(t);
    out.push({
      hour: frac * 24,
      insolation: info.ambientInsolation,
      rtt: getRoundTripDelay(t),
    });
  }
  return out;
}

/** Generates multi-Sol Light Chart Calendar entries */
export function buildSolCalendar(startSol: number, count = 10): SolCalendarEntry[] {
  const entries: SolCalendarEntry[] = [];
  for (let s = startSol; s < startSol + count; s++) {
    const curve = sampleSolLightCurve(s, 48);
    let dayPoints = 0;
    let peak = 0;
    let sumRtt = 0;
    let minRtt = Infinity;
    let maxRtt = -Infinity;

    for (const pt of curve) {
      if (pt.insolation > 0.02) dayPoints++;
      if (pt.insolation > peak) peak = pt.insolation;
      sumRtt += pt.rtt;
      if (pt.rtt < minRtt) minRtt = pt.rtt;
      if (pt.rtt > maxRtt) maxRtt = pt.rtt;
    }

    const dust = getDustOpacityForSol(s);
    const condition: SolCalendarEntry['condition'] =
      dust > 0.28 ? 'DUST_VEIL' : dust > 0.17 ? 'LIGHT_HAZE' : 'CLEAR';

    entries.push({
      sol: s,
      daylightFraction: dayPoints / curve.length,
      peakSolarPct: Math.round(peak * 100),
      dustOpacity: dust,
      avgRttSec: sumRtt / curve.length,
      minRttSec: minRtt,
      maxRttSec: maxRtt,
      condition,
    });
  }
  return entries;
}
