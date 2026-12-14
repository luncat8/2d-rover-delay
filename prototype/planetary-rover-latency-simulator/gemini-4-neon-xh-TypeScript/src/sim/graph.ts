// owns: route net model — nodes, polyline edges, splitting, nearest geometry and estimated-time path queries
// edit for: graph topology, cost model, attachment optimization

import { Vec2 } from './types';

export type EdgeStatus = 'planned' | 'confirmed';

export interface GraphNode {
	id: number;
	x: number;
	y: number;
}

export interface GraphEdge {
	id: number;
	a: number;
	b: number;
	/** Intermediate polyline points between a and b; the endpoints come from the nodes */
	mid: Vec2[];
	status: EdgeStatus;
}

export type NetPoint =
	| { kind: 'node'; nodeId: number; x: number; y: number }
	| { kind: 'edge'; edgeId: number; segIndex: number; t: number; x: number; y: number };

/** Position of a point known to lie on a specific edge */
type EdgePoint = { segIndex: number; t: number };

export interface PlannedRoute {
	ok: true;
	cost: number;
	join: NetPoint;
	attachment: NetPoint;
	/** start -> join -> net polyline -> attachment -> goal */
	points: Vec2[];
}

export interface NoPath {
	ok: false;
	reason: string;
}

/** A point within this distance of the net counts as on it (rover on a leg, click exactly on a line) */
const ON_NET_EPS_PX = 0.75;
/** First cost model: one assumed speed everywhere, so an estimate is distance, not a travel promise */
const ASSUMED_SPEED_PX_PER_SEC = 1.0;
const ENDPOINT_EPS_PX = 1e-6;
const DEDUP_EPS_PX = 1e-6;
const COST_EPS = 1e-9;
const GRAPH_MARKER_MIN_TURN_RAD = Math.PI / 12;

function dist(ax: number, ay: number, bx: number, by: number): number {
	return Math.hypot(ax - bx, ay - by);
}

function polylineLength(pts: Vec2[]): number {
	let total = 0;
	for (let i = 1; i < pts.length; i++) {
		total += dist(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
	}
	return total;
}

interface Arc {
	pts: Vec2[];
	prefix: number[];
	total: number;
}

function buildArc(pts: Vec2[]): Arc {
	const prefix = [0];
	for (let i = 1; i < pts.length; i++) {
		prefix.push(prefix[i - 1] + dist(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y));
	}
	return { pts, prefix, total: prefix[prefix.length - 1] };
}

function pointAtArc(arc: Arc, s: number): { x: number; y: number; segIndex: number; t: number } {
	const clamped = Math.max(0, Math.min(arc.total, s));
	let i = 0;
	while (i < arc.pts.length - 2 && arc.prefix[i + 1] < clamped) i++;
	const segLen = arc.prefix[i + 1] - arc.prefix[i];
	const t = segLen > 1e-12 ? (clamped - arc.prefix[i]) / segLen : 0;
	const a = arc.pts[i];
	const b = arc.pts[i + 1];
	return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, segIndex: i, t };
}

function closestOnSegment(
	px: number,
	py: number,
	a: Vec2,
	b: Vec2
): { x: number; y: number; t: number; dist: number } {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const len2 = dx * dx + dy * dy;
	const t = len2 > 1e-12 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2)) : 0;
	const x = a.x + dx * t;
	const y = a.y + dy * t;
	return { x, y, t, dist: dist(px, py, x, y) };
}

/** Split a polyline at arc position s; the shared point ends the left half and starts the right half */
function splitPolyline(pts: Vec2[], s: number): { left: Vec2[]; right: Vec2[] } {
	const arc = buildArc(pts);
	const proj = pointAtArc(arc, s);
	const left: Vec2[] = [];
	for (let i = 0; i < pts.length; i++) {
		if (arc.prefix[i] < s - COST_EPS) left.push({ x: pts[i].x, y: pts[i].y });
	}
	left.push({ x: proj.x, y: proj.y });
	const right: Vec2[] = [{ x: proj.x, y: proj.y }];
	for (let i = 1; i < pts.length; i++) {
		if (arc.prefix[i] > s + COST_EPS) right.push({ x: pts[i].x, y: pts[i].y });
	}
	return { left, right };
}

interface DijkstraResult {
	dist: Map<number, number>;
	prev: Map<number, { node: number; edge: number }>;
}

export class RouteGraph {
	private nodes = new Map<number, GraphNode>();
	private edges = new Map<number, GraphEdge>();
	readonly hqNodeId: number;
	private nextNodeId = 0;
	private nextEdgeId = 1;

	constructor(hq: Vec2) {
		this.hqNodeId = this.addNode(hq.x, hq.y);
	}

	get nodeCount(): number {
		return this.nodes.size;
	}

	get edgeCount(): number {
		return this.edges.size;
	}

	getOrThrowNode(id: number): GraphNode {
		const n = this.nodes.get(id);
		if (!n) throw new Error(`unknown graph node ${id}`);
		return n;
	}

	nodeIdList(): number[] {
		return [...this.nodes.keys()];
	}

	edgeIdList(): number[] {
		return [...this.edges.keys()];
	}

	/** Number of edges incident to a node; 0 means it is isolated */
	nodeDegree(id: number): number {
		let n = 0;
		for (const e of this.edges.values()) {
			if (e.a === id || e.b === id) n++;
		}
		return n;
	}

	/** Keeps endpoints, forks and bends visible while straight-through degree-two nodes stay implicit. */
	shouldDrawNodeMarker(id: number): boolean {
		if (id === this.hqNodeId) return true;
		const node = this.nodes.get(id);
		if (!node) return false;

		let degree = 0;
		let firstX = 0;
		let firstY = 0;
		let secondX = 0;
		let secondY = 0;
		for (const edge of this.edges.values()) {
			if (edge.a !== id && edge.b !== id) continue;
			degree++;
			if (degree > 2) return true;

			let dx = 0;
			let dy = 0;
			if (edge.a === id) {
				const other = this.nodes.get(edge.b)!;
				for (let i = 0; i <= edge.mid.length; i++) {
					const point = i < edge.mid.length ? edge.mid[i] : other;
					dx = point.x - node.x;
					dy = point.y - node.y;
					if (Math.hypot(dx, dy) > ENDPOINT_EPS_PX) break;
				}
			} else {
				const other = this.nodes.get(edge.a)!;
				for (let i = edge.mid.length - 1; i >= -1; i--) {
					const point = i >= 0 ? edge.mid[i] : other;
					dx = point.x - node.x;
					dy = point.y - node.y;
					if (Math.hypot(dx, dy) > ENDPOINT_EPS_PX) break;
				}
			}

			if (degree === 1) {
				firstX = dx;
				firstY = dy;
			} else {
				secondX = dx;
				secondY = dy;
			}
		}
		if (degree !== 2) return true;

		const lengths = Math.hypot(firstX, firstY) * Math.hypot(secondX, secondY);
		if (lengths <= ENDPOINT_EPS_PX) return true;
		const alignment = (firstX * secondX + firstY * secondY) / lengths;
		return alignment > -Math.cos(GRAPH_MARKER_MIN_TURN_RAD);
	}

	/** Shortest travel cost between two points on the net (vertices or edge interiors) */
	netDistance(p: NetPoint, q: NetPoint): number {
		return this.netRoute(p, q).cost;
	}

	/**
	 * Append a driven or commanded polyline to the net as nodes and edges. Points closer than `minSegPx`
	 * to the running segment start fold into one segment, so a dense trail stays a compact network.
	 * Coincident points reuse the existing node. Returns the node at the end of the path.
	 */
	addPath(points: Vec2[], status: EdgeStatus = 'planned', minSegPx = 8): number | null {
		if (points.length === 0) return null;
		// Join the path's start to the existing net so a driven trail becomes part of the network
		const near = this.nearestOnNet(points[0].x, points[0].y);
		let segStart = points[0];
		let segStartId = this.addNode(segStart.x, segStart.y);
		if (near && near.dist > ENDPOINT_EPS_PX) {
			const attachId =
				near.point.kind === 'node'
					? near.point.nodeId
					: this.insertOnEdge(near.point.edgeId, near.point.x, near.point.y)?.nodeId;
			if (attachId !== undefined && attachId !== segStartId && !this.edgeExists(attachId, segStartId)) {
				this.addEdge(attachId, segStartId, [], status);
			}
		}
		for (let i = 1; i < points.length; i++) {
			const p = points[i];
			const last = i === points.length - 1;
			if (!last && dist(segStart.x, segStart.y, p.x, p.y) < minSegPx) continue;
			const id = this.addNode(p.x, p.y);
			if (!this.edgeExists(segStartId, id)) this.addEdge(segStartId, id, [], status);
			segStart = p;
			segStartId = id;
		}
		return segStartId;
	}

	/** True when a and b are already joined, in either direction */
	edgeExists(a: number, b: number): boolean {
		for (const e of this.edges.values()) {
			if ((e.a === a && e.b === b) || (e.a === b && e.b === a)) return true;
		}
		return false;
	}

	/** Nearest edge to a point within a map-space radius, or null */
	nearestEdge(x: number, y: number, radius: number): { edgeId: number; x: number; y: number; dist: number } | null {
		let best: { edgeId: number; x: number; y: number; dist: number } | null = null;
		for (const id of this.edges.keys()) {
			const near = this.nearestOnEdge(id, x, y);
			if (near && near.dist <= radius && (!best || near.dist < best.dist - COST_EPS)) {
				best = { edgeId: id, x: near.x, y: near.y, dist: near.dist };
			}
		}
		return best;
	}

	getEdge(id: number): GraphEdge | undefined {
		return this.edges.get(id);
	}

	nodePoint(id: number): NetPoint {
		const n = this.getOrThrowNode(id);
		return { kind: 'node', nodeId: id, x: n.x, y: n.y };
	}

	/** Exact-position dedup at creation only; near points stay distinct (no tolerance merging) */
	addNode(x: number, y: number): number {
		for (const n of this.nodes.values()) {
			if (Math.abs(n.x - x) < DEDUP_EPS_PX && Math.abs(n.y - y) < DEDUP_EPS_PX) return n.id;
		}
		const id = this.nextNodeId++;
		this.nodes.set(id, { id, x, y });
		return id;
	}

	addEdge(a: number, b: number, mid: Vec2[] = [], status: EdgeStatus = 'planned'): number | null {
		if (a === b) return null;
		const na = this.nodes.get(a);
		const nb = this.nodes.get(b);
		if (!na || !nb) return null;
		const pts: Vec2[] = [{ x: na.x, y: na.y }, ...mid, { x: nb.x, y: nb.y }];
		if (polylineLength(pts) <= ENDPOINT_EPS_PX) return null;
		const id = this.nextEdgeId++;
		this.edges.set(id, {
			id,
			a,
			b,
			mid: mid.map((p) => ({ x: p.x, y: p.y })),
			status,
		});
		return id;
	}

	/** HQ is a stable node and cannot be removed */
	removeNode(id: number): void {
		if (id === this.hqNodeId) return;
		for (const [eid, e] of this.edges) {
			if (e.a === id || e.b === id) this.edges.delete(eid);
		}
		this.nodes.delete(id);
	}

	removeEdge(id: number): void {
		this.edges.delete(id);
	}

	/** Geometry follows the nodes, so moving a node moves every incident edge with it */
	moveNode(id: number, x: number, y: number): void {
		const n = this.nodes.get(id);
		if (!n) return;
		n.x = x;
		n.y = y;
	}

	edgePoints(edge: GraphEdge): Vec2[] {
		const a = this.getOrThrowNode(edge.a);
		const b = this.getOrThrowNode(edge.b);
		return [{ x: a.x, y: a.y }, ...edge.mid, { x: b.x, y: b.y }];
	}

	edgeLength(edge: GraphEdge): number {
		return polylineLength(this.edgePoints(edge));
	}

	private edgeCost(edge: GraphEdge): number {
		return this.edgeLength(edge) / ASSUMED_SPEED_PX_PER_SEC;
	}

	/** Estimated travel time (seconds) between two nodes along the net; Infinity when disconnected */
	nodeDistance(a: number, b: number): number {
		return this.dijkstra(new Map([[a, 0]])).dist.get(b) ?? Infinity;
	}

	private cost(lengthPx: number): number {
		return lengthPx / ASSUMED_SPEED_PX_PER_SEC;
	}

	nearestOnEdge(
		edgeId: number,
		x: number,
		y: number
	): { x: number; y: number; dist: number; segIndex: number; t: number } | null {
		const edge = this.edges.get(edgeId);
		if (!edge) return null;
		const pts = this.edgePoints(edge);
		let best: { x: number; y: number; dist: number; segIndex: number; t: number } | null = null;
		for (let i = 0; i < pts.length - 1; i++) {
			const c = closestOnSegment(x, y, pts[i], pts[i + 1]);
			if (!best || c.dist < best.dist - COST_EPS) {
				best = { x: c.x, y: c.y, dist: c.dist, segIndex: i, t: c.t };
			}
		}
		return best;
	}

	/** Nearest position on the net, node or edge interior; nodes win distance ties */
	nearestOnNet(x: number, y: number): { point: NetPoint; dist: number } | null {
		let best: { point: NetPoint; dist: number } | null = null;
		for (const n of this.nodes.values()) {
			const d = dist(x, y, n.x, n.y);
			if (!best || d < best.dist - COST_EPS) best = { point: this.nodePoint(n.id), dist: d };
		}
		for (const e of this.edges.values()) {
			const near = this.nearestOnEdge(e.id, x, y);
			if (near && (!best || near.dist < best.dist - COST_EPS)) {
				best = {
					point: {
						kind: 'edge',
						edgeId: e.id,
						segIndex: near.segIndex,
						t: near.t,
						x: near.x,
						y: near.y,
					},
					dist: near.dist,
				};
			}
		}
		return best;
	}

	/**
	 * Insert a node on an edge at the closest point to (x, y). Reuses an endpoint when the projection
	 * lands on it; otherwise splits the edge, preserving geometry, direction, status and total cost.
	 */
	insertOnEdge(edgeId: number, x: number, y: number): { nodeId: number; edgeIds: number[] } | null {
		const edge = this.edges.get(edgeId);
		if (!edge) return null;
		const near = this.nearestOnEdge(edgeId, x, y);
		if (!near) return null;
		const pts = this.edgePoints(edge);
		const first = pts[0];
		const last = pts[pts.length - 1];
		if (dist(near.x, near.y, first.x, first.y) <= ENDPOINT_EPS_PX) {
			return { nodeId: edge.a, edgeIds: [] };
		}
		if (dist(near.x, near.y, last.x, last.y) <= ENDPOINT_EPS_PX) {
			return { nodeId: edge.b, edgeIds: [] };
		}
		const arc = buildArc(pts);
		const s = this.arcOfPoint(arc, near.segIndex, near.t);
		const nodeId = this.addNode(near.x, near.y);
		const parts = splitPolyline(pts, s);
		const leftId = this.addEdge(edge.a, nodeId, parts.left.slice(1, -1), edge.status);
		const rightId = this.addEdge(nodeId, edge.b, parts.right.slice(1, -1), edge.status);
		this.edges.delete(edgeId);
		const edgeIds: number[] = [];
		if (leftId !== null) edgeIds.push(leftId);
		if (rightId !== null) edgeIds.push(rightId);
		return { nodeId, edgeIds };
	}

	private arcOfPoint(arc: Arc, segIndex: number, t: number): number {
		return arc.prefix[segIndex] + t * (arc.prefix[segIndex + 1] - arc.prefix[segIndex]);
	}

	private distAlongToEndpoint(edge: GraphEdge, p: EdgePoint, endpointId: number): number {
		const arc = buildArc(this.edgePoints(edge));
		const s = this.arcOfPoint(arc, p.segIndex, p.t);
		return Math.abs(s - (endpointId === edge.a ? 0 : arc.total));
	}

	private distAlongSameEdge(edge: GraphEdge, p: EdgePoint, q: EdgePoint): number {
		const arc = buildArc(this.edgePoints(edge));
		return Math.abs(this.arcOfPoint(arc, p.segIndex, p.t) - this.arcOfPoint(arc, q.segIndex, q.t));
	}

	/** Points along one edge from `from` to `to` (both on the edge), inclusive */
	private partialPolyline(edge: GraphEdge, from: EdgePoint, to: EdgePoint): Vec2[] {
		const arc = buildArc(this.edgePoints(edge));
		const sFrom = this.arcOfPoint(arc, from.segIndex, from.t);
		const sTo = this.arcOfPoint(arc, to.segIndex, to.t);
		const lo = Math.min(sFrom, sTo);
		const hi = Math.max(sFrom, sTo);
		const samples = [lo];
		for (let i = 1; i < arc.pts.length - 1; i++) {
			const s = arc.prefix[i];
			if (s > lo + COST_EPS && s < hi - COST_EPS) samples.push(s);
		}
		samples.push(hi);
		const out: Vec2[] = [];
		for (const s of samples) {
			const p = pointAtArc(arc, s);
			out.push({ x: p.x, y: p.y });
		}
		if (sFrom > sTo) out.reverse();
		return out;
	}

	private dijkstra(initial: Map<number, number>): DijkstraResult {
		const dist = new Map<number, number>(initial);
		const prev = new Map<number, { node: number; edge: number }>();
		const done = new Set<number>();
		while (true) {
			let bestId = -1;
			let bestD = Infinity;
			for (const [id, d] of dist) {
				if (done.has(id)) continue;
				if (d < bestD - COST_EPS || (Math.abs(d - bestD) <= COST_EPS && (bestId < 0 || id < bestId))) {
					bestD = d;
					bestId = id;
				}
			}
			if (bestId < 0) break;
			done.add(bestId);
			for (const e of this.edges.values()) {
				let other = -1;
				if (e.a === bestId) other = e.b;
				else if (e.b === bestId) other = e.a;
				else continue;
				if (done.has(other)) continue;
				const nd = bestD + this.edgeCost(e);
				const od = dist.get(other);
				if (od === undefined || nd < od - COST_EPS) {
					dist.set(other, nd);
					prev.set(other, { node: bestId, edge: e.id });
				}
			}
		}
		return { dist, prev };
	}

	private sourceOf(prev: Map<number, { node: number; edge: number }>, id: number): number {
		let cur = id;
		while (prev.has(cur)) cur = prev.get(cur)!.node;
		return cur;
	}

	private nodePathIds(from: number, to: number, prev: Map<number, { node: number; edge: number }>): number[] {
		const path = [to];
		let cur = to;
		while (cur !== from) {
			const p = prev.get(cur);
			if (!p) return [];
			cur = p.node;
			path.push(cur);
		}
		path.reverse();
		return path;
	}

	private expandNodePath(nodeIds: number[], prev: Map<number, { node: number; edge: number }>): Vec2[] {
		const out: Vec2[] = [];
		for (let i = 0; i < nodeIds.length; i++) {
			const n = this.getOrThrowNode(nodeIds[i]);
			if (i === 0) {
				out.push({ x: n.x, y: n.y });
				continue;
			}
			const edgeId = prev.get(nodeIds[i])?.edge;
			const edge = edgeId === undefined ? undefined : this.edges.get(edgeId);
			if (!edge) {
				out.push({ x: n.x, y: n.y });
				continue;
			}
			const pts = this.edgePoints(edge);
			if (edge.a === nodeIds[i - 1]) out.push(...pts.slice(1));
			else out.push(...pts.slice(0, -1).reverse());
		}
		return out;
	}

	/** Exact net distance and polyline between two points on the net (partial edges allowed) */
	private netRoute(p: NetPoint, q: NetPoint): { cost: number; points: Vec2[] } {
		if (p.kind === 'node') {
			if (q.kind === 'node') {
				if (p.nodeId === q.nodeId) return { cost: 0, points: [{ x: p.x, y: p.y }] };
				const d = this.dijkstra(new Map([[p.nodeId, 0]]));
				const nodeDist = d.dist.get(q.nodeId);
				if (nodeDist === undefined) return { cost: Infinity, points: [] };
				const ids = this.nodePathIds(p.nodeId, q.nodeId, d.prev);
				return { cost: nodeDist, points: this.expandNodePath(ids, d.prev) };
			}
			const mirror = this.netRoute(q, p);
			return { cost: mirror.cost, points: mirror.points.slice().reverse() };
		}
		if (q.kind === 'node') {
			const edge = this.edges.get(p.edgeId)!;
			let best = Infinity;
			let bestEnd = -1;
			for (const endId of [edge.a, edge.b]) {
				const along = this.distAlongToEndpoint(edge, p, endId);
				const d = this.dijkstra(new Map([[endId, 0]]));
				const nd = d.dist.get(q.nodeId);
				if (nd === undefined) continue;
				const c = along + nd;
				if (c < best - COST_EPS) {
					best = c;
					bestEnd = endId;
				}
			}
			if (bestEnd < 0) return { cost: Infinity, points: [] };
			const d = this.dijkstra(new Map([[bestEnd, 0]]));
			const ids = this.nodePathIds(bestEnd, q.nodeId, d.prev);
			const points = this.partialPolyline(edge, p, this.endpointPoint(edge, bestEnd));
			return { cost: best, points: concatDedup(points, this.expandNodePath(ids, d.prev)) };
		}
		const ep = this.edges.get(p.edgeId)!;
		const eq = this.edges.get(q.edgeId)!;
		const via = this.viaNodeCost(ep, p, eq, q);
		if (p.edgeId === q.edgeId) {
			const direct = this.distAlongSameEdge(ep, p, q);
			if (direct <= via.cost + COST_EPS) {
				return { cost: direct, points: this.partialPolyline(ep, p, q) };
			}
		}
		if (!Number.isFinite(via.cost)) return { cost: Infinity, points: [] };
		return { cost: via.cost, points: this.assembleVia(ep, p, eq, q, via.x, via.y) };
	}

	private viaNodeCost(ep: GraphEdge, p: EdgePoint, eq: GraphEdge, q: EdgePoint): { cost: number; x: number; y: number } {
		let best = Infinity;
		let bestX = -1;
		let bestY = -1;
		for (const x of [ep.a, ep.b]) {
			const alongP = this.distAlongToEndpoint(ep, p, x);
			const d = this.dijkstra(new Map([[x, 0]]));
			for (const y of [eq.a, eq.b]) {
				const nd = d.dist.get(y);
				if (nd === undefined) continue;
				const c = alongP + nd + this.distAlongToEndpoint(eq, q, y);
				if (c < best - COST_EPS) {
					best = c;
					bestX = x;
					bestY = y;
				}
			}
		}
		return { cost: best, x: bestX, y: bestY };
	}

	private assembleVia(ep: GraphEdge, p: EdgePoint, eq: GraphEdge, q: EdgePoint, x: number, y: number): Vec2[] {
		const d = this.dijkstra(new Map([[x, 0]]));
		const ids = this.nodePathIds(x, y, d.prev);
		const first = this.partialPolyline(ep, p, this.endpointPoint(ep, x));
		const middle = this.expandNodePath(ids, d.prev);
		const last = this.partialPolyline(eq, this.endpointPoint(eq, y), q);
		return concatDedup(concatDedup(first, middle), last);
	}

	private endpointPoint(edge: GraphEdge, endpointId: number): EdgePoint {
		const last = this.edgePoints(edge).length - 2;
		return endpointId === edge.a ? { segIndex: 0, t: 0 } : { segIndex: last, t: 1 };
	}

	/**
	 * Cheapest estimated-time route from start to goal through the net. Both off-net: the rover flies to
	 * a node, travels at least one net edge, then flies to the goal. One on-net: partial-edge travel.
	 */
	planRoute(start: Vec2, goal: Vec2): PlannedRoute | NoPath {
		if (this.edges.size === 0) return { ok: false, reason: 'net is empty' };
		const sOn = this.netPointAt(start);
		const gOn = this.netPointAt(goal);
		if (sOn && gOn) {
			const route = this.netRoute(sOn, gOn);
			if (!Number.isFinite(route.cost)) return { ok: false, reason: 'no net path' };
			return { ok: true, cost: route.cost, join: sOn, attachment: gOn, points: route.points };
		}
		if (sOn) return this.planFromOnNet(sOn, goal);
		if (gOn) return this.planToOnNet(start, gOn);
		return this.planOffNet(start, goal);
	 }

	/**
	 * Route to an existing net node (a click on a node). An off-net start must travel at least one net
	 * edge; unreachable nodes are an explicit no-path.
	 */
	planRouteToNode(start: Vec2, goalNodeId: number, requireNetTravel = true): PlannedRoute | NoPath {
		const goal = this.nodePoint(goalNodeId);
		const sOn = this.netPointAt(start);
		const near = this.nearestOnNet(start.x, start.y);
		const join = sOn ?? (near ? near.point : null);
		if (!join) return { ok: false, reason: 'net is empty' };
		const route = this.netRoute(join, goal);
		if (!Number.isFinite(route.cost)) return { ok: false, reason: 'no net path to node' };
		// The closest net point being the goal itself means the rover is already there, not that the net is unused
		const atGoal = join.kind === 'node' && join.nodeId === goalNodeId;
		if (requireNetTravel && !atGoal && route.cost <= COST_EPS) {
			return { ok: false, reason: 'no net travel to node' };
		}
		// On-net starts are already the first route point; an off-net start adds its connector
		const points = sOn
			? route.points
			: concatDedup([{ x: start.x, y: start.y }], route.points);
		return {
			ok: true,
			cost: this.cost(dist(start.x, start.y, join.x, join.y)) + route.cost,
			join,
			attachment: goal,
			points,
		};
	}

	private netPointAt(p: Vec2): NetPoint | null {
		const near = this.nearestOnNet(p.x, p.y);
		return near && near.dist <= ON_NET_EPS_PX ? near.point : null;
	}

	private nodeStartCosts(start: Vec2): Map<number, number> {
		const m = new Map<number, number>();
		for (const n of this.nodes.values()) {
			m.set(n.id, this.cost(dist(start.x, start.y, n.x, n.y)));
		}
		return m;
	}

	private nodeGoalCosts(goal: Vec2): Map<number, number> {
		const m = new Map<number, number>();
		for (const n of this.nodes.values()) {
			m.set(n.id, this.cost(dist(goal.x, goal.y, n.x, n.y)));
		}
		return m;
	}

	/** Off-net start and goal: the rover must fly in, travel at least one net edge, then fly out */
	private planOffNet(start: Vec2, goal: Vec2): PlannedRoute | NoPath {
		const sNear = this.nearestOnNet(start.x, start.y);
		const gNear = this.nearestOnNet(goal.x, goal.y);
		if (!sNear || !gNear) return { ok: false, reason: 'net is empty' };
		const route = this.netRoute(sNear.point, gNear.point);
		if (!Number.isFinite(route.cost)) return { ok: false, reason: 'no net path' };
		// A start and goal that snap to the same spot would only touch the net and leave: the net must carry it
		if (route.cost > COST_EPS) {
			return {
				ok: true,
				cost: this.cost(sNear.dist) + route.cost + this.cost(gNear.dist),
				join: sNear.point,
				attachment: gNear.point,
				points: concatDedup(
					concatDedup([{ x: start.x, y: start.y }], route.points),
					[{ x: goal.x, y: goal.y }]
				),
			};
		}
		return this.planOffNetViaEdge(start, goal);
	}

	/** Fallback that traverses one full net edge when the closest-point snap carries no net travel */
	private planOffNetViaEdge(start: Vec2, goal: Vec2): PlannedRoute | NoPath {
		const dS = this.dijkstra(this.nodeStartCosts(start));
		const dG = this.dijkstra(this.nodeGoalCosts(goal));
		let best = Infinity;
		let bestU = -1;
		let bestV = -1;
		let bestEdge = -1;
		for (const e of this.edges.values()) {
			const w = this.edgeCost(e);
			const du = dS.dist.get(e.a);
			const dv = dG.dist.get(e.b);
			if (du !== undefined && dv !== undefined) {
				const c = du + w + dv;
				if (c < best - COST_EPS) {
					best = c;
					bestU = e.a;
					bestV = e.b;
					bestEdge = e.id;
				}
			}
			const du2 = dS.dist.get(e.b);
			const dv2 = dG.dist.get(e.a);
			if (du2 !== undefined && dv2 !== undefined) {
				const c = du2 + w + dv2;
				if (c < best - COST_EPS) {
					best = c;
					bestU = e.b;
					bestV = e.a;
					bestEdge = e.id;
				}
			}
		}
		if (bestEdge < 0) return { ok: false, reason: 'no route through the net' };
		const joinNode = this.sourceOf(dS.prev, bestU);
		const attachNode = this.sourceOf(dG.prev, bestV);
		const first = this.expandNodePath(this.nodePathIds(joinNode, bestU, dS.prev), dS.prev);
		const edgePts = this.edgePoints(this.edges.get(bestEdge)!);
		const crossing = this.edges.get(bestEdge)!.a === bestU ? edgePts : edgePts.slice().reverse();
		const second = this.expandNodePath(this.nodePathIds(bestV, attachNode, dG.prev), dG.prev);
		const points = concatDedup(
			concatDedup([{ x: start.x, y: start.y }, ...first], crossing),
			concatDedup(second, [{ x: goal.x, y: goal.y }])
		);
		return {
			ok: true,
			cost: best,
			join: this.nodePoint(joinNode),
			attachment: this.nodePoint(attachNode),
			points,
		};
	}

	private planFromOnNet(s: NetPoint, goal: Vec2): PlannedRoute | NoPath {
		const near = this.nearestOnNet(goal.x, goal.y);
		if (!near) return { ok: false, reason: 'net is empty' };
		const route = this.netRoute(s, near.point);
		if (!Number.isFinite(route.cost)) return { ok: false, reason: 'no route through the net' };
		return {
			ok: true,
			cost: route.cost + this.cost(near.dist),
			join: s,
			attachment: near.point,
			points: concatDedup(route.points, [{ x: goal.x, y: goal.y }]),
		};
	}

	private planToOnNet(start: Vec2, g: NetPoint): PlannedRoute | NoPath {
		const near = this.nearestOnNet(start.x, start.y);
		if (!near) return { ok: false, reason: 'net is empty' };
		const route = this.netRoute(near.point, g);
		if (!Number.isFinite(route.cost)) return { ok: false, reason: 'no route through the net' };
		return {
			ok: true,
			cost: this.cost(near.dist) + route.cost,
			join: near.point,
			attachment: g,
			points: concatDedup([{ x: start.x, y: start.y }], route.points),
		};
	}

	/** Connected-component labels; nodes in different components are not reachable from each other */
	componentLabels(): Map<number, number> {
		const labels = new Map<number, number>();
		let next = 0;
		for (const id of this.nodes.keys()) {
			if (labels.has(id)) continue;
			const stack = [id];
			labels.set(id, next);
			while (stack.length > 0) {
				const cur = stack.pop()!;
				for (const e of this.edges.values()) {
					let other = -1;
					if (e.a === cur) other = e.b;
					else if (e.b === cur) other = e.a;
					if (other >= 0 && !labels.has(other)) {
						labels.set(other, next);
						stack.push(other);
					}
				}
			}
			next++;
		}
		return labels;
	}

	canReachHq(nodeId: number): boolean {
		const labels = this.componentLabels();
		return labels.get(nodeId) === labels.get(this.hqNodeId);
	}
}

function concatDedup(a: Vec2[], b: Vec2[]): Vec2[] {
	const out = a.slice();
	for (const p of b) {
		const last = out[out.length - 1];
		if (!last || dist(last.x, last.y, p.x, p.y) > COST_EPS) out.push(p);
	}
	return out;
}
