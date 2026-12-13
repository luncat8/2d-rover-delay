// owns: radio message wave drawing for the base<->rover link (uplink, downlink beacon stream)
// edit for: wave shapes, colours, interpolation

import { MissionSimulation } from './engine';

const UPLINK_COLOR = '#fbbf24';
const DOWNLINK_COLOR = '#38bdf8';

/** One draw pass for both directions: HQ -> rover command pulses, rover -> HQ telemetry stream */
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

/** Amber pulse ring travelling HQ -> rover along each in-flight command's frozen send-time path */
function drawUplinkWaves(
	ctx: CanvasRenderingContext2D,
	sim: MissionSimulation,
	scale: number,
	bsX: number,
	bsY: number,
	predMapX: number,
	predMapY: number
): void {
	if (sim.uplinkQueue.length === 0) return;
	for (const cmd of sim.uplinkQueue) {
		// Held commands (link down) park dim at HQ until the link returns
		const held = !Number.isFinite(cmd.arriveAt);
		const total = held ? 1 : Math.max(0.1, cmd.arriveAt - cmd.sentAt);
		const prog = held ? 0 : Math.max(0, Math.min(1, (sim.simTime - cmd.sentAt) / total));
		const x = bsX + (predMapX * scale - bsX) * prog;
		const y = bsY + (predMapY * scale - bsY) * prog;

		ctx.save();
		if (!held) {
			ctx.globalAlpha = 0.85 - prog * 0.45;
			ctx.strokeStyle = UPLINK_COLOR;
			ctx.lineWidth = 1.5;
			ctx.beginPath();
			ctx.arc(x, y, 4 + prog * 4, 0, Math.PI * 2);
			ctx.stroke();
		}
		ctx.globalAlpha = held ? 0.4 : 1;
		ctx.fillStyle = UPLINK_COLOR;
		ctx.beginPath();
		ctx.arc(x, y, 2.2, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}
}

/** Sky dots travelling rover -> HQ, one per in-flight telemetry report; dense traffic reads as a live beacon */
function drawDownlinkWaves(
	ctx: CanvasRenderingContext2D,
	sim: MissionSimulation,
	scale: number,
	bsX: number,
	bsY: number
): void {
	if (sim.downlinkQueue.length === 0) return;
	const now = sim.simTime;
	for (const pkt of sim.downlinkQueue) {
		const span = pkt.arriveAt - pkt.emittedAt;
		const prog = span > 0 ? Math.max(0, Math.min(1, (now - pkt.emittedAt) / span)) : 1;
		const sx = pkt.state.x * scale;
		const sy = pkt.state.y * scale;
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
