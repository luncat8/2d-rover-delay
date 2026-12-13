import { SimplexNoise2D } from './noise';
import { MAP_SIZE, TerrainProbe } from './types';

export interface BaseStation {
  x: number;
  y: number;
  elevation: number;
  /** Tower height in normalized heightmap elevation units */
  antennaHeight: number;
}

export interface RfProfileSample {
  distPx: number;
  x: number;
  y: number;
  elevation: number;
  losElevation: number;
  fresnelLower: number;
  obstructed: boolean;
  predictedDbm: number;
  measuredDbm: number | null;
}

/**
 * Constants for RF link budget
 * dBm range: approx -48 dBm (very close, clear LOS) down to -128 dBm (far & deeply shadowed)
 * Usable video + telemetry threshold: -108 dBm; critical blackout below -118 dBm
 */
export const RF_TX_BASE_DBM = -46;
export const RF_MIN_DBM = -130;
export const RF_MAX_DBM = -46;
export const RF_WEAK_THRESHOLD_DBM = -102;
export const RF_BLACKOUT_THRESHOLD_DBM = -118;
export const ROVER_ANTENNA_HEIGHT = 0.018;
export const BASE_ANTENNA_HEIGHT = 0.055;

/** Free-space path loss the predicted RF map was baked with (dB over 0..600px map) */
function fsplDb(distPx: number): number {
  return 20 * Math.log10(1 + distPx * 0.32);
}

export class PlanetaryMap {
  readonly size = MAP_SIZE;
  readonly seed: number;

  /** 512 x 512 heightmap in [0, 1], default centered at 0.5 ± 0.2 */
  readonly heightmap: Float32Array;

  /** 512 x 512 obstacle severity map in [0, 1] */
  readonly obstacles: Float32Array;

  /** 512 x 512 precomputed predicted RF signal strength in dBm (heightmap LOS + diffraction) */
  readonly predictedRadioDbm: Float32Array;

  /** Hidden local multipath / geological RF anomaly in dB (ground truth difference from prediction) */
  readonly rfAnomalyDb: Float32Array;

  /** 512 x 512 Earth-side measured RF signal strength in dBm (NaN = unmeasured) */
  readonly measuredRadioDbm: Float32Array;

  /** Surveyed cell count & residual statistics */
  measuredCells = 0;
  measuredDeltaSum = 0;
  measuredAbsDeltaSum = 0;

  /** Fixed planetary relay base station */
  readonly baseStation: BaseStation;

  /** Recommended rover spawn near base station on flat safe patch */
  readonly spawnPos: { x: number; y: number };

  constructor(seed = 4207) {
    this.seed = seed;
    const total = MAP_SIZE * MAP_SIZE;
    this.heightmap = new Float32Array(total);
    this.obstacles = new Float32Array(total);
    this.predictedRadioDbm = new Float32Array(total);
    this.rfAnomalyDb = new Float32Array(total);
    this.measuredRadioDbm = new Float32Array(total);
    this.measuredRadioDbm.fill(Number.NaN);

    this.generateHeightAndObstacles();
    this.baseStation = this.placeBaseStation();
    this.spawnPos = this.findSafeSpawnNearBase();
    this.computePredictedRadioMap();
  }

  private generateHeightAndObstacles(): void {
    const elevNoise = new SimplexNoise2D(this.seed);
    const ridgeNoise = new SimplexNoise2D(this.seed + 1013);
    const obsNoise = new SimplexNoise2D(this.seed + 2909);
    const obsPatchNoise = new SimplexNoise2D(this.seed + 5119);
    const anomalyNoise = new SimplexNoise2D(this.seed + 7919);

    const N = MAP_SIZE;
    let minH = Infinity;
    let maxH = -Infinity;

    // Step 1: Raw 2D Simplex-like heightfield
    const raw = new Float32Array(N * N);
    for (let y = 0; y < N; y++) {
      const ny = y / N;
      for (let x = 0; x < N; x++) {
        const nx = x / N;
        const base = elevNoise.fbm(nx * 3.1, ny * 3.1, 5, 2.05, 0.5);
        const ridge = (ridgeNoise.ridged(nx * 2.4 + 4.2, ny * 2.4 - 1.7, 4) - 0.45) * 0.55;
        const micro = elevNoise.noise2D(nx * 16, ny * 16) * 0.04;
        const h = base * 0.78 + ridge * 0.36 + micro;
        const idx = y * N + x;
        raw[idx] = h;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }

    // Normalize cleanly to 0.5 ± 0.2 (range [0.30, 0.70]) with subtle extremes strictly in [0, 1]
    const span = Math.max(1e-5, maxH - minH);
    for (let i = 0; i < N * N; i++) {
      const norm = (raw[i] - minH) / span; // [0..1]
      // Centered strictly around 0.5 ± 0.2 ([0.30 .. 0.70])
      const h = 0.3 + norm * 0.4;
      this.heightmap[i] = Math.max(0, Math.min(1, h));
    }

    // Step 2: Obstacles map (rocky boulder fields + scree on steep slopes) + RF anomaly map
    for (let y = 0; y < N; y++) {
      const ny = y / N;
      for (let x = 0; x < N; x++) {
        const nx = x / N;
        const idx = y * N + x;

        // Compute local slope magnitude
        const xm = x > 0 ? x - 1 : 0;
        const xp = x < N - 1 ? x + 1 : N - 1;
        const ym = y > 0 ? y - 1 : 0;
        const yp = y < N - 1 ? y + 1 : N - 1;
        const dhdx = (this.heightmap[y * N + xp] - this.heightmap[y * N + xm]) * 0.5;
        const dhdy = (this.heightmap[yp * N + x] - this.heightmap[ym * N + x]) * 0.5;
        const slopeMag = Math.hypot(dhdx, dhdy);

        // Boulder fields clustered via simplex masks
        const cluster = obsPatchNoise.fbm(nx * 4.5 + 1.3, ny * 4.5 + 3.7, 3);
        const detail = obsNoise.fbm(nx * 14.0 - 2.1, ny * 14.0 + 5.4, 3);

        // Combine rocky clusters + slope scree into [0..1] obstacle density
        const rockyPatch = Math.max(0, (cluster + 0.12) * 1.15) * (0.55 + 0.45 * (detail * 0.5 + 0.5));
        const slopeScree = Math.min(0.65, slopeMag * 32);
        let obs = rockyPatch * 0.85 + slopeScree * 0.45;
        // Keep clear flat corridors navigable while creating genuinely hazardous boulder zones
        obs = Math.max(0, Math.min(1, (obs - 0.14) * 1.35));
        this.obstacles[idx] = obs;

        // Local RF multipath / subsurface conductivity anomaly in [-8, +7] dB
        const anom =
          anomalyNoise.fbm(nx * 7.2 + 9.1, ny * 7.2 - 3.4, 3) * 6.5 +
          (obs - 0.35) * -3.5;
        this.rfAnomalyDb[idx] = Math.max(-9, Math.min(7, anom));
      }
    }
  }

  /** Place Base Station on an elevated vantage point in upper-left-center quadrant */
  private placeBaseStation(): BaseStation {
    const N = MAP_SIZE;
    let bestX = 148;
    let bestY = 148;
    let bestScore = -Infinity;

    for (let y = 76; y <= 210; y += 3) {
      for (let x = 76; x <= 210; x += 3) {
        const idx = y * N + x;
        const h = this.heightmap[idx];
        const obs = this.obstacles[idx];
        // Prefer high ground with low obstacles
        const score = h * 2.2 - obs * 0.45;
        if (score > bestScore) {
          bestScore = score;
          bestX = x;
          bestY = y;
        }
      }
    }

    return {
      x: bestX,
      y: bestY,
      elevation: this.heightmap[bestY * N + bestX],
      antennaHeight: BASE_ANTENNA_HEIGHT,
    };
  }

  /** Find a gentle, low-obstacle landing spot ~55px from the Base Station */
  private findSafeSpawnNearBase(): { x: number; y: number } {
    const bx = this.baseStation.x;
    const by = this.baseStation.y;
    let bestX = Math.min(MAP_SIZE - 40, bx + 52);
    let bestY = Math.min(MAP_SIZE - 40, by + 44);
    let bestCost = Infinity;

    for (let angle = 0; angle < Math.PI * 2; angle += 0.18) {
      for (let r = 42; r <= 88; r += 6) {
        const cx = Math.round(bx + Math.cos(angle) * r);
        const cy = Math.round(by + Math.sin(angle) * r);
        if (cx < 32 || cx > MAP_SIZE - 32 || cy < 32 || cy > MAP_SIZE - 32) continue;
        const obs = this.getObstacle(cx, cy);
        const grad = this.getGradient(cx, cy);
        const slope = Math.hypot(grad.dhdx, grad.dhdy);
        // Prefer flat, obstacle-free ground toward center of map
        const centerDist = Math.hypot(cx - 256, cy - 256) * 0.0008;
        const cost = obs * 3.0 + slope * 80 + centerDist;
        if (cost < bestCost) {
          bestCost = cost;
          bestX = cx;
          bestY = cy;
        }
      }
    }
    return { x: bestX, y: bestY };
  }

  /**
   * Computes 512x512 predicted radio signal map (dBm) using:
   * - Free-Space Path Loss (distance from base station)
   * - Terrain elevation Line-of-Sight raymarch + Fresnel / knife-edge diffraction loss
   */
  private computePredictedRadioMap(): void {
    const N = MAP_SIZE;
    const bx = this.baseStation.x;
    const by = this.baseStation.y;
    const bz = this.baseStation.elevation + this.baseStation.antennaHeight;
    const hm = this.heightmap;
    const out = this.predictedRadioDbm;

    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const dx = x - bx;
        const dy = y - by;
        const dist = Math.hypot(dx, dy);
        const idx = y * N + x;

        if (dist < 1.5) {
          out[idx] = RF_TX_BASE_DBM;
          continue;
        }

        const tz = hm[idx] + ROVER_ANTENNA_HEIGHT;
        // Free-space path loss: gentle realistic curve over 0..600px map
        const fspl = fsplDb(dist);

        // Raymarch terrain between Base Station and target pixel for LOS / knife-edge diffraction
        const steps = Math.min(44, Math.max(8, Math.floor(dist * 0.18)));
        let maxObstructionRatio = -1; // > 0 means blocked above LOS ray
        let worstFresnelClearance = 1; // < 0 means intruding into 1st Fresnel zone

        for (let s = 1; s < steps; s++) {
          const frac = s / steps;
          const sx = bx + dx * frac;
          const sy = by + dy * frac;
          const ix = sx < 0 ? 0 : sx >= N ? N - 1 : sx | 0;
          const iy = sy < 0 ? 0 : sy >= N ? N - 1 : sy | 0;
          const terrainH = hm[iy * N + ix];

          const rayH = bz + (tz - bz) * frac;
          // Approximate 1st Fresnel zone radius in heightmap units (widest at midpoint)
          const fresnelR = 0.016 * Math.sqrt(dist * frac * (1 - frac) * 0.25);
          const clearance = rayH - terrainH;

          const obstruction = -clearance; // positive when terrain blocks ray
          if (obstruction > 0) {
            const normObs = obstruction / Math.max(0.008, fresnelR);
            if (normObs > maxObstructionRatio) maxObstructionRatio = normObs;
          }

          const fresnelRatio = clearance / Math.max(0.006, fresnelR);
          if (fresnelRatio < worstFresnelClearance) worstFresnelClearance = fresnelRatio;
        }

        // Knife-edge diffraction loss (ITU-R P.526 inspired smooth approximation)
        let diffractionLossDb = 0;
        if (maxObstructionRatio > 0) {
          // Blocked LOS: steep shadow attenuation + deep ridge fade
          diffractionLossDb = 6.5 + 14.5 * Math.log10(1 + maxObstructionRatio * 2.8) + Math.min(22, maxObstructionRatio * 3.8);
        } else if (worstFresnelClearance < 0.6) {
          // Grazing Fresnel zone grazing loss (0 to ~6.5 dB)
          const graze = Math.max(0, 0.6 - worstFresnelClearance) / 0.6;
          diffractionLossDb = graze * graze * 6.5;
        }

        const dbm = RF_TX_BASE_DBM - fspl - diffractionLossDb;
        out[idx] = Math.max(RF_MIN_DBM, Math.min(RF_MAX_DBM, dbm));
      }
    }
  }

  /** Bilinear heightmap lookup [0..1] */
  getElevation(x: number, y: number): number {
    const N = MAP_SIZE;
    const cx = Math.max(0, Math.min(N - 1.001, x));
    const cy = Math.max(0, Math.min(N - 1.001, y));
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    const fx = cx - x0;
    const fy = cy - y0;
    const hm = this.heightmap;

    const h00 = hm[y0 * N + x0];
    const h10 = hm[y0 * N + x0 + 1];
    const h01 = hm[(y0 + 1) * N + x0];
    const h11 = hm[(y0 + 1) * N + x0 + 1];

    return (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;
  }

  /** Spatial gradient (dh/dx, dh/dy) in elevation units per pixel */
  getGradient(x: number, y: number): { dhdx: number; dhdy: number } {
    const eps = 1.0;
    const dhdx = (this.getElevation(x + eps, y) - this.getElevation(x - eps, y)) / (2 * eps);
    const dhdy = (this.getElevation(x, y + eps) - this.getElevation(x, y - eps)) / (2 * eps);
    return { dhdx, dhdy };
  }

  /** Bilinear obstacle severity lookup [0..1] */
  getObstacle(x: number, y: number): number {
    const N = MAP_SIZE;
    const cx = Math.max(0, Math.min(N - 1.001, x));
    const cy = Math.max(0, Math.min(N - 1.001, y));
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    const fx = cx - x0;
    const fy = cy - y0;
    const ob = this.obstacles;

    const v00 = ob[y0 * N + x0];
    const v10 = ob[y0 * N + x0 + 1];
    const v01 = ob[(y0 + 1) * N + x0];
    const v11 = ob[(y0 + 1) * N + x0 + 1];

    return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
  }

  /**
   * Local max safe speed in px/s.
   * On completely flat obstacle-free ground: 4.0 px/s.
   * Obstacles lower the safe speed level; exceeding this causes gradually increased wearing.
   */
  getSafeSpeed(x: number, y: number): number {
    const obs = this.getObstacle(x, y);
    const grad = this.getGradient(x, y);
    const slope = Math.hypot(grad.dhdx, grad.dhdy);

    // Flat obstacle-free = 4.0 px/s; rocky obstacles push safe speed down to ~0.18 px/s
    const obsFactor = Math.pow(Math.max(0, 1 - obs), 2.35);
    // Steep terrain also lowers safe speed moderately
    const slopeFactor = 1 / (1 + slope * 48);
    return Math.max(0.16, Math.min(4.0, 4.0 * obsFactor * slopeFactor));
  }

  /** Predicted orbital RF signal strength at (x, y) in dBm */
  getPredictedSignalDbm(x: number, y: number): number {
    const ix = Math.max(0, Math.min(MAP_SIZE - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(MAP_SIZE - 1, Math.round(y)));
    return this.predictedRadioDbm[iy * MAP_SIZE + ix];
  }

  /** Relief-only diffraction loss (dB) the baked map adds over free-space path loss at (x, y) */
  getReliefLossDb(x: number, y: number): number {
    const dist = Math.hypot(x - this.baseStation.x, y - this.baseStation.y);
    return Math.max(0, RF_TX_BASE_DBM - fsplDb(dist) - this.getPredictedSignalDbm(x, y));
  }

  /** True physical RF signal strength at rover (x, y) = Predicted + unmodeled planetary multipath anomaly */
  getTrueSignalDbm(x: number, y: number): number {
    const ix = Math.max(0, Math.min(MAP_SIZE - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(MAP_SIZE - 1, Math.round(y)));
    const idx = iy * MAP_SIZE + ix;
    return Math.max(RF_MIN_DBM, Math.min(RF_MAX_DBM, this.predictedRadioDbm[idx] + this.rfAnomalyDb[idx]));
  }

  /** Earth-side measured RF reading at (x, y), or null if never surveyed yet */
  getMeasuredSignalDbm(x: number, y: number): number | null {
    const ix = Math.max(0, Math.min(MAP_SIZE - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(MAP_SIZE - 1, Math.round(y)));
    const val = this.measuredRadioDbm[iy * MAP_SIZE + ix];
    return Number.isNaN(val) ? null : val;
  }

  /**
   * Records a newly received downlink RF measurement into Earth's measured coverage map.
   * Paints a realistic local RF antenna swath radius (r = 5px) so surveyed paths are clearly legible.
   */
  recordMeasuredSignal(x: number, y: number, measuredDbm: number): boolean {
    const N = MAP_SIZE;
    const cx = Math.round(x);
    const cy = Math.round(y);
    const radius = 5;
    let updatedAny = false;

    for (let dy = -radius; dy <= radius; dy++) {
      const py = cy + dy;
      if (py < 0 || py >= N) continue;
      for (let dx = -radius; dx <= radius; dx++) {
        const px = cx + dx;
        if (px < 0 || px >= N) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 > radius * radius) continue;

        const idx = py * N + px;
        const prev = this.measuredRadioDbm[idx];
        // Blend slightly with local true predicted slope so swath looks physically coherent
        const localDelta = this.predictedRadioDbm[idx] - this.predictedRadioDbm[Math.max(0, Math.min(N - 1, cy)) * N + Math.max(0, Math.min(N - 1, cx))];
        const sampleVal = Math.max(RF_MIN_DBM, Math.min(RF_MAX_DBM, measuredDbm + localDelta * 0.7));

        if (Number.isNaN(prev)) {
          this.measuredRadioDbm[idx] = sampleVal;
          this.measuredCells++;
          const diff = sampleVal - this.predictedRadioDbm[idx];
          this.measuredDeltaSum += diff;
          this.measuredAbsDeltaSum += Math.abs(diff);
          updatedAny = true;
        } else {
          // Exponential moving average when revisiting
          const next = prev * 0.65 + sampleVal * 0.35;
          if (Math.abs(next - prev) > 0.08) {
            this.measuredRadioDbm[idx] = next;
            updatedAny = true;
          }
        }
      }
    }
    return updatedAny;
  }

  /** Reset Earth-side measured RF grid */
  clearMeasuredRadio(): void {
    this.measuredRadioDbm.fill(Number.NaN);
    this.measuredCells = 0;
    this.measuredDeltaSum = 0;
    this.measuredAbsDeltaSum = 0;
  }

  /** Probe all map layers at a given coordinate */
  probe(x: number, y: number): TerrainProbe {
    const cx = Math.max(0, Math.min(MAP_SIZE - 1, x));
    const cy = Math.max(0, Math.min(MAP_SIZE - 1, y));
    return {
      x: cx,
      y: cy,
      elevation: this.getElevation(cx, cy),
      obstacle: this.getObstacle(cx, cy),
      safeSpeed: this.getSafeSpeed(cx, cy),
      predictedDbm: this.getPredictedSignalDbm(cx, cy),
      measuredDbm: this.getMeasuredSignalDbm(cx, cy),
      distanceFromBase: Math.hypot(cx - this.baseStation.x, cy - this.baseStation.y),
    };
  }

  /**
   * Samples an elevation + LOS + Fresnel + RF signal cross-section from Base Station to (tx, ty).
   * Used for the live "Heightmap vs Radio Signal Strength" profile chart.
   */
  sampleBaseToTargetProfile(tx: number, ty: number, samples = 96): RfProfileSample[] {
    const bx = this.baseStation.x;
    const by = this.baseStation.y;
    const bz = this.baseStation.elevation + this.baseStation.antennaHeight;
    const tz = this.getElevation(tx, ty) + ROVER_ANTENNA_HEIGHT;
    const dx = tx - bx;
    const dy = ty - by;
    const totalDist = Math.hypot(dx, dy);

    const out: RfProfileSample[] = [];
    for (let i = 0; i <= samples; i++) {
      const frac = i / samples;
      const sx = bx + dx * frac;
      const sy = by + dy * frac;
      const elev = this.getElevation(sx, sy);
      const losElev = bz + (tz - bz) * frac;
      const fresnelR = 0.016 * Math.sqrt(Math.max(0, totalDist * frac * (1 - frac) * 0.25));
      const fresnelLower = losElev - fresnelR;

      out.push({
        distPx: totalDist * frac,
        x: sx,
        y: sy,
        elevation: elev,
        losElevation: losElev,
        fresnelLower,
        obstructed: elev > losElev && i > 0 && i < samples,
        predictedDbm: this.getPredictedSignalDbm(sx, sy),
        measuredDbm: this.getMeasuredSignalDbm(sx, sy),
      });
    }
    return out;
  }
}
