// owns: canvas render, pointer route editing, HUD, sim frame loop
// edit for: map markers, input gestures, HUD fields, frame stepping

const earthRoute = { n: 0, data: new Float32Array(ROVER_ROUTE_MAX * 2) };
const viewRect = { x: 0, y: 0, size: 0, cw: 0, ch: 0, dpr: 1 };
let viewEl = null, stageEl = null;
let dragIdx = -1, pendingAdd = false, downPx = 0, downPy = 0;
let hudNextAt = 0;

const el = {};
function grabEls() {
	const ids = ["view", "stage", "simClock", "lkDelay", "lkAge", "lkEta", "lkSeq", "lkUp",
		"chRepVal", "chRepBar", "chPredVal", "chPredBar",
		"pwEngRep", "pwEngPred", "pwRadioRep", "pwRadioPred", "pwAuxRep", "pwAuxPred",
		"pwSolarRep", "pwSolarPred", "pwNetRep", "pwNetPred",
		"rvPos", "rvPredPos", "rvSpd", "rvTgt", "speedIn", "speedVal", "clearBtn"];
	for (let i = 0; i < ids.length; i++) el[ids[i]] = $(ids[i]);
}

function fitView() {
	const w = stageEl.clientWidth, h = stageEl.clientHeight;
	viewRect.dpr = Math.min(2, window.devicePixelRatio || 1);
	viewEl.width = Math.round(w * viewRect.dpr);
	viewEl.height = Math.round(h * viewRect.dpr);
	viewRect.cw = w; viewRect.ch = h;
	viewRect.size = Math.min(w, h);
	viewRect.x = (w - viewRect.size) / 2;
	viewRect.y = (h - viewRect.size) / 2;
}

function worldToScreen(wx, wy) {
	const s = viewRect.size / TERRAIN_N;
	return [viewRect.x + wx * s, viewRect.y + wy * s];
}

function screenToWorld(px, py) {
	const s = TERRAIN_N / viewRect.size;
	return [Math.min(511, Math.max(1, (px - viewRect.x) * s)),
			Math.min(511, Math.max(1, (py - viewRect.y) * s))];
}

function hitPoint(wx, wy) {
	const tol = 14 * TERRAIN_N / Math.max(1, viewRect.size);
	for (let i = earthRoute.n - 1; i >= 0; i--) {
		const dx = earthRoute.data[i * 2] - wx, dy = earthRoute.data[i * 2 + 1] - wy;
		if (dx * dx + dy * dy <= tol * tol) return i;
	}
	return -1;
}

function routeRemove(i) {
	for (let k = i; k < earthRoute.n - 1; k++) {
		earthRoute.data[k * 2] = earthRoute.data[k * 2 + 2];
		earthRoute.data[k * 2 + 1] = earthRoute.data[k * 2 + 3];
	}
	earthRoute.n--;
}

function onDown(e) {
	if (e.button === 2) return;
	const r = viewEl.getBoundingClientRect();
	const w = screenToWorld(e.clientX - r.left, e.clientY - r.top);
	const hit = hitPoint(w[0], w[1]);
	downPx = e.clientX; downPy = e.clientY;
	if (hit >= 0) {
		dragIdx = hit;
		viewEl.setPointerCapture(e.pointerId);
	} else {
		pendingAdd = true;
	}
}

function onMove(e) {
	if (pendingAdd && Math.abs(e.clientX - downPx) + Math.abs(e.clientY - downPy) > 8) pendingAdd = false;
	if (dragIdx < 0) return;
	const r = viewEl.getBoundingClientRect();
	const w = screenToWorld(e.clientX - r.left, e.clientY - r.top);
	earthRoute.data[dragIdx * 2] = w[0];
	earthRoute.data[dragIdx * 2 + 1] = w[1];
}

function onUp(e) {
	if (dragIdx >= 0) {
		dragIdx = -1;
		linkSendRoute(earthRoute); // release transmits
		return;
	}
	if (!pendingAdd) return;
	pendingAdd = false;
	if (earthRoute.n >= ROVER_ROUTE_MAX) return;
	const w = screenToWorld(e.clientX - viewEl.getBoundingClientRect().left,
		e.clientY - viewEl.getBoundingClientRect().top);
	earthRoute.data[earthRoute.n * 2] = w[0];
	earthRoute.data[earthRoute.n * 2 + 1] = w[1];
	earthRoute.n++;
	linkSendRoute(earthRoute);
}

function onContext(e) {
	e.preventDefault();
	const r = viewEl.getBoundingClientRect();
	const w = screenToWorld(e.clientX - r.left, e.clientY - r.top);
	const hit = hitPoint(w[0], w[1]);
	if (hit < 0) return;
	routeRemove(hit);
	linkSendRoute(earthRoute);
}

function drawMarker(ctx, wx, wy, color, filled) {
	const p = worldToScreen(wx, wy);
	const s = 7;
	ctx.beginPath();
	ctx.moveTo(p[0], p[1] - s); ctx.lineTo(p[0] + s, p[1]);
	ctx.lineTo(p[0], p[1] + s); ctx.lineTo(p[0] - s, p[1]);
	ctx.closePath();
	ctx.strokeStyle = color;
	ctx.lineWidth = 1.6;
	if (filled) { ctx.fillStyle = color; ctx.fill(); }
	ctx.stroke();
}

function drawRouteLine(ctx, data, n, fromIdx, color, dashed) {
	if (n <= fromIdx) return;
	ctx.save();
	if (dashed) ctx.setLineDash([5, 4]);
	ctx.strokeStyle = color;
	ctx.lineWidth = 1.4;
	ctx.beginPath();
	for (let i = fromIdx; i < n; i++) {
		const p = worldToScreen(data[i * 2], data[i * 2 + 1]);
		if (i === fromIdx) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
	}
	ctx.stroke();
	ctx.restore();
}

function render() {
	const ctx = viewEl.getContext("2d");
	ctx.setTransform(viewRect.dpr, 0, 0, viewRect.dpr, 0, 0);
	ctx.fillStyle = "#05070a";
	ctx.fillRect(0, 0, viewRect.cw, viewRect.ch);
	const v = viewRect;
	ctx.imageSmoothingEnabled = true;
	ctx.drawImage(terrainImg, v.x, v.y, v.size, v.size);
	if (v.size <= 0) return;
	ctx.strokeStyle = "rgba(87,200,180,0.55)";
	ctx.lineWidth = 1;
	ctx.strokeRect(v.x + 0.5, v.y + 0.5, v.size - 1, v.size - 1);

	// route the rover is actually executing, per last telemetry
	if (linkHasReport) {
		const exec = historyFind(lastReport.routeSeq);
		if (exec) drawRouteLine(ctx, exec.data, exec.n, Math.min(lastReport.idx, exec.n), "rgba(87,200,180,0.8)", true);
	}
	drawRouteLine(ctx, earthRoute.data, earthRoute.n, 0, "#e8b34b", false);

	for (let i = 0; i < earthRoute.n; i++) {
		const p = worldToScreen(earthRoute.data[i * 2], earthRoute.data[i * 2 + 1]);
		ctx.beginPath();
		ctx.arc(p[0], p[1], i === dragIdx ? 7 : 5, 0, 6.2832);
		ctx.fillStyle = "#e8b34b";
		ctx.fill();
		ctx.fillStyle = "#10151b";
		ctx.font = "9px ui-monospace,monospace";
		ctx.textAlign = "center";
		ctx.fillText(String(i + 1), p[0], p[1] + 3);
	}

	if (!linkHasReport) {
		ctx.fillStyle = "#cfe3d8";
		ctx.font = "13px ui-monospace,monospace";
		ctx.textAlign = "left";
		ctx.fillText("AWAITING FIRST TELEMETRY…", v.x + 14, v.y + 22);
		return;
	}
	drawMarker(ctx, lastReport.x, lastReport.y, "#57c8b4", true);
	if (linkPredValid) {
		const a = worldToScreen(lastReport.x, lastReport.y);
		const b = worldToScreen(predState.x, predState.y);
		ctx.save();
		ctx.setLineDash([3, 4]);
		ctx.strokeStyle = "rgba(232,179,75,0.75)";
		ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
		ctx.restore();
		drawMarker(ctx, predState.x, predState.y, "#e8b34b", false);
	}
}

function fmtT(t) {
	const m = Math.floor(t / 60), s = Math.floor(t % 60);
	return "T+ " + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
}

function setPw(repId, predId, repV, predV) {
	el[repId].textContent = repV.toFixed(3);
	el[predId].textContent = predV.toFixed(3);
}

function hudUpdate() {
	el.simClock.textContent = fmtT(S.now);
	el.lkUp.textContent = String(linkUplinkLive());
	el.lkSeq.textContent = linkHasReport
		? lastReport.routeSeq + " / " + linkSendSeq : "— / " + linkSendSeq;
	el.speedVal.textContent = "×" + S.speed;
	if (!linkHasReport) {
		el.lkDelay.textContent = "measuring…";
		el.lkAge.textContent = "—";
		el.lkEta.textContent = linkSendSeq ? "ETA " + Math.max(0, linkLastEta - S.now).toFixed(0) + "s" : "—";
		return;
	}
	el.lkDelay.textContent = linkDelayEst.toFixed(0) + "s";
	el.lkAge.textContent = (S.now - lastReport.t).toFixed(0) + "s";
	el.lkEta.textContent = linkSendSeq
		? Math.max(0, linkLastEta - S.now).toFixed(0) + "s (seq " + linkSendSeq + ")" : "—";

	el.chRepVal.textContent = lastReport.battery.toFixed(1) + "%" + (lastReport.asleep ? " · BROWNOUT" : "");
	el.chRepBar.style.width = lastReport.battery + "%";
	if (linkPredValid) {
		el.chPredVal.textContent = predState.battery.toFixed(1) + "%" + (predState.asleep ? " · BROWNOUT" : "");
		el.chPredBar.style.width = predState.battery + "%";
	}
	setPw("pwEngRep", "pwEngPred", lastReport.pEng, predState.pEng);
	setPw("pwRadioRep", "pwRadioPred", lastReport.pRadio, predState.pRadio);
	setPw("pwAuxRep", "pwAuxPred", lastReport.pAux, predState.pAux);
	setPw("pwSolarRep", "pwSolarPred", lastReport.pSolar, predState.pSolar);
	el.pwNetRep.textContent = (lastReport.pNet >= 0 ? "+" : "") + lastReport.pNet.toFixed(3);
	el.pwNetPred.textContent = (predState.pNet >= 0 ? "+" : "") + predState.pNet.toFixed(3);

	el.rvPos.textContent = lastReport.x.toFixed(0) + ", " + lastReport.y.toFixed(0);
	el.rvPredPos.textContent = linkPredValid ? predState.x.toFixed(0) + ", " + predState.y.toFixed(0) : "—";
	el.rvSpd.textContent = lastReport.v.toFixed(2) + " px/s";
	const exec = historyFind(lastReport.routeSeq);
	el.rvTgt.textContent = exec && lastReport.idx < exec.n
		? (lastReport.idx + 1) + ": " + exec.data[lastReport.idx * 2].toFixed(0) + ", " + exec.data[lastReport.idx * 2 + 1].toFixed(0)
		: "— parked";
}

function frame(ts) {
	requestAnimationFrame(frame);
	if (!frame.last) frame.last = ts;
	const realDt = Math.min(0.1, Math.max(0, (ts - frame.last) / 1000));
	frame.last = ts;
	const simDt = realDt * S.speed;
	const h = 0.05;
	let n = Math.ceil(simDt / h);
	if (n > 600) n = 600;
	for (let i = 0; i < n; i++) {
		linkStep(h);
		roverStep(roverTrue, roverRoute, h);
	}
	if (ts >= hudNextAt) {
		hudNextAt = ts + 150;
		linkPredict();
		hudUpdate();
	}
	render();
}

function uiInit() {
	grabEls();
	viewEl = el.view;
	stageEl = el.stage;
	fitView();
	window.addEventListener("resize", fitView);
	viewEl.addEventListener("pointerdown", onDown);
	viewEl.addEventListener("pointermove", onMove);
	viewEl.addEventListener("pointerup", onUp);
	viewEl.addEventListener("pointercancel", () => { dragIdx = -1; pendingAdd = false; });
	viewEl.addEventListener("contextmenu", onContext);
	el.speedIn.addEventListener("input", () => {
		S.speed = parseInt(el.speedIn.value, 10);
		el.speedVal.textContent = "×" + S.speed;
	});
	el.clearBtn.addEventListener("click", () => {
		earthRoute.n = 0;
		linkSendRoute(earthRoute);
	});
	el.speedIn.value = String(S.speed);
	requestAnimationFrame(frame);
}
