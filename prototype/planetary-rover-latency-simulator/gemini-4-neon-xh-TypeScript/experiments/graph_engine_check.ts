// owns: headless checks for graph routes, gestures and command snapshots
// edit for: graph seeding, click routing, zoom-scaled picks, RETURN and net lifetime

import { MissionSimulation } from '../src/sim/engine';
import {
  cssPixelsToMapRadius,
  GRAPH_EDGE_PICK_RADIUS_CSS_PX,
  GRAPH_NODE_DRAG_THRESHOLD_CSS_PX,
  GRAPH_NODE_PICK_RADIUS_CSS_PX,
  mapDeltaExceedsCssRadius,
} from '../src/sim/graphHitTesting';
import { MAP_SIZE } from '../src/sim/types';

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
	if (cond) {
		console.log(`ok ${name}`);
	} else {
		failures++;
		console.log(`FAIL ${name} ${detail}`);
	}
}

function approx(a: number, b: number, eps = 1): boolean {
	return Math.abs(a - b) <= eps;
}

function advance(sim: MissionSimulation, seconds: number): void {
	const dt = 0.1;
	for (let t = 0; t < seconds; t += dt) sim.tick(dt / sim.simSpeed);
}

function buildPickNet(sim: MissionSimulation) {
	const hqId = sim.graph.hqNodeId;
	const hq = sim.graph.getOrThrowNode(hqId);
	for (const id of sim.graph.edgeIdList()) sim.graph.removeEdge(id);
	for (const id of sim.graph.nodeIdList()) {
		if (id !== hqId) sim.graph.removeNode(id);
	}
	const endX = hq.x + 180 < MAP_SIZE ? hq.x + 180 : hq.x - 180;
	const endId = sim.graph.addNode(endX, hq.y);
	sim.graph.addEdge(hqId, endId);
	return {
		hqId,
		hq,
		endId,
		end: sim.graph.getOrThrowNode(endId),
		midpoint: { x: (hq.x + endX) / 2, y: hq.y },
	};
}

const sim = new MissionSimulation(4207);
sim.simSpeed = 1;
sim.targetMaxSpeed = 1.0;

// --- net seed ---
const hq = sim.map.baseStation;
const anchorDist = Math.hypot(sim.lastReported.x - hq.x, sim.lastReported.y - hq.y);
const seededNodes = anchorDist > 16 ? 2 : 1;
check('seed_hq_node', sim.graph.hqNodeId === 0);
check('seed_anchor', sim.graph.nodeCount === seededNodes, `dist=${anchorDist.toFixed(1)}`);
check('seed_edge', sim.graph.edgeCount === (seededNodes === 2 ? 1 : 0));

// --- graph click creates a destination and a planned spur ---
const nodesBefore = sim.graph.nodeCount;
const edgesBefore = sim.graph.edgeCount;
const cmdsBefore = sim.commandHistory.length;
const dest = { x: hq.x + 180, y: hq.y + 140 };
sim.graphClick(dest.x, dest.y);
check('click_creates_node', sim.graph.nodeCount === nodesBefore + 1);
check('click_creates_spur', sim.graph.edgeCount === edgesBefore + 1);
check('click_sets_dest', sim.graphDestNodeId !== null);
check('click_transmits', sim.commandHistory.length === cmdsBefore + 1);
const task = sim.graphTask ?? [];
check('click_task_ends_at_dest', approx(task[task.length - 1].x, dest.x) && approx(task[task.length - 1].y, dest.y));
check('click_label', sim.commandHistory[0].label.startsWith('GRAPH'));

// --- the rover receives the snapshot and drives it ---
advance(sim, 200);
check('graph_cmd_received', sim.commandHistory[0].status === 'RECEIVED');
const distAfter = Math.hypot(sim.trueRover.x - dest.x, sim.trueRover.y - dest.y);
check('rover_drives_route', distAfter < Math.hypot(sim.lastReported.x - dest.x, sim.lastReported.y - dest.y) + 1);

// --- net survives STOP and RETURN (the driven trail keeps adding confirmed nodes in between) ---
const destNodeId = sim.graphDestNodeId!;
sim.clearRouteAndStop();
check('net_survives_stop', sim.graph.nodeIdList().includes(destNodeId));
const cmdsBeforeReturn = sim.commandHistory.length;
sim.graphReturn();
check('net_survives_return', sim.graph.nodeIdList().includes(destNodeId));
check('return_transmits', sim.commandHistory.length === cmdsBeforeReturn + 1);
const returnTask = sim.graphTask ?? [];
check(
	'return_ends_home',
	approx(returnTask[returnTask.length - 1].x, hq.x) && approx(returnTask[returnTask.length - 1].y, hq.y)
);

// --- reset reseeds a fresh net ---
sim.reset(4207);
check(
	'reset_reseeds',
	sim.graph.nodeCount === seededNodes && sim.graph.edgeCount === (seededNodes === 2 ? 1 : 0)
);
check('reset_clears_task', sim.graphDestNodeId === null && sim.graphTask === null);

// --- RETURN with HQ disconnected is an explicit no-path ---
for (const id of [...sim.graph.edgeIdList()]) {
	const e = sim.graph.getEdge(id)!;
	if (e.a === sim.graph.hqNodeId || e.b === sim.graph.hqNodeId) sim.graph.removeEdge(id);
}
const cmdsBeforeWarn = sim.commandHistory.length;
sim.graphReturn();
check('return_no_path_silent', sim.commandHistory.length === cmdsBeforeWarn);
check(
	'return_no_path_warn',
	sim.commsLog.some((ev) => ev.kind === 'WARN' && ev.message.includes('GRAPH RETURN'))
);

// --- clicking an existing node navigates without a new spur ---
const g = new MissionSimulation(4207);
const target = g.graph.nodeIdList().find((id) => id !== g.graph.hqNodeId)!;
const tn = g.graph.getOrThrowNode(target);
const gEdges = g.graph.edgeCount;
g.graphClick(tn.x, tn.y);
check('click_node_no_spur', g.graph.edgeCount === gEdges);
check('click_node_dest', g.graphDestNodeId === target);

// --- clicking an edge navigates to the edge point without a new node ---
const g2 = new MissionSimulation(4207);
const eid = g2.graph.edgeIdList()[0];
const pts = g2.graph.edgePoints(g2.graph.getEdge(eid)!);
const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
const g2Nodes = g2.graph.nodeCount;
g2.graphClick(mid.x, mid.y);
check('click_edge_no_node', g2.graph.nodeCount === g2Nodes && g2.graphDestNodeId === null);

// --- unchanged route points keep their visit id across a re-plan ---
const g3 = new MissionSimulation(4207);
g3.paused = true;
const dest3 = { x: hq.x + 120, y: hq.y + 90 };
g3.graphClick(dest3.x, dest3.y);
const ids1 = (g3.graphTask ?? []).map((w) => w.id);
g3.graphClick(dest3.x, dest3.y);
const ids2 = (g3.graphTask ?? []).map((w) => w.id);
check('graph_id_reuse', ids1.length > 0 && JSON.stringify(ids1) === JSON.stringify(ids2));

// --- an off-net rover routes through the net (at least one edge of travel) ---
const g4 = new MissionSimulation(4207);
g4.simSpeed = 1;
g4.targetMaxSpeed = 1.0;
g4.setDirectDestination(400, 400);
advance(g4, 400);
g4.graphClick(120, 400);
const offTask = g4.graphTask ?? [];
check('offnet_graph_uses_net', offTask.length >= 3, `pts=${offTask.length}`);

// --- right-click removes a net node and its incident edges, never joining neighbours ---
const g5 = new MissionSimulation(4207);
const hubId = g5.graph.nodeIdList().find((id) => id !== g5.graph.hqNodeId)!;
const hn = g5.graph.getOrThrowNode(hubId);
const spur1 = g5.graph.addNode(hn.x + 40, hn.y + 20);
const spur2 = g5.graph.addNode(hn.x + 20, hn.y + 40);
g5.graph.addEdge(hubId, spur1);
g5.graph.addEdge(hubId, spur2);
const edgesBeforeRemove = g5.graph.edgeCount;
g5.graphRemoveNearestNode(hn.x, hn.y);
check('remove_node_edges', g5.graph.edgeCount === edgesBeforeRemove - 3);
check('remove_node_gone', g5.graph.nodeIdList().includes(hubId) === false);
check('remove_node_keeps_neighbours', g5.graph.nodeIdList().includes(spur1) && g5.graph.nodeIdList().includes(spur2));
check('remove_node_no_join', g5.graph.edgeCount === 0);
g5.graphRemoveNearestNode(hn.x, hn.y);
check('remove_missing_node_noop', g5.graph.edgeCount === 0);

// --- slice 3: insert on edge, move node, re-plan rule ---
const g6 = new MissionSimulation(4207);
g6.simSpeed = 1;
g6.targetMaxSpeed = 1.0;
const d6 = { x: hq.x + 150, y: hq.y + 120 };
g6.graphClick(d6.x, d6.y);
const routeBefore = JSON.stringify((g6.graphTask ?? []).map((w) => [w.x, w.y]));
const e6 = g6.graph.edgeIdList()[0];
const ep = g6.graph.edgePoints(g6.graph.getEdge(e6)!);
const mid6 = { x: (ep[0].x + ep[1].x) / 2, y: (ep[0].y + ep[1].y) / 2 };
const nodesBefore6 = g6.graph.nodeCount;
const edgesBefore6 = g6.graph.edgeCount;
const lenBefore = g6.graph
  .edgeIdList()
  .reduce((s, id) => s + g6.graph.edgeLength(g6.graph.getEdge(id)!), 0);
g6.graphInsertOnEdge(mid6.x, mid6.y);
check('insert_splits_edge', g6.graph.nodeCount === nodesBefore6 + 1 && g6.graph.edgeCount === edgesBefore6 + 1);
const lenAfter = g6.graph
  .edgeIdList()
  .reduce((s, id) => s + g6.graph.edgeLength(g6.graph.getEdge(id)!), 0);
check('insert_preserves_length', approx(lenAfter, lenBefore, 0.01), `${lenBefore} -> ${lenAfter}`);
// the insert lies on the same line, so the compiled task is unchanged: no replacement is sent
check('insert_offroute_silent', JSON.stringify((g6.graphTask ?? []).map((w) => [w.x, w.y])) === routeBefore);
check('insert_preview_hits', g6.graphInsertPreview(mid6.x, mid6.y) !== null);
check('insert_preview_miss', g6.graphInsertPreview(1, 1) === null);

// moving the destination node changes the task and sends exactly one replacement
const destId = g6.graphDestNodeId!;
const dn = g6.graph.getOrThrowNode(destId);
const dx = dn.x;
const dy = dn.y;
const cmdsBeforeMove = g6.commandHistory.length;
g6.graphMoveNode(destId, dx + 10, dy + 6);
check('move_sends_replacement', g6.commandHistory.length === cmdsBeforeMove + 1);
check('move_updates_task', (g6.graphTask ?? []).some((w) => approx(w.x, dx + 10) && approx(w.y, dy + 6)));
check('move_label', g6.commandHistory[0].label === 'GRAPH edit: route updated');

// moving an off-route node sends nothing
const g7 = new MissionSimulation(4207);
g7.simSpeed = 1;
g7.targetMaxSpeed = 1.0;
g7.graphClick(hq.x + 150, hq.y + 120);
const offNode = g7.graph.addNode(hq.x - 120, hq.y - 120);
g7.graph.addEdge(g7.graph.hqNodeId, offNode);
const cmdsBeforeOff = g7.commandHistory.length;
const offN = g7.graph.getOrThrowNode(offNode);
g7.graphMoveNode(offNode, offN.x + 5, offN.y + 5);
check('move_offroute_silent', g7.commandHistory.length === cmdsBeforeOff);

// a move that disconnects the route warns and leaves the task alone
const g8 = new MissionSimulation(4207);
g8.simSpeed = 1;
g8.targetMaxSpeed = 1.0;
g8.graphClick(hq.x + 150, hq.y + 120);
const spurEnd = g8.graphDestNodeId!;
const spurStart = g8.graph.nodeIdList().find((id) => id !== spurEnd && id !== g8.graph.hqNodeId)!;
const sn = g8.graph.getOrThrowNode(spurStart);
const en = g8.graph.getOrThrowNode(spurEnd);
const cmdsBeforeBreak = g8.commandHistory.length;
const taskBeforeBreak = JSON.stringify((g8.graphTask ?? []).map((w) => [w.x, w.y]));
g8.graph.removeNode(spurStart);
g8.graphMoveNode(spurEnd, en.x + 30, en.y + 30);
check('broken_route_warns', g8.commandHistory.length === cmdsBeforeBreak);
check('broken_route_task_kept', JSON.stringify((g8.graphTask ?? []).map((w) => [w.x, w.y])) === taskBeforeBreak);

// --- degenerate: a task whose destination is already the predicted start sends nothing ---
const g9 = new MissionSimulation(4207);
g9.simSpeed = 1;
g9.targetMaxSpeed = 1.0;
const anchorId9 = g9.graph.nodeIdList().find((id) => id !== g9.graph.hqNodeId)!;
const an9 = g9.graph.getOrThrowNode(anchorId9);
const ax = an9.x;
const ay = an9.y;
const cmdsBeforeThere = g9.commandHistory.length;
g9.graphClick(ax, ay);
check('already_there_silent', g9.commandHistory.length === cmdsBeforeThere);
check('already_there_logged', g9.commsLog.some((ev) => ev.message.includes('already at the destination')));
check('already_there_keeps_task', g9.graphTask === null);

// --- bridge action: an explicit planned edge between components ---
const gb = new MissionSimulation(4207);
gb.simSpeed = 1;
gb.targetMaxSpeed = 1.0;
gb.graphClick(hq.x + 150, hq.y + 120);
// isolate the destination: drop every edge incident to its attachment
const destB = gb.graphDestNodeId!;
const attachB = gb.graph.nodeIdList().find((id) => id !== destB && id !== gb.graph.hqNodeId)!;
gb.graph.removeNode(attachB);
check('bridge_setup_disconnected', gb.graph.canReachHq(destB) === false);
const cmdsBeforeBridge = gb.commandHistory.length;
gb.graphBridgeClick(hq.x, hq.y); // first pick: HQ
check('bridge_first_pick', gb.bridgePendingNodeId === gb.graph.hqNodeId);
const dnB = gb.graph.getOrThrowNode(destB);
gb.graphBridgeClick(dnB.x, dnB.y); // second pick: destination
check('bridge_clears_pending', gb.bridgePendingNodeId === null);
check('bridge_adds_edge', gb.graph.canReachHq(destB));
check('bridge_edge_planned', gb.graph.edgeIdList().every((id) => gb.graph.getEdge(id)!.status === 'planned'));
check('bridge_restores_lost_route', gb.commandHistory.length === cmdsBeforeBridge + 1);
check('bridge_route_label', gb.commandHistory[0].label === 'GRAPH edit: route updated');

// bridging with no active destination is Earth-side only: nothing is sent
const gb3 = new MissionSimulation(4207);
gb3.simSpeed = 1;
gb3.targetMaxSpeed = 1.0;
const lone = gb3.graph.addNode(hq.x + 200, hq.y - 100);
const cmdsBeforeLone = gb3.commandHistory.length;
gb3.graphBridge(gb3.graph.hqNodeId, lone);
check('bridge_no_task_silent', gb3.commandHistory.length === cmdsBeforeLone);

// bridging two already-joined nodes warns and adds nothing
const edgesBeforeDup = gb.graph.edgeCount;
gb.graphBridge(gb.graph.hqNodeId, destB);
check('bridge_duplicate_warns', gb.graph.edgeCount === edgesBeforeDup);

// a bridge that restores a lost route re-plans and sends a replacement
const gb2 = new MissionSimulation(4207);
gb2.simSpeed = 1;
gb2.targetMaxSpeed = 1.0;
gb2.graphClick(hq.x + 150, hq.y + 120);
const dest2 = gb2.graphDestNodeId!;
const attach2 = gb2.graph.nodeIdList().find((id) => id !== dest2 && id !== gb2.graph.hqNodeId)!;
gb2.graph.removeNode(attach2);
const cmdsBeforeRestore = gb2.commandHistory.length;
gb2.graphBridge(gb2.graph.hqNodeId, dest2);
check('bridge_restores_route', gb2.commandHistory.length === cmdsBeforeRestore + 1);

// clicking empty space cancels a pending bridge
gb2.graphBridgeClick(hq.x, hq.y);
check('bridge_pending_set', gb2.bridgePendingNodeId === gb2.graph.hqNodeId);
gb2.graphBridgeClick(hq.x + 250, hq.y + 250);
check('bridge_click_empty_cancels', gb2.bridgePendingNodeId === null);

// a graph click clears a pending bridge
gb2.graphBridgeClick(hq.x, hq.y);
gb2.graphClick(hq.x, hq.y);
check('bridge_graph_click_cancels', gb2.bridgePendingNodeId === null);

// --- Earth's plan must mirror the transmitted graph task (the map draws it and pruning matches ids) ---
const gp = new MissionSimulation(4207);
gp.simSpeed = 1;
gp.targetMaxSpeed = 1.0;
gp.graphClick(hq.x + 150, hq.y + 120);
check('plan_mirrors_task', JSON.stringify(gp.plannedWaypoints) === JSON.stringify(gp.graphTask));
check('plan_ids_match_task', gp.plannedWaypoints.every((w, i) => w.id === gp.graphTask![i].id));
const gp2 = new MissionSimulation(4207);
gp2.simSpeed = 1;
gp2.targetMaxSpeed = 1.0;
gp2.graphClick(hq.x + 150, hq.y + 120);
gp2.graphClick(hq.x - 140, hq.y + 90);
check('plan_replaced_on_new_task', JSON.stringify(gp2.plannedWaypoints) === JSON.stringify(gp2.graphTask));

// --- deleting an off-route node re-plans (silently when the route is unchanged) ---
const gd = new MissionSimulation(4207);
gd.simSpeed = 1;
gd.targetMaxSpeed = 1.0;
gd.graphClick(hq.x + 150, hq.y + 120);
const offId = gd.graph.addNode(hq.x - 200, hq.y - 200);
gd.graph.addEdge(gd.graph.hqNodeId, offId);
const delNode = gd.graph.getOrThrowNode(offId);
const cmdsBeforeDel = gd.commandHistory.length;
gd.graphRemoveNearestNode(delNode.x, delNode.y);
check('delete_offroute_silent', gd.commandHistory.length === cmdsBeforeDel);
check('delete_offroute_replanned', JSON.stringify(gd.plannedWaypoints) === JSON.stringify(gd.graphTask));

// --- deleting the destination keeps the transmitted task and warns ---
const gd2 = new MissionSimulation(4207);
gd2.simSpeed = 1;
gd2.targetMaxSpeed = 1.0;
gd2.graphClick(hq.x + 150, hq.y + 120);
const destD = gd2.graphDestNodeId!;
const dnD = gd2.graph.getOrThrowNode(destD);
const taskBeforeDel = JSON.stringify(gd2.graphTask);
const plannedBeforeDel = JSON.stringify(gd2.plannedWaypoints);
const cmdsBeforeDel2 = gd2.commandHistory.length;
gd2.graphRemoveNearestNode(dnD.x, dnD.y);
check('delete_dest_keeps_task', JSON.stringify(gd2.graphTask) === taskBeforeDel);
check('delete_dest_keeps_plan', JSON.stringify(gd2.plannedWaypoints) === plannedBeforeDel);
check('delete_dest_silent', gd2.commandHistory.length === cmdsBeforeDel2);
check('delete_dest_warns', gd2.commsLog.some((ev) => ev.kind === 'WARN' && ev.message.includes('destination node')));
check('delete_dest_clears_id', gd2.graphDestNodeId === null);

// --- a click beside a net line snaps to the closest point and inserts a junction there ---
const gs = new MissionSimulation(4207);
gs.simSpeed = 1;
gs.targetMaxSpeed = 1.0;
const roverId = gs.graph.nodeIdList().find((id) => id !== gs.graph.hqNodeId)!;
const roverPt = gs.graph.getOrThrowNode(roverId);
const clickPt = { x: roverPt.x - 31, y: roverPt.y + 28 }; // beside the seed line, off the rover's node
const nearClick = gs.graph.nearestOnNet(clickPt.x, clickPt.y)!;
check('snap_projection_interior', nearClick.point.kind === 'edge', JSON.stringify(nearClick.point));
const nodesBeforeSnap = gs.graph.nodeCount;
gs.graphClick(clickPt.x, clickPt.y);
check('snap_adds_junction_and_dest', gs.graph.nodeCount === nodesBeforeSnap + 2);
const destIdSnap = gs.graphDestNodeId!;
const destSnap = gs.graph.getOrThrowNode(destIdSnap);
const incident = gs.graph
  .edgeIdList()
  .map((id) => gs.graph.getEdge(id)!)
  .find((e) => e.a === destIdSnap || e.b === destIdSnap)!;
const junctionId = incident.a === destIdSnap ? incident.b : incident.a;
const junction = gs.graph.getOrThrowNode(junctionId);
check(
	'snap_junction_at_closest_point',
	approx(junction.x, nearClick.point.x, 0.6) && approx(junction.y, nearClick.point.y, 0.6),
	`junction=${junction.x},${junction.y} want=${nearClick.point.x},${nearClick.point.y}`
);
check('snap_dest_not_on_rover', junctionId !== roverId);
check('snap_junction_on_line', gs.graph.nearestOnNet(junction.x, junction.y)!.dist < 0.75);

// --- one network: the commanded route and the driven trail live in the same net ---
const gm = new MissionSimulation(4207);
gm.simSpeed = 1;
gm.targetMaxSpeed = 1.0;
gm.appendWaypoint(hq.x + 60, hq.y + 40);
gm.appendWaypoint(hq.x + 90, hq.y + 60);
check('route_in_net', gm.routeNodeIds.length === 2);
check('route_nodes_match', netNodeMatchesWaypoint(gm, 0) && netNodeMatchesWaypoint(gm, 1));
function netNodeMatchesWaypoint(s: MissionSimulation, i: number): boolean {
	const id = s.routeNodeIds[i];
	const wp = s.plannedWaypoints[i];
	if (id === undefined || !wp) return false;
	const n = s.graph.getOrThrowNode(id);
	return approx(n.x, wp.x) && approx(n.y, wp.y);
}
advance(gm, 60);
check('trail_ingested', gm.graph.edgeIdList().some((id) => gm.graph.getEdge(id)!.status === 'confirmed'));
check('one_component', new Set(gm.graph.componentLabels().values()).size === 1);
const routeEnd = gm.routeNodeIds[gm.routeNodeIds.length - 1];
check('route_reaches_net', routeEnd !== undefined && gm.graph.canReachHq(routeEnd));

// a graph click beside the driven trail snaps onto it instead of the rover's node
const trailPt = gm.reportedTrail[Math.floor(gm.reportedTrail.length / 2)];
const nearTrail = gm.graph.nearestOnNet(trailPt.x, trailPt.y)!;
gm.graphClick(trailPt.x + 6, trailPt.y + 6);
check('trail_is_connectable', gm.graphDestNodeId !== null || gm.graphDestPoint !== null);
check(
	'click_near_trail_joins_net',
	gm.graph.nodeIdList().some((id) => gm.graph.canReachHq(id))
);

// moving and removing a route point keeps the net in step with the task
const gr = new MissionSimulation(4207);
gr.simSpeed = 1;
gr.targetMaxSpeed = 1.0;
gr.appendWaypoint(hq.x + 60, hq.y + 40);
gr.appendWaypoint(hq.x + 90, hq.y + 60);
gr.moveWaypoint(gr.plannedWaypoints[0].id, hq.x + 70, hq.y + 50, true);
check('move_updates_net', netNodeMatchesWaypoint(gr, 0));
const rmNode = gr.routeNodeIds[gr.routeNodeIds.length - 1];
gr.removeWaypoint(gr.plannedWaypoints[gr.plannedWaypoints.length - 1].id);
check('remove_updates_net', !gr.graph.nodeIdList().includes(rmNode));
check('route_shortened', gr.routeNodeIds.length === gr.plannedWaypoints.length);
// a graph task replaces the append route, so the route/node mapping is dropped with it
gr.graphClick(hq.x + 150, hq.y + 120);
check('graph_task_clears_route_map', gr.routeNodeIds.length === 0 && gr.graphTask !== null);

// --- graph pick radii and node drag threshold stay constant in CSS pixels ---
for (const widthCssPx of [260, 512, 1024]) {
	const nodeRadiusMapPx = cssPixelsToMapRadius(GRAPH_NODE_PICK_RADIUS_CSS_PX, widthCssPx);
	const edgeRadiusMapPx = cssPixelsToMapRadius(GRAPH_EDGE_PICK_RADIUS_CSS_PX, widthCssPx);
	check(
		`node_radius_screen_${widthCssPx}`,
		approx((nodeRadiusMapPx * widthCssPx) / MAP_SIZE, GRAPH_NODE_PICK_RADIUS_CSS_PX, 1e-6)
	);
	check(
		`edge_radius_screen_${widthCssPx}`,
		approx((edgeRadiusMapPx * widthCssPx) / MAP_SIZE, GRAPH_EDGE_PICK_RADIUS_CSS_PX, 1e-6)
	);

	const nodeSim = new MissionSimulation(4207);
	const nodeNet = buildPickNet(nodeSim);
	const nodeInsideMapPx = cssPixelsToMapRadius(GRAPH_NODE_PICK_RADIUS_CSS_PX - 1, widthCssPx);
	const nodeOutsideMapPx = cssPixelsToMapRadius(GRAPH_NODE_PICK_RADIUS_CSS_PX + 1, widthCssPx);
	check(
		`node_pick_inside_${widthCssPx}`,
		nodeSim.graphNodeAt(nodeNet.hq.x + nodeInsideMapPx, nodeNet.hq.y, nodeRadiusMapPx) === nodeNet.hqId
	);
	check(
		`node_pick_outside_${widthCssPx}`,
		nodeSim.graphNodeAt(nodeNet.hq.x + nodeOutsideMapPx, nodeNet.hq.y, nodeRadiusMapPx) === null
	);

	const edgeHitSim = new MissionSimulation(4207);
	const edgeNet = buildPickNet(edgeHitSim);
	const edgeInsideMapPx = cssPixelsToMapRadius(GRAPH_EDGE_PICK_RADIUS_CSS_PX - 1, widthCssPx);
	edgeHitSim.graphClick(
		edgeNet.midpoint.x,
		edgeNet.midpoint.y + edgeInsideMapPx,
		nodeRadiusMapPx,
		edgeRadiusMapPx
	);
	check(
		`edge_pick_inside_${widthCssPx}`,
		edgeHitSim.graphDestPoint !== null && edgeHitSim.graphDestNodeId === null
	);

	const edgeMissSim = new MissionSimulation(4207);
	const edgeMissNet = buildPickNet(edgeMissSim);
	const edgeOutsideMapPx = cssPixelsToMapRadius(GRAPH_EDGE_PICK_RADIUS_CSS_PX + 1, widthCssPx);
	edgeMissSim.graphClick(
		edgeMissNet.midpoint.x,
		edgeMissNet.midpoint.y + edgeOutsideMapPx,
		nodeRadiusMapPx,
		edgeRadiusMapPx
	);
	check(
		`edge_pick_outside_${widthCssPx}`,
		edgeMissSim.graphDestPoint === null && edgeMissSim.graphDestNodeId !== null
	);

	const insertSim = new MissionSimulation(4207);
	const insertNet = buildPickNet(insertSim);
	const insertNodes = insertSim.graph.nodeCount;
	const insertEdges = insertSim.graph.edgeCount;
	const insertInsideMapPx = cssPixelsToMapRadius(GRAPH_EDGE_PICK_RADIUS_CSS_PX - 1, widthCssPx);
	const preview = insertSim.graphInsertPreview(
		insertNet.midpoint.x,
		insertNet.midpoint.y + insertInsideMapPx,
		edgeRadiusMapPx
	);
	insertSim.graphInsertOnEdge(
		insertNet.midpoint.x,
		insertNet.midpoint.y + insertInsideMapPx,
		edgeRadiusMapPx
	);
	check(`insert_preview_zoom_hit_${widthCssPx}`, preview !== null);
	check(
		`insert_zoom_hit_${widthCssPx}`,
		insertSim.graph.nodeCount === insertNodes + 1 && insertSim.graph.edgeCount === insertEdges + 1
	);

	const insertMissSim = new MissionSimulation(4207);
	const insertMissNet = buildPickNet(insertMissSim);
	const insertMissNodes = insertMissSim.graph.nodeCount;
	const insertMissEdges = insertMissSim.graph.edgeCount;
	const insertOutsideMapPx = cssPixelsToMapRadius(GRAPH_EDGE_PICK_RADIUS_CSS_PX + 1, widthCssPx);
	const missPreview = insertMissSim.graphInsertPreview(
		insertMissNet.midpoint.x,
		insertMissNet.midpoint.y + insertOutsideMapPx,
		edgeRadiusMapPx
	);
	insertMissSim.graphInsertOnEdge(
		insertMissNet.midpoint.x,
		insertMissNet.midpoint.y + insertOutsideMapPx,
		edgeRadiusMapPx
	);
	check(`insert_preview_zoom_miss_${widthCssPx}`, missPreview === null);
	check(
		`insert_zoom_miss_${widthCssPx}`,
		insertMissSim.graph.nodeCount === insertMissNodes && insertMissSim.graph.edgeCount === insertMissEdges
	);

	const bridgeSim = new MissionSimulation(4207);
	const bridgeNet = buildPickNet(bridgeSim);
	bridgeSim.graphBridgeClick(bridgeNet.hq.x + nodeOutsideMapPx, bridgeNet.hq.y, nodeRadiusMapPx);
	check(`bridge_pick_miss_${widthCssPx}`, bridgeSim.bridgePendingNodeId === null);
	bridgeSim.graphBridgeClick(bridgeNet.hq.x + nodeInsideMapPx, bridgeNet.hq.y, nodeRadiusMapPx);
	check(`bridge_pick_hit_${widthCssPx}`, bridgeSim.bridgePendingNodeId === bridgeNet.hqId);

	const removeSim = new MissionSimulation(4207);
	const removeNet = buildPickNet(removeSim);
	removeSim.graphRemoveNearestNode(removeNet.end.x + nodeOutsideMapPx, removeNet.end.y, nodeRadiusMapPx);
	check(`node_remove_miss_${widthCssPx}`, removeSim.graph.nodeIdList().includes(removeNet.endId));
	removeSim.graphRemoveNearestNode(removeNet.end.x + nodeInsideMapPx, removeNet.end.y, nodeRadiusMapPx);
	check(`node_remove_hit_${widthCssPx}`, !removeSim.graph.nodeIdList().includes(removeNet.endId));

	const dragOrigin = { x: 0, y: 0 };
	const belowDrag = { x: cssPixelsToMapRadius(3, widthCssPx), y: 0 };
	const aboveDrag = { x: cssPixelsToMapRadius(5, widthCssPx), y: 0 };
	check(
		`drag_threshold_below_${widthCssPx}`,
		!mapDeltaExceedsCssRadius(
			dragOrigin,
			belowDrag,
			GRAPH_NODE_DRAG_THRESHOLD_CSS_PX,
			widthCssPx
		)
	);
	check(
		`drag_threshold_above_${widthCssPx}`,
		mapDeltaExceedsCssRadius(
			dragOrigin,
			aboveDrag,
			GRAPH_NODE_DRAG_THRESHOLD_CSS_PX,
			widthCssPx
		)
	);
}

console.log(`graph_engine_pass=${failures === 0}`);
if (failures > 0) process.exit(1);
