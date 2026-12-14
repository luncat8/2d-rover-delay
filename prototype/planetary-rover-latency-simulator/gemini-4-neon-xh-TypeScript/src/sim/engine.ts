// owns: rover simulation, radio-channel routing and graph task compilation
// edit for: mission transitions, channel delivery, telemetry ingestion and RETURN

import {
  cloneRoverState,
  cloneWaypoints,
  createInitialRoverState,
  dropSolvedWaypoints,
  FLAT_MAX_ENGINE_SPEED,
  SOLVED_MATCH_PX,
  stepRoverPhysics,
  WAYPOINT_ARRIVAL_PX,
} from './physics';
import { NetPoint, PlannedRoute, RouteGraph } from './graph';
import { getWeatherFactor, INITIAL_SIM_TIME } from './solar';
import {
  getDirectOwltSec,
  getLinkRttTrendSec,
  getMessengerDroneOneWaySec,
  getObstacleFactor,
  getSpaceRadioConditions,
  getSpaceRadioOneWaySec,
  isSpaceLinkAvailable,
} from './radio';
import { MESSENGER_DRONE_AUTO_DELAY_REAL_SEC, MessengerDrone } from './messengerDrone';
import { PlanetaryMap } from './terrain';
import {
  CommandPacket,
  CommsEvent,
  PredictionResult,
  RadioChannel,
  RadioMode,
  RoverState,
  TelemetryPacket,
  Vec2,
  Waypoint,
} from './types';

const FIXED_PHYSICS_DT = 0.1; // 10 Hz physics steps (identical at 1x or 100x speed)
/** One heartbeat report every ~2 s of REAL time — a message visibly crosses the link at any speed */
const HEARTBEAT_REAL_SEC = 2;
/** Visual floor: a crossing stays on screen at least this many REAL seconds (short delays would flash sub-frame) */
const MIN_CROSSING_REAL_SEC = 1;
const PREDICTOR_DT = 0.25; // fast, high-precision forward prediction step
/** Rover anchor closer than this to HQ is not a separate net node (avoids a degenerate seed edge) */
const MIN_SEED_SEPARATION_PX = 16;
/** Headless/default pick radius; the map UI supplies CSS-scaled radii. */
const DEFAULT_GRAPH_HIT_RADIUS_MAP_PX = 8;
/** Recompiled route points this close to the previous task keep their visit id */
const GRAPH_ID_REUSE_PX = 3;
/** Confirmed trail points closer than this fold into one net segment, keeping the net compact */
const CONFIRMED_PATH_MIN_SEG_PX = 8;

export class MissionSimulation {
  map: PlanetaryMap;
  simTime: number;
  simSpeed = 10; // 1 .. 100x (start at 10x so motion + delay feel lively immediately)
  paused = false;

  /** Ground-truth rover currently driving on the distant planet */
  trueRover: RoverState;

  /** Latest telemetry state received on Earth (lagged by OWLT) */
  lastReported: RoverState;

  /** Forward prediction from lastReported -> now -> command arrival (now + OWLT) */
  prediction: PredictionResult;

  /** Earth operator's editable waypoints (automatically transmitted on every change) */
  plannedWaypoints: Waypoint[] = [];
  /** Planned points the rover is confirmed to have solved; kept as map ticks and as the return path */
  doneWaypoints: Waypoint[] = [];
  /** Route (append) mode RETURN: queued until Earth confirms the plan's end point reached */
  returnQueued = false;
  targetMaxSpeed = FLAT_MAX_ENGINE_SPEED;

  /** Reusable route net (graph mode); seeded with HQ and the rover anchor, survives RETURN/STOP */
  graph: RouteGraph;
  /** Destination node of the current graph task (null when the task targets a plain edge point) */
  graphDestNodeId: number | null = null;
  /** Exact destination when the task targets an edge point rather than a node */
  graphDestPoint: Vec2 | null = null;
  /** First node picked by the pending bridge action (bridge click mode) */
  bridgePendingNodeId: number | null = null;
  /** Last compiled graph task, drawn as the active route and used to keep visit ids stable */
  graphTask: Waypoint[] | null = null;
  /** Net node backing each planned waypoint: the commanded route lives in the same net as everything else */
  routeNodeIds: number[] = [];
  /** How many reportedTrail points have already been folded into the net as confirmed edges */
  private trailIngested = 0;

  /** Selected channel policy for new packets; existing packets keep their requested mode */
  channelMode: RadioMode = 'AUTO';
  lastActiveChannel: RadioChannel = 'DIRECT';

  /** Uplink commands sent from Earth -> Planet */
  uplinkQueue: CommandPacket[] = [];
  /** Recent command history for UI log & predictor */
  commandHistory: CommandPacket[] = [];

  /** Downlink telemetry packets sent from Planet -> Earth */
  downlinkQueue: TelemetryPacket[] = [];
  /** Messenger-drone missions, outage buffering and direct-link outage timing */
  readonly messengerDrone = new MessengerDrone();

  /** Historical reported rover positions (confirmed by Earth) */
  reportedTrail: Array<{ x: number; y: number; dbm: number; overSpeed: boolean }> = [];

  /** Ground-truth driven path at ~1.8px spacing; each packet ships the slice not yet downlinked */
  private roverPath: Vec2[] = [];
  /** How many roverPath points already left on a packet */
  private roverPathSent = 0;

  /** Visual-only crossings: the map keeps a dot on screen even when the link delay is tiny */
  uplinkBeacons: Array<{ channel: RadioChannel; t0: number; spanSec: number }> = [];
  downlinkBeacons: Array<{ x: number; y: number; channel: RadioChannel; t0: number; spanSec: number }> = [];

  /** Event log for operator console */
  commsLog: CommsEvent[] = [];

  /** Monotonic counters */
  private nextWaypointId = 1;
  private nextCmdId = 1;
  private nextEventId = 1;
  private physicsAccumulator = 0;
  private lastTelemetryEmitTime = 0;

  /** Increments whenever Earth's measured RF grid changes (triggers map canvas update) */
  measuredRfVersion = 0;

  /** Last time Earth received a valid telemetry packet */
  lastDownlinkReceivedAt: number;
  /** Number of heartbeat samples that could not use the direct link */
  directMissedTelemetryCount = 0;
  /** Packets that arrived out of order and were skipped by the timestamp guard */
  staleTelemetryCount = 0;
  private warnedUnavailableCommands = new Set<number>();
  private warnedTelemetryModes = new Set<RadioMode>();

  constructor(seed = 4207) {
    this.map = new PlanetaryMap(seed);
    this.simTime = INITIAL_SIM_TIME;
    this.trueRover = createInitialRoverState(this.map, this.simTime);

    // Seed initial confirmed telemetry at landing site (from T - OWLT)
    const initOwlt = this.linkOwlt(this.trueRover.x, this.trueRover.y);
    const rep = cloneRoverState(this.trueRover);
    rep.simTime = this.simTime - initOwlt;
    this.lastReported = rep;
    this.lastDownlinkReceivedAt = this.simTime;
    this.lastTelemetryEmitTime = this.simTime;

    // Seed landing zone RF measurement
    this.map.recordMeasuredSignal(rep.x, rep.y, rep.measuredSignalDbm);
    this.measuredRfVersion++;
    this.reportedTrail.push({
      x: rep.x,
      y: rep.y,
      dbm: rep.measuredSignalDbm,
      overSpeed: false,
    });

    this.addEvent(
      'RX_APPLIED',
      `Link acquired with ARES-IV near Base Relay (${Math.round(rep.distanceFromBase)}px, ${rep.measuredSignalDbm.toFixed(1)} dBm).`
    );

    this.graph = this.seedGraph();
    this.prediction = this.computePrediction();
  }

  /** Reset with same or new planetary seed */
  reset(newSeed?: number): void {
    const seed = newSeed ?? this.map.seed;
    this.map = new PlanetaryMap(seed);
    this.simTime = INITIAL_SIM_TIME;
    this.trueRover = createInitialRoverState(this.map, this.simTime);

    const initOwlt = this.linkOwlt(this.trueRover.x, this.trueRover.y);
    const rep = cloneRoverState(this.trueRover);
    rep.simTime = this.simTime - initOwlt;
    this.lastReported = rep;
    this.lastDownlinkReceivedAt = this.simTime;
    this.lastTelemetryEmitTime = this.simTime;

    this.plannedWaypoints = [];
    this.doneWaypoints = [];
    this.returnQueued = false;
    this.targetMaxSpeed = FLAT_MAX_ENGINE_SPEED;
    this.channelMode = 'AUTO';
    this.lastActiveChannel = 'DIRECT';
    this.warnedUnavailableCommands.clear();
    this.warnedTelemetryModes.clear();
    this.uplinkQueue = [];
    this.commandHistory = [];
    this.downlinkQueue = [];
    this.messengerDrone.reset();
    this.reportedTrail = [
      { x: rep.x, y: rep.y, dbm: rep.measuredSignalDbm, overSpeed: false },
    ];
    this.commsLog = [];
    this.nextWaypointId = 1;
    this.nextCmdId = 1;
    this.nextEventId = 1;
    this.physicsAccumulator = 0;
    this.directMissedTelemetryCount = 0;
    this.staleTelemetryCount = 0;
    this.roverPath = [];
    this.roverPathSent = 0;
    this.uplinkBeacons = [];
    this.downlinkBeacons = [];
    this.graph = this.seedGraph();
    this.graphDestNodeId = null;
    this.graphDestPoint = null;
    this.graphTask = null;
    this.bridgePendingNodeId = null;
    this.routeNodeIds = [];
    this.trailIngested = 0;

    this.map.recordMeasuredSignal(rep.x, rep.y, rep.measuredSignalDbm);
    this.measuredRfVersion++;

    this.addEvent(
      'RX_APPLIED',
      `New site #${seed} initialized. RTT ${this.currentRtt.toFixed(1)}s.`
    );
    this.prediction = this.computePrediction();
  }

  private addEvent(kind: CommsEvent['kind'], message: string): void {
    this.commsLog.unshift({
      id: this.nextEventId++,
      simTime: this.simTime,
      kind,
      message,
    });
    if (this.commsLog.length > 60) {
      this.commsLog.length = 60;
    }
  }

  /** Direct-radio one-way delay for a message at the given rover position (frozen at send) */
  private linkOwlt(roverX: number, roverY: number): number {
    const base = this.map.baseStation;
    const distPx = Math.hypot(roverX - base.x, roverY - base.y);
    return getDirectOwltSec(
      distPx,
      getWeatherFactor(this.simTime),
      this.map.getReliefLossDb(roverX, roverY)
    );
  }

  /** Visual crossing duration: physical delay, floored so short-delay messages stay visible */
  private crossingSpan(owlt: number): number {
    return Math.max(owlt, MIN_CROSSING_REAL_SEC * this.simSpeed);
  }

  /** Current round-trip delay of the direct link (2 x one-way) */
  get currentRtt(): number {
    return this.linkOwlt(this.trueRover.x, this.trueRover.y) * 2;
  }

  /** Current one-way delay of the direct link */
  get currentOwlt(): number {
    return this.linkOwlt(this.trueRover.x, this.trueRover.y);
  }

  /** Weather drift of RTT at frozen geometry (positive = growing, negative = shrinking) */
  get currentRttTrend(): number {
    const geoRtt = this.currentRtt / getWeatherFactor(this.simTime);
    return getLinkRttTrendSec(this.simTime, geoRtt);
  }

  /** Weather multiplier of the direct link right now */
  get currentWeatherFactor(): number {
    return getWeatherFactor(this.simTime);
  }

  get currentSpaceRadioConditions() {
    return getSpaceRadioConditions(this.simTime);
  }

  get currentSpaceLinkUp(): boolean {
    return isSpaceLinkAvailable(this.simTime);
  }

  get currentSpaceRtt(): number {
    return this.currentSpaceRadioConditions.totalRttSec;
  }

  get currentSpacePlanetRtt(): number {
    return this.currentSpaceRadioConditions.planetRttSec;
  }

  get currentSpaceWeatherFactor(): number {
    return this.currentSpaceRadioConditions.weatherFactor;
  }

  /** Relief obstacle multiplier of the direct link right now */
  get currentObstacleFactor(): number {
    return getObstacleFactor(
      this.map.getReliefLossDb(this.trueRover.x, this.trueRover.y)
    );
  }

  /** Rover distance from the HQ tower (px) */
  get currentLinkDistPx(): number {
    const base = this.map.baseStation;
    return Math.hypot(this.trueRover.x - base.x, this.trueRover.y - base.y);
  }

  setChannelMode(mode: RadioMode): void {
    if (mode === this.channelMode) return;
    this.channelMode = mode;
    this.addEvent('CMD', `RADIO mode set to ${mode}; applies to new packets.`);
    this.prediction = this.computePrediction();
  }

  /** Seconds since Earth received the last telemetry update */
  get telemetryAgeSec(): number {
    return Math.max(0, this.simTime - this.lastReported.simTime);
  }

  launchMessengerDrone(): boolean {
    return this.tryLaunchMessengerDrone('MANUAL');
  }

  private resolveRadioChannel(mode: RadioMode): RadioChannel {
    if (mode === 'DIRECT') return this.trueRover.radioLinkOk ? 'DIRECT' : 'HOLD';
    if (mode === 'SPACE') return this.currentSpaceLinkUp ? 'SPACE' : 'HOLD';
    if (mode === 'DRONE') return this.droneAvailable ? 'DRONE' : 'HOLD';
    if (this.trueRover.radioLinkOk) return 'DIRECT';

    const droneWeatherOk = this.currentWeatherFactor <= 4;
    if (droneWeatherOk) {
      if (this.messengerDrone.mission) return 'HOLD';
      return this.messengerDrone.directOutageRealSec >= MESSENGER_DRONE_AUTO_DELAY_REAL_SEC
        ? 'DRONE'
        : 'HOLD';
    }
    return this.currentSpaceLinkUp ? 'SPACE' : 'HOLD';
  }

  private get droneAvailable(): boolean {
    return (
      !this.trueRover.radioLinkOk &&
      this.currentWeatherFactor <= 4 &&
      this.messengerDrone.mission === null
    );
  }

  private routePendingRadioTraffic(): void {
    let manualDroneRequested = false;
    let autoDroneRequested = false;
    for (const command of this.uplinkQueue) {
      if (command.channel !== 'HOLD') continue;
      const channel = this.resolveRadioChannel(command.requestedMode);
      if (channel === 'DRONE') {
        if (command.requestedMode === 'DRONE') manualDroneRequested = true;
        else autoDroneRequested = true;
        continue;
      }
      if (channel === 'DIRECT' || channel === 'SPACE') {
        this.transmitCommand(command, channel);
        continue;
      }
      this.warnUnavailableCommand(command);
    }

    for (let i = 0; i < this.messengerDrone.telemetryBuffer.length; ) {
      const packet = this.messengerDrone.telemetryBuffer[i];
      const channel = this.resolveRadioChannel(packet.requestedMode);
      if (channel === 'DRONE') {
        if (packet.requestedMode === 'DRONE') manualDroneRequested = true;
        else autoDroneRequested = true;
        i++;
        continue;
      }
      if (channel === 'DIRECT' || channel === 'SPACE') {
        this.messengerDrone.telemetryBuffer.splice(i, 1);
        this.transmitTelemetry(packet, channel);
        continue;
      }
      this.warnUnavailableTelemetry(packet.requestedMode);
      i++;
    }

    if (manualDroneRequested) {
      this.tryLaunchMessengerDrone('MANUAL');
    } else if (autoDroneRequested) {
      this.tryLaunchMessengerDrone('AUTO');
    }
  }

  private transmitCommand(command: CommandPacket, channel: 'DIRECT' | 'SPACE'): void {
    const oneWaySec =
      channel === 'DIRECT'
        ? this.linkOwlt(this.trueRover.x, this.trueRover.y)
        : getSpaceRadioOneWaySec(this.simTime);
    command.channel = channel;
    command.transmittedAt = this.simTime;
    command.oneWayDelay = oneWaySec;
    command.arriveAt = this.simTime + oneWaySec;
    this.lastActiveChannel = channel;
    this.warnedUnavailableCommands.delete(command.id);
    this.uplinkBeacons.push({ channel, t0: this.simTime, spanSec: this.crossingSpan(oneWaySec) });
    this.addEvent(
      'TX_SENT',
      `TX CMD #${command.id} via ${channel}: ${command.label} (OWLT ${oneWaySec.toFixed(1)}s).`
    );
  }

  private transmitTelemetry(packet: TelemetryPacket, channel: 'DIRECT' | 'SPACE'): void {
    const oneWaySec =
      channel === 'DIRECT'
        ? this.linkOwlt(this.trueRover.x, this.trueRover.y)
        : getSpaceRadioOneWaySec(this.simTime);
    packet.channel = channel;
    packet.transmittedAt = this.simTime;
    packet.oneWayDelay = oneWaySec;
    packet.arriveAt = this.simTime + oneWaySec;
    this.downlinkQueue.push(packet);
    this.downlinkBeacons.push({
      x: packet.state.x,
      y: packet.state.y,
      channel,
      t0: this.simTime,
      spanSec: this.crossingSpan(oneWaySec),
    });
    this.lastActiveChannel = channel;
    this.warnedTelemetryModes.delete(packet.requestedMode);
  }

  private warnUnavailableCommand(command: CommandPacket): void {
    if (command.requestedMode === 'AUTO' || this.warnedUnavailableCommands.has(command.id)) return;
    this.warnedUnavailableCommands.add(command.id);
    this.addEvent('WARN', `${command.requestedMode} unavailable; CMD #${command.id} held until that channel opens.`);
  }

  private warnUnavailableTelemetry(mode: RadioMode): void {
    if (mode === 'AUTO' || this.warnedTelemetryModes.has(mode)) return;
    this.warnedTelemetryModes.add(mode);
    this.addEvent('WARN', `${mode} downlink unavailable; telemetry is being buffered.`);
  }

  private tryLaunchMessengerDrone(launchMode: 'AUTO' | 'MANUAL'): boolean {
    if (this.messengerDrone.mission) {
      if (launchMode === 'MANUAL') this.addEvent('WARN', 'DRONE: messenger already on a mission.');
      return false;
    }
    if (this.trueRover.radioLinkOk) {
      if (launchMode === 'MANUAL') this.addEvent('WARN', 'DRONE: direct radio is available; dispatch refused.');
      return false;
    }
    const weather = this.currentWeatherFactor;
    if (weather > 4) {
      if (launchMode === 'MANUAL') {
        this.addEvent('WARN', `DRONE: weather ×${weather.toFixed(1)} exceeds the ×4.0 flight limit.`);
      }
      return false;
    }

    let commandCount = 0;
    for (const command of this.uplinkQueue) {
      if (
        command.channel === 'HOLD' &&
        (command.requestedMode === 'AUTO' || command.requestedMode === 'DRONE')
      ) {
        commandCount++;
      }
    }
    let telemetryCount = 0;
    for (const packet of this.messengerDrone.telemetryBuffer) {
      if (packet.requestedMode === 'AUTO' || packet.requestedMode === 'DRONE') telemetryCount++;
    }
    if (commandCount === 0 && telemetryCount === 0) {
      if (launchMode === 'MANUAL') this.addEvent('WARN', 'DRONE: no eligible held packets to carry.');
      return false;
    }

    const rover = this.trueRover;
    const oneWaySec = getMessengerDroneOneWaySec(this.currentLinkDistPx);
    if (!this.messengerDrone.launch(this.simTime, rover, oneWaySec, commandCount, launchMode)) {
      return false;
    }
    const mission = this.messengerDrone.mission!;
    this.lastActiveChannel = 'DRONE';
    for (const command of this.uplinkQueue) {
      if (
        command.channel !== 'HOLD' ||
        (command.requestedMode !== 'AUTO' && command.requestedMode !== 'DRONE')
      ) {
        continue;
      }
      command.channel = 'DRONE';
      command.transmittedAt = mission.launchedAt;
      command.oneWayDelay = oneWaySec;
      command.arriveAt = mission.pickupAt;
      this.warnedUnavailableCommands.delete(command.id);
      this.lastActiveChannel = 'DRONE';
      this.addEvent(
        'TX_SENT',
        `TX CMD #${command.id} via DRONE: ${command.label} (flight ${oneWaySec.toFixed(1)}s).`
      );
    }
    this.addEvent(
      'CMD',
      `DRONE ${launchMode}: outbound with ${commandCount} command(s), ${telemetryCount} report(s) queued for return; ${oneWaySec.toFixed(1)}s each way.`
    );
    this.prediction = this.computePrediction();
    return true;
  }

  private updateMessengerDroneLink(realDeltaSec: number): void {
    const restored = this.messengerDrone.observeDirectLink(this.trueRover.radioLinkOk, realDeltaSec);
    if (restored) this.addEvent('CMD', 'DIRECT restored; held packets re-evaluated.');
    this.routePendingRadioTraffic();
  }

  /** Advance simulation by realElapsedSec (from requestAnimationFrame) */
  tick(realElapsedSec: number): void {
    if (this.paused) return;
    // Cap frame delta to avoid giant jumps if browser tab was backgrounded
    const clampedReal = Math.min(0.08, Math.max(0, realElapsedSec));
    const simDelta = clampedReal * this.simSpeed;
    this.physicsAccumulator += simDelta;

    // Limit max substeps per animation frame for steady 60fps UI even at 100x
    let steps = 0;
    const maxSteps = 120;
    while (this.physicsAccumulator >= FIXED_PHYSICS_DT && steps < maxSteps) {
      this.stepOnce(FIXED_PHYSICS_DT);
      this.physicsAccumulator -= FIXED_PHYSICS_DT;
      steps++;
    }
    if (steps === maxSteps) {
      this.physicsAccumulator = 0;
    }

    // Recompute Earth-side forward prediction from latest reported telemetry -> T + OWLT
    this.prediction = this.computePrediction();
  }

  private stepOnce(dt: number): void {
    this.simTime += dt;

    const droneTelemetry = this.messengerDrone.advance(this.simTime);
    if (droneTelemetry) {
      for (const packet of droneTelemetry) this.downlinkQueue.push(packet);
      if (droneTelemetry.length > 0) {
        this.addEvent('RX_APPLIED', `DRONE returned ${droneTelemetry.length} telemetry report(s).`);
      }
    }

    // A queued route-mode RETURN fires once the end point is reached (true-side solve)
    if (this.returnQueued && this.routeEndReached()) {
      this.returnQueued = false;
      this.sendReturnViaHistory();
    }

    // Retire completed visual crossings (a beacon outlives its packet when the delay is short)
    while (
      this.uplinkBeacons.length > 0 &&
      this.simTime >= this.uplinkBeacons[0].t0 + this.uplinkBeacons[0].spanSec
    ) {
      this.uplinkBeacons.shift();
    }
    while (
      this.downlinkBeacons.length > 0 &&
      this.simTime >= this.downlinkBeacons[0].t0 + this.downlinkBeacons[0].spanSec
    ) {
      this.downlinkBeacons.shift();
    }

    // 1. Check Uplink Command arrivals at the Rover!
    // Rule: "rover discard old commands as soon as receive new. rover drop the rest of the old route immediately"
    const arrived: CommandPacket[] = [];
    const stillInFlight: CommandPacket[] = [];
    for (const cmd of this.uplinkQueue) {
      if (cmd.arriveAt <= this.simTime) {
        arrived.push(cmd);
      } else {
        stillInFlight.push(cmd);
      }
    }
    this.uplinkQueue = stillInFlight;

    if (arrived.length > 0) {
      // Sort by newest command id; only apply the latest arrived command and discard older ones immediately
      arrived.sort((a, b) => a.id - b.id);
      const newest = arrived[arrived.length - 1];
      for (let i = 0; i < arrived.length - 1; i++) {
        arrived[i].status = 'SUPERSEDED';
      }

      // Out-of-order guard: an older command that outlived a newer one never reverts the route
      if (newest.id <= this.trueRover.lastCmdId) {
        newest.status = 'SUPERSEDED';
        this.addEvent(
          'RX_DISCARD',
          `Rover RX stale CMD #${newest.id} via ${newest.channel}: already at CMD #${this.trueRover.lastCmdId}, discarded.`
        );
      } else {
        // The rover knows which points it already solved; Earth does not until the next downlink. Skip them
        // so an update continues the mission instead of reversing into finished waypoints.
        const droppedCount = this.trueRover.route.length;
        const wanted = newest.waypoints.length;
        const kept = dropSolvedWaypoints(this.trueRover, newest.waypoints);
        const skipCount = wanted - kept.length;
        const suffix = skipCount > 0 ? `, ${skipCount} already-solved pt(s) skipped` : '';
        newest.status = 'RECEIVED';
        newest.appliedAt = this.simTime;
        this.trueRover.route = kept;
        this.trueRover.targetMaxSpeed = newest.targetMaxSpeed;
        this.trueRover.lastCmdId = newest.id;

        if (kept.length === 0) {
          const why = skipCount > 0 ? `all ${wanted} pt(s) already solved` : `dropped ${droppedCount} old pt(s)`;
          this.addEvent('STOP', `Rover RX CMD #${newest.id} via ${newest.channel}: HALT (${why}).`);
        } else if (droppedCount > 0) {
          this.addEvent(
            'RX_DISCARD',
            `Rover RX CMD #${newest.id} via ${newest.channel}: Loaded ${kept.length} pt(s), discarded ${droppedCount} old pt(s)${suffix}.`
          );
        } else {
          this.addEvent(
            'RX_APPLIED',
            `Rover RX CMD #${newest.id} via ${newest.channel}: Navigating ${kept.length} waypoint(s)${suffix}.`
          );
        }
      }
    }

    // 2. Step True Rover physics on the planet
    this.trueRover = stepRoverPhysics(this.trueRover, this.map, dt, false);
    this.updateMessengerDroneLink(dt / this.simSpeed);

    // Buffered odometry: the driven path is recorded at full rate regardless of heartbeat cadence,
    // so Earth's confirmed trail (and a RETURN along it) never turns into straight-line shortcuts
    const pathLast = this.roverPath[this.roverPath.length - 1];
    if (
      !pathLast ||
      Math.hypot(this.trueRover.x - pathLast.x, this.trueRover.y - pathLast.y) >= 1.8
    ) {
      this.roverPath.push({ x: this.trueRover.x, y: this.trueRover.y });
      if (this.roverPath.length > 1500) {
        this.roverPath.shift();
        this.roverPathSent = Math.max(0, this.roverPathSent - 1);
      }
    }

    // 3. Rover emits periodic downlink telemetry + video frame packets
    if (this.simTime - this.lastTelemetryEmitTime >= HEARTBEAT_REAL_SEC * this.simSpeed) {
      this.lastTelemetryEmitTime = this.simTime;
      const packet: TelemetryPacket = {
        emittedAt: this.simTime,
        arriveAt: Infinity,
        channel: 'HOLD',
        requestedMode: this.channelMode,
        transmittedAt: null,
        oneWayDelay: 0,
        state: cloneRoverState(this.trueRover),
        linkQuality: Math.max(
          0,
          Math.min(1, (this.trueRover.measuredSignalDbm - -118) / (-48 - -118))
        ),
        path: this.roverPath.slice(this.roverPathSent),
      };
      this.roverPathSent = this.roverPath.length;
      if (!this.trueRover.radioLinkOk) this.directMissedTelemetryCount++;
      const overflowBefore = this.messengerDrone.bufferOverflowCount;
      this.messengerDrone.bufferTelemetry(packet);
      if (this.messengerDrone.bufferOverflowCount > overflowBefore) {
        this.addEvent(
          'WARN',
          `Telemetry buffer full: oldest report discarded (${this.messengerDrone.bufferOverflowCount} total).`
        );
      }
      this.routePendingRadioTraffic();
    }

    // 4. Deliver Downlink Telemetry packets arriving at Earth. Variable delays can reorder them:
    // scan the whole queue (the head would block ready packets) and apply only timestamps newer
    // than the current report — Earth's state never travels backwards.
    if (this.downlinkQueue.length > 0) {
      const ready: TelemetryPacket[] = [];
      const pending: TelemetryPacket[] = [];
      for (const pkt of this.downlinkQueue) {
        (pkt.arriveAt <= this.simTime ? ready : pending).push(pkt);
      }
      this.downlinkQueue = pending;
      ready.sort((a, b) => a.arriveAt - b.arriveAt);

      for (const pkt of ready) {
        if (pkt.emittedAt <= this.lastReported.simTime) {
          this.staleTelemetryCount++;
          continue;
        }
        this.lastReported = pkt.state;
        this.lastDownlinkReceivedAt = this.simTime;

        // Buffered odometry first: keeps the confirmed trail dense even with a sparse heartbeat
        let trailShifted = 0;
        for (let i = 0; i < pkt.path.length; i++) {
          const pt = pkt.path[i];
          const pathPt = this.reportedTrail[this.reportedTrail.length - 1];
          if (pathPt && Math.hypot(pt.x - pathPt.x, pt.y - pathPt.y) < 1.8) continue;
          this.reportedTrail.push({
            x: pt.x,
            y: pt.y,
            dbm: pkt.state.measuredSignalDbm,
            overSpeed: pkt.state.overSpeed > 0.04,
          });
          if (this.reportedTrail.length > 1200) {
            this.reportedTrail.shift();
            trailShifted++;
          }
        }
        this.trailIngested = Math.max(0, this.trailIngested - trailShifted);
        this.ingestTrail();

        // Record measured RF reading into Earth's surveyed RF map (strictly delayed!)
        const changed = this.map.recordMeasuredSignal(
          pkt.state.x,
          pkt.state.y,
          pkt.state.measuredSignalDbm
        );
        if (changed) {
          this.measuredRfVersion++;
        }

        // Append to confirmed breadcrumb trail if moved >= 1.8px
        const lastPt = this.reportedTrail[this.reportedTrail.length - 1];
        if (!lastPt || Math.hypot(pkt.state.x - lastPt.x, pkt.state.y - lastPt.y) >= 1.8) {
          this.reportedTrail.push({
            x: pkt.state.x,
            y: pkt.state.y,
            dbm: pkt.state.measuredSignalDbm,
            overSpeed: pkt.state.overSpeed > 0.04,
          });
          if (this.reportedTrail.length > 1200) {
            this.reportedTrail.shift();
          }
        }

        this.pruneConfirmedWaypoints();
      }
    }
  }

  /**
   * A planned point leaves the plan only when a downlink proves it: the rover reports it as solved, the
   * point sat on the ground before that report was emitted, and the rover has since left it. Emitting time
   * matters — a waypoint can be solved, re-planned and solved again while two packets are in flight.
   */
  private pruneConfirmedWaypoints(): void {
    if (this.plannedWaypoints.length === 0) return;
    const reported = this.lastReported;
    const rxAt = this.appliedAtOfLatestReceived();

    const kept: Waypoint[] = [];

    for (const wp of this.plannedWaypoints) {
      const confirmed =
        rxAt !== null &&
        rxAt <= reported.simTime &&
        reported.solvedWaypoints.some((s) => s.id === wp.id && s.x === wp.x && s.y === wp.y) &&
        Math.hypot(wp.x - reported.x, wp.y - reported.y) > WAYPOINT_ARRIVAL_PX * 1.5;
      if (confirmed) {
        this.doneWaypoints.push(wp);
      } else {
        kept.push(wp);
      }
    }

    if (kept.length !== this.plannedWaypoints.length) {
      this.plannedWaypoints = kept;
      this.addEvent('RX_APPLIED', `Earth confirms ${this.doneWaypoints.length} solved pt(s) on the plan.`);
    }
  }

  /** Earth-side receive time of the newest command the reported state can reflect */
  private appliedAtOfLatestReceived(): number | null {
    for (const cmd of this.commandHistory) {
      if (cmd.status === 'RECEIVED' && cmd.appliedAt !== null && cmd.id <= this.lastReported.lastCmdId) {
        return cmd.appliedAt;
      }
    }
    return null;
  }

  // --- Operator Interactive Commands (Automatic Send!) ---

  /**
   * Return to base per click mode. Direct aborts the task and drives straight home; route (append)
   * queues the return behind the plan's end point and fires it once Earth confirms the plan empty;
   * an empty plan fires immediately via the history join below.
   */
  commandRoverHome(mode: 'append' | 'direct' | 'graph' | 'bridge' = 'append'): void {
    if (mode === 'graph' || mode === 'bridge') {
      this.graphReturn();
      return;
    }
    const home = this.map.baseStation;
    if (mode === 'direct') {
      this.returnQueued = false;
      this.plannedWaypoints = [
        { id: this.nextWaypointId++, x: Math.round(home.x), y: Math.round(home.y) },
      ];
      this.transmitRouteCommand(
        `RETURN straight home -> BASE (${Math.round(home.x)}, ${Math.round(home.y)})`
      );
      return;
    }
    if (this.plannedWaypoints.length > 0 && !this.routeEndReached()) {
      if (!this.returnQueued) {
        this.returnQueued = true;
        this.addEvent(
          'TX_SENT',
          'RETURN queued: fires after the route end point, then fastest path home through points.'
        );
      }
      return;
    }
    this.sendReturnViaHistory();
  }

  /** The plan's end point is reached: nothing pending, or every planned point truly solved */
  private routeEndReached(): boolean {
    const solved = this.trueRover.solvedWaypoints;
    for (const wp of this.plannedWaypoints) {
      let hit = false;
      for (const s of solved) {
        if (s.id === wp.id) {
          hit = true;
          break;
        }
      }
      if (!hit) return false;
    }
    return true;
  }

  /**
   * Immediate return payload: join the confirmed history trail at the copy nearest Earth's position
   * estimate, never past the farthest point from the base, and retrace it home. Fresh ids throughout;
   * transmitted as-is and never entering the operator's editable plan.
   */
  private sendReturnViaHistory(): void {
    const home = this.map.baseStation;
    const trail = this.reportedTrail;
    const est = this.prediction.stateAtNow;

    const route: Waypoint[] = [];
    if (Math.hypot(est.x - home.x, est.y - home.y) >= 8) {
      let turn = 0;
      let farD = -1;
      for (let i = 0; i < trail.length; i++) {
        const d = Math.hypot(trail[i].x - home.x, trail[i].y - home.y);
        if (d > farD) {
          farD = d;
          turn = i;
        }
      }
      let minD = Infinity;
      for (let i = 0; i <= turn; i++) {
        const d = Math.hypot(trail[i].x - est.x, trail[i].y - est.y);
        if (d < minD) minD = d;
      }
      let join = 0;
      for (let i = turn; i >= 0; i--) {
        if (Math.hypot(trail[i].x - est.x, trail[i].y - est.y) <= minD + 4) {
          join = i;
          break;
        }
      }
      for (let i = join; i >= 0; i--) {
        route.push({
          id: this.nextWaypointId++,
          x: Math.round(trail[i].x),
          y: Math.round(trail[i].y),
        });
      }
    }
    route.push({ id: this.nextWaypointId++, x: Math.round(home.x), y: Math.round(home.y) });

    this.transmitRouteCommand(
      `RETURN via ${route.length - 1} history pt(s) -> BASE (${Math.round(home.x)}, ${Math.round(home.y)})`,
      route
    );
  }

  /** Set a single direct destination (replaces planned route and auto-sends) */
  setDirectDestination(x: number, y: number): void {
    const cx = Math.max(6, Math.min(505, x));
    const cy = Math.max(6, Math.min(505, y));
    const nodeId = this.joinRouteToNet(cx, cy);
    this.routeNodeIds = [nodeId];
    this.plannedWaypoints = [{ id: this.nextWaypointId++, x: cx, y: cy }];
    this.transmitRouteCommand(`Direct target (${Math.round(cx)}, ${Math.round(cy)})`);
  }

  /** Append a new waypoint to the route and auto-send */
  appendWaypoint(x: number, y: number): void {
    const cx = Math.max(6, Math.min(505, x));
    const cy = Math.max(6, Math.min(505, y));
    const prevId = this.routeNodeIds[this.routeNodeIds.length - 1] ?? null;
    const nodeId = prevId !== null ? this.graph.addNode(cx, cy) : this.joinRouteToNet(cx, cy);
    if (prevId !== null && !this.graph.edgeExists(prevId, nodeId)) {
      this.graph.addEdge(prevId, nodeId);
    }
    this.routeNodeIds.push(nodeId);
    this.plannedWaypoints = [
      ...this.plannedWaypoints,
      { id: this.nextWaypointId++, x: cx, y: cy },
    ];
    this.transmitRouteCommand(
      `Route ${this.plannedWaypoints.length} pts -> (${Math.round(cx)}, ${Math.round(cy)})`
    );
  }

  /** Move an existing route point on the map; optionally send immediately */
  moveWaypoint(id: number, x: number, y: number, autoSend = true): void {
    const cx = Math.max(6, Math.min(505, x));
    const cy = Math.max(6, Math.min(505, y));
    let found = false;
    this.plannedWaypoints = this.plannedWaypoints.map((wp) => {
      if (wp.id === id) {
        found = true;
        return { ...wp, x: cx, y: cy };
      }
      return wp;
    });
    const idx = this.plannedWaypoints.findIndex((wp) => wp.id === id);
    if (found && idx >= 0 && this.routeNodeIds[idx] !== undefined) {
      this.graph.moveNode(this.routeNodeIds[idx], cx, cy);
    }
    if (found && autoSend) {
      this.transmitRouteCommand(`Moved WP -> (${Math.round(cx)}, ${Math.round(cy)})`);
    }
  }

  /** Delete a waypoint and auto-send updated route */
  removeWaypoint(id: number): void {
    const idx = this.plannedWaypoints.findIndex((wp) => wp.id === id);
    const next = this.plannedWaypoints.filter((wp) => wp.id !== id);
    if (next.length === this.plannedWaypoints.length) return;
    if (idx >= 0) {
      const prevId = idx > 0 ? this.routeNodeIds[idx - 1] : null;
      const nextId = idx + 1 < this.routeNodeIds.length ? this.routeNodeIds[idx + 1] : null;
      this.graph.removeNode(this.routeNodeIds[idx]);
      // A route stays continuous: dropping a visit joins its neighbours, unlike a net edit
      if (prevId !== null && nextId !== null && !this.graph.edgeExists(prevId, nextId)) {
        this.graph.addEdge(prevId, nextId);
      }
      this.routeNodeIds.splice(idx, 1);
    }
    this.plannedWaypoints = next;
    this.transmitRouteCommand(
      next.length === 0 ? 'Cleared route (STOP)' : `Removed WP (${next.length} left)`
    );
  }

  /** Clear all waypoints and immediately send STOP command */
  clearRouteAndStop(): void {
    this.plannedWaypoints = [];
    this.routeNodeIds = [];
    this.returnQueued = false;
    this.transmitRouteCommand('HALT / Clear route');
  }

  /** Update commanded flat max speed (0.2 .. 1.0 px/s) and auto-send */
  setTargetMaxSpeed(speedPxPerSec: number): void {
    this.targetMaxSpeed = Math.max(0.2, Math.min(FLAT_MAX_ENGINE_SPEED, speedPxPerSec));
    this.transmitRouteCommand(`Speed cap ${this.targetMaxSpeed.toFixed(2)} px/s`);
  }

  // --- Graph mode (route net) ---

  /** Graph click: navigate to a net node, to a point on an edge, or create a new destination. */
  graphClick(
    x: number,
    y: number,
    nodeHitRadiusMapPx = DEFAULT_GRAPH_HIT_RADIUS_MAP_PX,
    edgeHitRadiusMapPx = DEFAULT_GRAPH_HIT_RADIUS_MAP_PX
  ): void {
    this.bridgePendingNodeId = null;
    const start = this.prediction.stateAtArrival;
    const startPt = { x: start.x, y: start.y };
    const nodeId = this.graphNodeAt(x, y, nodeHitRadiusMapPx);
    if (nodeId !== null) {
      this.graphNavigateToNode(startPt, nodeId);
      return;
    }
    const edgeHit = this.graph.nearestEdge(x, y, edgeHitRadiusMapPx);
    if (edgeHit) {
      const result = this.graph.planRoute(startPt, { x: edgeHit.x, y: edgeHit.y });
      if (!result.ok) {
        this.addEvent('WARN', `GRAPH: ${result.reason}.`);
        return;
      }
      this.graphDestNodeId = null;
      this.graphDestPoint = { x: edgeHit.x, y: edgeHit.y };
      this.transmitGraphRoute(
        result,
        `GRAPH -> SEG (${Math.round(edgeHit.x)}, ${Math.round(edgeHit.y)})`
      );
      return;
    }
    this.graphCreateDestination(startPt, { x, y });
  }

  /** Bridge action, first/second click: pick two nodes to join with an explicit planned edge. */
  graphBridgeClick(
    x: number,
    y: number,
    nodeHitRadiusMapPx = DEFAULT_GRAPH_HIT_RADIUS_MAP_PX
  ): void {
    const nodeId = this.graphNodeAt(x, y, nodeHitRadiusMapPx);
    if (nodeId === null) {
      this.graphBridgeCancel();
      return;
    }
    if (this.bridgePendingNodeId === null) {
      this.bridgePendingNodeId = nodeId;
      const n = this.graph.getOrThrowNode(nodeId);
      this.addEvent('CMD', `GRAPH bridge: from (${Math.round(n.x)}, ${Math.round(n.y)}).`);
      return;
    }
    if (nodeId === this.bridgePendingNodeId) {
      this.graphBridgeCancel();
      return;
    }
    this.graphBridge(this.bridgePendingNodeId, nodeId);
    this.bridgePendingNodeId = null;
  }

  /** Operator bridge: an explicit planned edge between two nodes, never a confirmed trail. */
  graphBridge(aId: number, bId: number): void {
    if (aId === bId) return;
    const a = this.graph.getOrThrowNode(aId);
    const b = this.graph.getOrThrowNode(bId);
    const already = this.graph.edgeIdList().some((id) => {
      const e = this.graph.getEdge(id)!;
      return (e.a === aId && e.b === bId) || (e.a === bId && e.b === aId);
    });
    if (already) {
      this.addEvent('WARN', 'GRAPH bridge: those nodes are already joined.');
      return;
    }
    const labels = this.graph.componentLabels();
    const same = labels.get(aId) === labels.get(bId);
    this.graph.addEdge(aId, bId);
    this.addEvent(
      'CMD',
      `GRAPH bridge: planned edge (${Math.round(a.x)}, ${Math.round(a.y)}) <-> (${Math.round(b.x)}, ${Math.round(b.y)})${same ? ' (same component)' : ' (components joined)'}.`
    );
    this.recompileGraphTask();
  }

  graphBridgeCancel(): void {
    this.bridgePendingNodeId = null;
  }

  /** Graph edit preview: the edge point a modifier-click would insert a junction at. */
  graphInsertPreview(
    x: number,
    y: number,
    edgeHitRadiusMapPx = DEFAULT_GRAPH_HIT_RADIUS_MAP_PX
  ): { x: number; y: number; edgeId: number } | null {
    const hit = this.graph.nearestEdge(x, y, edgeHitRadiusMapPx);
    return hit ? { x: hit.x, y: hit.y, edgeId: hit.edgeId } : null;
  }

  /** Graph edit: insert a junction on the nearest edge at the perpendicular projection. */
  graphInsertOnEdge(
    x: number,
    y: number,
    edgeHitRadiusMapPx = DEFAULT_GRAPH_HIT_RADIUS_MAP_PX
  ): void {
    const hit = this.graph.nearestEdge(x, y, edgeHitRadiusMapPx);
    if (!hit) return;
    const ins = this.graph.insertOnEdge(hit.edgeId, x, y);
    if (!ins) return;
    this.addEvent(
      'CMD',
      `GRAPH edit: junction at (${Math.round(hit.x)}, ${Math.round(hit.y)}) on edge #${hit.edgeId}.`
    );
    this.recompileGraphTask();
  }

  /** Graph edit: move a net node (its incident edges follow); throttled by the caller. */
  graphMoveNode(id: number, x: number, y: number): void {
    this.graph.moveNode(id, x, y);
    this.recompileGraphTask();
  }

  /**
   * After a net edit, re-plan the current destination from the predicted start. An edit that leaves the
   * compiled task unchanged (off-route geometry) sends nothing; a changed task sends a replacement.
   */
  private recompileGraphTask(): void {
    if (this.graphDestNodeId === null && this.graphDestPoint === null) return;
    const startPt = {
      x: this.prediction.stateAtArrival.x,
      y: this.prediction.stateAtArrival.y,
    };
    const result =
      this.graphDestNodeId !== null
        ? this.graph.planRouteToNode(startPt, this.graphDestNodeId)
        : this.graph.planRoute(startPt, this.graphDestPoint!);
    if (!result.ok) {
      this.addEvent('WARN', `GRAPH edit: route to destination lost (${result.reason}).`);
      return;
    }
    const payload = this.compileGraphWaypoints(result.points.slice(1), this.graphTask);
    if (this.sameTaskPoints(payload, this.graphTask)) return;
    if (payload.length === 0) {
      this.addEvent('CMD', 'GRAPH edit: already at the destination, nothing sent.');
      return;
    }
    this.graphTask = payload;
    this.plannedWaypoints = payload;
    this.transmitRouteCommand('GRAPH edit: route updated', payload);
  }

  /** Coordinate equality of two compiled tasks, ignoring visit ids */
  private sameTaskPoints(a: Waypoint[], b: Waypoint[] | null): boolean {
    if (!b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i].x !== b[i].x || a[i].y !== b[i].y) return false;
    }
    return true;
  }

  /**
   * Add a route destination and join it to the closest point of the existing net, inserting a junction
   * when that point is interior. Returns the node backing the destination.
   */
  private joinRouteToNet(x: number, y: number): number {
    const near = this.graph.nearestOnNet(x, y);
    const nodeId = this.graph.addNode(x, y);
    if (near) {
      const attachId = this.materializeNetPoint(near.point);
      if (attachId !== nodeId && !this.graph.edgeExists(attachId, nodeId)) {
        this.graph.addEdge(attachId, nodeId);
      }
    }
    return nodeId;
  }

  /** Fold newly downlinked odometry into the net as confirmed edges, so driven paths stay connectable */
  private ingestTrail(): void {
    const trail = this.reportedTrail;
    if (this.trailIngested > trail.length) this.trailIngested = trail.length;
    if (this.trailIngested >= trail.length) return;
    const from = this.trailIngested > 0 ? trail[this.trailIngested - 1] : null;
    const fresh: Vec2[] = [];
    for (let i = this.trailIngested; i < trail.length; i++) {
      fresh.push({ x: trail[i].x, y: trail[i].y });
    }
    const pts = from ? [{ x: from.x, y: from.y }, ...fresh] : fresh;
    this.graph.addPath(pts, 'confirmed', CONFIRMED_PATH_MIN_SEG_PX);
    this.trailIngested = trail.length;
  }

  /** Graph edit: remove the net node nearest the click (edges incident to it go too). */
  graphRemoveNearestNode(
    x: number,
    y: number,
    nodeHitRadiusMapPx = DEFAULT_GRAPH_HIT_RADIUS_MAP_PX
  ): void {
    const id = this.graphNodeAt(x, y, nodeHitRadiusMapPx);
    if (id === null) return;
    const n = this.graph.getOrThrowNode(id);
    const wasDestination = this.graphDestNodeId === id;
    this.graph.removeNode(id);
    if (wasDestination) {
      this.graphDestNodeId = null;
      this.addEvent(
        'WARN',
        `GRAPH edit: destination node (${Math.round(n.x)}, ${Math.round(n.y)}) removed; the transmitted task is unchanged.`
      );
      return;
    }
    this.addEvent('CMD', `GRAPH edit: removed node (${Math.round(n.x)}, ${Math.round(n.y)}).`);
    this.recompileGraphTask();
  }

  /** Graph RETURN: replace the task and navigate the predicted start to HQ through the net. */
  graphReturn(): void {
    if (this.graph.edgeCount === 0 || this.graph.nodeDegree(this.graph.hqNodeId) === 0) {
      this.addEvent('WARN', 'GRAPH RETURN: no net route to HQ (net empty or HQ disconnected).');
      return;
    }
    const start = this.prediction.stateAtArrival;
    const startPt = { x: start.x, y: start.y };
    const result = this.graph.planRouteToNode(startPt, this.graph.hqNodeId);
    if (!result.ok) {
      this.addEvent('WARN', `GRAPH RETURN: ${result.reason}.`);
      return;
    }
    this.graphDestNodeId = null;
    this.graphDestPoint = null;
    this.transmitGraphRoute(result, 'GRAPH RETURN via net -> BASE');
  }

  private graphCreateDestination(startPt: Vec2, dest: Vec2): void {
    const result = this.graph.planRoute(startPt, dest);
    if (!result.ok) {
      this.addEvent('WARN', `GRAPH: ${result.reason}.`);
      return;
    }
    const attachId = this.materializeNetPoint(result.attachment);
    const destId = this.graph.addNode(dest.x, dest.y);
    this.graph.addEdge(attachId, destId);
    this.graphDestNodeId = destId;
    this.graphDestPoint = null;
    this.transmitGraphRoute(
      result,
      `GRAPH ${this.graph.edgeCount} edges -> DEST (${Math.round(dest.x)}, ${Math.round(dest.y)})`
    );
  }

  private graphNavigateToNode(startPt: Vec2, nodeId: number): void {
    const result = this.graph.planRouteToNode(startPt, nodeId);
    if (!result.ok) {
      this.addEvent('WARN', `GRAPH: ${result.reason}.`);
      return;
    }
    this.graphDestNodeId = nodeId;
    this.graphDestPoint = null;
    const n = this.graph.getOrThrowNode(nodeId);
    this.transmitGraphRoute(result, `GRAPH -> NODE (${Math.round(n.x)}, ${Math.round(n.y)})`);
  }

  /** A planned attachment on an edge interior becomes a real junction node */
  private materializeNetPoint(p: NetPoint): number {
    if (p.kind === 'node') return p.nodeId;
    const ins = this.graph.insertOnEdge(p.edgeId, p.x, p.y);
    return ins ? ins.nodeId : this.graph.getEdge(p.edgeId)!.a;
  }

  /** Compile a planned route into a command snapshot; the rover starts from its actual position. */
  private transmitGraphRoute(result: PlannedRoute, label: string): void {
    const payload = this.compileGraphWaypoints(result.points.slice(1), this.graphTask);
    // Already there: an empty payload would clear the rover's route, so send nothing
    if (payload.length === 0) {
      this.addEvent('CMD', `${label}: already at the destination, nothing sent.`);
      return;
    }
    this.graphTask = payload;
    // Earth's plan mirrors the transmitted task (as append/direct do) so the map draws the route and
    // solved-point pruning can match ids. A graph path lives in the net itself, so the append-route
    // node mapping no longer applies.
    this.plannedWaypoints = payload;
    this.routeNodeIds = [];
    this.transmitRouteCommand(label, payload);
  }

  /**
   * Points unchanged from the previous task keep their visit id so a delayed solved report still skips
   * them; a point matching a reported-solved position is a deliberate revisit and gets a fresh id.
   */
  private compileGraphWaypoints(points: Vec2[], previous: Waypoint[] | null): Waypoint[] {
    const solved = this.lastReported.solvedWaypoints;
    const out: Waypoint[] = [];
    for (const pt of points) {
      const x = Math.max(6, Math.min(505, Math.round(pt.x)));
      const y = Math.max(6, Math.min(505, Math.round(pt.y)));
      const prev = previous
        ? previous.find((w) => Math.hypot(w.x - x, w.y - y) <= GRAPH_ID_REUSE_PX)
        : undefined;
      const revisit = solved.some((s) => Math.hypot(s.x - x, s.y - y) <= SOLVED_MATCH_PX);
      out.push({ id: prev && !revisit ? prev.id : this.nextWaypointId++, x, y });
    }
    return out;
  }

  /** Net node nearest a map point within a map-space radius, or null. */
  graphNodeAt(
    x: number,
    y: number,
    hitRadiusMapPx = DEFAULT_GRAPH_HIT_RADIUS_MAP_PX
  ): number | null {
    let best = hitRadiusMapPx;
    let bestId: number | null = null;
    for (const id of this.graph.nodeIdList()) {
      const n = this.graph.getOrThrowNode(id);
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < best) {
        best = d;
        bestId = id;
      }
    }
    return bestId;
  }

  /** Net seed: HQ plus a rover anchor when it is far enough away, joined by a planned edge. */
  private seedGraph(): RouteGraph {
    const g = new RouteGraph(this.map.baseStation);
    const anchor = this.lastReported;
    const hq = this.map.baseStation;
    if (Math.hypot(anchor.x - hq.x, anchor.y - hq.y) > MIN_SEED_SEPARATION_PX) {
      const anchorId = g.addNode(anchor.x, anchor.y);
      g.addEdge(g.hqNodeId, anchorId);
    }
    return g;
  }

  /** Package a route command, then resolve its selected channel without changing older packets. */
  private transmitRouteCommand(label: string, route: Waypoint[] = this.plannedWaypoints): void {
    const packet: CommandPacket = {
      id: this.nextCmdId++,
      channel: 'HOLD',
      requestedMode: this.channelMode,
      sentAt: this.simTime,
      transmittedAt: null,
      oneWayDelay: 0,
      arriveAt: Infinity,
      waypoints: cloneWaypoints(route),
      targetMaxSpeed: this.targetMaxSpeed,
      status: 'IN_FLIGHT',
      appliedAt: null,
      label,
    };

    this.uplinkQueue.push(packet);
    this.commandHistory.unshift(packet);
    if (this.commandHistory.length > 120) this.commandHistory.length = 120;
    this.addEvent('TX_SENT', `TX CMD #${packet.id}: ${label} (${packet.requestedMode} selected).`);
    this.routePendingRadioTraffic();
    this.prediction = this.computePrediction();
  }

  /**
   * Forward-predicts from Earth's `lastReported` state through transmitted commands up to the
   * selected channel's next-message arrival time; unavailable modes retain the direct-radio forecast.
   */
  computePrediction(): PredictionResult {
    const tNow = this.simTime;
    const predictionChannel = this.resolveRadioChannel(this.channelMode);
    const nextOwlt =
      predictionChannel === 'SPACE'
        ? getSpaceRadioOneWaySec(this.simTime)
        : predictionChannel === 'DRONE'
          ? getMessengerDroneOneWaySec(this.currentLinkDistPx)
          : this.linkOwlt(this.trueRover.x, this.trueRover.y);
    const tArrival = tNow + nextOwlt;
    const tStart = this.lastReported.simTime;

    // Collect all commands known to Earth that were sent and arrive in (tStart, tArrival]
    // and haven't already been applied in lastReported!
    const relevantCmds = this.commandHistory
      .filter(
        (c) =>
          c.id > this.lastReported.lastCmdId &&
          c.arriveAt > tStart - 0.001 &&
          c.arriveAt <= tArrival + 0.001
      )
      .sort((a, b) => a.arriveAt - b.arriveAt || a.id - b.id);

    let simState = cloneRoverState(this.lastReported);
    let stateAtNow = cloneRoverState(this.lastReported);
    let capturedNow = false;
    let cmdCursor = 0;

    const trajectory: PredictionResult['trajectory'] = [
      { x: simState.x, y: simState.y, t: simState.simTime, phase: 'to_now' },
    ];

    const totalHorizon = Math.max(0, tArrival - tStart);
    const maxIter = Math.min(700, Math.ceil(totalHorizon / PREDICTOR_DT) + 4);

    for (let iter = 0; iter < maxIter && simState.simTime < tArrival - 1e-4; iter++) {
      const remaining = tArrival - simState.simTime;
      const dt = Math.min(PREDICTOR_DT, remaining);
      const nextT = simState.simTime + dt;

      // Apply any in-flight command whose arrival time falls within this step, skipping solved points so
      // the forecast follows the same route the rover will actually drive
      while (cmdCursor < relevantCmds.length && relevantCmds[cmdCursor].arriveAt <= nextT + 1e-4) {
        const cmd = relevantCmds[cmdCursor++];
        simState.route = dropSolvedWaypoints(simState, cmd.waypoints);
        simState.targetMaxSpeed = cmd.targetMaxSpeed;
        simState.lastCmdId = cmd.id;
      }

      simState = stepRoverPhysics(simState, this.map, dt, true);

      if (!capturedNow && simState.simTime >= tNow - 1e-4) {
        stateAtNow = cloneRoverState(simState);
        capturedNow = true;
      }

      if (iter % 2 === 0 || simState.simTime >= tArrival - 1e-3) {
        trajectory.push({
          x: simState.x,
          y: simState.y,
          t: simState.simTime,
          phase: simState.simTime <= tNow ? 'to_now' : 'to_arrival',
        });
      }
    }

    if (!capturedNow) {
      stateAtNow = cloneRoverState(simState);
    }

    return {
      arrivalTime: tArrival,
      stateAtNow,
      stateAtArrival: simState,
      trajectory,
    };
  }
}
