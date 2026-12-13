// owns: orbital map, signal waves and forecast chart rendering
// edit for: canvas visualization and chart presentation
const SpaceVisuals = {
	first: { x: 0, y: 0 },
	second: { x: 0, y: 0 },
	stars: [],
	init() {
		this.orbit = document.getElementById('orbitCanvas');
		this.chart = document.getElementById('chartCanvas');
		let seed = 9217;
		for (let i = 0; i < 75; i++) {
			seed = (seed * 16807) % 2147483647;
			const x = seed / 2147483647;
			seed = (seed * 16807) % 2147483647;
			this.stars.push({ x, y: seed / 2147483647, size: i % 7 === 0 ? 1.1 : 0.6 });
		}
	},
	canvasSize(canvas) {
		const rect = canvas.getBoundingClientRect();
		const ratio = window.devicePixelRatio || 1;
		const width = Math.round(rect.width * ratio);
		const height = Math.round(rect.height * ratio);
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}
		const ctx = canvas.getContext('2d');
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, rect.width, rect.height);
		return { ctx, width: rect.width, height: rect.height };
	},
	circle(ctx, x, y, radius, color, fill) {
		ctx.beginPath();
		ctx.arc(x, y, Math.max(0, radius), 0, Math.PI * 2);
		if (fill) { ctx.fillStyle = color; ctx.fill(); }
		else { ctx.strokeStyle = color; ctx.stroke(); }
	},
	mapScale(settings) {
		const rect = this.orbit.getBoundingClientRect();
		return Math.min(rect.width * 0.37, rect.height * 0.39) / settings.outerRadius;
	},
	drawOrbit(settings, time, signal) {
		const { ctx, width, height } = this.canvasSize(this.orbit);
		const cx = width / 2;
		const cy = height / 2 + 4;
		const scale = this.mapScale(settings);
		ctx.lineWidth = 1;
		for (const star of this.stars) {
			ctx.fillStyle = 'rgba(150, 187, 174, 0.35)';
			ctx.fillRect(star.x * width, star.y * height, star.size, star.size);
		}
		ctx.strokeStyle = 'rgba(89, 130, 116, .09)';
		ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, height); ctx.moveTo(0, cy); ctx.lineTo(width, cy); ctx.stroke();
		this.circle(ctx, cx, cy, settings.innerRadius * scale, '#38544c', false);
		this.circle(ctx, cx, cy, settings.outerRadius * scale, '#3e5048', false);
		const a = SpaceModel.position(settings, time, false, this.first);
		const b = SpaceModel.position(settings, time, true, this.second);
		const ax = cx + a.x * scale, ay = cy + a.y * scale;
		const bx = cx + b.x * scale, by = cy + b.y * scale;
		ctx.setLineDash([3, 5]); ctx.strokeStyle = 'rgba(174, 209, 186, .5)';
		ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.setLineDash([]);
		if (signal && signal.leg < 3) this.circle(ctx, cx + signal.x * scale, cy + signal.y * scale, signal.radius * scale, signal.leg === 1 ? 'rgba(166, 231, 184, .65)' : 'rgba(232, 170, 120, .65)', false);
		const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 30);
		glow.addColorStop(0, 'rgba(234, 209, 139, .35)'); glow.addColorStop(1, 'rgba(234, 209, 139, 0)');
		this.circle(ctx, cx, cy, 30, glow, true);
		this.circle(ctx, cx, cy, 6, '#eddaa2', true);
		this.planet(ctx, ax, ay, '#b4ebc0', 'INNER', '01');
		this.planet(ctx, bx, by, '#ecb184', 'OUTER', '02');
		ctx.font = '9px monospace'; ctx.fillStyle = '#7f9c8e'; ctx.fillText('HOST STAR', cx + 13, cy + 17);
	},
	planet(ctx, x, y, color, label, number) {
		this.circle(ctx, x, y, 10, color === '#b4ebc0' ? 'rgba(180,235,192,.13)' : 'rgba(236,177,132,.13)', true);
		this.circle(ctx, x, y, 4.5, color, true);
		ctx.font = '9px monospace'; ctx.fillStyle = color; ctx.fillText(label + ' / ' + number, x + 12, y - 7);
	},
	drawChart(settings, time) {
		const { ctx, width, height } = this.canvasSize(this.chart);
		const left = 36, right = width - 38, top = 15, bottom = height - 18;
		const maxDistance = settings.innerRadius + settings.outerRadius;
		const maxDelay = maxDistance * SpaceModel.factor(settings) * settings.weather;
		ctx.font = '9px monospace'; ctx.lineWidth = 1;
		for (let i = 0; i <= 4; i++) {
			const y = bottom - (bottom - top) * i / 4;
			ctx.strokeStyle = '#233732'; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
			ctx.fillStyle = '#718982'; ctx.textAlign = 'right'; ctx.fillText((maxDistance * i / 4).toFixed(0), left - 8, y + 3);
			ctx.textAlign = 'left'; ctx.fillText((maxDelay * i / 4).toFixed(0), right + 7, y + 3);
		}
		ctx.textAlign = 'left'; ctx.fillStyle = '#718982'; ctx.fillText('DIST', 0, 9); ctx.textAlign = 'right'; ctx.fillText('SEC', width, 9);
		this.chartLine(ctx, settings, time, left, right, top, bottom, maxDistance, 0, '#81b7c1');
		this.chartLine(ctx, settings, time, left, right, top, bottom, maxDelay, SpaceModel.factor(settings), '#a8e4b5');
		this.chartLine(ctx, settings, time, left, right, top, bottom, maxDelay, SpaceModel.factor(settings) * settings.weather, '#e7aa78');
	},
	chartLine(ctx, settings, time, left, right, top, bottom, max, multiplier, color) {
		ctx.beginPath();
		for (let i = 0; i <= 120; i++) {
			const distance = SpaceModel.distance(settings, time + i, this.first, this.second);
			const x = left + (right - left) * i / 120;
			const y = bottom - (bottom - top) * distance * (multiplier || 1) / max;
			if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
		}
		ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.stroke();
	}
};
