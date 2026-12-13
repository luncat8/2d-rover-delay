// owns: rover marker geometry, collision collapse and pill placement for the 3 map views
// edit for: marker shapes, colours, collapse distance, label placement

export type RoverMarkerKind = 'reported' | 'predicted' | 'truth';

export interface RoverMarkerInput {
	kind: RoverMarkerKind;
	/** Map coordinates [0..511] */
	x: number;
	y: number;
	heading: number;
	/** Pill text without the collapse suffix */
	label: string;
	/** Over safe speed: the reported marker reads as a warning instead of nominal */
	alert?: boolean;
}

export interface RoverMarkerDraw {
	kind: RoverMarkerKind;
	x: number;
	y: number;
	heading: number;
	label: string;
	/** Pill box in css px; text is drawn inside it */
	labelX: number;
	labelY: number;
	labelW: number;
	labelBg: string;
	alert: boolean;
	/** True when a higher-priority marker owns this position: a colour dot, no pill */
	dot: boolean;
	/** Kinds that collapsed onto this marker; spelled out in its pill as `=PRD` / `=REAL` */
	collapsed: RoverMarkerKind[];
}

/** Below this screen separation two markers read as one position */
const COLLAPSE_PX = 9;
const TRI_LOCAL_X = 4.5;
const TRI_HALF_SPAN = 3.8;
const PILL_H = 12;
const PILL_CHAR_W = 5.4;
const MAX_MARKERS = 3;

/** Input order is priority: reported > predicted > truth. Later ones collapse onto earlier ones. */
const SHORT_CODE: Record<RoverMarkerKind, string> = { reported: 'RPT', predicted: 'PRD', truth: 'REAL' };

interface Style {
	fill: string;
	stroke: string;
	dashed: boolean;
	pillBg: string;
	pillFg: string;
}

const STYLES: Record<RoverMarkerKind | 'reportedAlert', Style> = {
	reported: { fill: '#38bdf8', stroke: '#38bdf8', dashed: false, pillBg: 'rgba(7, 15, 28, 0.86)', pillFg: '#7dd3fc' },
	predicted: { fill: 'rgba(245, 158, 11, 0.35)', stroke: '#fbbf24', dashed: true, pillBg: 'rgba(24, 15, 4, 0.86)', pillFg: '#fbbf24' },
	truth: { fill: 'none', stroke: '#34d399', dashed: false, pillBg: 'rgba(4, 22, 16, 0.86)', pillFg: '#6ee7b7' },
	reportedAlert: { fill: '#f43f5e', stroke: '#f43f5e', dashed: false, pillBg: 'rgba(28, 6, 12, 0.88)', pillFg: '#fda4af' },
};

function styleFor(marker: RoverMarkerDraw): Style {
	return marker.kind === 'reported' && marker.alert ? STYLES.reportedAlert : STYLES[marker.kind];
}

interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

// Scratch: this runs every frame, so nothing is allocated after setup
const slots: RoverMarkerDraw[] = [];
for (let i = 0; i < MAX_MARKERS; i++) {
	slots.push({
		kind: 'reported', x: 0, y: 0, heading: 0, label: '', labelX: 0, labelY: 0, labelW: 0,
		labelBg: '', alert: false, dot: false, collapsed: [],
	});
}
const taken: Rect[] = [];
for (let i = 0; i < MAX_MARKERS; i++) taken.push({ x: 0, y: 0, w: 0, h: 0 });

function overlaps(a: Rect, b: Rect): boolean {
	return a.x < b.x + b.w + 2 && b.x < a.x + a.w + 2 && a.y < b.y + b.h + 2 && b.y < a.y + a.h + 2;
}

function clampRect(r: Rect, cssSide: number): void {
	r.x = Math.max(4, Math.min(cssSide - r.w - 4, r.x));
	r.y = Math.max(12, Math.min(cssSide - r.h - 4, r.y));
}

/** Pill spots in preference order: right-above, below, left-above, then a stack in the top-left corner */
function placePill(slot: number, r: Rect, sx: number, sy: number): void {
	if (slot === 0) {
		r.x = sx + 9;
		r.y = sy - 5;
	} else if (slot === 1) {
		r.x = sx - r.w * 0.5;
		r.y = sy + 12;
	} else if (slot === 2) {
		r.x = sx - r.w - 9;
		r.y = sy - 5;
	} else {
		r.x = 6;
		r.y = 26 + (slot - 3) * (PILL_H + 3);
	}
}

/**
 * Decides, per frame, which rovers get a triangle and where each pill goes. A marker that lands on a
 * higher-priority one collapses to a colour dot and hands its suffix to that pill, so "co-located" is
 * stated on screen instead of the extra marker disappearing silently.
 */
export function planRoverMarkers(
	markers: RoverMarkerInput[],
	scale: number,
	cssSide: number
): RoverMarkerDraw[] {
	const kept: RoverMarkerDraw[] = [];
	const dots: RoverMarkerDraw[] = [];
	let takenCount = 0;

	for (let i = 0; i < markers.length; i++) {
		const m = markers[i];
		const sx = m.x * scale;
		const sy = m.y * scale;
		const owner = kept.find((k) => Math.hypot(k.x * scale - sx, k.y * scale - sy) < COLLAPSE_PX);

		if (owner) {
			owner.collapsed.push(m.kind);
			const dot = slots[kept.length + dots.length];
			dot.kind = m.kind;
			dot.x = m.x;
			dot.y = m.y;
			dot.dot = true;
			dots.push(dot);
			continue;
		}

		const slot = slots[kept.length + dots.length];
		slot.kind = m.kind;
		slot.x = m.x;
		slot.y = m.y;
		slot.heading = m.heading;
		slot.label = m.label;
		slot.alert = m.alert === true;
		slot.dot = false;
		slot.collapsed.length = 0;
		kept.push(slot);
	}

	for (const k of kept) {
		let text = k.label;
		for (const kind of k.collapsed) text += ` =${SHORT_CODE[kind]}`;
		const sx = k.x * scale;
		const sy = k.y * scale;
		const rect = taken[takenCount];
		rect.w = text.length * PILL_CHAR_W + 8;
		rect.h = PILL_H;

		// First free spot wins; corners are the fallback so pills never cover each other
		for (let attempt = 0; attempt < 8; attempt++) {
			placePill(attempt, rect, sx, sy);
			clampRect(rect, cssSide);
			let collides = false;
			for (let t = 0; t < takenCount; t++) {
				if (overlaps(taken[t], rect)) {
					collides = true;
					break;
				}
			}
			if (!collides) break;
		}
		takenCount++;

		k.label = text;
		k.labelW = rect.w;
		k.labelBg = styleFor(k).pillBg;
		k.labelX = rect.x;
		k.labelY = rect.y;
	}

	// Truth first, then the forecast, then Earth's certainty on top
	return [...kept, ...dots].sort((a, b) => PAINT_ORDER[a.kind] - PAINT_ORDER[b.kind]);
}

const PAINT_ORDER: Record<RoverMarkerKind, number> = { truth: 0, predicted: 1, reported: 2 };

export function drawRoverMarkers(ctx: CanvasRenderingContext2D, plan: RoverMarkerDraw[], scale: number): void {
	for (const m of plan) {
		const sx = m.x * scale;
		const sy = m.y * scale;
		const style = styleFor(m);

		if (m.dot) {
			ctx.beginPath();
			ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
			ctx.fillStyle = 'rgba(7, 10, 16, 0.9)';
			ctx.fill();
			ctx.beginPath();
			ctx.arc(sx, sy, 2.1, 0, Math.PI * 2);
			ctx.fillStyle = style.stroke;
			ctx.fill();
			continue;
		}

		ctx.save();
		ctx.translate(sx, sy);
		ctx.rotate(m.heading);
		ctx.beginPath();
		ctx.moveTo(TRI_LOCAL_X, 0);
		ctx.lineTo(-TRI_LOCAL_X, -TRI_HALF_SPAN);
		ctx.lineTo(-TRI_LOCAL_X * 0.6, 0);
		ctx.lineTo(-TRI_LOCAL_X, TRI_HALF_SPAN);
		ctx.closePath();
		// Dark halo keeps a solid marker readable over bright regolith
		ctx.lineWidth = 3;
		ctx.strokeStyle = 'rgba(4, 7, 12, 0.8)';
		ctx.stroke();
		if (style.fill !== 'none') {
			ctx.fillStyle = style.fill;
			ctx.fill();
		}
		ctx.lineWidth = 1.25;
		if (style.dashed) ctx.setLineDash([2, 1.5]);
		ctx.strokeStyle = style.stroke;
		ctx.stroke();
		ctx.restore();
	}

	ctx.save();
	ctx.font = '600 9px "JetBrains Mono", monospace';
	ctx.textBaseline = 'middle';
	for (const m of plan) {
		if (m.dot) continue;
		ctx.fillStyle = m.labelBg;
		ctx.fillRect(m.labelX, m.labelY, m.labelW, PILL_H);
		ctx.fillStyle = styleFor(m).pillFg;
		ctx.fillText(m.label, m.labelX + 4, m.labelY + PILL_H * 0.55);
	}
	ctx.restore();
}
