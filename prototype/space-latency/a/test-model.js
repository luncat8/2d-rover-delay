// owns: deterministic checks for the latency model
// edit for: calibration and propagation regression cases
const assert = require('node:assert/strict');
const model = require('./model.js');
const s = model.defaults();
const a = { x: 0, y: 0 }, b = { x: 0, y: 0 };
const near = (actual, expected, epsilon = 1e-9) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} != ${expected}`);
near(model.distance(s, 0, a, b), 2);
near(model.factor(s), 5);
near(model.roundTrip(2, model.factor(s), 1), 10);
near(model.weatherMax(s), 5);
near(model.roundTrip(12, model.factor(s), model.weatherMax(s)), 300);
near(model.signalSpeed(s), 2 / 9);
near(model.baseMax(s), 60);
model.position(s, 0, true, a);
model.position(s, 60, true, b);
near(a.x, b.x); near(a.y, b.y);
// Outer period is the animation period; inner follows Kepler scaling.
near(model.period(s, true), 60);
near(model.period(s, false), 60 * Math.pow(5 / 7, 1.5));
const faster = { ...s, outerPeriod: 30 };
near(model.period(faster, true), 30);
near(model.period(faster, false), model.period(s, false) / 2);
// Half the period is half an orbit, so after 30 s the 60 s planet is opposite its start.
model.position(s, 30, true, a);
model.position(faster, 30, true, b);
model.position(s, 0, true, b);
near(a.x, -b.x); near(a.y, -b.y);
model.position(s, 60, true, a);
model.position(faster, 30, true, b);
near(a.x, b.x); near(a.y, b.y);
// Changing the period mid-playback keeps both planets where they are.
const adjusted = { ...s, outerPeriod: 20 };
model.rephase(adjusted, s, 17);
for (const outer of [false, true]) {
	model.position(s, 17, outer, a);
	model.position(adjusted, 17, outer, b);
	near(a.x, b.x); near(a.y, b.y);
}
// Planet speeds are independent of calibration and weather.
const snapshot = (x) => [model.angularSpeed(x, false), model.angularSpeed(x, true)];
const [innerSpeed, outerSpeed] = snapshot(s);
const tuned = { ...s };
model.applyChange(tuned, 'minDelay', 25);
model.applyChange(tuned, 'maxDelay', 900);
model.applyChange(tuned, 'signalSpeed', 0.5);
model.applyChange(tuned, 'weatherMax', 8);
model.applyChange(tuned, 'weather', 3);
near(snapshot(tuned)[0], innerSpeed); near(snapshot(tuned)[1], outerSpeed);
near(tuned.outerPeriod, 60);
// Weather does not change desired min or max delay.
const weathered = model.applyChange({ ...s }, 'weather', 4);
near(weathered.minDelay, s.minDelay); near(weathered.maxDelay, s.maxDelay); near(weathered.weather, 4);
// Min and max changes do not change the outer period.
const calibrated = model.applyChange({ ...s }, 'minDelay', 20);
near(calibrated.outerPeriod, 60);
near(calibrated.minDelay, 20);
// Weather is still limited by the calibrated maximum.
const capped = model.applyChange({ ...s }, 'weather', 20);
near(capped.weather, model.weatherMax(s));
const signal = model.makeSignal(s, 0);
const launchX = signal.x, launchY = signal.y;
model.advanceSignal(signal, s, 1, 1, 0.18, b);
near(signal.x, launchX); near(signal.y, launchY);
assert.equal(signal.leg, 1);
for (let time = 2; time < 1000 && signal.leg !== 3; time++) model.advanceSignal(signal, s, time / 10, 0.1, 0.18, b);
assert.equal(signal.leg, 3);
assert.ok(signal.arrivedAt > 0);
console.log('space latency model checks passed');
