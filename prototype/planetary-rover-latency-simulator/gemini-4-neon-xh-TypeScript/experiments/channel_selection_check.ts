// owns: headless checks for AUTO and forced radio-channel routing
// edit for: channel availability, HOLD recovery and packet labels

import { MissionSimulation } from '../src/sim/engine';
import {
	getSpaceRadioOneWaySec,
	isSpaceLinkAvailable,
	SPACE_EVOLUTION_TIME_SCALE,
} from '../src/sim/radio';
import { getWeatherFactor, INITIAL_SIM_TIME } from '../src/sim/solar';

let failures = 0;
function check(name: string, condition: boolean, detail = ''): void {
	if (condition) {
		console.log(`ok ${name}`);
	} else {
		failures++;
		console.log(`FAIL ${name} ${detail}`);
	}
}

function forceDirectLinkDown(sim: MissionSimulation): void {
	sim.map.getTrueSignalDbm = () => -130;
	sim.trueRover.radioLinkOk = false;
}

function advanceReal(sim: MissionSimulation, seconds: number): void {
	const step = 0.05;
	for (let elapsed = 0; elapsed < seconds; elapsed += step) sim.tick(step);
}

function setSimTime(sim: MissionSimulation, time: number): void {
	sim.simTime = time;
	sim.trueRover.simTime = time;
	sim.lastReported.simTime = time;
}

function sendCommand(sim: MissionSimulation) {
	sim.appendWaypoint(sim.trueRover.x + 35, sim.trueRover.y + 20);
	return sim.commandHistory[0];
}

const forcedDirect = new MissionSimulation(4207);
forcedDirect.paused = true;
forceDirectLinkDown(forcedDirect);
forcedDirect.setChannelMode('DIRECT');
const heldDirect = sendCommand(forcedDirect);
check('forced_direct_holds_when_unavailable', heldDirect.channel === 'HOLD' && heldDirect.requestedMode === 'DIRECT');
check('forced_direct_warns_once', forcedDirect.commsLog.some((event) => event.kind === 'WARN' && event.message.includes('DIRECT unavailable')));
forcedDirect.map.getTrueSignalDbm = () => -40;
forcedDirect.paused = false;
advanceReal(forcedDirect, 0.2);
check('forced_direct_releases_on_recovery', heldDirect.channel === 'DIRECT' && Number.isFinite(heldDirect.arriveAt));

const unavailableDrone = new MissionSimulation(4207);
unavailableDrone.paused = true;
unavailableDrone.setChannelMode('DRONE');
const heldDrone = sendCommand(unavailableDrone);
check('forced_drone_holds_when_direct_is_up', heldDrone.channel === 'HOLD' && unavailableDrone.trueRover.radioLinkOk);
check('forced_drone_warns_when_direct_is_up', unavailableDrone.commsLog.some((event) => event.kind === 'WARN' && event.message.includes('DRONE unavailable')));

const forcedSpace = new MissionSimulation(4207);
forcedSpace.paused = true;
forcedSpace.setChannelMode('SPACE');
const spaceCommand = sendCommand(forcedSpace);
const expectedSpaceOwlt = getSpaceRadioOneWaySec(INITIAL_SIM_TIME);
check(
	'forced_space_overrides_available_direct',
	forcedSpace.trueRover.radioLinkOk && spaceCommand.channel === 'SPACE' && forcedSpace.currentSpaceLinkUp
);
check('space_command_uses_weathered_owlt', Math.abs(spaceCommand.oneWayDelay - expectedSpaceOwlt) < 1e-6);
forcedSpace.paused = false;
advanceReal(forcedSpace, 2.2);
check(
	'space_mode_transmits_telemetry',
	forcedSpace.downlinkQueue.some((packet) => packet.channel === 'SPACE' && packet.requestedMode === 'SPACE')
);
forcedSpace.setChannelMode('DIRECT');
check('mode_change_does_not_rewrite_packet', spaceCommand.channel === 'SPACE' && spaceCommand.requestedMode === 'SPACE');

const autoSpace = new MissionSimulation(4207);
autoSpace.paused = true;
setSimTime(autoSpace, 1801);
forceDirectLinkDown(autoSpace);
autoSpace.setChannelMode('AUTO');
const badDustCommand = sendCommand(autoSpace);
check('auto_uses_space_when_drone_weather_is_bad', getWeatherFactor(1801) > 4 && badDustCommand.channel === 'SPACE');
check('auto_space_route_has_space_channel', badDustCommand.requestedMode === 'AUTO' && badDustCommand.transmittedAt === 1801);

const manualDrone = new MissionSimulation(4207);
manualDrone.paused = true;
forceDirectLinkDown(manualDrone);
manualDrone.setChannelMode('DRONE');
const droneCommand = sendCommand(manualDrone);
check('forced_drone_launches_immediately', droneCommand.channel === 'DRONE' && manualDrone.messengerDrone.mission?.launchMode === 'MANUAL');
check('forced_drone_packet_is_labelled', droneCommand.requestedMode === 'DRONE' && droneCommand.transmittedAt === manualDrone.simTime);

let blackoutAt = 0;
for (
	let time = INITIAL_SIM_TIME;
	time < 5000 * SPACE_EVOLUTION_TIME_SCALE;
	time += 0.1 * SPACE_EVOLUTION_TIME_SCALE
) {
	if (!isSpaceLinkAvailable(time)) {
		blackoutAt = time;
		break;
	}
}
const heldSpace = new MissionSimulation(4207);
heldSpace.simSpeed = 1;
heldSpace.paused = true;
setSimTime(heldSpace, blackoutAt + 0.1);
forceDirectLinkDown(heldSpace);
heldSpace.setChannelMode('SPACE');
const blackoutCommand = sendCommand(heldSpace);
check('forced_space_holds_during_blackout', blackoutAt > 0 && blackoutCommand.channel === 'HOLD');
check('forced_space_warns_during_blackout', heldSpace.commsLog.some((event) => event.kind === 'WARN' && event.message.includes('SPACE unavailable')));
let recoveryAt = blackoutAt;
while (!isSpaceLinkAvailable(recoveryAt)) recoveryAt += 0.1 * SPACE_EVOLUTION_TIME_SCALE;
setSimTime(heldSpace, recoveryAt);
heldSpace.paused = false;
advanceReal(heldSpace, 47);
check('forced_space_resumes_after_blackout', blackoutCommand.channel === 'SPACE' && Number.isFinite(blackoutCommand.arriveAt));
check('held_space_telemetry_resumes', heldSpace.messengerDrone.telemetryBuffer.length === 0 && heldSpace.downlinkQueue.some((packet) => packet.channel === 'SPACE'));

console.log(`channel_selection_pass=${failures === 0}`);
if (failures > 0) process.exit(1);
