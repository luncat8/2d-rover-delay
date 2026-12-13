import {
  PlanetaryMap,
  RF_BLACKOUT_THRESHOLD_DBM,
  RF_MAX_DBM,
  RF_MIN_DBM,
} from './terrain';
import { MAP_SIZE } from './types';

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Map RF signal strength in dBm to crisp RGB color */
export function rfDbmToRgb(dbm: number): [number, number, number] {
  if (dbm <= RF_BLACKOUT_THRESHOLD_DBM) {
    // Deep shadow blackout: dark violet-charcoal
    const t = clamp01((dbm - RF_MIN_DBM) / (RF_BLACKOUT_THRESHOLD_DBM - RF_MIN_DBM));
    return [
      Math.round(lerp(22, 58, t)),
      Math.round(lerp(16, 22, t)),
      Math.round(lerp(36, 48, t)),
    ];
  }
  const norm = clamp01((dbm - RF_BLACKOUT_THRESHOLD_DBM) / (RF_MAX_DBM - RF_BLACKOUT_THRESHOLD_DBM));
  // 0.0 -> Red/Coral (-118)
  // 0.28 -> Amber (-98)
  // 0.58 -> Cyan/Sky (-76)
  // 1.0 -> Emerald (-46)
  if (norm < 0.28) {
    const t = norm / 0.28;
    return [
      Math.round(lerp(225, 245, t)),
      Math.round(lerp(52, 158, t)),
      Math.round(lerp(78, 22, t)),
    ];
  }
  if (norm < 0.62) {
    const t = (norm - 0.28) / 0.34;
    return [
      Math.round(lerp(245, 42, t)),
      Math.round(lerp(158, 186, t)),
      Math.round(lerp(22, 232, t)),
    ];
  }
  const t = (norm - 0.62) / 0.38;
  return [
    Math.round(lerp(42, 16, t)),
    Math.round(lerp(186, 215, t)),
    Math.round(lerp(232, 148, t)),
  ];
}

/** Compute hillshade intensity [0.55 .. 1.32] from heightmap gradient */
function computeHillshade(hm: Float32Array, x: number, y: number): number {
  const N = MAP_SIZE;
  const xm = x > 0 ? x - 1 : 0;
  const xp = x < N - 1 ? x + 1 : N - 1;
  const ym = y > 0 ? y - 1 : 0;
  const yp = y < N - 1 ? y + 1 : N - 1;
  const dhdx = (hm[y * N + xp] - hm[y * N + xm]) * 0.5;
  const dhdy = (hm[yp * N + x] - hm[ym * N + x]) * 0.5;

  // Light from upper-left NW
  const lx = -0.62;
  const ly = -0.62;
  const lz = 0.48;
  const scale = 58;
  const nx = -dhdx * scale;
  const ny = -dhdy * scale;
  const nz = 1.0;
  const invLen = 1 / Math.hypot(nx, ny, nz);
  const dot = (nx * lx + ny * ly + nz * lz) * invLen;
  return 0.58 + clamp01(dot) * 0.72;
}

/** Dark-mode Martian basalt & highland elevation palette (restained brightness for crisp HUD overlay) */
function elevationToRgb(h: number): [number, number, number] {
  // Normalize 0.30..0.70 into 0..1
  const t = clamp01((h - 0.28) / 0.44);
  if (t < 0.35) {
    const u = t / 0.35;
    // Deep basin basalt slate -> warm dark umber
    return [
      lerp(24, 58, u),
      lerp(30, 44, u),
      lerp(42, 46, u),
    ];
  }
  if (t < 0.72) {
    const u = (t - 0.35) / 0.37;
    // Mid-plains dusty rust / ochre
    return [
      lerp(58, 118, u),
      lerp(44, 72, u),
      lerp(46, 56, u),
    ];
  }
  const u = (t - 0.72) / 0.28;
  // High ridges: sunlit sandstone / pale regolith
  return [
    lerp(118, 174, u),
    lerp(72, 126, u),
    lerp(56, 98, u),
  ];
}

export interface BakedMapLayers {
  seed: number;
  terrain: HTMLCanvasElement;
  obstacles: HTMLCanvasElement;
  rfPredicted: HTMLCanvasElement;
  rfMeasured: HTMLCanvasElement;
  contours: HTMLCanvasElement;
  obstaclesTint: HTMLCanvasElement;
}

function makeCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = MAP_SIZE;
  c.height = MAP_SIZE;
  return c;
}

export function bakeStaticMapLayers(map: PlanetaryMap): BakedMapLayers {
  const N = MAP_SIZE;
  const terrainCanvas = makeCanvas();
  const obstaclesCanvas = makeCanvas();
  const rfPredCanvas = makeCanvas();
  const rfMeasCanvas = makeCanvas();
  const contoursCanvas = makeCanvas();
  const obsTintCanvas = makeCanvas();

  const terrainCtx = terrainCanvas.getContext('2d')!;
  const obsCtx = obstaclesCanvas.getContext('2d')!;
  const rfPredCtx = rfPredCanvas.getContext('2d')!;
  const contCtx = contoursCanvas.getContext('2d')!;
  const obsTintCtx = obsTintCanvas.getContext('2d')!;

  const terrainImg = terrainCtx.createImageData(N, N);
  const obsImg = obsCtx.createImageData(N, N);
  const rfPredImg = rfPredCtx.createImageData(N, N);
  const contImg = contCtx.createImageData(N, N);
  const obsTintImg = obsTintCtx.createImageData(N, N);

  const tData = terrainImg.data;
  const oData = obsImg.data;
  const rData = rfPredImg.data;
  const cData = contImg.data;
  const otData = obsTintImg.data;

  const hm = map.heightmap;
  const ob = map.obstacles;
  const rf = map.predictedRadioDbm;

  const contourStep = 0.025;

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const idx = y * N + x;
      const p = idx * 4;
      const h = hm[idx];
      const obs = ob[idx];
      const shade = computeHillshade(hm, x, y);

      // 1. Shaded Relief Terrain Layer
      const [er, eg, eb] = elevationToRgb(h);
      const tr = Math.min(255, Math.round(er * shade));
      const tg = Math.min(255, Math.round(eg * shade));
      const tb = Math.min(255, Math.round(eb * shade));
      tData[p] = tr;
      tData[p + 1] = tg;
      tData[p + 2] = tb;
      tData[p + 3] = 255;

      // 2. Obstacles & Safe Speed Layer
      // Safe speed <= 1.0 px/s occurs around obs >= 0.44
      const baseGray = Math.round(32 * shade + h * 36);
      let or = baseGray;
      let og = baseGray + 6;
      let obCol = baseGray + 12;
      if (obs > 0.14) {
        const severity = clamp01((obs - 0.14) / 0.72);
        if (severity < 0.45) {
          const u = severity / 0.45;
          // Amber caution zone (safe speed ~1.0..2.4 px/s)
          or = Math.round(lerp(baseGray + 18, 215, u));
          og = Math.round(lerp(baseGray + 26, 146, u));
          obCol = Math.round(lerp(baseGray + 10, 32, u));
        } else {
          const u = (severity - 0.45) / 0.55;
          // Danger rocky field (safe speed < 1.0 px/s -> wearing hazard!)
          or = Math.round(lerp(215, 238, u));
          og = Math.round(lerp(146, 48, u));
          obCol = Math.round(lerp(32, 74, u));
        }
      }
      oData[p] = or;
      oData[p + 1] = og;
      oData[p + 2] = obCol;
      oData[p + 3] = 255;

      // Translucent obstacle tint overlay (for displaying obstacles on top of Terrain layer)
      if (obs > 0.34) {
        const sev = clamp01((obs - 0.34) / 0.56);
        otData[p] = sev > 0.35 ? 244 : 245;
        otData[p + 1] = sev > 0.35 ? 63 : 158;
        otData[p + 2] = sev > 0.35 ? 94 : 11;
        otData[p + 3] = Math.round(35 + sev * 105);
      }

      // 3. Predicted Radio Signal Strength Layer (blended with hillshade for 3D ridge clarity)
      const [rr, rg, rb] = rfDbmToRgb(rf[idx]);
      const rfShade = 0.62 + shade * 0.38;
      rData[p] = Math.min(255, Math.round(rr * rfShade));
      rData[p + 1] = Math.min(255, Math.round(rg * rfShade));
      rData[p + 2] = Math.min(255, Math.round(rb * rfShade));
      rData[p + 3] = 255;

      // 4. Crisp Topographic Contours (detect elevation band edge)
      if (x < N - 1 && y < N - 1) {
        const band = Math.floor(h / contourStep);
        const bandR = Math.floor(hm[idx + 1] / contourStep);
        const bandD = Math.floor(hm[idx + N] / contourStep);
        if (band !== bandR || band !== bandD) {
          const isMajor = Math.max(band, bandR, bandD) % 4 === 0;
          cData[p] = 226;
          cData[p + 1] = 238;
          cData[p + 2] = 252;
          cData[p + 3] = isMajor ? 105 : 44;
        }
      }
    }
  }

  terrainCtx.putImageData(terrainImg, 0, 0);
  obsCtx.putImageData(obsImg, 0, 0);
  rfPredCtx.putImageData(rfPredImg, 0, 0);
  contCtx.putImageData(contImg, 0, 0);
  obsTintCtx.putImageData(obsTintImg, 0, 0);

  const layers: BakedMapLayers = {
    seed: map.seed,
    terrain: terrainCanvas,
    obstacles: obstaclesCanvas,
    rfPredicted: rfPredCanvas,
    rfMeasured: rfMeasCanvas,
    contours: contoursCanvas,
    obstaclesTint: obsTintCanvas,
  };

  updateMeasuredRfLayer(layers, map);
  return layers;
}

/**
 * Re-bakes the RF Measured layer using dark monochrome terrain + faint predicted silhouette
 * + vibrant surveyed measured RF swaths recorded from delayed rover telemetry.
 */
export function updateMeasuredRfLayer(layers: BakedMapLayers, map: PlanetaryMap): void {
  const N = MAP_SIZE;
  const ctx = layers.rfMeasured.getContext('2d')!;
  const img = ctx.createImageData(N, N);
  const data = img.data;

  const hm = map.heightmap;
  const meas = map.measuredRadioDbm;
  const pred = map.predictedRadioDbm;

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const idx = y * N + x;
      const p = idx * 4;
      const mVal = meas[idx];
      const shade = computeHillshade(hm, x, y);

      if (!Number.isNaN(mVal)) {
        // Surveyed pixel: full vivid measured RF color + hillshade
        const [rr, rg, rb] = rfDbmToRgb(mVal);
        const s = 0.72 + shade * 0.28;
        data[p] = Math.min(255, Math.round(rr * s));
        data[p + 1] = Math.min(255, Math.round(rg * s));
        data[p + 2] = Math.min(255, Math.round(rb * s));
        data[p + 3] = 255;
      } else {
        // Unsurveyed pixel: subdued dark terrain tinted gently by predicted RF shadow
        const [pr, pg, pb] = rfDbmToRgb(pred[idx]);
        const mono = Math.round((22 + hm[idx] * 40) * shade);
        data[p] = Math.round(mono * 0.8 + pr * 0.2);
        data[p + 1] = Math.round(mono * 0.8 + pg * 0.2);
        data[p + 2] = Math.round(mono * 0.82 + pb * 0.22);
        data[p + 3] = 255;
      }
    }
  }

  ctx.putImageData(img, 0, 0);
}
