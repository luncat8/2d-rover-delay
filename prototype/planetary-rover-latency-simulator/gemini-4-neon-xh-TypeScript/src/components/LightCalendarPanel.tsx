// owns: light-calendar forecasts and latency charting
// edit for: direct/space RTT series and per-Sol light display

import React, { useMemo, useState } from 'react';
import { Calendar, Sun, CloudFog } from 'lucide-react';
import {
  buildSolCalendar,
  getSolTimeInfo,
  getWeatherFactor,
  sampleSolLightCurve,
  SOL_DURATION_SEC,
} from '../sim/solar';
import {
  getSpaceRadioPlotWindow,
  sampleSpaceRadioSeries,
  SPACE_SYNODIC_PERIOD_SIM_SEC,
} from '../sim/radio';

interface LightCalendarPanelProps {
  simTime: number;
  reportedSimTime: number;
  arrivalSimTime: number;
  /** Current direct-link RTT; forecasts split it into geometry (frozen) × per-Sol weather */
  rttNowSec: number;
  spacePlanetRttSec: number;
  spaceWeatherFactor: number;
  spaceRttSec: number;
  spaceLinkUp: boolean;
  spaceActive: boolean;
}

export const LightCalendarPanel: React.FC<LightCalendarPanelProps> = ({
  simTime,
  reportedSimTime,
  arrivalSimTime,
  rttNowSec,
  spacePlanetRttSec,
  spaceWeatherFactor,
  spaceRttSec,
  spaceLinkUp,
  spaceActive,
}) => {
  const currentSolInfo = getSolTimeInfo(simTime);
  const [selectedSol, setSelectedSol] = useState<number | null>(null);

  const activeSol = selectedSol ?? currentSolInfo.sol;
  const calendarStartSol = Math.max(1, currentSolInfo.sol - 1);
  const baseRttSec = rttNowSec / getWeatherFactor(simTime);

  const calendar = useMemo(
    () => buildSolCalendar(calendarStartSol, 8, baseRttSec),
    [calendarStartSol, baseRttSec]
  );

  const curve = useMemo(
    () => sampleSolLightCurve(activeSol, 72, baseRttSec),
    [activeSol, baseRttSec]
  );
  const [spaceSeriesFocus, setSpaceSeriesFocus] = useState<'PLANET' | 'WEATHERED'>('PLANET');
  const spaceWindow = getSpaceRadioPlotWindow(simTime);
  const spaceWindowStart = spaceWindow.startSec;
  const spaceWindowEnd = spaceWindow.endSec;
  const spaceSeries = useMemo(
    () => sampleSpaceRadioSeries(spaceWindowStart, spaceWindowEnd, 120),
    [spaceWindowStart, spaceWindowEnd]
  );
  const spaceW = 380;
  const spaceH = 148;
  const spacePadL = 30;
  const spacePadR = 36;
  const spacePadT = 12;
  const spacePadB = 22;
  const spacePlotW = spaceW - spacePadL - spacePadR;
  const spacePlotH = spaceH - spacePadT - spacePadB;
  const xOfSpaceTime = (time: number) =>
    spacePadL + ((time - spaceWindowStart) / (spaceWindowEnd - spaceWindowStart)) * spacePlotW;
  const yOfSpaceRtt = (rtt: number) =>
    spacePadT + spacePlotH * (1 - Math.max(0, Math.min(1, rtt / 100)));
  const spacePath = (key: 'planetRttSec' | 'weatheredRttSec') => {
    let path = '';
    let drawing = false;
    for (const point of spaceSeries) {
      const value = point[key];
      if (!Number.isFinite(value)) {
        drawing = false;
        continue;
      }
      path += `${drawing ? 'L' : 'M'}${xOfSpaceTime(point.timeSec).toFixed(1)},${yOfSpaceRtt(value).toFixed(1)} `;
      drawing = true;
    }
    return path.trim();
  };
  const planetRttPath = spacePath('planetRttSec');
  const weatheredRttPath = spacePath('weatheredRttSec');
  const nowSpaceX = xOfSpaceTime(simTime);

  // SVG chart geometry
  const W = 340;
  const H = 108;
  const padL = 26;
  const padR = 26;
  const padT = 10;
  const padB = 18;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xOfHour = (hr: number) => padL + (hr / 24) * plotW;
  const yOfSun = (ins: number) => padT + plotH * (1 - ins);
  const yOfRtt = (rtt: number) =>
    padT + plotH * (1 - Math.max(0, Math.min(1, rtt / 200)));

  const sunLinePath = curve
    .map((pt, i) => `${i === 0 ? 'M' : 'L'}${xOfHour(pt.hour).toFixed(1)},${yOfSun(pt.insolation).toFixed(1)}`)
    .join(' ');
  const sunAreaPath = `${sunLinePath} L${(padL + plotW).toFixed(1)},${(padT + plotH).toFixed(1)} L${padL},${(padT + plotH).toFixed(1)} Z`;
  const rttLinePath = curve
    .map((pt, i) => `${i === 0 ? 'M' : 'L'}${xOfHour(pt.hour).toFixed(1)},${yOfRtt(pt.rtt).toFixed(1)}`)
    .join(' ');

  // Time markers if viewing current Sol
  const solStart = (activeSol - 1) * SOL_DURATION_SEC;
  const solEnd = activeSol * SOL_DURATION_SEC;

  const markerX = (t: number): number | null => {
    if (t < solStart || t > solEnd) return null;
    const hr = ((t - solStart) / SOL_DURATION_SEC) * 24;
    return xOfHour(hr);
  };

  const rptX = markerX(reportedSimTime);
  const nowX = markerX(simTime);
  const arrX = markerX(arrivalSimTime);
  const planetOpacity = spaceSeriesFocus === 'PLANET' ? 1 : spaceActive ? 0.45 : 0.3;
  const weatherOpacity = spaceActive || spaceSeriesFocus === 'WEATHERED' ? 1 : 0.3;
  const planetFocused = spaceSeriesFocus === 'PLANET';
  const weatherFocused = spaceSeriesFocus === 'WEATHERED';
  const weatherHighlighted = spaceActive || weatherFocused;

  return (
    <div className="flex flex-col gap-2.5">
      {/* Planet-planet propagation and space-weather RTT share one selectable chart. */}
      <div className="rounded-lg border border-violet-900/60 bg-[#0B101A] p-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="text-xs font-semibold tracking-wide text-slate-200">SPACE RADIO RTT</div>
          <span className={`font-mono text-[10px] tabular-nums ${spaceLinkUp ? 'text-violet-300' : 'text-rose-400'}`}>
            {spaceLinkUp ? `${spaceRttSec.toFixed(1)}s · WX ×${spaceWeatherFactor.toFixed(1)}` : `NO SIGNAL · WX ×${spaceWeatherFactor.toFixed(1)}`}
          </span>
        </div>
        <div className="mb-1.5 flex gap-1 font-mono text-[9px]">
          <button
            type="button"
            aria-pressed={planetFocused}
            onClick={() => setSpaceSeriesFocus('PLANET')}
            className={`rounded border px-1.5 py-1 ${
              planetFocused
                ? 'border-sky-400/60 bg-sky-500/15 text-sky-200'
                : 'border-slate-800 text-slate-500 hover:text-slate-200'
            }`}
          >
            PLANET-PLANET
          </button>
          <button
            type="button"
            aria-pressed={weatherFocused}
            onClick={() => setSpaceSeriesFocus('WEATHERED')}
            className={`rounded border px-1.5 py-1 ${
              weatherHighlighted
                ? 'border-violet-400/60 bg-violet-500/15 text-violet-200'
                : 'border-slate-800 text-slate-500 hover:text-slate-200'
            }`}
          >
            WITH SPACE WEATHER{spaceActive ? ' · ACTIVE' : ''}
          </button>
        </div>
        <svg viewBox={`0 0 ${spaceW} ${spaceH}`} className="h-[148px] w-full rounded bg-[#070B12] ring-1 ring-slate-800/80">
          {[0, 50, 100].map((rtt) => (
            <g key={rtt}>
              <line
                x1={spacePadL}
                x2={spacePadL + spacePlotW}
                y1={yOfSpaceRtt(rtt)}
                y2={yOfSpaceRtt(rtt)}
                stroke="rgba(148,163,184,0.14)"
              />
              <text x={spacePadL - 4} y={yOfSpaceRtt(rtt) + 3} textAnchor="end" fill="#64748b" fontSize="8">
                {rtt}s
              </text>
            </g>
          ))}
          <path d={planetRttPath} fill="none" stroke="#38bdf8" strokeWidth={planetFocused ? 2 : 1.1} opacity={planetOpacity} />
          <path d={weatheredRttPath} fill="none" stroke="#c084fc" strokeWidth={spaceActive ? 2.5 : weatherFocused ? 2 : 1.1} opacity={weatherOpacity} />
          <line x1={nowSpaceX} x2={nowSpaceX} y1={spacePadT} y2={spacePadT + spacePlotH} stroke="#e2e8f0" strokeDasharray="2 2" opacity="0.8" />
          <text x={spacePadL} y={spaceH - 4} fill="#64748b" fontSize="8">−2P</text>
          <text x={nowSpaceX} y={spaceH - 4} textAnchor="middle" fill="#e2e8f0" fontSize="8">NOW</text>
          <text x={spacePadL + spacePlotW} y={spaceH - 4} textAnchor="end" fill="#64748b" fontSize="8">+1P</text>
        </svg>
        <div className="mt-1 flex items-center justify-between font-mono text-[9px] text-slate-500">
          <span><span className="text-sky-400">━</span> PLANET-PLANET {spacePlanetRttSec.toFixed(1)}s</span>
          <span>P ≈ {Math.round(SPACE_SYNODIC_PERIOD_SIM_SEC)} sim s · gaps = blackout</span>
        </div>
      </div>

      {/* 24h Sol Solar Light & RTT Chart */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0B101A] p-2.5">
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-200">
            <Sun className="h-3.5 w-3.5 text-amber-400" />
            <span>SOL {String(activeSol).padStart(2, '0')} LIGHT CHART</span>
            {activeSol !== currentSolInfo.sol && (
              <button
                onClick={() => setSelectedSol(null)}
                className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[9px] text-sky-300 hover:bg-sky-500/30"
              >
                LIVE SOL
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 font-mono text-[9px]">
            <span className="text-amber-300">■ SOLAR %</span>
            <span className="text-sky-400">--- LINK RTT (0–200s)</span>
          </div>
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-[112px] w-full rounded bg-[#070B12] ring-1 ring-slate-800/80"
        >
          <defs>
            <linearGradient id="solarAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Night bands (00..06, 18..24 approximate backdrop) */}
          <rect x={padL} y={padT} width={plotW * 0.25} height={plotH} fill="rgba(15, 23, 42, 0.55)" />
          <rect
            x={padL + plotW * 0.75}
            y={padT}
            width={plotW * 0.25}
            height={plotH}
            fill="rgba(15, 23, 42, 0.55)"
          />

          {/* Horizontal gridlines */}
          {[0, 0.5, 1].map((f) => (
            <line
              key={f}
              x1={padL}
              x2={padL + plotW}
              y1={padT + plotH * f}
              y2={padT + plotH * f}
              stroke="rgba(148,163,184,0.12)"
              strokeWidth="1"
            />
          ))}

          {/* Solar insolation area + curve */}
          <path d={sunAreaPath} fill="url(#solarAreaGrad)" />
          <path d={sunLinePath} fill="none" stroke="#fbbf24" strokeWidth="1.6" />

          {/* Direct-link RTT forecast: per-Sol weather at the current geometry */}
          <path
            d={rttLinePath}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="1.2"
            strokeDasharray="3 3"
            opacity="0.85"
          />

          {/* Live temporal cursors: Reported (-OWLT), Present (Now), Signal Arrival (+OWLT) */}
          {rptX !== null && (
            <line
              x1={rptX}
              x2={rptX}
              y1={padT}
              y2={padT + plotH}
              stroke="#38bdf8"
              strokeWidth="1.2"
              strokeDasharray="2 2"
            />
          )}
          {nowX !== null && (
            <line
              x1={nowX}
              x2={nowX}
              y1={padT}
              y2={padT + plotH}
              stroke="#e2e8f0"
              strokeWidth="1.4"
            />
          )}
          {arrX !== null && (
            <line
              x1={arrX}
              x2={arrX}
              y1={padT}
              y2={padT + plotH}
              stroke="#f59e0b"
              strokeWidth="1.2"
              strokeDasharray="2 2"
            />
          )}

          {/* Axis Labels */}
          <g fontFamily="JetBrains Mono, monospace" fontSize="8" fill="#64748b">
            <text x={padL - 3} y={padT + 5} textAnchor="end" fill="#fbbf24">
              100
            </text>
            <text x={padL - 3} y={padT + plotH * 0.5 + 3} textAnchor="end">
              50
            </text>
            <text x={padL - 3} y={padT + plotH} textAnchor="end">
              0%
            </text>

            <text x={padL + plotW + 3} y={padT + 5} textAnchor="start" fill="#38bdf8">
              200s
            </text>
            <text x={padL + plotW + 3} y={padT + plotH * 0.5 + 3} textAnchor="start" fill="#38bdf8">
              100s
            </text>
            <text x={padL + plotW + 3} y={padT + plotH} textAnchor="start" fill="#38bdf8">
              0s
            </text>

            {[0, 6, 12, 18, 24].map((hr) => (
              <text key={hr} x={xOfHour(hr)} y={H - 4} textAnchor="middle">
                {String(hr).padStart(2, '0')}h
              </text>
            ))}
          </g>
        </svg>

        <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
          <span>
            <span className="text-sky-400">│</span> RPT{' '}
            <span className="text-slate-200">│</span> NOW{' '}
            <span className="text-amber-400">│</span> @RX
          </span>
          <span>
            DUST τ {(currentSolInfo.dustOpacity * 100).toFixed(0)}% • SOL LEN 15m
          </span>
        </div>
      </div>

      {/* Multi-Sol Planetary Light & Orbital Calendar */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0B101A] p-2.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-200">
            <Calendar className="h-3.5 w-3.5 text-sky-400" />
            <span>SOL LIGHT & RTT CALENDAR</span>
          </div>
          <span className="font-mono text-[10px] text-slate-500">Click Sol to inspect</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {calendar.map((entry) => {
            const isCurrent = entry.sol === currentSolInfo.sol;
            const isSelected = entry.sol === activeSol;
            return (
              <button
                key={entry.sol}
                onClick={() =>
                  setSelectedSol(entry.sol === currentSolInfo.sol ? null : entry.sol)
                }
                className={`flex flex-col gap-1 rounded border p-2 text-left transition-colors ${
                  isSelected
                    ? 'border-amber-400/60 bg-amber-500/10'
                    : isCurrent
                      ? 'border-sky-500/50 bg-sky-950/25'
                      : 'border-slate-800 bg-[#070B12] hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between font-mono text-[10px]">
                  <span className="font-bold text-slate-200">
                    SOL {String(entry.sol).padStart(2, '0')}
                    {isCurrent && (
                      <span className="ml-1 rounded bg-sky-500/25 px-1 text-[8px] text-sky-300">
                        NOW
                      </span>
                    )}
                  </span>
                  <span
                    className={`flex items-center gap-0.5 text-[9px] ${
                      entry.condition === 'CLEAR'
                        ? 'text-emerald-400'
                        : entry.condition === 'LIGHT_HAZE'
                          ? 'text-amber-300'
                          : 'text-rose-300'
                    }`}
                  >
                    {entry.condition === 'CLEAR' ? (
                      <Sun className="h-2.5 w-2.5" />
                    ) : (
                      <CloudFog className="h-2.5 w-2.5" />
                    )}
                    {entry.peakSolarPct}%
                  </span>
                </div>

                {/* Daylight proportion micro-bar */}
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                  <div
                    className="h-full bg-gradient-to-r from-amber-500/80 to-yellow-300/90"
                    style={{ width: `${Math.round(entry.daylightFraction * 100)}%` }}
                  />
                </div>

                <div className="flex items-center justify-between font-mono text-[9px] text-slate-400 tabular-nums">
                  <span>DAY {(entry.daylightFraction * 24).toFixed(1)}h</span>
                  <span className="text-sky-300">
                    RTT {Math.round(entry.linkRttSec)}s
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
