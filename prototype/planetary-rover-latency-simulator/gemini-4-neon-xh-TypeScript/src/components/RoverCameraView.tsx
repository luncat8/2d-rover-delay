import React, { useEffect, useRef } from 'react';
import { Video, WifiOff } from 'lucide-react';
import { getSolTimeInfo } from '../sim/solar';
import { PlanetaryMap, RF_BLACKOUT_THRESHOLD_DBM, RF_WEAK_THRESHOLD_DBM } from '../sim/terrain';
import { RoverState } from '../sim/types';

interface RoverCameraViewProps {
  map: PlanetaryMap;
  reported: RoverState;
  telemetryAgeSec: number;
}

/**
 * Renders a compact procedural delayed first-person optical camera feed from the rover's
 * LAST REPORTED position and heading by raycasting the 512x512 heightmap & obstacles,
 * shaded by actual Sol daylight and realistic RF signal noise.
 */
export const RoverCameraView: React.FC<RoverCameraViewProps> = ({
  map,
  reported,
  telemetryAgeSec,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = 240;
    const h = 76;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const sol = getSolTimeInfo(reported.simTime);
    const sunAmt = sol.ambientInsolation; // 0..1
    const linkOk = reported.radioLinkOk;

    // Sky gradient based on planetary sun elevation
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.65);
    if (sunAmt > 0.04) {
      const rTop = Math.round(14 + sunAmt * 42);
      const gTop = Math.round(18 + sunAmt * 30);
      const bTop = Math.round(30 + sunAmt * 26);
      const rHor = Math.round(48 + sunAmt * 145);
      const gHor = Math.round(34 + sunAmt * 88);
      const bHor = Math.round(36 + sunAmt * 44);
      skyGrad.addColorStop(0, `rgb(${rTop},${gTop},${bTop})`);
      skyGrad.addColorStop(1, `rgb(${rHor},${gHor},${bHor})`);
    } else {
      skyGrad.addColorStop(0, '#04060c');
      skyGrad.addColorStop(1, '#101624');
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle stars at night
    if (sunAmt < 0.12) {
      ctx.fillStyle = `rgba(226,232,240,${0.45 * (1 - sunAmt * 8)})`;
      for (let i = 0; i < 18; i++) {
        const sx = ((i * 53 + Math.round(reported.heading * 38)) % w + w) % w;
        const sy = (i * 19) % Math.floor(h * 0.44);
        ctx.fillRect(sx, sy, 1, 1);
      }
    }

    // Raycasted 1D terrain voxel-horizon (fast column march over heightmap)
    const fov = 1.18; // ~67 deg horizontal FOV
    const camElev = reported.elevation + 0.016;
    const pitchShift = reported.slopeAlongHeading * 240; // tilt horizon with rover pitch!
    const horizonY = h * 0.44 + Math.max(-14, Math.min(14, pitchShift));

    const cols = 120;
    const colW = w / cols;
    const maxDist = 84;

    for (let c = 0; c < cols; c++) {
      const frac = c / (cols - 1) - 0.5;
      const rayAngle = reported.heading + frac * fov;
      const dx = Math.cos(rayAngle);
      const dy = Math.sin(rayAngle);

      let highestDrawnY = h;

      for (let d = 2.5; d <= maxDist; d += 1.65) {
        const sx = reported.x + dx * d;
        const sy = reported.y + dy * d;
        const elev = map.getElevation(sx, sy);
        const obs = map.getObstacle(sx, sy);

        const projY = horizonY - ((elev - camElev) / d) * 420;
        const py = Math.max(0, Math.min(h, projY));

        if (py < highestDrawnY) {
          const distFade = Math.max(0.22, 1 - d / (maxDist * 1.12));
          const light = (0.14 + sunAmt * 0.86) * distFade;
          // Rocky obstacle patches appear darker/rougher basalt
          const rockDark = 1 - obs * 0.32;
          const r = Math.min(255, Math.round((78 + elev * 135) * light * rockDark));
          const g = Math.min(255, Math.round((48 + elev * 84) * light * rockDark));
          const b = Math.min(255, Math.round((38 + elev * 64) * light * rockDark));

          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.fillRect(c * colW, py, colW + 0.6, highestDrawnY - py + 0.6);
          highestDrawnY = py;
          if (highestDrawnY <= 0) break;
        }
      }
    }

    // Subtle Rover HUD optical reticle & heading tick
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w * 0.5 - 10, h * 0.5);
    ctx.lineTo(w * 0.5 - 3, h * 0.5);
    ctx.moveTo(w * 0.5 + 3, h * 0.5);
    ctx.lineTo(w * 0.5 + 10, h * 0.5);
    ctx.moveTo(w * 0.5, h * 0.5 - 6);
    ctx.lineTo(w * 0.5, h * 0.5 - 2);
    ctx.stroke();

    // RF Signal Noise / Static degradation on weak downlink
    const weakness = Math.max(
      0,
      Math.min(1, (RF_WEAK_THRESHOLD_DBM - reported.measuredSignalDbm) / (RF_WEAK_THRESHOLD_DBM - RF_BLACKOUT_THRESHOLD_DBM))
    );
    if (!linkOk || weakness > 0.05) {
      const noiseCount = !linkOk ? 420 : Math.round(weakness * 260);
      for (let i = 0; i < noiseCount; i++) {
        const nx = Math.random() * w;
        const ny = Math.random() * h;
        const nw = !linkOk ? 4 + Math.random() * 24 : 2 + Math.random() * 14;
        ctx.fillStyle = `rgba(203, 213, 225, ${!linkOk ? 0.35 : weakness * 0.25})`;
        ctx.fillRect(nx, ny, nw, 1);
      }
    }

    // Subtle scanline overlay
    ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
    for (let y = 0; y < h; y += 3) {
      ctx.fillRect(0, y, w, 1);
    }
  }, [map, reported]);

  const deg = Math.round(((reported.heading * 180) / Math.PI + 360) % 360);

  return (
    <div className="relative overflow-hidden rounded border border-slate-800 bg-[#05080E]">
      <canvas ref={canvasRef} className="block h-[76px] w-full object-cover" />

      {/* Video HUD overlays */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent px-2 py-1 font-mono text-[9px]">
        <span className="flex items-center gap-1 text-sky-300">
          {reported.radioLinkOk ? (
            <Video className="h-2.5 w-2.5 text-emerald-400" />
          ) : (
            <WifiOff className="h-2.5 w-2.5 text-rose-400" />
          )}
          <span>NAVCAM DOWNLINK</span>
        </span>
        <span className="tabular-nums text-amber-300">
          LAG -{telemetryAgeSec.toFixed(1)}s
        </span>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/75 to-transparent px-2 py-0.5 font-mono text-[9px] text-slate-300 tabular-nums">
        <span>HDG {String(deg).padStart(3, '0')}°</span>
        <span>
          {reported.measuredSignalDbm.toFixed(0)} dBm • {reported.driveState}
        </span>
      </div>

      {!reported.radioLinkOk && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45 font-mono text-[10px] font-semibold tracking-wider text-rose-300">
          RF SHADOW // SIGNAL LOST
        </div>
      )}
    </div>
  );
};
