// owns: headless checks for out-of-order packet guards (plan 0.4)
// edit for: stale telemetry / stale command scenarios

import { MissionSimulation } from '../src/sim/engine';
import { CommandPacket, RoverState, TelemetryPacket } from '../src/sim/types';

const sim = new MissionSimulation(4207);
sim.simSpeed = 1;

const advance = (seconds: number): void => {
	const dt = 0.1;
	for (let t = 0; t < seconds; t += dt) sim.tick(dt / sim.simSpeed);
};

// --- Scenario 1: an older telemetry packet arrives after a newer one ---
const base = sim.lastReported;
const mkReport = (stamp: number, x: number, arriveAt: number): TelemetryPacket => {
	const state: RoverState = { ...base, simTime: stamp, x };
	return {
		emittedAt: stamp,
		arriveAt,
		channel: 'DIRECT',
		requestedMode: 'DIRECT',
		transmittedAt: arriveAt - 1,
		oneWayDelay: 1,
		state,
		linkQuality: 1,
		path: [],
	};
};
const older = mkReport(base.simTime + 100, 11, sim.simTime + 0.2);
const newer = mkReport(base.simTime + 200, 500, sim.simTime + 0.1);
// emission order: older first, but it lands later (variable delay inverted the pair)
sim.downlinkQueue.push(older, newer);

advance(0.5);
const reverted = sim.lastReported.simTime !== base.simTime + 200 || sim.lastReported.x !== 500;
console.log(
	`telemetry_out_of_order_applied_newer=${sim.lastReported.simTime === base.simTime + 200} ` +
		`state_reverted=${reverted} stale_skips=${sim.staleTelemetryCount}`
);

// --- Scenario 2: an older command arrives after a newer one was applied ---
const sim2 = new MissionSimulation(4207);
sim2.simSpeed = 1;
const rx = sim2.trueRover.x;
const ry = sim2.trueRover.y;
const advance2 = (seconds: number): void => {
	const dt = 0.1;
	for (let t = 0; t < seconds; t += dt) sim2.tick(dt / sim2.simSpeed);
};

const mkCmd = (id: number, wpId: number, wpX: number, arriveAt: number): CommandPacket => ({
	id,
	channel: 'DIRECT',
	requestedMode: 'DIRECT',
	sentAt: sim2.simTime - 1,
	transmittedAt: sim2.simTime - 1,
	oneWayDelay: 1,
	arriveAt,
	waypoints: [{ id: wpId, x: wpX, y: ry }],
	targetMaxSpeed: 1.0,
	status: 'IN_FLIGHT',
	appliedAt: null,
	label: `crafted #${id}`,
});
const cmdNew = mkCmd(10, 501, rx + 8, sim2.simTime + 0.05);
const cmdStale = mkCmd(9, 502, rx - 8, sim2.simTime + 0.15);
sim2.uplinkQueue.push(cmdNew, cmdStale);

advance2(0.5);
const routeIds = sim2.trueRover.route.map((w) => w.id);
console.log(
	`cmd_last=${sim2.trueRover.lastCmdId} stale_status=${cmdStale.status} ` +
		`route_kept_new=${routeIds.includes(501)} route_has_stale=${routeIds.includes(502)} ` +
		`new_status=${cmdNew.status}`
);

const pass =
	!reverted &&
	sim.staleTelemetryCount >= 1 &&
	sim2.trueRover.lastCmdId === 10 &&
	cmdStale.status === 'SUPERSEDED' &&
	routeIds.includes(501) &&
	!routeIds.includes(502);
console.log(`pass=${pass}`);
if (!pass) process.exit(1);
