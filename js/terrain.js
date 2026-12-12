// owns: heightmap generation, sampling, hillshade render
// edit for: noise seed/octaves, terrain palette, slope sampling

const TERRAIN_N = 512;
const terrainH = new Float32Array(TERRAIN_N * TERRAIN_N);
const terrainImg = typeof document !== "undefined" ? document.createElement("canvas") : null;
if (terrainImg) { terrainImg.width = TERRAIN_N; terrainImg.height = TERRAIN_N; }

function rng32(seed) {
	let a = seed >>> 0;
	return function () {
		a = (a + 0x6D2B79F5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function smooth(t) { return t * t * (3 - 2 * t); }

// value-noise fBm written raw into terrainH, then stretched to 0.3..0.7
function terrainGen() {
	const rand = rng32(1337);
	const oct = [[256, 0.34], [128, 0.24], [64, 0.18], [32, 0.12], [16, 0.08], [8, 0.04]];
	const lattices = [];
	for (let o = 0; o < oct.length; o++) {
		const step = oct[o][0];
		const gw = Math.ceil(TERRAIN_N / step) + 2;
		const g = new Float32Array(gw * gw);
		for (let i = 0; i < g.length; i++) g[i] = rand();
		lattices.push({ step, gw, g });
	}
	let lo = 1e9, hi = -1e9;
	for (let y = 0; y < TERRAIN_N; y++) {
		for (let x = 0; x < TERRAIN_N; x++) {
			let v = 0;
			for (let o = 0; o < oct.length; o++) {
				const L = lattices[o];
				const fx = x / L.step, fy = y / L.step;
				const ix = Math.floor(fx), iy = Math.floor(fy);
				const tx = smooth(fx - ix), ty = smooth(fy - iy);
				const row = iy * L.gw + ix;
				const a = L.g[row], b = L.g[row + 1], c = L.g[row + L.gw], d = L.g[row + L.gw + 1];
				v += oct[o][1] * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
			}
			terrainH[y * TERRAIN_N + x] = v;
			if (v < lo) lo = v;
			if (v > hi) hi = v;
		}
	}
	const span = (hi - lo) || 1;
	for (let i = 0; i < terrainH.length; i++)
		terrainH[i] = 0.3 + 0.4 * (terrainH[i] - lo) / span;
}

function heightAt(x, y) {
	x = Math.min(TERRAIN_N - 1.001, Math.max(0, x));
	y = Math.min(TERRAIN_N - 1.001, Math.max(0, y));
	const ix = Math.floor(x), iy = Math.floor(y);
	const tx = x - ix, ty = y - iy;
	const r = iy * TERRAIN_N + ix;
	const a = terrainH[r], b = terrainH[r + 1], c = terrainH[r + TERRAIN_N], d = terrainH[r + TERRAIN_N + 1];
	return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

// height gained per px travelled along (ux,uy)
function gradeAt(x, y, ux, uy) {
	return (heightAt(x + ux * 3, y + uy * 3) - heightAt(x - ux * 3, y - uy * 3)) / 6;
}

function terrainRender() {
	if (!terrainImg) return;
	const ctx = terrainImg.getContext("2d");
	const img = ctx.createImageData(TERRAIN_N, TERRAIN_N);
	const px = img.data;
	// low warm shadow to high pale ridge; sun from upper-left
	for (let y = 0; y < TERRAIN_N; y++) {
		for (let x = 0; x < TERRAIN_N; x++) {
			const i = y * TERRAIN_N + x;
			const xl = terrainH[y * TERRAIN_N + Math.max(0, x - 1)];
			const xr = terrainH[y * TERRAIN_N + Math.min(TERRAIN_N - 1, x + 1)];
			const yu = terrainH[Math.max(0, y - 1) * TERRAIN_N + x];
			const yd = terrainH[Math.min(TERRAIN_N - 1, y + 1) * TERRAIN_N + x];
			let nx = (xl - xr) * 6, ny = (yd - yu) * 6, nz = 1;
			const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
			const lam = Math.max(0.18, (-0.45 * nx - 0.55 * ny + 0.75 * nz) * inv);
			const h = terrainH[i];
			let shade = (0.45 + 0.75 * (h - 0.3) / 0.4) * lam * 1.55;
			const contour = Math.abs((h * 10) % 1 - 0.5);
			if (contour > 0.48) shade *= 0.82;
			const o = i * 4;
			px[o] = Math.min(255, 118 * shade + 26);
			px[o + 1] = Math.min(255, 106 * shade + 22);
			px[o + 2] = Math.min(255, 94 * shade + 18);
			px[o + 3] = 255;
		}
	}
	ctx.putImageData(img, 0, 0);
}

function terrainInit() {
	terrainGen();
	terrainRender();
}

if (typeof module !== "undefined") module.exports = { TERRAIN_N, terrainH, terrainGen, heightAt, gradeAt, terrainInit };
