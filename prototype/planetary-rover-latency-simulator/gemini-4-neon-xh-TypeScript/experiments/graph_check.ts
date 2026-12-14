// owns: headless checks for the route net — geometry, splitting, topology and estimated-time planning
// edit for: graph invariants (projection, split, connectivity, attachment optimization)

import { RouteGraph } from '../src/sim/graph';
import { Vec2 } from '../src/sim/types';

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
	if (cond) {
		console.log(`ok ${name}`);
	} else {
		failures++;
		console.log(`FAIL ${name} ${detail}`);
	}
}

function approx(a: number, b: number, eps = 1e-6): boolean {
	return Math.abs(a - b) <= eps;
}

/**
 * Expected off-net cost under the closest-point snap: both ends join the net at their closest point and
 * the net carries the route between them. When both snap to the same spot the net carries nothing, so the
 * route must traverse a full edge instead (the node-pair optimum).
 */
function expectedOffNetCost(g: RouteGraph, s: Vec2, goal: Vec2): number {
	const a = g.nearestOnNet(s.x, s.y);
	const b = g.nearestOnNet(goal.x, goal.y);
	if (!a || !b) return Infinity;
	const nd = g.netDistance(a.point, b.point);
	if (nd > 1e-9) return a.dist + nd + b.dist;
	return bruteForceOffNet(g, s, goal);
}

/** Brute-force optimum for an off-net start/goal: min over node pairs of |S-X| + D(X,Y) + |Y-G| */
function bruteForceOffNet(g: RouteGraph, s: Vec2, goal: Vec2): number {
	let best = Infinity;
	for (const x of nodeIds(g)) {
		for (const y of nodeIds(g)) {
			if (x === y) continue;
			const c =
				Math.hypot(s.x - pos(g, x).x, s.y - pos(g, x).y) +
				g.nodeDistance(x, y) +
				Math.hypot(goal.x - pos(g, y).x, goal.y - pos(g, y).y);
			if (c < best) best = c;
		}
	}
	return best;
}

function nodeIds(g: RouteGraph): number[] {
	return g.nodeIdList();
}

function pos(g: RouteGraph, id: number): Vec2 {
	return g.getOrThrowNode(id);
}

function makeNet(): RouteGraph {
	const g = new RouteGraph({ x: 400, y: 400 });
	return g;
}

// --- graph-mode marker visibility ---
{
	const g = new RouteGraph({ x: 0, y: 0 });
	const mid = g.addNode(40, 0);
	const end = g.addNode(80, 0);
	g.addEdge(g.hqNodeId, mid);
	g.addEdge(mid, end);
	check('straight_through_node_marker_hidden', !g.shouldDrawNodeMarker(mid));
	check('graph_endpoints_keep_markers', g.shouldDrawNodeMarker(g.hqNodeId) && g.shouldDrawNodeMarker(end));
}

{
	const g = new RouteGraph({ x: 0, y: 0 });
	const turn = g.addNode(40, 0);
	const end = g.addNode(40, 40);
	g.addEdge(g.hqNodeId, turn);
	g.addEdge(turn, end);
	check('direction_change_node_marker_visible', g.shouldDrawNodeMarker(turn));
}

{
	const g = new RouteGraph({ x: 0, y: 0 });
	const turn = g.addNode(40, 0);
	const smallTurn = (10 * Math.PI) / 180;
	const end = g.addNode(40 + 40 * Math.cos(smallTurn), 40 * Math.sin(smallTurn));
	g.addEdge(g.hqNodeId, turn);
	g.addEdge(turn, end);
	check('small_course_change_marker_hidden', !g.shouldDrawNodeMarker(turn));
}

{
	const g = new RouteGraph({ x: 0, y: 0 });
	const fork = g.addNode(40, 0);
	g.addEdge(g.hqNodeId, fork);
	g.addEdge(fork, g.addNode(80, 0));
	g.addEdge(fork, g.addNode(40, 40));
	check('fork_node_marker_visible', g.shouldDrawNodeMarker(fork));
}

// --- nearest geometry ---
{
	const g = makeNet();
	const a = g.addNode(200, 100);
	const b = g.addNode(300, 100);
	const e = g.addEdge(a, b)!;
	const inside = g.nearestOnEdge(e, 250, 130);
	check('nearest_inside', approx(inside.x, 250) && approx(inside.y, 100) && approx(inside.dist, 30));
	const before = g.nearestOnEdge(e, 150, 120);
	check('nearest_clamp_start', approx(before.x, 200) && approx(before.y, 100));
	const after = g.nearestOnEdge(e, 350, 120);
	check('nearest_clamp_end', approx(after.x, 300) && approx(after.y, 100));
}

{
	const g = makeNet();
	const a = g.addNode(0, 0);
	const b = g.addNode(50, 0);
	const c = g.addNode(50, 50);
	const e = g.addEdge(a, c, [{ x: 50, y: 0 }])!;
	const near = g.nearestOnEdge(e, 60, 10);
	check('nearest_polyline_segment', near.segIndex === 1 && approx(near.x, 50) && approx(near.y, 10));
}

{
	const g = makeNet();
	const n = g.addNode(50, 0);
	g.addEdge(n, g.addNode(100, 0))!;
	const near = g.nearestOnNet(50, 5);
	check('nearest_net_node_tie', near.point.kind === 'node' && near.point.nodeId === n);
}

// --- split / insert ---
{
	const g = makeNet();
	const a = g.addNode(200, 100);
	const b = g.addNode(300, 100);
	const e = g.addEdge(a, b, [], 'confirmed')!;
	const before = g.edgeLength(g.getEdge(e)!);
	const ins = g.insertOnEdge(e, 250, 130)!;
	const newNode = g.getOrThrowNode(ins.nodeId);
	check('split_creates_node', g.nodeCount === 4 && approx(newNode.x, 250) && approx(newNode.y, 100));
	check('split_two_edges', ins.edgeIds.length === 2 && g.edgeCount === 2);
	const total = ins.edgeIds.reduce((s, id) => s + g.edgeLength(g.getEdge(id)!), 0);
	check('split_length_preserved', approx(total, before));
	check('split_status_preserved', ins.edgeIds.every((id) => g.getEdge(id)!.status === 'confirmed'));
}

{
	const g = makeNet();
	const a = g.addNode(200, 100);
	const b = g.addNode(300, 100);
	const e = g.addEdge(a, b)!;
	const ins = g.insertOnEdge(e, 200, 100)!;
	check('insert_endpoint_reuse', ins.nodeId === a && ins.edgeIds.length === 0 && g.edgeCount === 1);
}

{
	const g = makeNet();
	const p0 = g.addNode(0, 0);
	const p2 = g.addNode(50, 50);
	const e = g.addEdge(p0, p2, [{ x: 50, y: 0 }])!;
	const before = g.edgeLength(g.getEdge(e)!);
	const ins = g.insertOnEdge(e, 25, 10)!;
	const total = ins.edgeIds.reduce((s, id) => s + g.edgeLength(g.getEdge(id)!), 0);
	check('polyline_split_total', approx(total, before) && approx(total, 100));
	const mids = ins.edgeIds.map((id) => g.getEdge(id)!.mid.length).sort();
	check('polyline_split_geometry', mids.length === 2 && mids[0] === 0 && mids[1] === 1);
}

{
	const g = makeNet();
	const a = g.addNode(10, 10);
	check('zero_length_self', g.addEdge(a, a) === null);
	check('dedup_exact', g.addNode(10, 10) === a);
	check('no_tolerance_merge', g.addNode(10.4, 10) !== a);
}

// --- topology edits ---
{
	const g = makeNet();
	const a = g.addNode(0, 0);
	const b = g.addNode(50, 0);
	const c = g.addNode(100, 0);
	g.addEdge(a, b);
	g.addEdge(b, c);
	g.removeNode(b);
	check('remove_node_edges', g.edgeCount === 0 && g.nodeCount === 3);
	check('remove_node_no_join', g.componentLabels().get(a) !== g.componentLabels().get(c));
}

{
	const g = makeNet();
	const a = g.addNode(0, 0);
	const b = g.addNode(100, 0);
	const e = g.addEdge(a, b)!;
	check('move_length_before', approx(g.edgeLength(g.getEdge(e)!), 100));
	g.moveNode(b, 100, 50);
	check('move_length_after', approx(g.edgeLength(g.getEdge(e)!), Math.hypot(100, 50)));
	check('move_geometry_follows', g.nearestOnEdge(e, 50, 25)!.dist < 1e-6);
}

{
	const g = makeNet();
	const a = g.addNode(0, 0);
	const b = g.addNode(100, 100);
	const c = g.addNode(0, 100);
	const d = g.addNode(100, 0);
	g.addEdge(a, b);
	g.addEdge(c, d);
	check('crossing_components', g.componentLabels().get(a) !== g.componentLabels().get(c));
	check('crossing_no_path', !g.planRouteToNode({ x: 0, y: 0 }, d).ok);
}

// --- shortest path / cycles ---
{
	const g = makeNet();
	const a = g.addNode(0, 0);
	const b = g.addNode(100, 0);
	const c = g.addNode(100, 100);
	const d = g.addNode(0, 100);
	g.addEdge(a, b);
	g.addEdge(b, c);
	g.addEdge(c, d);
	g.addEdge(d, a);
	g.addEdge(a, c);
	const r = g.planRouteToNode({ x: 0, y: 0 }, c);
	check('cycle_diagonal', r.ok && approx(r.cost, Math.hypot(100, 100), 1e-6));
}

// --- planning: on-net endpoints ---
{
	const g = makeNet();
	const a = g.addNode(0, 0);
	const b = g.addNode(100, 0);
	g.addEdge(a, b)!;
	const r = g.planRoute({ x: 50, y: 0 }, { x: 50, y: -40 });
	check('onnet_start_direct', r.ok && approx(r.cost, 40, 1e-6));
}

{
	const g = makeNet();
	const a = g.addNode(0, 0);
	const b = g.addNode(100, 0);
	g.addEdge(a, b)!;
	const r = g.planRoute({ x: 20, y: 0 }, { x: 80, y: 0 });
	check('onnet_same_edge', r.ok && approx(r.cost, 60, 1e-6) && r.points.length === 2);
}

{
	const g = makeNet();
	const a = g.addNode(0, 0);
	const b = g.addNode(100, 0);
	g.addEdge(a, b)!;
	const r = g.planRoute({ x: 50, y: 50 }, { x: 50, y: 0 });
	check('onnet_goal_interior', r.ok && approx(r.cost, 50, 1e-6) && r.attachment.kind === 'edge');
}

// --- planning: off-net endpoints must use the net ---
{
	const g = makeNet();
	const a = g.addNode(0, 0);
	const b = g.addNode(100, 0);
	g.addEdge(a, b)!;
	const s = { x: 50, y: 50 };
	const goal = { x: 50, y: -50 };
	const r = g.planRoute(s, goal);
	const expect = Math.hypot(50, 50) + 100 + Math.hypot(50, 50);
	check('offnet_uses_net', r.ok && approx(r.cost, expect, 1e-6));
	if (r.ok) {
		check('offnet_path_endpoints', approx(r.points[0].x, s.x) && approx(r.points[r.points.length - 1].x, goal.x));
	}
}

// --- planning: both ends snap to their closest point on the net ---
{
	const g = makeNet();
	const a = g.addNode(0, 0);
	const b = g.addNode(100, 0);
	const c = g.addNode(0, 100);
	const d = g.addNode(10, 100);
	g.addEdge(a, b);
	g.addEdge(a, c);
	g.addEdge(c, d);
	const s = { x: 99, y: 1 };
	const goal = { x: 9, y: 99 };
	const r = g.planRoute(s, goal);
	const expect = expectedOffNetCost(g, s, goal);
	check('offnet_snaps_to_net', r.ok && approx(r.cost, expect, 1e-6), `got=${r.ok ? r.cost : 'no'} want=${expect}`);
	if (r.ok) {
		const nearS = g.nearestOnNet(s.x, s.y)!;
		const nearG = g.nearestOnNet(goal.x, goal.y)!;
		check('offnet_join_is_closest', approx(r.join.x, nearS.point.x) && approx(r.join.y, nearS.point.y));
		check(
			'offnet_attachment_is_closest',
			approx(r.attachment.x, nearG.point.x) && approx(r.attachment.y, nearG.point.y)
		);
		check('offnet_join_interior', r.join.kind === 'edge', `join=${JSON.stringify(r.join)}`);
	}
}

// --- brute-force agreement on a branched, cyclic net ---
{
	const g = makeNet();
	const ids = [
		g.addNode(0, 0),
		g.addNode(80, 0),
		g.addNode(80, 80),
		g.addNode(0, 80),
		g.addNode(160, 40),
		g.addNode(40, 160),
	];
	g.addEdge(ids[0], ids[1]);
	g.addEdge(ids[1], ids[2]);
	g.addEdge(ids[2], ids[3]);
	g.addEdge(ids[3], ids[0]);
	g.addEdge(ids[1], ids[4]);
	g.addEdge(ids[2], ids[5]);
	g.addEdge(ids[0], ids[2]);
	const samples: Array<[Vec2, Vec2]> = [
		[{ x: -30, y: 10 }, { x: 200, y: 60 }],
		[{ x: 40, y: -40 }, { x: 40, y: 200 }],
		[{ x: 120, y: -20 }, { x: -20, y: 120 }],
	];
	let allMatch = true;
	for (const [s, goal] of samples) {
		const r = g.planRoute(s, goal);
		const expect = expectedOffNetCost(g, s, goal);
		if (!r.ok || !approx(r.cost, expect, 1e-6)) allMatch = false;
	}
	check('offnet_snap_samples', allMatch);
}

// --- connectivity ---
{
	const g = new RouteGraph({ x: 0, y: 0 });
	const a = g.addNode(100, 0);
	g.addEdge(g.hqNodeId, a);
	const b = g.addNode(0, 100);
	const c = g.addNode(100, 100);
	g.addEdge(b, c);
	const labels = g.componentLabels();
	check('components_count', new Set(labels.values()).size === 2);
	check('can_reach_hq', g.canReachHq(a) && !g.canReachHq(b));
	check('disconnected_no_path', !g.planRouteToNode({ x: 0, y: 0 }, c).ok);
}

{
	const g = new RouteGraph({ x: 0, y: 0 });
	check('empty_net_no_path', !g.planRoute({ x: 50, y: 50 }, { x: 100, y: 100 }).ok);
}

// --- determinism ---
{
	const g = makeNet();
	const a = g.addNode(0, 0);
	const b = g.addNode(100, 0);
	const c = g.addNode(50, 100);
	g.addEdge(a, b);
	g.addEdge(b, c);
	g.addEdge(a, c);
	const s = { x: 50, y: -30 };
	const goal = { x: 140, y: 120 };
	const r1 = g.planRoute(s, goal);
	const r2 = g.planRoute(s, goal);
	check(
		'deterministic_repeat',
		r1.ok && r2.ok && r1.cost === r2.cost && JSON.stringify(r1.points) === JSON.stringify(r2.points)
	);
}

// --- addPath: a driven or commanded polyline folds into the net and joins it ---
{
	const g = makeNet();
	const hq = g.getOrThrowNode(g.hqNodeId);
	const end = g.addPath(
		[
			{ x: hq.x + 4, y: hq.y + 2 },
			{ x: hq.x + 9, y: hq.y + 4 },
			{ x: hq.x + 20, y: hq.y + 8 },
		],
		'confirmed',
		8
	);
	check('addPath_joins_net', end !== null && g.canReachHq(end!));
	check('addPath_confirms', g.edgeIdList().every((id) => g.getEdge(id)!.status === 'confirmed'));
	check('addPath_compact', g.edgeCount <= 3, `edges=${g.edgeCount}`);
}
{
	const g = makeNet();
	const a = g.addNode(0, 0);
	g.addEdge(g.hqNodeId, a);
	const pts: Vec2[] = [];
	for (let i = 0; i <= 100; i++) pts.push({ x: 200 + i * 0.5, y: 0 });
	const end = g.addPath(pts, 'planned', 8);
	check('addPath_folds_dense', g.edgeCount <= 24, `edges=${g.edgeCount}`);
	check('addPath_end', end !== null && approx(g.getOrThrowNode(end!).x, 250, 0.01));
	check('addPath_reusable', g.addPath([{ x: 250, y: 0 }], 'planned', 8) === end);
}

console.log(`graph_pass=${failures === 0}`);
if (failures > 0) process.exit(1);
