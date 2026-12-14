// owns: channel-coloured radio crossings and messenger-drone flight animation
// edit for: wave visuals, drone marker and minimum crossing visibility

import type { MissionSimulation } from './engine';
import type { RadioChannel } from './types';

const CHANNEL_COLORS: Record<RadioChannel, string> = {
	DIRECT: '#fbbf24',
	DRONE: '#34d399',
	SPACE: '#c084fc',
	HOLD: '#64748b',
};
const DRONE_COLOR = '#34d399';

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

export function drawMessengerDroneFlight(
	ctx: CanvasRenderingContext2D,
	sim: MissionSimulation,
	scale: number,
	bsX: number,
	bsY: number
): void {
	const mission = sim.messengerDrone.mission;
	if (!mission) return;
	const outbound = mission.phase === 'OUTBOUND';
	const targetX = mission.targetX * scale;
	const targetY = mission.targetY * scale;
	const fromX = outbound ? bsX : targetX;
	const fromY = outbound ? bsY : targetY;
	const toX = outbound ? targetX : bsX;
	const toY = outbound ? targetY : bsY;
	const startAt = outbound ? mission.launchedAt : mission.pickupAt;
	const endAt = outbound ? mission.pickupAt : mission.returnAt;
	const duration = endAt - startAt;
	const progress = duration > 0 ? Math.max(0, Math.min(1, (sim.simTime - startAt) / duration)) : 1;
	const x = fromX + (toX - fromX) * progress;
	const y = fromY + (toY - fromY) * progress;
	const angle = Math.atan2(toY - fromY, toX - fromX);

	ctx.save();
	ctx.strokeStyle = 'rgba(52, 211, 153, 0.58)';
	ctx.lineWidth = 1.2;
	ctx.setLineDash([5, 4]);
	ctx.beginPath();
	ctx.moveTo(bsX, bsY);
	ctx.lineTo(targetX, targetY);
	ctx.stroke();
	ctx.setLineDash([]);
	ctx.translate(x, y);
	ctx.rotate(angle);
	ctx.fillStyle = DRONE_COLOR;
	ctx.strokeStyle = '#a7f3d0';
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(6, 0);
	ctx.lineTo(-3.5, -3.2);
	ctx.lineTo(-1.5, 0);
	ctx.lineTo(-3.5, 3.2);
	ctx.closePath();
	ctx.fill();
	ctx.stroke();
	ctx.restore();

	ctx.save();
	ctx.font = '600 8px "JetBrains Mono", monospace';
	ctx.fillStyle = DRONE_COLOR;
	ctx.fillText(outbound ? 'DRONE OUT' : 'DRONE RETURN', x + 7, y - 6);
	ctx.restore();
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
	for (const cmd of sim.uplinkQueue) {
		if (Number.isFinite(cmd.arriveAt)) continue;
		ctx.save();
		ctx.globalAlpha = 0.4;
		ctx.fillStyle = CHANNEL_COLORS[cmd.channel];
		ctx.beginPath();
		ctx.arc(bsX, bsY, 2.2, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}
	for (const beacon of sim.uplinkBeacons) {
		const progress = (sim.simTime - beacon.t0) / beacon.spanSec;
		if (progress < 0 || progress >= 1) continue;
		const x = bsX + (predMapX * scale - bsX) * progress;
		const y = bsY + (predMapY * scale - bsY) * progress;
		const color = CHANNEL_COLORS[beacon.channel];

		ctx.save();
		ctx.globalAlpha = 0.85 - progress * 0.45;
		ctx.strokeStyle = color;
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.arc(x, y, 4 + progress * 4, 0, Math.PI * 2);
		ctx.stroke();

		ctx.globalAlpha = 1;
		ctx.fillStyle = color;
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
	for (const beacon of sim.downlinkBeacons) {
		const progress = (sim.simTime - beacon.t0) / beacon.spanSec;
		if (progress < 0 || progress >= 1) continue;
		const sx = beacon.x * scale;
		const sy = beacon.y * scale;
		const x = sx + (bsX - sx) * progress;
		const y = sy + (bsY - sy) * progress;

		ctx.save();
		ctx.globalAlpha = 0.3 + 0.55 * progress;
		ctx.fillStyle = CHANNEL_COLORS[beacon.channel];
		ctx.beginPath();
		ctx.arc(x, y, 1.8 + progress, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}
}
