// owns: radio message crossing animation for the base<->rover link (visual layer, plan 0.5)
// edit for: wave shapes, colours, crossing floor

import { MissionSimulation } from './engine';

const UPLINK_COLOR = '#fbbf24';
const DOWNLINK_COLOR = '#38bdf8';

/** One draw pass for both directions; crossings are beacons so short delays stay visible */
export function drawLinkWaves(
	ctx: CanvasRenderingContext2D,
	sim: MissionSimulation,
	scale: number,
	bsX: number,
	bsY: number,
	predMapX: number,
	predMapY: number
): void {
	drawUplinkWaves(ctx, sim, scale, bsX, bsY, predMapX, predMapY);
	drawDownlinkWaves(ctx, sim, scale, bsX, bsY);
}

function drawUplinkWaves(
	ctx: CanvasRenderingContext2D,
	sim: MissionSimulation,
	scale: number,
	bsX: number,
	bsY: number,
	predMapX: number,
	predMapY: number
): void {
	// Held commands (link down) park dim at HQ until the link returns
	for (const cmd of sim.uplinkQueue) {
		if (Number.isFinite(cmd.arriveAt)) continue;
		ctx.save();
		ctx.globalAlpha = 0.4;
		ctx.fillStyle = UPLINK_COLOR;
		ctx.beginPath();
		ctx.arc(bsX, bsY, 2.2, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}
	for (const b of sim.uplinkBeacons) {
		const prog = (sim.simTime - b.t0) / b.spanSec;
		if (prog < 0 || prog >= 1) continue;
		const x = bsX + (predMapX * scale - bsX) * prog;
		const y = bsY + (predMapY * scale - bsY) * prog;

		ctx.save();
		ctx.globalAlpha = 0.85 - prog * 0.45;
		ctx.strokeStyle = UPLINK_COLOR;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.arc(x, y, 4 + prog * 4, 0, Math.PI * 2);
		ctx.stroke();

		ctx.globalAlpha = 1;
		ctx.fillStyle = UPLINK_COLOR;
		ctx.beginPath();
		ctx.arc(x, y, 2.2, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}
}

function drawDownlinkWaves(
	ctx: CanvasRenderingContext2D,
	sim: MissionSimulation,
	scale: number,
	bsX: number,
	bsY: number
): void {
	for (const b of sim.downlinkBeacons) {
		const prog = (sim.simTime - b.t0) / b.spanSec;
		if (prog < 0 || prog >= 1) continue;
		const sx = b.x * scale;
		const sy = b.y * scale;
		const x = sx + (bsX - sx) * prog;
		const y = sy + (bsY - sy) * prog;

		ctx.save();
		ctx.globalAlpha = 0.3 + 0.55 * prog;
		ctx.fillStyle = DOWNLINK_COLOR;
		ctx.beginPath();
		ctx.arc(x, y, 1.8 + prog, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}
}
