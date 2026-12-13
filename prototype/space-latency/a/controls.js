// owns: parameter controls, calibration and settings export
// edit for: slider ranges, user input and copy behavior
const SpaceControls = {
	definitions: [
		['orbitControls', 'innerRadius', 'Inner orbit radius', 3, 6, 0.1, 'units'],
		['orbitControls', 'outerRadius', 'Outer orbit radius', 7, 10, 0.1, 'units'],
		['orbitControls', 'outerPeriod', 'Outer planet period', 5, 300, 1, 's'],
		['orbitControls', 'signalSpeed', 'Signal speed (clear weather)', 0.05, 4, 0.01, 'units/s'],
		['balanceControls', 'minDelay', 'Desired minimum delay', 5, 30, 1, 's'],
		['balanceControls', 'maxDelay', 'Desired maximum delay', 30, 2000, 1, 's'],
		['balanceControls', 'weatherMax', 'Maximum weather factor', 1, 20, 0.1, '×'],
		['balanceControls', 'weather', 'Current weather factor', 1, 20, 0.1, '×'],
		['playbackControls', 'animationSpeed', 'Animation speed', 0.1, 10, 0.1, '×']
	],
	inputs: {},
	init(settings, onChange) {
		this.settings = settings;
		this.onChange = onChange;
		for (const [container, key, label, min, max, step, unit] of this.definitions) {
			const row = document.createElement('div');
			row.className = 'slider';
			row.innerHTML = `<label class="slider-label" for="input-${key}"><span>${label}</span><output></output></label><input id="input-${key}" type="range" min="${min}" max="${max}" step="${step}"><div class="slider-ends"><span>${min} ${unit}</span><span>${max} ${unit}</span></div>`;
			document.getElementById(container).appendChild(row);
			const input = row.querySelector('input');
			this.inputs[key] = { input, output: row.querySelector('output'), ends: row.querySelectorAll('.slider-ends span'), unit };
			input.addEventListener('input', () => this.change(key, Number(input.value)));
		}
		document.getElementById('copyButton').addEventListener('click', () => this.copy());
		this.update();
	},
	change(key, value) {
		const previous = { ...this.settings };
		SpaceModel.applyChange(this.settings, key, value);
		this.update();
		this.onChange(previous);
	},
	update() {
		const s = this.settings;
		const baseMax = SpaceModel.baseMax(s);
		const weatherMax = SpaceModel.weatherMax(s);
		const minInput = this.inputs.minDelay.input;
		// The signal-speed control and minimum-delay control describe the same calibration.
		minInput.min = Math.min(5, s.minDelay).toFixed(2);
		minInput.max = Math.max(30, s.minDelay).toFixed(2);
		const speedInput = this.inputs.signalSpeed.input;
		const clearSpeed = 2 / SpaceModel.factor(s);
		speedInput.min = Math.min(0.05, clearSpeed);
		speedInput.max = Math.max(4, clearSpeed);
		this.inputs.maxDelay.input.min = baseMax;
		this.inputs.maxDelay.input.max = baseMax * 20;
		this.inputs.weather.input.max = weatherMax;
		const values = { ...s, signalSpeed: 2 / SpaceModel.factor(s), weatherMax };
		const innerPeriod = SpaceModel.period(s, false);
		document.getElementById('innerPeriodValue').textContent = `${innerPeriod.toFixed(1)} s`;
		document.getElementById('outerPeriodValue').textContent = `${SpaceModel.period(s, true).toFixed(1)} s`;
		for (const [key, control] of Object.entries(this.inputs)) {
			const { input, output, ends, unit } = control;
			input.value = values[key];
			input.style.setProperty('--fill', `${100 * (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min) || 1)}%`);
			output.value = `${Number(values[key].toFixed(2))} ${unit}`;
			ends[0].textContent = `${Number(Number(input.min).toFixed(1))} ${unit}`;
			ends[1].textContent = `${Number(Number(input.max).toFixed(1))} ${unit}`;
		}
		document.getElementById('factorValue').textContent = `${SpaceModel.factor(s).toFixed(2)} s / unit`;
		document.getElementById('maxValue').textContent = `${(baseMax * weatherMax).toFixed(1)} s`;
	},
	async copy() {
		const s = this.settings;
		const text = `const spaceLatency = {\n\tinnerRadius: ${s.innerRadius},\n\touterRadius: ${s.outerRadius},\n\touterPeriod: ${s.outerPeriod},\n\tinnerPeriod: ${SpaceModel.period(s, false)},\n\tminDelay: ${s.minDelay},\n\tmaxDelay: ${s.maxDelay},\n\tdistanceFactor: ${SpaceModel.factor(s)},\n\tclearSignalSpeed: ${2 / SpaceModel.factor(s)},\n\tweatherFactor: ${s.weather},\n\tmaxWeatherFactor: ${SpaceModel.weatherMax(s)},\n\tanimationSpeed: ${s.animationSpeed}\n};\nconst roundTripDelay = (distance, weather = spaceLatency.weatherFactor) => distance * spaceLatency.distanceFactor * weather;`;
		const status = document.getElementById('copyStatus');
		try {
			if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
			else {
				const field = document.createElement('textarea');
				field.value = text;
				document.body.appendChild(field);
				field.select();
				const success = document.execCommand('copy');
				field.remove();
				if (!success) throw new Error('Copy failed');
			}
			status.textContent = 'Settings copied as JavaScript.';
		} catch (error) {
			status.textContent = 'Copy unavailable in this browser.';
		}
		status.classList.add('visible');
	}
};
