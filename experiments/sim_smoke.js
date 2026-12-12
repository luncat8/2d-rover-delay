// L1 sim smoke: terrain range, delay bounds, uplink delivery, seq discard, prediction accuracy, battery
const fs = require("fs");
const vm = require("vm");
const files = ["terrain.js", "rover.js", "link.js"].map(f => fs.readFileSync("js/" + f, "utf8")).join("\n");

const driver = `
let failures = 0;
function check(name, cond, extra) {
	console.log((cond ? "PASS " : "FAIL ") + name + (extra !== undefined ? " " + extra : ""));
	if (!cond) failures++;
}
function stepSim(seconds) {
	const h = 0.05;
	const n = Math.round(seconds / h);
	for (let i = 0; i < n; i++) { linkStep(h); roverStep(roverTrue, roverRoute, h); }
}

terrainInit();
let mn = 9, mx = -9;
for (let i = 0; i < terrainH.length; i++) { if (terrainH[i] < mn) mn = terrainH[i]; if (terrainH[i] > mx) mx = terrainH[i]; }
check("terrain_range_0.3_0.7", mn >= 0.299 && mx <= 0.701, "min=" + mn.toFixed(3) + " max=" + mx.toFixed(3));

let dMin = 1e9, dMax = -1e9;
for (let t = 0; t < 20000; t += 7) { const d = linkDelayTrue(t); if (d < dMin) dMin = d; if (d > dMax) dMax = d; }
check("delay_bounds_10_100", dMin >= 10 && dMax <= 100, "min=" + dMin.toFixed(1) + " max=" + dMax.toFixed(1) + " d0=" + linkDelayTrue(0).toFixed(1));

// fresh rover/link clock for the link scenario
roverTrue.x = 48; roverTrue.y = 464; roverTrue.v = 0; roverTrue.t = 0;
roverTrue.battery = 70; roverTrue.asleep = false; roverTrue.idx = 0;
S.now = 0;
linkInit();
stepSim(linkDelayTrue(0) + 5);
check("first_telemetry", linkHasReport === true, "est=" + linkDelayEst.toFixed(1));

// uplink: send a route, rover must pick it up after roughly one-way delay
const route1 = { n: 1, data: new Float32Array([300, 464]) };
const tSend = S.now;
linkSendRoute(route1);
const delayAtSend = linkDelayTrue(tSend);
let tExec = -1, prevSeq = roverExecSeq, seqMonotonic = true, vmax = 0;
while (S.now < tSend + delayAtSend + 30) {
	stepSim(0.5);
	if (roverExecSeq < prevSeq) seqMonotonic = false;
	prevSeq = roverExecSeq;
	if (roverTrue.v > vmax) vmax = roverTrue.v;
	if (roverExecSeq === 1 && tExec < 0) tExec = S.now;
}
check("uplink_delivery", tExec >= tSend + delayAtSend - 2 && tExec <= tSend + delayAtSend + 5,
	"tExec-send=" + (tExec - tSend).toFixed(1) + " delay=" + delayAtSend.toFixed(1));
check("seq_monotonic", seqMonotonic === true);
check("rover_moving_speed_cap", vmax > 0.3 && vmax <= ROVER_V_SAFE + 0.001, "vmax=" + vmax.toFixed(2));

// prediction: replay-from-report must land near the true state at arrival time
stepSim(20);
linkPredict();
check("prediction_valid", linkPredValid === true, "at=" + linkPredAt.toFixed(1));
const predX = predState.x, predY = predState.y, predBat = predState.battery, predAt = linkPredAt;
while (S.now < predAt) stepSim(0.5);
const posErr = Math.sqrt((roverTrue.x - predX) * (roverTrue.x - predX) + (roverTrue.y - predY) * (roverTrue.y - predY));
check("prediction_accuracy", posErr < 4 && Math.abs(roverTrue.battery - predBat) < 1.5,
	"posErr=" + posErr.toFixed(2) + "px batErr=" + Math.abs(roverTrue.battery - predBat).toFixed(2));

// battery: parked at solar peak charges, at night drains, empty sheds loads
const probe = makeRoverState();
probe.t = 93; probe.battery = 50;
for (let i = 0; i < 2000; i++) roverStep(probe, emptyRoute, 0.05);
check("solar_charges_parked_day", probe.battery > 50, "bat=" + probe.battery.toFixed(1));
probe.t = 400; probe.battery = 50; probe.asleep = false;
for (let i = 0; i < 2000; i++) roverStep(probe, emptyRoute, 0.05);
check("night_drains_parked", probe.battery < 50, "bat=" + probe.battery.toFixed(1));
probe.t = 400; probe.battery = 0.05; probe.asleep = false;
for (let i = 0; i < 200; i++) roverStep(probe, emptyRoute, 0.05);
check("brownout_sheds_loads", probe.asleep === true && probe.pEng === 0 && probe.pAux === 0 && probe.pRadio === 0);
console.log(failures === 0 ? "SMOKE_OK" : "SMOKE_FAIL failures=" + failures);
`;

const ctx = vm.createContext({ console, S: { now: 0, speed: 20 } });
vm.runInContext(files + driver + "\n;this.__failures = failures;", ctx);
process.exit(ctx.__failures ? 1 : 0);
