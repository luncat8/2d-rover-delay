// owns: rover true state, motion model, battery/power, step reused for prediction
// edit for: engine speeds, slope response, power tuning, solar cycle

const ROVER_V_FLAT = 1;    // px/s motor cruise on flat ground
const ROVER_V_SAFE = 4;   // px/s hard cap, brakes hold this downhill
const ROVER_ROUTE_MAX = 32;
const ROVER_DAY = 600;    // solar cycle, sim seconds

const roverRoute = { n: 0, data: new Float32Array(ROVER_ROUTE_MAX * 2) };
let roverExecSeq = 0;

function makeRoverState() {
	return {
		x: 48, y: 464, v: 0, idx: 0, t: 0,
		battery: 70, asleep: false, grade: 0,
		pEng: 0, pRadio: 0, pAux: 0, pSolar: 0, pNet: 0,
	};
}

const roverTrue = makeRoverState();
const predState = makeRoverState();

function copyRoverState(dst, src) {
	dst.x = src.x; dst.y = src.y; dst.v = src.v; dst.idx = src.idx; dst.t = src.t;
	dst.battery = src.battery; dst.asleep = src.asleep; dst.grade = src.grade;
	dst.pEng = src.pEng; dst.pRadio = src.pRadio; dst.pAux = src.pAux;
	dst.pSolar = src.pSolar; dst.pNet = src.pNet;
}

// executing route lives rover-side; link copies a received packet in here
function roverSetRoute(seq, data, n) {
	roverRoute.n = n;
	roverRoute.data.set(data.subarray(0, n * 2));
	roverExecSeq = seq;
	roverTrue.idx = 0;
}

// one fixed step; pure in (state, route) so prediction can replay it verbatim
function roverStep(st, route, dt) {
	st.t += dt;

	// brownout: loads shed at empty, systems back at 8 so dawn can revive it
	if (st.battery <= 0) st.asleep = true;
	if (st.asleep && st.battery >= 8) st.asleep = false;

	let hasTarget = false, ux = 0, uy = 0, dx = 0, dy = 0, dist = 0;
	while (st.idx < route.n) {
		dx = route.data[st.idx * 2] - st.x;
		dy = route.data[st.idx * 2 + 1] - st.y;
		dist = Math.sqrt(dx * dx + dy * dy);
		if (dist >= 2) { hasTarget = true; break; }
		st.idx++;
	}
	st.grade = 0;
	let vTar = 0;
	if (hasTarget) {
		ux = dx / dist; uy = dy / dist;
		st.grade = gradeAt(st.x, st.y, ux, uy);
		// motor-limited uphill; gravity assists downhill until the safe cap
		vTar = st.grade >= 0
			? Math.max(0, ROVER_V_FLAT - 100 * st.grade)
			: Math.min(ROVER_V_SAFE, ROVER_V_FLAT - 320 * st.grade);
	}
	if (st.asleep) vTar = 0;

	st.v += (vTar - st.v) * Math.min(1, dt / 1.2);
	st.v = Math.min(ROVER_V_SAFE, Math.max(0, st.v));
	st.x = Math.min(511, Math.max(1, st.x + ux * st.v * dt));
	st.y = Math.min(511, Math.max(1, st.y + uy * st.v * dt));

	// loads, battery units/s; solar peaks early in a 600s day
	const sun = Math.max(0, Math.sin(6.2832 * (st.t / ROVER_DAY) + 0.6));
	st.pSolar = 0.055 * Math.pow(sun, 1.5);
	st.pAux = st.asleep ? 0 : 0.010;
	st.pRadio = st.asleep ? 0 : 0.006;
	st.pEng = 0;
	if (!st.asleep) {
		if (hasTarget) {
			st.pEng = 0.012 + 0.050 * st.v + Math.max(0, st.grade) * st.v * 6;
			if (vTar === 0) st.pEng += 0.045; // straining against a grade it cannot climb
		} else {
			st.pEng = 0.002; // servo hold, parked
		}
	}
	st.pNet = st.pSolar - st.pAux - st.pRadio - st.pEng;
	st.battery = Math.min(100, Math.max(0, st.battery + st.pNet * dt));
}

if (typeof module !== "undefined") {
	module.exports = { ROVER_V_FLAT, ROVER_V_SAFE, ROVER_ROUTE_MAX, roverRoute, makeRoverState, copyRoverState, roverTrue, predState, roverSetRoute, roverStep };
	Object.defineProperty(module.exports, "roverExecSeq", { get: () => roverExecSeq });
}
