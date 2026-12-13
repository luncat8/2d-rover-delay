// owns: orbital geometry, delay calibration and signal propagation
// edit for: reusable space communication formulas
const SpaceModel = {
	defaults() {
		// outerPeriod is the animation period of the outer planet in sim seconds.
		return { innerRadius: 5, outerRadius: 7, outerPeriod: 60, innerPhase: 0, outerPhase: 0, minDelay: 10, maxDelay: 300, weather: 1.8, animationSpeed: 1 };
	},
	factor(settings) {
		return settings.minDelay / (settings.outerRadius - settings.innerRadius);
	},
	baseMax(settings) {
		return (settings.innerRadius + settings.outerRadius) * this.factor(settings);
	},
	weatherMax(settings) {
		return Math.max(1, settings.maxDelay / this.baseMax(settings));
	},
	// Kepler-like scaling (period ~ radius^1.5), anchored to the outer period.
	// Only radii and outerPeriod matter here: delay calibration and weather never touch it.
	period(settings, outer) {
		if (outer) return settings.outerPeriod;
		return settings.outerPeriod * Math.pow(settings.innerRadius / settings.outerRadius, 1.5);
	},
	angularSpeed(settings, outer) {
		return 2 * Math.PI / this.period(settings, outer);
	},
	rephase(settings, previous, time) {
		// Preserve orbital angles when changing speed or radius during playback.
		settings.innerPhase = previous.innerPhase + time * (this.angularSpeed(previous, false) - this.angularSpeed(settings, false));
		settings.outerPhase = previous.outerPhase + time * (this.angularSpeed(previous, true) - this.angularSpeed(settings, true));
	},
	position(settings, time, outer, target) {
		const radius = outer ? settings.outerRadius : settings.innerRadius;
		const phase = outer ? settings.outerPhase : settings.innerPhase;
		const angle = -Math.PI / 2 + phase + time * this.angularSpeed(settings, outer);
		target.x = radius * Math.cos(angle);
		target.y = radius * Math.sin(angle);
		return target;
	},
	distance(settings, time, first, second) {
		this.position(settings, time, false, first);
		this.position(settings, time, true, second);
		return Math.hypot(first.x - second.x, first.y - second.y);
	},
	roundTrip(distance, factor, weather) {
		return distance * factor * weather;
	},
	signalSpeed(settings) {
		return 2 / (this.factor(settings) * settings.weather);
	},
	// Applies one user change in place and keeps the calibration consistent.
	// Only the change itself, plus clamps, may move values; other inputs stay put.
	applyChange(settings, key, value) {
		if (key === 'signalSpeed') settings.minDelay = 2 * (settings.outerRadius - settings.innerRadius) / value;
		else if (key === 'weatherMax') settings.maxDelay = value * this.baseMax(settings);
		else settings[key] = value;
		const baseMax = this.baseMax(settings);
		settings.maxDelay = Math.max(baseMax, Math.min(baseMax * 20, settings.maxDelay));
		settings.weather = Math.min(settings.weather, this.weatherMax(settings));
		return settings;
	},
	makeSignal(settings, time) {
		const origin = this.position(settings, time, false, { x: 0, y: 0 });
		return { x: origin.x, y: origin.y, radius: 0, leg: 1, sentAt: time, arrivedAt: 0 };
	},
	advanceSignal(signal, settings, time, dt, targetRadius, target) {
		if (!signal || signal.leg === 3) return;
		signal.radius += this.signalSpeed(settings) * dt;
		this.position(settings, time, signal.leg === 1, target);
		if (signal.radius < Math.max(0, Math.hypot(target.x - signal.x, target.y - signal.y) - targetRadius)) return;
		if (signal.leg === 1) {
			signal.x = target.x;
			signal.y = target.y;
			signal.radius = 0;
			signal.leg = 2;
			return;
		}
		signal.leg = 3;
		signal.arrivedAt = time;
	}
};
if (typeof module !== 'undefined') module.exports = SpaceModel;
