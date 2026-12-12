// owns: one-way delay drift, uplink/downlink packet pools, telemetry store, arrival prediction
// edit for: delay range/drift rates, packet rates, prediction horizon

const LINK_POOL = 64; // must exceed max in-flight: delay 100s / telemetry period 2s = 50
const LINK_HISTORY = 16;
const LINK_TEL_PERIOD = 2; // sim seconds between rover telemetry snapshots
const emptyRoute = { n: 0, data: new Float32Array(2) };

function linkDelayTrue(t) {
	const d = 55 + 28 * Math.sin(t / 420) + 17 * Math.sin(t / 197 + 2.1);
	return Math.min(100, Math.max(10, d));
}

const upPool = [];
const downPool = [];
const routeHistory = [];
for (let i = 0; i < LINK_POOL; i++) {
	upPool.push({ live: false, seq: 0, deliverAt: 0, n: 0, data: new Float32Array(ROVER_ROUTE_MAX * 2) });
	downPool.push({ live: false, deliverAt: 0, x: 0, y: 0, v: 0, idx: 0, t: 0, battery: 0, asleep: false, pEng: 0, pRadio: 0, pAux: 0, pSolar: 0, pNet: 0, routeSeq: 0 });
}
for (let i = 0; i < LINK_HISTORY; i++)
	routeHistory.push({ seq: 0, n: 0, eta: 0, data: new Float32Array(ROVER_ROUTE_MAX * 2) });

const lastReport = { x: 0, y: 0, v: 0, idx: 0, t: 0, battery: 0, asleep: false, grade: 0, pEng: 0, pRadio: 0, pAux: 0, pSolar: 0, pNet: 0, routeSeq: 0 };
let linkHasReport = false;
let linkDelayEst = 0;
let linkSendSeq = 0;
let linkLastEta = 0;
let linkPredAt = 0;
let linkPredValid = false;
let telNextAt = LINK_TEL_PERIOD;
let histCursor = 0;

function poolAlloc(pool, cursorRef) {
	for (let k = 0; k < pool.length; k++) {
		const i = (cursorRef.value + k) % pool.length;
		if (!pool[i].live) { cursorRef.value = i + 1; return pool[i]; }
	}
	return null; // pool full: drop the packet rather than recycle one still in flight
}
const upCursorRef = { value: 0 }, downCursorRef = { value: 0 };

function historyFind(seq) {
	for (let i = 0; i < routeHistory.length; i++)
		if (routeHistory[i].seq === seq) return routeHistory[i];
	return null;
}

// Earth side: snapshot the route, queue it uplink. Rover discards by seq on receipt.
function linkSendRoute(route) {
	linkSendSeq++;
	const now = S.now;
	const h = routeHistory[histCursor++ % LINK_HISTORY];
	h.seq = linkSendSeq; h.n = route.n;
	h.eta = now + (linkDelayEst || linkDelayTrue(now)); // Earth-side estimate of this packet landing
	h.data.set(route.data.subarray(0, route.n * 2));
	const p = poolAlloc(upPool, upCursorRef);
	if (!p) return;
	p.live = true; p.seq = linkSendSeq; p.n = route.n;
	p.data.set(route.data.subarray(0, route.n * 2));
	p.deliverAt = now + linkDelayTrue(now);
	linkLastEta = h.eta;
}

function telSpawn() {
	const p = poolAlloc(downPool, downCursorRef);
	if (!p) return;
	const r = roverTrue;
	p.live = true;
	p.x = r.x; p.y = r.y; p.v = r.v; p.idx = r.idx; p.t = r.t;
	p.battery = r.battery; p.asleep = r.asleep;
	p.pEng = r.pEng; p.pRadio = r.pRadio; p.pAux = r.pAux; p.pSolar = r.pSolar; p.pNet = r.pNet;
	p.routeSeq = roverExecSeq;
	p.deliverAt = r.t + linkDelayTrue(r.t);
}

function copyReport(p) {
	lastReport.x = p.x; lastReport.y = p.y; lastReport.v = p.v; lastReport.idx = p.idx;
	lastReport.t = p.t; lastReport.battery = p.battery; lastReport.asleep = p.asleep;
	lastReport.pEng = p.pEng; lastReport.pRadio = p.pRadio; lastReport.pAux = p.pAux;
	lastReport.pSolar = p.pSolar; lastReport.pNet = p.pNet; lastReport.routeSeq = p.routeSeq;
}

// advances sim clock, delivers due packets, spawns telemetry; rover step runs after this
function linkStep(dt) {
	S.now += dt;
	const now = S.now;
	for (let i = 0; i < upPool.length; i++) {
		const p = upPool[i];
		if (!p.live || p.deliverAt > now) continue;
		p.live = false;
		if (p.seq > roverExecSeq) roverSetRoute(p.seq, p.data, p.n);
	}
	for (let i = 0; i < downPool.length; i++) {
		const p = downPool[i];
		if (!p.live || p.deliverAt > now) continue;
		p.live = false;
		if (linkHasReport && p.t < lastReport.t) continue; // overtaken by a fresher packet
		copyReport(p);
		linkHasReport = true;
		linkDelayEst = now - p.t;
	}
	if (now >= telNextAt) {
		telSpawn();
		telNextAt = now + LINK_TEL_PERIOD;
	}
}

// next sent route to land in (t, horizon] per Earth-side ETAs, ties go to the highest seq
function nextUplink(t, afterSeq, horizon, best) {
	best.at = Infinity; best.seq = afterSeq; best.pkt = null;
	for (let i = 0; i < routeHistory.length; i++) {
		const p = routeHistory[i];
		if (!p.seq || p.seq <= afterSeq) continue;
		if (p.eta <= t || p.eta > horizon) continue;
		if (p.eta < best.at || (p.eta === best.at && p.seq > best.seq)) {
			best.at = p.eta; best.seq = p.seq; best.pkt = p;
		}
	}
	return best.pkt ? best : null;
}
const predEvent = { at: 0, seq: 0, pkt: null };

// replay the last report forward to the moment a signal sent now lands,
// switching routes at each in-flight packet ETA the way the rover will
function linkPredict() {
	linkPredValid = false;
	if (!linkHasReport) return;
	copyRoverState(predState, lastReport);
	const target = S.now + (linkDelayEst || linkDelayTrue(S.now));
	let route = historyFind(lastReport.routeSeq) || emptyRoute;
	let execSeq = lastReport.routeSeq;
	let guard = 0;
	while (predState.t < target && guard++ < 900) {
		const ev = nextUplink(predState.t, execSeq, target, predEvent);
		const until = ev ? ev.at : target;
		while (predState.t < until && guard++ < 900) {
			const h = Math.min(0.5, until - predState.t);
			roverStep(predState, route, h);
		}
		if (!ev) break;
		route = ev.pkt;
		execSeq = ev.seq;
		predState.idx = 0;
	}
	linkPredAt = target;
	linkPredValid = true;
}

function linkUplinkLive() {
	let c = 0;
	for (let i = 0; i < upPool.length; i++) if (upPool[i].live) c++;
	return c;
}

function linkInit() {
	telSpawn();
	telNextAt = S.now + LINK_TEL_PERIOD;
}

if (typeof module !== "undefined") module.exports = { linkDelayTrue, linkSendRoute, linkStep, linkPredict, linkInit, linkUplinkLive, lastReport, historyFind };
if (typeof module !== "undefined") Object.defineProperties(module.exports, {
	linkHasReport: { get: () => linkHasReport },
	linkDelayEst: { get: () => linkDelayEst },
	linkSendSeq: { get: () => linkSendSeq },
	linkLastEta: { get: () => linkLastEta },
	linkPredAt: { get: () => linkPredAt },
	linkPredValid: { get: () => linkPredValid },
});
