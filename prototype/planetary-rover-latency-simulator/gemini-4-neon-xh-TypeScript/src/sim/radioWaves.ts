// owns: radio message wave drawing for the base<->rover link (uplink; downlink joins next)
// edit for: wave shapes, colours, interpolation

import { MissionSimulation } from './engine';

/** Amber pulse ring travelling HQ -> rover along the frozen send-time path of each in-flight command */
export function drawUplinkWaves(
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
		const total = Math.max(0.1, cmd.arriveAt - cmd.sentAt);
		const prog = Math.max(0, Math.min(1, (sim.simTime - cmd.sentAt) / total));
		const txX = bsX + (predMapX * scale - bsX) * prog;
		const txY = bsY + (predMapY * scale - bsY) * prog;

		ctx.save();
		ctx.strokeStyle = `rgba(245, 158, 11, ${0.85 - prog * 0.45})`;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.arc(txX, txY, 4 + prog * 4, 0, Math.PI * 2);
		ctx.stroke();

		ctx.fillStyle = '#fbbf24';
		ctx.beginPath();
		ctx.arc(txX, txY, 2.2, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}
}
