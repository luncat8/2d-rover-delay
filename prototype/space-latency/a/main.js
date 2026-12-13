// owns: application boot and coordination
// edit for: wiring controls, animation and render lifecycle
const SpaceApp = {
	settings: SpaceModel.defaults(),
	time: 0,
	lastFrame: 0,
	paused: false,
	signal: null,
	target: { x: 0, y: 0 },
	init() {
		SpaceVisuals.init();
		SpaceControls.init(this.settings, previous => {
			SpaceModel.rephase(this.settings, previous, this.time);
			this.render();
		});
		document.getElementById('sendButton').addEventListener('click', () => {
			this.signal = SpaceModel.makeSignal(this.settings, this.time);
			this.render();
		});
		document.getElementById('pauseButton').addEventListener('click', event => {
			this.paused = !this.paused;
			event.currentTarget.textContent = this.paused ? '▶  RESUME' : 'Ⅱ  PAUSE';
		});
		requestAnimationFrame(timestamp => this.frame(timestamp));
	},
	frame(timestamp) {
		const dt = this.lastFrame && !this.paused ? (timestamp - this.lastFrame) / 1000 * this.settings.animationSpeed : 0;
		this.lastFrame = timestamp;
		if (this.signal && this.signal.leg < 3) {
			let remaining = dt;
			const targetRadius = 4.5 / SpaceVisuals.mapScale(this.settings);
			while (remaining > 0 && this.signal.leg < 3) {
				const step = Math.min(remaining, 0.05);
				this.time += step;
				remaining -= step;
				SpaceModel.advanceSignal(this.signal, this.settings, this.time, step, targetRadius, this.target);
			}
			this.time += remaining;
		} else this.time += dt;
		this.render();
		requestAnimationFrame(next => this.frame(next));
	},
	render() {
		const s = this.settings;
		const distance = SpaceModel.distance(s, this.time, SpaceVisuals.first, SpaceVisuals.second);
		const base = SpaceModel.roundTrip(distance, SpaceModel.factor(s), 1);
		const total = SpaceModel.roundTrip(distance, SpaceModel.factor(s), s.weather);
		document.getElementById('distanceMetric').textContent = distance.toFixed(2);
		document.getElementById('baseMetric').textContent = base.toFixed(1);
		document.getElementById('totalMetric').textContent = total.toFixed(1);
		const minutes = Math.floor(this.time / 60).toString().padStart(2, '0');
		const seconds = (this.time % 60).toFixed(1).padStart(4, '0');
		document.getElementById('simTime').textContent = `${minutes}:${seconds}`;
		const status = document.getElementById('signalStatus');
		if (!this.signal) status.textContent = 'CHANNEL READY / SEND A SIGNAL TO VISUALIZE ITS JOURNEY';
		else if (this.signal.leg === 1) status.textContent = 'OUTBOUND / SIGNAL TRAVELLING TO OUTER PLANET';
		else if (this.signal.leg === 2) status.textContent = 'RETURNING / REPLY TRAVELLING TO INNER PLANET';
		else status.textContent = `REPLY RECEIVED / ACTUAL TRIP ${(this.signal.arrivedAt - this.signal.sentAt).toFixed(1)} SIM SECONDS`;
		SpaceVisuals.drawOrbit(s, this.time, this.signal);
		SpaceVisuals.drawChart(s, this.time);
	}
};
SpaceApp.init();
