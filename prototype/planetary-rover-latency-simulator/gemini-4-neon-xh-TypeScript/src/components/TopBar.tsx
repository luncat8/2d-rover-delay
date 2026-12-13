import React from 'react';
import {
  Pause,
  Play,
  Radio,
  RotateCcw,
  Shuffle,
  OctagonX,
  Sun,
  Moon,
  TrendingUp,
  TrendingDown,
} from 'lucide-react';
import { SolTimeInfo } from '../sim/solar';

interface TopBarProps {
  solInfo: SolTimeInfo;
  rttSec: number;
  owltSec: number;
  rttTrend: number;
  inFlightCount: number;
  radioLinkOk: boolean;
  simSpeed: number;
  paused: boolean;
  onTogglePause: () => void;
  onChangeSimSpeed: (speed: number) => void;
  onStopRover: () => void;
  onResetSite: () => void;
  onNewPlanet: () => void;
}

const SPEED_PRESETS = [1, 5, 10, 25, 50, 100];

export const TopBar: React.FC<TopBarProps> = ({
  solInfo,
  rttSec,
  owltSec,
  rttTrend,
  inFlightCount,
  radioLinkOk,
  simSpeed,
  paused,
  onTogglePause,
  onChangeSimSpeed,
  onStopRover,
  onResetSite,
  onNewPlanet,
}) => {
  return (
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-[#0B101A] px-3 py-2 lg:px-4">
      {/* Left: Mission ID + Planetary Sol Clock */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="relative flex h-7 w-7 items-center justify-center rounded border border-sky-500/40 bg-sky-500/10">
            <svg width="13" height="13" viewBox="0 0 14 14" className="text-sky-400">
              <polygon points="7,1 12.5,12.5 7,10 1.5,12.5" fill="currentColor" />
            </svg>
            <span
              className={`absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full ${
                radioLinkOk ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]' : 'bg-rose-500 animate-pulse'
              }`}
            />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold tracking-[0.14em] text-slate-100">
                ARES-IV
              </span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-medium text-sky-300">
                TELEOP
              </span>
            </div>
            <div className="text-[10px] tracking-wide text-slate-400">
              Direct Surface Radio
            </div>
          </div>
        </div>

        <div className="hidden h-7 w-px bg-slate-800 sm:block" />

        {/* Sol Clock */}
        <div className="flex items-center gap-2 rounded border border-slate-800 bg-[#070B12] px-2.5 py-1">
          {solInfo.isDaylight ? (
            <Sun className="h-3.5 w-3.5 text-amber-400" />
          ) : (
            <Moon className="h-3.5 w-3.5 text-indigo-400" />
          )}
          <div className="font-mono text-xs tabular-nums">
            <span className="font-semibold text-slate-200">
              SOL {String(solInfo.sol).padStart(2, '0')}
            </span>
            <span className="mx-1.5 text-slate-600">•</span>
            <span className="text-amber-300">{solInfo.formattedClock}</span>
          </div>
          <span className="hidden font-mono text-[10px] text-slate-400 xl:inline">
            SUN {Math.round(solInfo.ambientInsolation * 100)}%
          </span>
        </div>

        {/* Signal Delay Pill (direct-link RTT = distance x weather x obstacle) */}
        <div className="flex items-center gap-2 rounded border border-sky-500/30 bg-sky-950/25 px-2.5 py-1">
          <Radio
            className={`h-3.5 w-3.5 ${
              inFlightCount > 0 ? 'text-amber-400 animate-pulse' : 'text-sky-400'
            }`}
          />
          <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
            <div className="flex items-center gap-1">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">RTT</span>
              <span className="font-semibold text-sky-300">{rttSec.toFixed(1)}s</span>
              {rttTrend >= 0 ? (
                <TrendingUp className="h-3 w-3 text-amber-400/80" />
              ) : (
                <TrendingDown className="h-3 w-3 text-emerald-400/80" />
              )}
            </div>
            <span className="text-slate-700">|</span>
            <div className="flex items-center gap-1">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">1-WAY</span>
              <span className="font-semibold text-amber-300">{owltSec.toFixed(1)}s</span>
            </div>
          </div>
          {inFlightCount > 0 && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
              {inFlightCount} TX
            </span>
          )}
        </div>
      </div>

      {/* Right: Simulation Speed (1..100x) + Action Controls */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Play/Pause + Speed Presets + Continuous Slider */}
        <div className="flex items-center gap-1.5 rounded border border-slate-800 bg-[#070B12] px-2 py-1">
          <button
            onClick={onTogglePause}
            title={paused ? 'Resume simulation (Space)' : 'Pause simulation (Space)'}
            className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
              paused
                ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                : 'bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
            }`}
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>

          <div className="flex items-center gap-0.5">
            {SPEED_PRESETS.map((preset) => (
              <button
                key={preset}
                onClick={() => onChangeSimSpeed(preset)}
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                  Math.round(simSpeed) === preset
                    ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                {preset}×
              </button>
            ))}
          </div>

          <input
            type="range"
            min={1}
            max={100}
            step={1}
            value={Math.round(simSpeed)}
            onChange={(e) => onChangeSimSpeed(Number(e.target.value))}
            aria-label="Simulation speed multiplier"
            className="console-slider ml-1 hidden w-20 sm:block"
          />
          <span className="min-w-[34px] text-right font-mono text-[11px] font-semibold text-sky-300">
            {Math.round(simSpeed)}×
          </span>
        </div>

        {/* Emergency Stop / Clear Route */}
        <button
          onClick={onStopRover}
          title="Clear planned route and immediately send STOP command"
          className="flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/25"
        >
          <OctagonX className="h-3.5 w-3.5" />
          <span>STOP</span>
        </button>

        {/* New Landing Site / Reset */}
        <div className="flex items-center gap-1">
          <button
            onClick={onNewPlanet}
            title="Generate new 512×512 Simplex planet terrain"
            className="flex items-center gap-1 rounded border border-slate-700/80 bg-slate-800/60 px-2 py-1.5 text-[11px] font-medium text-slate-300 transition-colors hover:bg-slate-700/80 hover:text-white"
          >
            <Shuffle className="h-3.5 w-3.5" />
            <span className="hidden md:inline">New Site</span>
          </button>
          <button
            onClick={onResetSite}
            title="Reset rover to landing site"
            className="flex h-7 w-7 items-center justify-center rounded border border-slate-700/80 bg-slate-800/60 text-slate-300 transition-colors hover:bg-slate-700/80 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};
