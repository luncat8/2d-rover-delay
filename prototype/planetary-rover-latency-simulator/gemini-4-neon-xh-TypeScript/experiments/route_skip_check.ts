// owns: headless check that an updated command continues the mission instead of re-solving finished points
// edit for: route-progress invariants (solved skip, confirmation pruning, return path)

import { MissionSimulation } from '../src/sim/engine';
import { stepRoverPhysics } from '../src/sim/physics';

const sim = new MissionSimulation(4207);
sim.simSpeed = 1;
sim.targetMaxSpeed = 1.0;

function advance(seconds: number): void {
	const dt = 0.1;
	for (let t = 0; t < seconds; t += dt) sim.tick(dt / sim.simSpeed);
}

const print = (tag: string): void => {
	console.log(
		`${tag} t=${sim.simTime.toFixed(0)} planned=${sim.plannedWaypoints.map((w) => w.id)} ` +
			`done=${sim.doneWaypoints.map((w) => w.id)} route=${sim.trueRover.route.map((w) => w.id)} ` +
			`solved=${sim.trueRover.solvedWaypoints.map((w) => w.id).join('|')} pos=${sim.trueRover.x.toFixed(1)},${sim.trueRover.y.toFixed(1)}`
	);
};

// three points ahead of the landing site
const sx = sim.trueRover.x;
const sy = sim.trueRover.y;
sim.appendWaypoint(sx + 12, sy);
sim.appendWaypoint(sx + 24, sy);
sim.appendWaypoint(sx + 36, sy);
print('start');

let backwardsSteps = 0;
let lastX = sim.trueRover.x;

let reSolved = 0;
let solvedHigh = 0;

for (let i = 0; i < 6000; i++) {
	advance(0.1);
	// rover physically moving back toward the landing site is the defect we are guarding
	// a shrinking solved list would mean a point was re-opened and driven again
	if (sim.trueRover.solvedWaypoints.length < solvedHigh) reSolved++;
	solvedHigh = Math.max(solvedHigh, sim.trueRover.solvedWaypoints.length);
	const dx = sim.trueRover.x - lastX;
	if (dx < -0.01 && sim.trueRover.speed > 0.05) backwardsSteps++;
	lastX = sim.trueRover.x;

	// operator nudges the last point every so often, exactly like a drag-to-reroute
	if (i === 900) {
		const last = sim.plannedWaypoints[sim.plannedWaypoints.length - 1];
		if (last) sim.moveWaypoint(last.id, sx + 40, sy + 6, true);
		print('after-move');
	}
	if (i === 1800 && sim.plannedWaypoints.length > 0) {
		sim.appendWaypoint(sx + 40, sy + 18);
		print('after-append');
	}
}

print('end');
console.log(`backwards_steps=${backwardsSteps} solved_list_regressions=${reSolved}`);

// same route replays identically through the predictor (no in-place mutation of shared state)
const probe = new MissionSimulation(4207);
const before = probe.trueRover.solvedWaypoints.length;
const base = probe.lastReported;
stepRoverPhysics(base, probe.map, 0.1, true);
console.log(`shared_ids_untouched=${base.solvedWaypoints.length === before}`);

// return command retraces confirmed history as a payload; the operator's plan stays untouched
const ret = new MissionSimulation(4207);
ret.targetMaxSpeed = 1.0;
ret.appendWaypoint(ret.trueRover.x + 10, ret.trueRover.y);
ret.appendWaypoint(ret.trueRover.x + 20, ret.trueRover.y);
for (let t = 0; t < 900; t += 0.1) ret.tick(0.1);
const oldDone = ret.doneWaypoints.map((w) => w.id);
const planBefore = ret.plannedWaypoints.map((w) => w.id);
ret.commandRoverHome();
const retRoute = ret.commandHistory[0].waypoints;
const ids = retRoute.map((w) => w.id);
const keepsPlan =
	JSON.stringify(ret.plannedWaypoints.map((w) => w.id)) === JSON.stringify(planBefore);
console.log(`return_route_pts=${ids.length} return_old_done=${oldDone} fresh=${ids.every((id) => !oldDone.includes(id))} return_keeps_plan=${keepsPlan}`);
console.log(`return_last_is_base=${Math.round(retRoute[retRoute.length - 1].x)},${Math.round(retRoute[retRoute.length - 1].y)} base=${Math.round(ret.map.baseStation.x)},${Math.round(ret.map.baseStation.y)}`);

// history retrace: payload mirrors the confirmed trail from the join point down to the start
const trail = ret.reportedTrail;
const route = retRoute;
let joinIdx = -1;
for (let i = trail.length - 1; i >= 0; i--) {
	if (route[0].x === Math.round(trail[i].x) && route[0].y === Math.round(trail[i].y)) {
		joinIdx = i;
		break;
	}
}
let followsHistory = joinIdx >= 0 && route.length === joinIdx + 2;
for (let i = 0; followsHistory && i <= joinIdx; i++) {
	const rp = route[i];
	const tp = trail[joinIdx - i];
	if (rp.x !== Math.round(tp.x) || rp.y !== Math.round(tp.y)) followsHistory = false;
}
let trailMaxGap = 0;
for (let i = 1; i < trail.length; i++) {
	trailMaxGap = Math.max(
		trailMaxGap,
		Math.hypot(trail[i].x - trail[i - 1].x, trail[i].y - trail[i - 1].y)
	);
}
const lastIsBase =
	Math.round(route[route.length - 1].x) === Math.round(ret.map.baseStation.x) &&
	Math.round(route[route.length - 1].y) === Math.round(ret.map.baseStation.y);
const freshIds = ids.every((id) => !oldDone.includes(id));
console.log(
	`return_follows_history=${followsHistory} join_idx=${joinIdx} trail_points=${trail.length} ` +
		`trail_max_gap=${trailMaxGap.toFixed(2)} return_fresh=${freshIds} return_base=${lastIsBase}`
);

// a second RETURN mid-retrace must continue home: its leading points must not march away from the base
for (let k = 0; k < 40; k++) ret.tick(0.1);
ret.commandRoverHome();
const route2 = ret.commandHistory[0].waypoints;
const homePt = ret.map.baseStation;
const dHome = (p: { x: number; y: number }): number =>
	Math.hypot(p.x - homePt.x, p.y - homePt.y);
const d0 = dHome(route2[0]);
let awayJump = false;
for (let i = 1; i <= Math.min(8, route2.length - 1); i++) {
	if (dHome(route2[i]) - d0 > 6) {
		awayJump = true;
		break;
	}
}
const continuesHome = !awayJump;
console.log(
	`repress_continues_home=${continuesHome} repress_pts=${route2.length} ` +
		`repress_first_home_dist=${d0.toFixed(1)}`
);

// route mode: RETURN queues behind a pending plan and fires once Earth confirms the end point
const q = new MissionSimulation(4207);
q.targetMaxSpeed = 1.0;
q.appendWaypoint(q.trueRover.x + 10, q.trueRover.y);
q.appendWaypoint(q.trueRover.x + 20, q.trueRover.y);
const qCmds = q.commandHistory.length;
q.commandRoverHome('append');
const queuedSilent = q.commandHistory.length === qCmds && q.plannedWaypoints.length === 2;
let firedLabel = '';
for (let t = 0; t < 3000 && !firedLabel; t += 0.1) {
	q.tick(0.1);
	const newest = q.commandHistory[0];
	if (q.commandHistory.length > qCmds && newest.label.startsWith('RETURN via')) {
		firedLabel = newest.label;
	}
}
const queuedFired = firedLabel !== '';
console.log(`route_queued_silent=${queuedSilent} route_return_fired=${queuedFired} label="${firedLabel}"`);

// direct mode: RETURN aborts the task and sends a single point straight home
const dm = new MissionSimulation(4207);
dm.targetMaxSpeed = 1.0;
dm.appendWaypoint(dm.trueRover.x + 10, dm.trueRover.y);
dm.commandRoverHome('direct');
const dRoute = dm.commandHistory[0].waypoints;
const directHome = dm.map.baseStation;
const straightHome =
	dRoute.length === 1 &&
	Math.round(dRoute[0].x) === Math.round(directHome.x) &&
	Math.round(dRoute[0].y) === Math.round(directHome.y);
const taskAborted =
	dm.plannedWaypoints.length === 1 &&
	Math.round(dm.plannedWaypoints[0].x) === Math.round(directHome.x) &&
	Math.round(dm.plannedWaypoints[0].y) === Math.round(directHome.y);
console.log(`direct_straight_home=${straightHome} direct_aborts_task=${taskAborted}`);

const returnPass =
	followsHistory &&
	trailMaxGap <= 4 &&
	freshIds &&
	lastIsBase &&
	keepsPlan &&
	continuesHome &&
	queuedSilent &&
	queuedFired &&
	straightHome &&
	taskAborted &&
	trail.length > 5;
console.log(`return_pass=${returnPass}`);

// A planned point the rover already solved (downlink not back yet) dragged elsewhere must be honoured
const drag = new MissionSimulation(4207);
drag.targetMaxSpeed = 1.0;
const dx0 = drag.trueRover.x;
const dy0 = drag.trueRover.y;
drag.setDirectDestination(dx0 + 8, dy0);
drag.appendWaypoint(dx0 + 8, dy0 + 26);
const targetId = drag.plannedWaypoints[0].id;

// stop the moment the rover has solved it but Earth still believes it is pending
let caught = false;
for (let t = 0; t < 900 && !caught; t += 0.1) {
	drag.tick(0.1);
	const solved = drag.trueRover.solvedWaypoints.some((s) => s.id === targetId);
	caught = solved && drag.plannedWaypoints.some((w) => w.id === targetId);
}
drag.moveWaypoint(targetId, dx0 + 8, dy0 + 44, true);
for (let t = 0; t < 1800; t += 0.1) drag.tick(0.1);
const honoured = drag.trueRover.solvedWaypoints.some((s) => s.id === targetId && s.y > dy0 + 38);
console.log(`gap_caught=${caught} dragged_goal_honoured=${honoured} y=${drag.trueRover.y.toFixed(1)}`);

if (!returnPass) process.exit(1);

// Marker layout: 3 views stay separate, co-located ones collapse to dots with a stated suffix
import { planRoverMarkers, RoverMarkerInput } from '../src/sim/roverMarkers';

function pillOverlaps(plan: ReturnType<typeof planRoverMarkers>): number {
	const rects = plan
		.filter((m) => !m.dot)
		.map((m) => ({ x: m.labelX - 4, y: m.labelY, w: m.labelW, h: 12 }));
	let hits = 0;
	for (let i = 0; i < rects.length; i++) {
		for (let j = i + 1; j < rects.length; j++) {
			const a = rects[i];
			const b = rects[j];
			if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hits++;
		}
	}
	return hits;
}

const apart: RoverMarkerInput[] = [
	{ kind: 'reported', x: 120, y: 120, heading: 0, label: 'RPT -12s' },
	{ kind: 'predicted', x: 150, y: 130, heading: 0.4, label: 'PRED +8s' },
	{ kind: 'truth', x: 96, y: 168, heading: 1.1, label: 'REAL' },
];
const planApart = planRoverMarkers(apart, 0.8, 400);
console.log(
	`apart_triangles=${planApart.filter((m) => !m.dot).length} apart_dots=${planApart.filter((m) => m.dot).length} ` +
		`pill_overlaps=${pillOverlaps(planApart)}`
);

const together: RoverMarkerInput[] = [
	{ kind: 'reported', x: 200, y: 200, heading: 0, label: 'RPT -12s' },
	{ kind: 'predicted', x: 200.6, y: 200.4, heading: 0, label: 'PRED +8s' },
	{ kind: 'truth', x: 200, y: 200, heading: 0, label: 'REAL' },
];
const planTogether = planRoverMarkers(together, 1, 512);
const kept = planTogether.filter((m) => !m.dot);
console.log(
	`together_triangles=${kept.length} together_dots=${planTogether.filter((m) => m.dot).length} ` +
		`label="${kept[0] ? kept[0].label : ''}" pill_overlaps=${pillOverlaps(planTogether)}`
);

const corner: RoverMarkerInput[] = [
	{ kind: 'reported', x: 508, y: 508, heading: 0, label: 'RPT -40s' },
	{ kind: 'predicted', x: 506, y: 506, heading: 0, label: 'PRED +40s' },
];
const planCorner = planRoverMarkers(corner, 1, 512);
console.log(
	`corner_clamped=${planCorner.filter((m) => !m.dot).every((m) => m.labelX >= 4 && m.labelX + m.labelW <= 508 && m.labelY + 12 <= 508)}`
);
