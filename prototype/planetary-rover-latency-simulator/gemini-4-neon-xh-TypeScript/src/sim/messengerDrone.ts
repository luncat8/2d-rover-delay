// owns: messenger-drone flight lifecycle and outage telemetry buffer
// edit for: dispatch timing, payload handoff and buffer bounds

import type { TelemetryPacket, Vec2 } from './types';

export const MESSENGER_DRONE_AUTO_DELAY_REAL_SEC = 3;
export const MESSENGER_DRONE_TELEMETRY_BUFFER_CAPACITY = 24;

export interface MessengerDroneMission {
	phase: 'OUTBOUND' | 'RETURNING';
	launchMode: 'AUTO' | 'MANUAL';
	launchedAt: number;
	pickupAt: number;
	returnAt: number;
	targetX: number;
	targetY: number;
	commandCount: number;
	telemetry: TelemetryPacket[];
}

export class MessengerDrone {
	mission: MessengerDroneMission | null = null;
	readonly telemetryBuffer: TelemetryPacket[] = [];
	bufferOverflowCount = 0;
	directOutageRealSec = 0;
	private directLinkDown = false;

	observeDirectLink(isUp: boolean, realDeltaSec: number): boolean {
		if (!isUp) {
			this.directLinkDown = true;
			this.directOutageRealSec += realDeltaSec;
			return false;
		}
		const restored = this.directLinkDown;
		this.directLinkDown = false;
		this.directOutageRealSec = 0;
		return restored;
	}

	bufferTelemetry(packet: TelemetryPacket): void {
		if (this.telemetryBuffer.length >= MESSENGER_DRONE_TELEMETRY_BUFFER_CAPACITY) {
			this.telemetryBuffer.shift();
			this.bufferOverflowCount++;
		}
		packet.arriveAt = Infinity;
		packet.channel = 'HOLD';
		packet.transmittedAt = null;
		packet.oneWayDelay = 0;
		this.telemetryBuffer.push(packet);
	}

	launch(
		now: number,
		target: Vec2,
		oneWaySec: number,
		commandCount: number,
		launchMode: 'AUTO' | 'MANUAL'
	): boolean {
		if (this.mission) return false;
		const pickupAt = now + oneWaySec;
		this.mission = {
			phase: 'OUTBOUND',
			launchMode,
			launchedAt: now,
			pickupAt,
			returnAt: pickupAt + oneWaySec,
			targetX: target.x,
			targetY: target.y,
			commandCount,
			telemetry: [],
		};
		return true;
	}

	advance(now: number): TelemetryPacket[] | null {
		const mission = this.mission;
		if (!mission) return null;
		if (mission.phase === 'OUTBOUND' && now >= mission.pickupAt) {
			mission.phase = 'RETURNING';
			mission.telemetry = this.takeTelemetryForDrone(mission);
		}
		if (mission.phase !== 'RETURNING' || now < mission.returnAt) return null;
		this.mission = null;
		return mission.telemetry;
	}

	private takeTelemetryForDrone(mission: MessengerDroneMission): TelemetryPacket[] {
		const telemetry: TelemetryPacket[] = [];
		for (let i = 0; i < this.telemetryBuffer.length; ) {
			const packet = this.telemetryBuffer[i];
			if (packet.requestedMode !== 'AUTO' && packet.requestedMode !== 'DRONE') {
				i++;
				continue;
			}
			this.telemetryBuffer.splice(i, 1);
			packet.channel = 'DRONE';
			packet.transmittedAt = mission.pickupAt;
			packet.oneWayDelay = mission.returnAt - mission.pickupAt;
			packet.arriveAt = mission.returnAt;
			telemetry.push(packet);
		}
		return telemetry;
	}

	reset(): void {
		this.mission = null;
		this.telemetryBuffer.length = 0;
		this.bufferOverflowCount = 0;
		this.directOutageRealSec = 0;
		this.directLinkDown = false;
	}
}
