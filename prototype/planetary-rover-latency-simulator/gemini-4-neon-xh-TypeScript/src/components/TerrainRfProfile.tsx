import React, { useEffect, useRef, useState } from 'react';
import { Radio, Mountain } from 'lucide-react';
import {
  PlanetaryMap,
  RF_BLACKOUT_THRESHOLD_DBM,
  RF_MAX_DBM,
  RF_MIN_DBM,
  RfProfileSample,
} from '../sim/terrain';
import { RoverState, TerrainProbe } from '../sim/types';

interface TerrainRfProfileProps {
  map: PlanetaryMap;
  reported: RoverState;
  predicted: RoverState;
  hoverProbe: TerrainProbe | null;
  measuredCells: number;
  measuredDeltaMean: number;
}

export const TerrainRfProfile: React.FC<TerrainRfProfileProps> = ({
  map,
  reported,
  predicted,
  hoverProbe,
  measuredCells,
  measuredDeltaMean,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [resizeTick, setResizeTick] = useState(0);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const targetX = hoverProbe ? hoverProbe.x : reported.x;
  const targetY = hoverProbe ? hoverProbe.y : reported.y;
  const targetLabel = hoverProbe
    ? `CURSOR (${Math.round(hoverProbe.x)}, ${Math.round(hoverProbe.y)})`
    : `ROVER RPT (${Math.round(reported.x)}, ${Math.round(reported.y)})`;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = rect.width;
    const h = rect.height;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const samples: RfProfileSample[] = map.sampleBaseToTargetProfile(targetX, targetY, 96);
    const totalDist = Math.max(1, samples[samples.length - 1]?.distPx ?? 1);

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const padL = 36;
    const padR = 40;
    const padT = 10;
    const padB = 18;
    const plotW = Math.max(40, w - padL - padR);
    const plotH = Math.max(30, h - padT - padB);

    const xOf = (dist: number) => padL + (dist / totalDist) * plotW;
    // Heightmap elevation range [0.24 .. 0.80]
    const yOfElev = (elev: number) => {
      const norm = Math.max(0, Math.min(1, (elev - 0.24) / 0.56));
      return padT + plotH * (1 - norm);
    };
    // RF dBm range [-130 .. -46]
    const yOfDbm = (dbm: number) => {
      const norm = Math.max(0, Math.min(1, (dbm - RF_MIN_DBM) / (RF_MAX_DBM - RF_MIN_DBM)));
      return padT + plotH * (1 - norm);
    };

    // Subtle horizontal grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const gy = padT + (plotH * i) / 3;
      ctx.beginPath();
      ctx.moveTo(padL, gy);
      ctx.lineTo(padL + plotW, gy);
      ctx.stroke();
    }

    // Blackout threshold reference line (-118 dBm)
    const yBlackout = yOfDbm(RF_BLACKOUT_THRESHOLD_DBM);
    ctx.save();
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.35)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, yBlackout);
    ctx.lineTo(padL + plotW, yBlackout);
    ctx.stroke();
    ctx.restore();

    // 1. Filled Terrain Heightmap Polygon
    ctx.beginPath();
    ctx.moveTo(xOf(samples[0].distPx), padT + plotH);
    for (const s of samples) {
      ctx.lineTo(xOf(s.distPx), yOfElev(s.elevation));
    }
    ctx.lineTo(xOf(samples[samples.length - 1].distPx), padT + plotH);
    ctx.closePath();

    const terrainGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    terrainGrad.addColorStop(0, 'rgba(168, 114, 84, 0.58)');
    terrainGrad.addColorStop(1, 'rgba(30, 38, 52, 0.42)');
    ctx.fillStyle = terrainGrad;
    ctx.fill();

    // Terrain crest stroke
    ctx.beginPath();
    samples.forEach((s, idx) => {
      const px = xOf(s.distPx);
      const py = yOfElev(s.elevation);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = '#c48f6c';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Highlight terrain peaks blocking Line-of-Sight in Coral Red
    ctx.fillStyle = 'rgba(244, 63, 94, 0.55)';
    for (let i = 1; i < samples.length - 1; i++) {
      const s = samples[i];
      if (s.obstructed) {
        const px = xOf(s.distPx);
        const yTop = yOfElev(s.elevation);
        const yLos = yOfElev(s.losElevation);
        const segW = Math.max(2, plotW / samples.length + 0.6);
        ctx.fillRect(px - segW * 0.5, yTop, segW, Math.max(1.5, yLos - yTop));
      }
    }

    // 2. Base -> Target Direct Line-of-Sight Ray & Fresnel Lower Envelope
    const anyObstructed = samples.some((s) => s.obstructed);
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    samples.forEach((s, idx) => {
      const px = xOf(s.distPx);
      const py = yOfElev(s.fresnelLower);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    ctx.strokeStyle = anyObstructed ? 'rgba(244, 63, 94, 0.85)' : 'rgba(52, 211, 153, 0.85)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(xOf(samples[0].distPx), yOfElev(samples[0].losElevation));
    ctx.lineTo(
      xOf(samples[samples.length - 1].distPx),
      yOfElev(samples[samples.length - 1].losElevation)
    );
    ctx.stroke();
    ctx.restore();

    // 3. Predicted Radio Signal Strength Curve (Sky Cyan)
    ctx.beginPath();
    samples.forEach((s, idx) => {
      const px = xOf(s.distPx);
      const py = yOfDbm(s.predictedDbm);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.65;
    ctx.stroke();

    // 4. Measured Radio Signal Strength Overlay Points (Emerald) where rover surveyed!
    ctx.fillStyle = '#34d399';
    for (const s of samples) {
      if (s.measuredDbm !== null) {
        const px = xOf(s.distPx);
        const py = yOfDbm(s.measuredDbm);
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Left Axis Labels (Elevation)
    ctx.font = '500 9px "JetBrains Mono", monospace';
    ctx.fillStyle = '#c48f6c';
    ctx.textAlign = 'right';
    ctx.fillText('0.75', padL - 4, padT + 7);
    ctx.fillText('0.50', padL - 4, padT + plotH * 0.54);
    ctx.fillText('0.25', padL - 4, padT + plotH);

    // Right Axis Labels (RF dBm)
    ctx.fillStyle = '#38bdf8';
    ctx.textAlign = 'left';
    ctx.fillText('-46', padL + plotW + 4, padT + 7);
    ctx.fillText('-88', padL + plotW + 4, padT + plotH * 0.54);
    ctx.fillText('-130', padL + plotW + 4, padT + plotH);

    // Bottom Distance Ticks
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'left';
    ctx.fillText('BASE 0px', padL, h - 4);
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(totalDist * 0.5)}px`, padL + plotW * 0.5, h - 4);
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(totalDist)}px`, padL + plotW, h - 4);

    ctx.restore();
  }, [map, targetX, targetY, measuredCells, resizeTick]);

  const surveyedPct = ((measuredCells / (512 * 512)) * 100).toFixed(1);
  const activePredDbm = hoverProbe ? hoverProbe.predictedDbm : reported.predictedSignalDbm;
  const activeMeasDbm = hoverProbe ? hoverProbe.measuredDbm : reported.measuredSignalDbm;
  const activeDist = hoverProbe ? hoverProbe.distanceFromBase : reported.distanceFromBase;

  return (
    <div className="rounded-lg border border-slate-800/90 bg-[#0B101A] px-3 py-2">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2">
          <Mountain className="h-3.5 w-3.5 text-[#c48f6c]" />
          <span className="font-semibold tracking-wide text-slate-200">
            HEIGHTMAP vs RF SIGNAL PROFILE
          </span>
          <span className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
            BASE → {targetLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] tabular-nums">
          <span className="flex items-center gap-1 text-slate-300">
            <Radio className="h-3 w-3 text-sky-400" />
            DIST <strong className="text-slate-100">{Math.round(activeDist)}px</strong>
          </span>
          <span className="text-sky-300">
            PRED <strong>{activePredDbm.toFixed(1)}</strong> dBm
          </span>
          <span className="text-emerald-300">
            MEAS <strong>{activeMeasDbm !== null ? `${activeMeasDbm.toFixed(1)}` : '—'}</strong> dBm
          </span>
          <span className="hidden text-amber-300 md:inline">
            @RX <strong>{predicted.predictedSignalDbm.toFixed(1)}</strong> dBm
          </span>
          <span className="hidden text-slate-400 sm:inline">
            SURVEY {surveyedPct}% (Δ {measuredDeltaMean >= 0 ? '+' : ''}
            {measuredDeltaMean.toFixed(1)} dB)
          </span>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        className="block h-[96px] w-full rounded bg-[#070B12] ring-1 ring-slate-800/70"
      />
    </div>
  );
};
