// owns: screen-space hit tolerances for route graph map gestures
// edit for: pick radii, drag threshold and display-size conversion

import { MAP_SIZE, Vec2 } from './types';

export const GRAPH_NODE_PICK_RADIUS_CSS_PX = 10;
export const GRAPH_EDGE_PICK_RADIUS_CSS_PX = 8;
export const GRAPH_NODE_DRAG_THRESHOLD_CSS_PX = 4;

export function cssPixelsToMapRadius(radiusCssPx: number, displayedMapWidthCssPx: number): number {
	return (radiusCssPx * MAP_SIZE) / displayedMapWidthCssPx;
}

export function mapDeltaExceedsCssRadius(
	from: Vec2,
	to: Vec2,
	radiusCssPx: number,
	displayedMapWidthCssPx: number
): boolean {
	const radiusMapPx = cssPixelsToMapRadius(radiusCssPx, displayedMapWidthCssPx);
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	return dx * dx + dy * dy > radiusMapPx * radiusMapPx;
}
