// owns: shared simulation data contracts and map units
// edit for: rover state, packet channels and operator-facing types

export const MAP_SIZE = 512;

export interface Vec2 {
  x: number;
  y: number;
}

export interface Waypoint {
  id: number;
  x: number;
  y: number;
}

export interface EquipmentPower {
  /** Solar panel generation in Watts (>= 0) */
  solarW: number;
  /** Drive motor consumption in Watts (>= 0), includes steady + accel + braking dissipation */
  engineW: number;
  /** Portion of engine power lost specifically to starting acceleration & dissipative braking */
  brakeStartWasteW: number;
  /** Radio transceiver + video downlink draw in Watts (>= 0) */
  radioW: number;
  /** Core avionics / computer / optical camera draw in Watts (>= 0) */
  avionicsW: number;
  /** Net battery power in Watts (solarW - engineW - radioW - avionicsW) */
  netW: number;
}

export interface RoverState {
  /** Simulation time in seconds */
  simTime: number;
  /** Map X position [0..511] */
  x: number;
  /** Map Y position [0..511] */
  y: number;
  /** Velocity components in px/s */
  vx: number;
  vy: number;
  /** Scalar speed in px/s */
  speed: number;
  /** Heading angle in radians */
  heading: number;
  /** Angular velocity in rad/s */
  angularVelocity: number;
  /** Current elevation heightmap value [0..1] */
  elevation: number;
  /** Terrain slope magnitude along heading (positive = uphill) */
  slopeAlongHeading: number;
  /** Local obstacle density [0..1] */
  obstacleLevel: number;
  /** Local maximum safe speed in px/s (4.0 on flat obstacle-free ground) */
  safeSpeed: number;
  /** Current excess speed over safeSpeed (px/s, >= 0) */
  overSpeed: number;
  /** Cumulative mechanical wear [0..100] % */
  wear: number;
  /** Instantaneous wear rate (% per second) */
  wearRate: number;
  /** Battery stored energy in Wh [0..batteryCapacityWh] */
  batteryWh: number;
  /** Battery capacity in Wh */
  batteryCapacityWh: number;
  /** Battery charge percentage [0..100] */
  batteryPct: number;
  /** Whether rover is in low-power survival sleep mode */
  lowPowerMode: boolean;
  /** Cumulative energy wasted on acceleration starts & braking stops (Wh) */
  cumulativeWasteWh: number;
  /** Total distance travelled in map pixels */
  odometerPx: number;
  /** Instantaneous power breakdown */
  power: EquipmentPower;
  /** Rover operating mode */
  driveState: 'STOPPED' | 'DRIVING' | 'BRAKING' | 'LOW_POWER';
  /** Commanded cruise speed cap (0.2 .. 1.0 px/s) */
  targetMaxSpeed: number;
  /** Active waypoints currently loaded on rover */
  route: Waypoint[];
  /**
   * Points the rover already drove through, with where it actually solved them. Append-only and
   * copy-on-write, so a clone may share the array with its source. A command that still lists one must
   * skip it, never re-drive it — unless the operator dragged that point somewhere new, which is a new goal.
   */
  solvedWaypoints: Waypoint[];
  /** ID of most recently executed command */
  lastCmdId: number;
  /** Measured radio signal strength at rover (dBm) */
  measuredSignalDbm: number;
  /** Predicted orbital radio signal strength at rover (dBm) */
  predictedSignalDbm: number;
  /** Distance from Base Station in map px */
  distanceFromBase: number;
  /** True if link quality allows live video & telemetry */
  radioLinkOk: boolean;
  /** Solar insolation factor at rover [0..1] */
  solarFactor: number;
  /** Persistent solar-panel dust coverage [0..1] */
  panelDust: number;
}

export type RadioMode = 'AUTO' | 'DIRECT' | 'DRONE' | 'SPACE';
export type RadioChannel = 'DIRECT' | 'DRONE' | 'SPACE' | 'HOLD';

export interface CommandPacket {
  id: number;
  channel: RadioChannel;
  requestedMode: RadioMode;
  /** Earth simTime when the operator created the command */
  sentAt: number;
  /** Earth simTime when this packet left on its selected channel, null while held */
  transmittedAt: number | null;
  /** One-way travel time on the selected channel (seconds) */
  oneWayDelay: number;
  /** Planet simTime when rover receives command */
  arriveAt: number;
  /** New full route replacing rover's current route (empty = STOP) */
  waypoints: Waypoint[];
  /** Commanded flat-ground cruise speed limit (px/s) */
  targetMaxSpeed: number;
  /** Status for UI tracking */
  status: 'IN_FLIGHT' | 'RECEIVED' | 'SUPERSEDED';
  /** Earth simTime when rover received this command (null while in flight) */
  appliedAt: number | null;
  /** Human summary */
  label: string;
}

export interface TelemetryPacket {
  /** Rover simTime when snapshot was emitted */
  emittedAt: number;
  /** Earth simTime when snapshot arrives */
  arriveAt: number;
  channel: RadioChannel;
  requestedMode: RadioMode;
  /** Earth simTime when this report started moving on its selected channel, null while held */
  transmittedAt: number | null;
  /** One-way travel time on the selected channel (seconds) */
  oneWayDelay: number;
  /** Snapshot of rover state */
  state: RoverState;
  /** Signal quality [0..1] when emitted */
  linkQuality: number;
  /** Driven sub-path since the previous report (buffered odometry, ~1.8px spacing) */
  path: Vec2[];
}

export interface PredictionResult {
  /** Target arrival time (now + OWLT) */
  arrivalTime: number;
  /** Predicted rover state at arrivalTime */
  stateAtArrival: RoverState;
  /** Predicted rover state at current simTime (now) */
  stateAtNow: RoverState;
  /** Trajectory points from Reported -> Now -> Arrival */
  trajectory: Array<{ x: number; y: number; t: number; phase: 'to_now' | 'to_arrival' }>;
}

export interface CommsEvent {
  id: number;
  simTime: number;
  kind: 'TX_SENT' | 'RX_APPLIED' | 'RX_DISCARD' | 'WARN' | 'STOP' | 'CMD';
  message: string;
}

export interface SolCalendarEntry {
  sol: number;
  daylightFraction: number;
  peakSolarPct: number;
  dustOpacity: number;
  /** Direct-link RTT at the current geometry for this Sol's weather (constant within a Sol) */
  linkRttSec: number;
  condition: 'CLEAR' | 'LIGHT_HAZE' | 'DUST_VEIL';
}

export type MapLayer = 'terrain' | 'obstacles' | 'rf_predicted' | 'rf_measured';

export interface MapOverlays {
  contours: boolean;
  obstaclesTint: boolean;
  rfRings: boolean;
  losRay: boolean;
  grid: boolean;
}

/** Which rover markers the map draws: Earth's knowledge, its forecast, and the debug ground truth */
export interface RoverViewToggles {
  reported: boolean;
  predicted: boolean;
  truth: boolean;
}

export interface TerrainProbe {
  x: number;
  y: number;
  elevation: number;
  obstacle: number;
  safeSpeed: number;
  predictedDbm: number;
  measuredDbm: number | null;
  distanceFromBase: number;
}
