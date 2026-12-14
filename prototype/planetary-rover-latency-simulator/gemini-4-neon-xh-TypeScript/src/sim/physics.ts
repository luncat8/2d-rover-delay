import { advancePanelDust, computeLocalSolarInsolation } from './solar';
import {
  PlanetaryMap,
  RF_BLACKOUT_THRESHOLD_DBM,
  RF_MAX_DBM,
  RF_WEAK_THRESHOLD_DBM,
} from './terrain';
import { MAP_SIZE, RoverState, Waypoint } from './types';

// Physical constants tuned for 512x512 planetary scale (1px/s flat max engine speed, 4px/s flat max safe)
export const ROVER_MASS_KG = 180;
export const BATTERY_CAPACITY_WH = 120;
export const FLAT_MAX_ENGINE_SPEED = 1.0; // px/s on flat ground
export const MAX_ACCEL_PX_S2 = 0.28; // realistic planetary rover inertia
export const MAX_BRAKE_PX_S2 = 0.36;
export const MAX_TURN_RATE_RAD_S = 0.65;
export const WAYPOINT_ARRIVAL_PX = 3.2;
export const FINAL_STOP_PX = 2.0;

export const SOLAR_PEAK_WATTS = 44.0;
export const AVIONICS_WATTS = 4.5;
export const AVIONICS_SLEEP_WATTS = 1.6;

function normalizeAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export function cloneWaypoints(wps: Waypoint[]): Waypoint[] {
  return wps.map((w) => ({ id: w.id, x: w.x, y: w.y }));
}

export function cloneRoverState(s: RoverState): RoverState {
  return {
    ...s,
    power: { ...s.power },
    route: cloneWaypoints(s.route),
  };
}

/** Points are append-only; must cover a full history-trail RETURN (~1200 pts) so every point can confirm */
const MAX_SOLVED_POINTS = 2048;
/** A commanded point this close to the solved one is the same goal, not a new destination */
export const SOLVED_MATCH_PX = 2.5;

function markSolved(state: RoverState, wp: Waypoint): void {
  state.solvedWaypoints = [...state.solvedWaypoints, { id: wp.id, x: wp.x, y: wp.y }];
  if (state.solvedWaypoints.length > MAX_SOLVED_POINTS) {
    state.solvedWaypoints = state.solvedWaypoints.slice(-MAX_SOLVED_POINTS);
  }
}

function wasSolved(state: RoverState, wp: Waypoint): boolean {
  for (const s of state.solvedWaypoints) {
    if (s.id === wp.id && Math.hypot(s.x - wp.x, s.y - wp.y) <= SOLVED_MATCH_PX) return true;
  }
  return false;
}

/**
 * Drops waypoints this rover already solved. Earth's plan keeps points until the downlink confirms them,
 * so without this every command re-sends the last few solved points and the rover reverses into them.
 * Matching is by id plus position: dragging a solved point elsewhere makes it a new destination.
 * The active segment (route[0]) is unsolved by definition, so it survives and the rover keeps rolling.
 */
export function dropSolvedWaypoints(state: RoverState, route: Waypoint[]): Waypoint[] {
  if (state.solvedWaypoints.length === 0) return cloneWaypoints(route);
  return route.filter((wp) => !wasSolved(state, wp)).map((wp) => ({ id: wp.id, x: wp.x, y: wp.y }));
}

export function createInitialRoverState(map: PlanetaryMap, initialTime: number): RoverState {
  const { x, y } = map.spawnPos;
  const elev = map.getElevation(x, y);
  const obs = map.getObstacle(x, y);
  const safeSpeed = map.getSafeSpeed(x, y);
  const grad = map.getGradient(x, y);
  const solarFactor = computeLocalSolarInsolation(initialTime, grad.dhdx, grad.dhdy);
  const predDbm = map.getPredictedSignalDbm(x, y);
  const trueDbm = map.getTrueSignalDbm(x, y);
  const distBase = Math.hypot(x - map.baseStation.x, y - map.baseStation.y);

  const solarW = solarFactor * SOLAR_PEAK_WATTS;
  const radioW = computeRadioPowerW(trueDbm, false);
  const avionicsW = AVIONICS_WATTS;
  const netW = solarW - radioW - avionicsW;
  const initWh = BATTERY_CAPACITY_WH * 0.78;

  return {
    simTime: initialTime,
    x,
    y,
    vx: 0,
    vy: 0,
    speed: 0,
    heading: Math.atan2(256 - y, 256 - x), // face toward center of exploration zone
    angularVelocity: 0,
    elevation: elev,
    slopeAlongHeading: 0,
    obstacleLevel: obs,
    safeSpeed,
    overSpeed: 0,
    wear: 0,
    wearRate: 0,
    batteryWh: initWh,
    batteryCapacityWh: BATTERY_CAPACITY_WH,
    batteryPct: (initWh / BATTERY_CAPACITY_WH) * 100,
    lowPowerMode: false,
    cumulativeWasteWh: 0,
    odometerPx: 0,
    power: {
      solarW,
      engineW: 0,
      brakeStartWasteW: 0,
      radioW,
      avionicsW,
      netW,
    },
    driveState: 'STOPPED',
    targetMaxSpeed: FLAT_MAX_ENGINE_SPEED,
    route: [],
    solvedWaypoints: [],
    lastCmdId: 0,
    measuredSignalDbm: trueDbm,
    predictedSignalDbm: predDbm,
    distanceFromBase: distBase,
    radioLinkOk: trueDbm > RF_BLACKOUT_THRESHOLD_DBM,
    solarFactor,
    panelDust: 0,
  };
}

/** Adaptive radio transceiver power draw (W) as a function of signal strength */
export function computeRadioPowerW(signalDbm: number, lowPowerMode: boolean): number {
  if (lowPowerMode) return 2.2;
  if (signalDbm <= RF_BLACKOUT_THRESHOLD_DBM) {
    // Link lost: periodic search beacon only
    return 3.2;
  }
  // Stronger link needs less TX gain; weak link boosts PA output to maintain video stream
  const normWeakness = Math.max(
    0,
    Math.min(1, (RF_MAX_DBM - signalDbm) / (RF_MAX_DBM - RF_BLACKOUT_THRESHOLD_DBM))
  );
  const extraBoost = signalDbm < RF_WEAK_THRESHOLD_DBM ? 4.5 : 0;
  return 5.5 + normWeakness * normWeakness * 13.5 + extraBoost;
}

/**
 * Pure deterministic physics integration step (dt in seconds, typically 0.1s).
 * Used identically by both the true planet rover and Earth's forward trajectory predictor.
 */
export function stepRoverPhysics(
  state: RoverState,
  map: PlanetaryMap,
  dt: number,
  usePredictedRfOnly = false
): RoverState {
  const next = cloneRoverState(state);
  next.simTime += dt;

  // Low-power wake/sleep hysteresis
  if (next.batteryPct <= 1.2 && !next.lowPowerMode) {
    next.lowPowerMode = true;
  } else if (next.lowPowerMode && next.batteryPct >= 12.0) {
    next.lowPowerMode = false;
  }

  // Terrain properties at current position
  const grad = map.getGradient(next.x, next.y);
  const obs = map.getObstacle(next.x, next.y);

  // Heading unit vector
  let hx = Math.cos(next.heading);
  let hy = Math.sin(next.heading);

  // Advance route waypoints when reached. A reached waypoint is solved for good: the route copy is
  // replaced by a slice so clones made before this step keep their own list.
  while (next.route.length > 0) {
    const wp = next.route[0];
    const dist = Math.hypot(wp.x - next.x, wp.y - next.y);
    const isFinal = next.route.length === 1;
    if (isFinal) {
      if (dist <= FINAL_STOP_PX && next.speed < 0.08) {
        markSolved(next, wp);
        next.route = next.route.slice(1);
      }
      break;
    } else if (dist <= WAYPOINT_ARRIVAL_PX) {
      markSolved(next, wp);
      next.route = next.route.slice(1);
    } else {
      break;
    }
  }

  // Determine desired heading and target speed
  const hasRoute = next.route.length > 0 && !next.lowPowerMode;
  let desiredSpeed = 0;

  if (hasRoute) {
    const wp = next.route[0];
    const dx = wp.x - next.x;
    const dy = wp.y - next.y;
    const dist = Math.hypot(dx, dy);
    const desiredHeading = Math.atan2(dy, dx);
    const headingErr = normalizeAngle(desiredHeading - next.heading);

    // Smooth angular velocity (inertia in steering)
    const desiredAngVel = Math.max(
      -MAX_TURN_RATE_RAD_S,
      Math.min(MAX_TURN_RATE_RAD_S, headingErr * 2.2)
    );
    const angAlpha = Math.min(1, dt * 4.5);
    next.angularVelocity += (desiredAngVel - next.angularVelocity) * angAlpha;
    next.heading = normalizeAngle(next.heading + next.angularVelocity * dt);
    hx = Math.cos(next.heading);
    hy = Math.sin(next.heading);

    // Base target speed capped by commanded flat-ground max speed (<= 1.0 px/s)
    const maxCmdSpeed = Math.max(0.15, Math.min(FLAT_MAX_ENGINE_SPEED, next.targetMaxSpeed));

    // Reduce target speed for sharp heading error (steering requires slowing down)
    const alignFactor = Math.max(0.18, Math.cos(Math.min(Math.PI * 0.48, Math.abs(headingErr))));

    if (next.route.length === 1) {
      // Smooth braking profile into final destination so end-of-route = clean stop
      const stopBrakeSpeed = Math.sqrt(Math.max(0, 2 * (MAX_BRAKE_PX_S2 * 0.65) * Math.max(0, dist - 0.6)));
      desiredSpeed = Math.min(maxCmdSpeed * alignFactor, stopBrakeSpeed);
      if (dist < FINAL_STOP_PX * 0.75) desiredSpeed = 0;
    } else {
      // Slow slightly approaching a sharp corner to next waypoint
      const wp2 = next.route[1];
      const nextAngle = Math.atan2(wp2.y - wp.y, wp2.x - wp.x);
      const turnSharpness = Math.abs(normalizeAngle(nextAngle - desiredHeading));
      const cornerFactor = dist < 14 ? Math.max(0.35, 1 - (turnSharpness / Math.PI) * 0.75) : 1.0;
      desiredSpeed = maxCmdSpeed * alignFactor * cornerFactor;
    }
  } else {
    // End of route or low-power mode -> dampen angular velocity & stop
    next.angularVelocity *= Math.max(0, 1 - dt * 5);
    desiredSpeed = 0;
  }

  // Forward velocity component along heading (lateral tire grip damps sideways drift)
  const vForward = next.vx * hx + next.vy * hy;
  const vLateral = -next.vx * hy + next.vy * hx;

  // Slope along heading: positive = climbing uphill, negative = going downhill
  // Gradient dh/dpx is typically 0..0.008; scale into effective gravitational grade
  const slopeAlong = grad.dhdx * hx + grad.dhdy * hy;
  next.slopeAlongHeading = slopeAlong;

  // Gravitational acceleration along slope (steep uphill slows climb; downhill pushes speed > 1 px/s)
  const gravityAccel = -slopeAlong * 22.0;

  // Rolling resistance / surface friction (increases with rocky obstacles & wear)
  const rollingCoeff = 0.045 + obs * 0.065 + (next.wear / 100) * 0.02;
  const frictionAccel =
    Math.abs(vForward) > 0.001 ? -Math.sign(vForward) * rollingCoeff : 0;

  // Wear degrades peak engine efficiency slightly (up to -18% at 100% wear)
  const wearPenalty = 1 - (next.wear / 100) * 0.18;

  let motorAccel = 0;
  let brakeAccel = 0;
  let engineW = 0;
  let brakeStartWasteW = 0;

  // Check if parked completely stopped with no route
  if (!hasRoute && Math.abs(vForward) < 0.025 && Math.abs(vLateral) < 0.025) {
    // Mechanical parking brake holds position on slope with zero energy draw
    next.vx = 0;
    next.vy = 0;
    next.speed = 0;
    next.driveState = next.lowPowerMode ? 'LOW_POWER' : 'STOPPED';
  } else {
    // Longitudinal propulsion / braking controller
    const speedErr = desiredSpeed - vForward;
    // Required acceleration to track desired speed, compensating for gravity & rolling resistance
    const reqTotalAccel = speedErr * 1.45;
    const reqControlAccel = reqTotalAccel - gravityAccel - frictionAccel;

    if (reqControlAccel > 0 && hasRoute) {
      // Engine propulsion: flat-ground thrust cap ensures max flat speed = 1.0 px/s
      const maxMotorAccel = MAX_ACCEL_PX_S2 * wearPenalty;
      // Engine back-EMF tapers positive thrust above 1.0 px/s on flat ground
      const backEmfCap = Math.max(0, 1 - Math.max(0, vForward - FLAT_MAX_ENGINE_SPEED) * 2.5);
      motorAccel = Math.min(maxMotorAccel * backEmfCap, reqControlAccel);
    } else if (reqControlAccel < 0) {
      // Active braking (slowing down, stopping, or resisting downhill runaway)
      const maxBrake = MAX_BRAKE_PX_S2;
      brakeAccel = Math.min(maxBrake, -reqControlAccel);
    }

    // Integrate longitudinal velocity with mass/inertia
    let newVForward = vForward + (motorAccel - brakeAccel + gravityAccel + frictionAccel) * dt;

    // Prevent braking from reversing direction when trying to stop
    if (desiredSpeed <= 0.01 && vForward >= 0 && newVForward < 0) {
      newVForward = 0;
    }

    // Clamp max physical runaway speed (steep downhill can exceed 4 px/s if unbraked!)
    newVForward = Math.max(-0.5, Math.min(4.8, newVForward));

    // Lateral friction (tires resist skidding sideways)
    const newVLateral = vLateral * Math.max(0, 1 - dt * 6.5);

    next.vx = hx * newVForward - hy * newVLateral;
    next.vy = hy * newVForward + hx * newVLateral;
    next.speed = Math.hypot(next.vx, next.vy);

    // Move rover & clamp strictly inside 512x512 map boundary
    const prevX = next.x;
    const prevY = next.y;
    next.x = Math.max(4, Math.min(MAP_SIZE - 5, next.x + next.vx * dt));
    next.y = Math.max(4, Math.min(MAP_SIZE - 5, next.y + next.vy * dt));

    // If clipped against map border, bleed velocity
    if (next.x === 4 || next.x === MAP_SIZE - 5) next.vx *= 0.2;
    if (next.y === 4 || next.y === MAP_SIZE - 5) next.vy *= 0.2;

    const stepDist = Math.hypot(next.x - prevX, next.y - prevY);
    next.odometerPx += stepDist;

    // --- Energy & Power Model (mass, inertia, friction, start/brake waste) ---
    // Braking force magnitude
    const fBrake = brakeAccel * ROVER_MASS_KG;

    // Acceleration rate above steady cruising (net positive acceleration = starting surge)
    const netAccelPos = Math.max(0, (newVForward - vForward) / dt);

    // Steady propulsion watts (overcoming rolling resistance + climbing hill)
    const steadyWorkW = Math.max(0, (rollingCoeff + Math.max(0, slopeAlong * 26)) * ROVER_MASS_KG * Math.abs(newVForward) * 0.48);

    // Starting / acceleration waste: inertial kinetic ramp + motor inrush I^2R loss
    const startWasteW =
      motorAccel > 0.002
        ? (netAccelPos * ROVER_MASS_KG * (Math.abs(vForward) + 0.35) * 0.55 +
            motorAccel * motorAccel * 185)
        : 0;

    // Braking waste: kinetic energy lost to brake heat + active brake actuator draw
    const brakeWasteW =
      brakeAccel > 0.002
        ? (fBrake * (Math.abs(vForward) + 0.22) * 0.48 + brakeAccel * 14)
        : 0;

    // Steering actuator draw
    const steerW = Math.abs(next.angularVelocity) * 3.2;

    brakeStartWasteW = startWasteW + brakeWasteW;
    engineW = (hasRoute || brakeAccel > 0.005 ? 1.8 : 0) + steadyWorkW + brakeStartWasteW + steerW;
    engineW = Math.min(58, engineW);

    // Accumulate start/brake wasted energy in Wh
    next.cumulativeWasteWh += (brakeStartWasteW * dt) / 3600;

    if (next.lowPowerMode) {
      next.driveState = 'LOW_POWER';
    } else if (brakeAccel > 0.04 && motorAccel < 0.02) {
      next.driveState = 'BRAKING';
    } else if (next.speed < 0.025 && !hasRoute) {
      next.driveState = 'STOPPED';
    } else {
      next.driveState = 'DRIVING';
    }
  }

  // Update terrain readings at new position
  next.elevation = map.getElevation(next.x, next.y);
  next.obstacleLevel = map.getObstacle(next.x, next.y);
  next.safeSpeed = map.getSafeSpeed(next.x, next.y);

  // --- Obstacles & Safe Speed Wearing Model ---
  // Safe speed on flat obstacle-free ground = 4.0 px/s; obstacles lower safe speed.
  // Exceeding local safe speed causes gradually increasing chassis/suspension wear!
  const overSpeed = Math.max(0, next.speed - next.safeSpeed);
  next.overSpeed = overSpeed;
  if (overSpeed > 0.005) {
    // Gradually increasing wear rate proportional to excess speed^1.65
    const wearRatePctPerSec = Math.pow(overSpeed, 1.65) * 0.42 + overSpeed * 0.12;
    next.wearRate = wearRatePctPerSec;
    next.wear = Math.min(100, next.wear + wearRatePctPerSec * dt);
  } else {
    next.wearRate = 0;
  }

  // --- Radio Signal & Power ---
  const predDbm = map.getPredictedSignalDbm(next.x, next.y);
  const sigDbm = usePredictedRfOnly ? predDbm : map.getTrueSignalDbm(next.x, next.y);
  next.predictedSignalDbm = predDbm;
  next.measuredSignalDbm = sigDbm;
  next.distanceFromBase = Math.hypot(next.x - map.baseStation.x, next.y - map.baseStation.y);
  next.radioLinkOk = sigDbm > RF_BLACKOUT_THRESHOLD_DBM;

  const radioW = computeRadioPowerW(sigDbm, next.lowPowerMode);
  const avionicsW = next.lowPowerMode ? AVIONICS_SLEEP_WATTS : AVIONICS_WATTS;

  // --- Solar Charger ---
  const newGrad = map.getGradient(next.x, next.y);
  const solarFactor = computeLocalSolarInsolation(next.simTime, newGrad.dhdx, newGrad.dhdy);
  next.solarFactor = solarFactor;
  next.panelDust = advancePanelDust(next.panelDust, next.simTime, dt);
  const solarW =
    solarFactor * SOLAR_PEAK_WATTS * (1 - next.panelDust * 0.55) * (1 - next.wear * 0.002);

  // --- Battery Charge Integration ---
  const netW = solarW - engineW - radioW - avionicsW;
  const deltaWh = (netW * dt) / 3600;
  next.batteryWh = Math.max(0, Math.min(next.batteryCapacityWh, next.batteryWh + deltaWh));
  next.batteryPct = (next.batteryWh / next.batteryCapacityWh) * 100;

  next.power = {
    solarW,
    engineW,
    brakeStartWasteW,
    radioW,
    avionicsW,
    netW,
  };

  return next;
}
