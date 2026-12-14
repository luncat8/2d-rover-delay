// owns: headless checks for messenger-drone timing, dispatch and payload handoff
// edit for: availability, outage buffering and round-trip delivery

import { MissionSimulation } from '../src/sim/engine';
import {
	MESSENGER_DRONE_AUTO_DELAY_REAL_SEC,
	MESSENGER_DRONE_TELEMETRY_BUFFER_CAPACITY,
	MessengerDrone,
} from '../src/sim/messengerDrone';
import { getMessengerDroneOneWaySec } from '../src/sim/radio';
import { getWeatherFactor, SOL_DURATION_SEC } from '../src/sim/solar';
import { MAP_SIZE, TelemetryPacket } from '../src/sim/types';

let failures = 0;
function check(name: string, condition: boolean, detail = ''): void {
	if (condition) {
		console.log(`ok ${name}`);
	} else {
		failures++;
		console.log(`FAIL ${name} ${detail}`);
	}
}

function approx(a: number, b: number, eps = 1e-6): boolean {
	return Math.abs(a - b) <= eps;
}

function forceDirectLinkDown(sim: MissionSimulation): void {
	sim.map.getTrueSignalDbm = () => -130;
	sim.trueRover.radioLinkOk = false;
}

function advanceReal(sim: MissionSimulation, seconds: number): void {
	const step = 0.05;
	for (let t = 0; t < seconds; t += step) sim.tick(step);
}

function report(sim: MissionSimulation, emittedAt: number): TelemetryPacket {
	return {
		emittedAt,
		arriveAt: Infinity,
		channel: 'HOLD',
		requestedMode: 'AUTO',
		transmittedAt: null,
		oneWayDelay: 0,
		state: sim.lastReported,
		linkQuality: 1,
		path: [],
	};
}

const diag = MAP_SIZE * Math.SQRT2;
check('drone_full_map_flight_50s', approx(getMessengerDroneOneWaySec(diag), 50));
check('drone_half_map_flight_25s', approx(getMessengerDroneOneWaySec(diag / 2), 25));

const sample = new MissionSimulation(4207);
const buffer = new MessengerDrone();
for (let i = 0; i < MESSENGER_DRONE_TELEMETRY_BUFFER_CAPACITY + 2; i++) {
	buffer.bufferTelemetry(report(sample, i));
}
check('buffer_bounded', buffer.telemetryBuffer.length === MESSENGER_DRONE_TELEMETRY_BUFFER_CAPACITY);
check('buffer_drops_oldest', buffer.telemetryBuffer[0].emittedAt === 2);
check('buffer_overflow_count', buffer.bufferOverflowCount === 2);

const transfer = new MessengerDrone();
transfer.bufferTelemetry(report(sample, 77));
transfer.launch(100, { x: 3, y: 4 }, 10, 1, 'MANUAL');
check('drone_outbound_phase', transfer.mission?.phase === 'OUTBOUND');
check('drone_waits_for_pickup', transfer.advance(109.9) === null);
check('drone_pickup_switches_phase', transfer.advance(110) === null && transfer.mission?.phase === 'RETURNING');
check(
	'drone_payload_is_channelled',
	transfer.mission?.telemetry.length === 1 &&
		transfer.mission.telemetry[0].channel === 'DRONE' &&
		transfer.mission.telemetry[0].arriveAt === 120
);
check('drone_waits_for_return', transfer.advance(119.9) === null);
const returned = transfer.advance(120);
check('drone_returns_payload', returned?.length === 1 && transfer.mission === null);

const manual = new MissionSimulation(4207);
manual.simSpeed = 1;
manual.paused = true;
forceDirectLinkDown(manual);
manual.appendWaypoint(manual.trueRover.x + 35, manual.trueRover.y + 20);
manual.appendWaypoint(manual.trueRover.x + 60, manual.trueRover.y + 40);
const held = [...manual.uplinkQueue];
const startedAt = manual.simTime;
const oneWaySec = getMessengerDroneOneWaySec(manual.currentLinkDistPx);
check('commands_hold_without_link', held.length === 2 && held.every((cmd) => cmd.channel === 'HOLD' && !Number.isFinite(cmd.arriveAt)));
check('manual_drone_launches', manual.launchMessengerDrone());
const mission = manual.messengerDrone.mission!;
check('manual_drone_mode', mission.launchMode === 'MANUAL');
check('manual_batches_pending_commands', mission.commandCount === 2);
check('drone_flight_time_matches_distance', approx(mission.pickupAt - startedAt, oneWaySec));
check(
	'drone_assigns_every_held_command',
	manual.uplinkQueue.every(
		(cmd) => cmd.channel === 'DRONE' && approx(cmd.arriveAt, mission.pickupAt) && approx(cmd.oneWayDelay, oneWaySec)
	)
);
check('manual_busy_refused', !manual.launchMessengerDrone());
check('manual_busy_warns', manual.commsLog[0]?.kind === 'WARN');
manual.paused = false;
const reportedBeforeReturn = manual.lastReported.simTime;
advanceReal(manual, Math.max(1, mission.returnAt - startedAt + 0.5));
check('drone_command_applied', manual.trueRover.lastCmdId === held[1].id);
check('drone_newest_command_wins', held[0].status === 'SUPERSEDED' && held[1].status === 'RECEIVED');
check('drone_telemetry_returns', manual.lastReported.simTime > reportedBeforeReturn);
check('drone_return_logged', manual.commsLog.some((event) => event.message.includes('DRONE returned')));

const directUp = new MissionSimulation(4207);
directUp.paused = true;
check('manual_direct_up_refused', !directUp.launchMessengerDrone());
check('manual_direct_up_warns', directUp.commsLog[0]?.kind === 'WARN');

let badWeatherTime = 0;
for (let sol = 1; sol <= 30; sol++) {
	const time = (sol - 1) * SOL_DURATION_SEC + 1;
	if (getWeatherFactor(time) > 4) {
		badWeatherTime = time;
		break;
	}
}
const badWeather = new MissionSimulation(4207);
badWeather.paused = true;
badWeather.simTime = badWeatherTime;
forceDirectLinkDown(badWeather);
check('bad_weather_anchor_found', badWeather.currentWeatherFactor > 4);
check('manual_bad_weather_refused', !badWeather.launchMessengerDrone());
check('manual_bad_weather_warns', badWeather.commsLog[0]?.kind === 'WARN');

const automatic = new MissionSimulation(4207);
automatic.simSpeed = 10;
forceDirectLinkDown(automatic);
advanceReal(automatic, MESSENGER_DRONE_AUTO_DELAY_REAL_SEC - 0.15);
check('auto_waits_three_real_seconds', automatic.messengerDrone.mission === null);
advanceReal(automatic, 0.3);
check('auto_dispatches_after_outage', automatic.messengerDrone.mission?.launchMode === 'AUTO');
check('auto_launches_with_reports', automatic.messengerDrone.telemetryBuffer.length > 0);

const badAuto = new MissionSimulation(4207);
badAuto.simSpeed = 1;
badAuto.simTime = badWeatherTime;
forceDirectLinkDown(badAuto);
advanceReal(badAuto, MESSENGER_DRONE_AUTO_DELAY_REAL_SEC + 0.5);
check('auto_weather_gate', badAuto.messengerDrone.mission === null);

const recovering = new MissionSimulation(4207);
recovering.simSpeed = 1;
forceDirectLinkDown(recovering);
advanceReal(recovering, 2.3);
check('outage_telemetry_buffered', recovering.messengerDrone.telemetryBuffer.length > 0);
recovering.map.getTrueSignalDbm = () => -40;
advanceReal(recovering, 0.15);
check('link_recovery_flushes_buffer', recovering.messengerDrone.telemetryBuffer.length === 0);
check(
	'link_recovery_uses_direct_channel',
	recovering.downlinkQueue.length > 0 && recovering.downlinkQueue.every((packet) => packet.channel === 'DIRECT')
);
check('link_recovery_clears_outage_clock', recovering.messengerDrone.directOutageRealSec === 0);

console.log(`drone_pass=${failures === 0}`);
if (failures > 0) process.exit(1);
