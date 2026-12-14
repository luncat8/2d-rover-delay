import React from 'react';
import {
  BatteryCharging,
  BatteryLow,
  Cpu,
  Flame,
  Gauge,
  Radio,
  Sun,
  Wrench,
  Zap,
} from 'lucide-react';
import { PlanetaryMap } from '../sim/terrain';
import { RoverState } from '../sim/types';
import { RoverCameraView } from './RoverCameraView';

interface TelemetryPanelProps {
  map: PlanetaryMap;
  reported: RoverState;
  predicted: RoverState;
  telemetryAgeSec: number;
  owltSec: number;
}

function fmtSignedW(w: number): string {
  return `${w >= 0 ? '+' : ''}${w.toFixed(1)} W`;
}

export const TelemetryPanel: React.FC<TelemetryPanelProps> = ({
  map,
  reported,
  predicted,
  telemetryAgeSec,
  owltSec,
}) => {
  const lagDistPx = Math.hypot(predicted.x - reported.x, predicted.y - reported.y);
  const batteryLow = reported.batteryPct < 20 || predicted.batteryPct < 20;
  const overSpeedWarn = reported.overSpeed > 0.03 || predicted.overSpeed > 0.03;

  return (
    <div className="flex flex-col gap-2.5">
      {/* Delayed Optical NavCam Video Strip */}
      <RoverCameraView
        map={map}
        reported={reported}
        telemetryAgeSec={telemetryAgeSec}
      />

      {/* Battery Charge Level Card (Reported vs Predicted @ RX) */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0B101A] p-2.5">
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-200">
            {batteryLow ? (
              <BatteryLow className="h-4 w-4 text-rose-400" />
            ) : (
              <BatteryCharging className="h-4 w-4 text-emerald-400" />
            )}
            <span>BATTERY CHARGE</span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="text-sky-300">
              RPT <strong>{reported.batteryPct.toFixed(1)}%</strong>
            </span>
            <span className="text-slate-600">→</span>
            <span className="text-amber-300">
              @RX <strong>{predicted.batteryPct.toFixed(1)}%</strong>
            </span>
          </div>
        </div>

        {/* Dual-marker battery bar: solid Cyan = Reported, vertical Amber marker = Predicted at Signal Arrival */}
        <div className="relative h-3 w-full overflow-hidden rounded bg-[#06090F] ring-1 ring-slate-800">
          <div
            className={`h-full transition-all duration-150 ${
              reported.batteryPct < 15
                ? 'bg-rose-500'
                : reported.batteryPct < 35
                  ? 'bg-amber-500'
                  : 'bg-gradient-to-r from-sky-500 to-emerald-400'
            }`}
            style={{ width: `${Math.max(0, Math.min(100, reported.batteryPct))}%` }}
          />
          {/* Predicted @ Arrival marker needle */}
          <div
            title={`Predicted charge at signal arrival: ${predicted.batteryPct.toFixed(1)}%`}
            className="absolute top-0 bottom-0 w-0.5 bg-amber-300 shadow-[0_0_6px_#fbbf24]"
            style={{ left: `${Math.max(0, Math.min(99.5, predicted.batteryPct))}%` }}
          />
        </div>

        <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-400 tabular-nums">
          <span>
            {reported.batteryWh.toFixed(1)} / {reported.batteryCapacityWh} Wh
          </span>
          <span
            className={
              reported.power.netW >= 0 ? 'text-emerald-400' : 'text-amber-300'
            }
          >
            NET {fmtSignedW(reported.power.netW)}
            {' · '}
            <span className="text-amber-300/90">@RX {fmtSignedW(predicted.power.netW)}</span>
          </span>
        </div>
      </div>

      {/* Side-by-Side Comparison: Last Reported vs Predicted at Command Arrival */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0B101A] p-2.5">
        <div className="mb-2 grid grid-cols-[1fr_84px_84px] items-center gap-1 border-b border-slate-800 pb-1.5 font-mono text-[10px]">
          <span className="font-semibold tracking-wider text-slate-400">TELEMETRY</span>
          <span className="text-right font-semibold text-sky-300">
            RPT -{telemetryAgeSec.toFixed(0)}s
          </span>
          <span className="text-right font-semibold text-amber-300">
            PRED +{owltSec.toFixed(0)}s
          </span>
        </div>

        <div className="space-y-1.5 font-mono text-[11px] tabular-nums">
          {/* Position */}
          <div className="grid grid-cols-[1fr_84px_84px] items-center gap-1">
            <span className="text-slate-400">
              Pos (Δ{lagDistPx.toFixed(1)}px)
            </span>
            <span className="text-right text-slate-200">
              {Math.round(reported.x)},{Math.round(reported.y)}
            </span>
            <span className="text-right text-amber-200">
              {Math.round(predicted.x)},{Math.round(predicted.y)}
            </span>
          </div>

          {/* Speed / Safe Speed */}
          <div className="grid grid-cols-[1fr_84px_84px] items-center gap-1">
            <span className="flex items-center gap-1 text-slate-400">
              <Gauge className="h-3 w-3 text-slate-500" />
              Speed / Safe
            </span>
            <span
              className={`text-right ${
                reported.overSpeed > 0.03 ? 'font-semibold text-rose-400' : 'text-slate-200'
              }`}
            >
              {reported.speed.toFixed(2)}/{reported.safeSpeed.toFixed(1)}
            </span>
            <span
              className={`text-right ${
                predicted.overSpeed > 0.03 ? 'font-semibold text-rose-400' : 'text-amber-200'
              }`}
            >
              {predicted.speed.toFixed(2)}/{predicted.safeSpeed.toFixed(1)}
            </span>
          </div>

          {/* Wear */}
          <div className="grid grid-cols-[1fr_84px_84px] items-center gap-1">
            <span className="flex items-center gap-1 text-slate-400">
              <Wrench className={`h-3 w-3 ${overSpeedWarn ? 'text-rose-400' : 'text-slate-500'}`} />
              Chassis Wear
            </span>
            <span
              className={`text-right ${
                reported.wear > 45
                  ? 'text-rose-400'
                  : reported.wear > 15
                    ? 'text-amber-300'
                    : 'text-slate-200'
              }`}
            >
              {reported.wear.toFixed(1)}%
            </span>
            <span
              className={`text-right ${
                predicted.wearRate > 0.01 ? 'text-rose-400' : 'text-amber-200'
              }`}
            >
              {predicted.wear.toFixed(1)}%
            </span>
          </div>

          {/* Radio Signal & Base Distance */}
          <div className="grid grid-cols-[1fr_84px_84px] items-center gap-1">
            <span className="flex items-center gap-1 text-slate-400">
              <Radio className="h-3 w-3 text-slate-500" />
              RF Link (dBm)
            </span>
            <span
              className={`text-right ${
                reported.radioLinkOk ? 'text-emerald-300' : 'text-rose-400'
              }`}
            >
              {reported.measuredSignalDbm.toFixed(1)}
            </span>
            <span
              className={`text-right ${
                predicted.radioLinkOk ? 'text-amber-200' : 'text-rose-400'
              }`}
            >
              {predicted.predictedSignalDbm.toFixed(1)}
            </span>
          </div>

          {/* Distance from Base */}
          <div className="grid grid-cols-[1fr_84px_84px] items-center gap-1">
            <span className="text-slate-400">Base Distance</span>
            <span className="text-right text-slate-300">
              {Math.round(reported.distanceFromBase)} px
            </span>
            <span className="text-right text-amber-200/90">
              {Math.round(predicted.distanceFromBase)} px
            </span>
          </div>
        </div>
      </div>

      {/* Equipment Power Breakdown (Solar, Engine, Radio, Avionics, Start/Brake Waste) */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0B101A] p-2.5">
        <div className="mb-2 flex items-center justify-between border-b border-slate-800 pb-1.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-200">
            <Zap className="h-3.5 w-3.5 text-amber-400" />
            <span>EQUIPMENT POWER BUS</span>
          </div>
          <span className="font-mono text-[10px] text-slate-400">RPT / @RX</span>
        </div>

        <div className="space-y-2 font-mono text-[11px] tabular-nums">
          {/* Solar Charger */}
          <div>
            <div className="mb-0.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-slate-300">
                <Sun className="h-3 w-3 text-emerald-400" />
                Solar Charger ({Math.round(reported.solarFactor * 100)}%)
              </span>
              <span className="text-emerald-400">
                +{reported.power.solarW.toFixed(1)}W
                <span className="text-slate-600"> / </span>
                <span className="text-amber-300">+{predicted.power.solarW.toFixed(1)}W</span>
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded bg-[#06090F]">
              <div
                className="h-full bg-emerald-400/85 transition-all duration-150"
                style={{ width: `${Math.min(100, (reported.power.solarW / 44) * 100)}%` }}
              />
            </div>
            <div
              className="mt-0.5 flex items-center justify-between font-mono text-[9px] tabular-nums text-slate-500"
              title="Atmospheric dust deposits on the panels; afternoon wind gusts scour it away."
            >
              <span>PANEL DUST</span>
              <span>
                RPT {Math.round(reported.panelDust * 100)}%
                <span className="text-slate-700"> / </span>
                @RX {Math.round(predicted.panelDust * 100)}%
              </span>
            </div>
          </div>

          {/* Drive Engine */}
          <div>
            <div className="mb-0.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-slate-300">
                <Flame className="h-3 w-3 text-amber-400" />
                Engine ({reported.driveState})
              </span>
              <span className="text-sky-300">
                -{reported.power.engineW.toFixed(1)}W
                <span className="text-slate-600"> / </span>
                <span className="text-amber-300">-{predicted.power.engineW.toFixed(1)}W</span>
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded bg-[#06090F]">
              <div
                className="h-full bg-amber-400/85 transition-all duration-150"
                style={{ width: `${Math.min(100, (reported.power.engineW / 45) * 100)}%` }}
              />
            </div>
          </div>

          {/* Radio Transceiver */}
          <div>
            <div className="mb-0.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-slate-300">
                <Radio className="h-3 w-3 text-sky-400" />
                Radio TX/RX
              </span>
              <span className="text-sky-300">
                -{reported.power.radioW.toFixed(1)}W
                <span className="text-slate-600"> / </span>
                <span className="text-amber-300">-{predicted.power.radioW.toFixed(1)}W</span>
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded bg-[#06090F]">
              <div
                className="h-full bg-sky-400/85 transition-all duration-150"
                style={{ width: `${Math.min(100, (reported.power.radioW / 24) * 100)}%` }}
              />
            </div>
          </div>

          {/* Avionics + Start/Brake Inertia Waste Summary */}
          <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5 text-[10px]">
            <span className="flex items-center gap-1 text-slate-400">
              <Cpu className="h-3 w-3 text-slate-500" />
              Avionics -{reported.power.avionicsW.toFixed(1)}W
            </span>
            <span
              className="text-rose-300/90"
              title="Energy dissipated during starting acceleration & braking stops due to rover mass and inertia"
            >
              Start/Brake Waste: <strong>{reported.power.brakeStartWasteW.toFixed(1)}W</strong> ({reported.cumulativeWasteWh.toFixed(2)} Wh)
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
