import React from 'react';
import { Radio, Send, Trash2, CheckCircle2, AlertTriangle, Waypoints } from 'lucide-react';
import { getSolTimeInfo } from '../sim/solar';
import { CommandPacket, CommsEvent } from '../sim/types';

interface CommsLogPanelProps {
  simTime: number;
  rttSec: number;
  owltSec: number;
  weatherFactor: number;
  obstacleFactor: number;
  linkDistPx: number;
  uplinkQueue: CommandPacket[];
  downlinkCount: number;
  droppedCount: number;
  staleCount: number;
  events: CommsEvent[];
}

export const CommsLogPanel: React.FC<CommsLogPanelProps> = ({
  simTime,
  rttSec,
  owltSec,
  weatherFactor,
  obstacleFactor,
  linkDistPx,
  uplinkQueue,
  downlinkCount,
  droppedCount,
  staleCount,
  events,
}) => {
  const rttNorm = Math.max(0, Math.min(100, (rttSec / 200) * 100));

  return (
    <div className="flex flex-col gap-2.5">
      {/* Live Direct Radio Signal Link Card */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0B101A] p-2.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-200">
            <Radio className="h-3.5 w-3.5 text-sky-400" />
            <span>DIRECT RADIO DELAY</span>
          </div>
          <span className="font-mono text-[10px] text-sky-300 tabular-nums">
            RTT {rttSec.toFixed(1)}s
          </span>
        </div>

        {/* 0s .. 200s scale gauge */}
        <div className="mb-1 flex justify-between font-mono text-[9px] text-slate-500">
          <span>0s MIN</span>
          <span>OWLT {owltSec.toFixed(1)}s EACH WAY</span>
          <span>200s MAX</span>
        </div>
        <div className="relative h-2 w-full overflow-hidden rounded bg-[#06090F] ring-1 ring-slate-800">
          <div
            className="h-full bg-gradient-to-r from-emerald-500 via-sky-400 to-amber-400 transition-all duration-200"
            style={{ width: `${rttNorm}%` }}
          />
        </div>

        <div className="mt-2 grid grid-cols-3 gap-1.5 font-mono text-[10px] tabular-nums">
          <div className="rounded bg-[#070B12] px-2 py-1 ring-1 ring-slate-800/80">
            <div className="text-[9px] text-slate-500">WEATHER</div>
            <div className={`font-semibold ${weatherFactor > 10 ? 'text-rose-400' : 'text-sky-300'}`}>
              ×{weatherFactor.toFixed(1)}
            </div>
          </div>
          <div className="rounded bg-[#070B12] px-2 py-1 ring-1 ring-slate-800/80">
            <div className="text-[9px] text-slate-500">OBSTACLE</div>
            <div className={`font-semibold ${obstacleFactor > 4 ? 'text-rose-400' : 'text-sky-300'}`}>
              ×{obstacleFactor.toFixed(1)}
            </div>
          </div>
          <div className="rounded bg-[#070B12] px-2 py-1 ring-1 ring-slate-800/80">
            <div className="text-[9px] text-slate-500">TOWER DIST</div>
            <div className="font-semibold text-slate-200">{Math.round(linkDistPx)} px</div>
          </div>
        </div>

        <div className="mt-1.5 grid grid-cols-3 gap-1.5 font-mono text-[10px] tabular-nums">
          <div className="rounded bg-[#070B12] px-2 py-1 ring-1 ring-slate-800/80">
            <div className="text-[9px] text-slate-500">UPLINK TX</div>
            <div className="font-semibold text-amber-300">{uplinkQueue.length} in flight</div>
          </div>
          <div className="rounded bg-[#070B12] px-2 py-1 ring-1 ring-slate-800/80">
            <div className="text-[9px] text-slate-500">DOWNLINK RX</div>
            <div className="font-semibold text-sky-300">{downlinkCount} pkts</div>
          </div>
          <div className="rounded bg-[#070B12] px-2 py-1 ring-1 ring-slate-800/80">
            <div className="text-[9px] text-slate-500">LOS DROPS</div>
            <div className={`font-semibold ${droppedCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
              {droppedCount}
            </div>
          </div>
        </div>

        <div className="mt-1.5 rounded bg-[#070B12] px-2 py-1 ring-1 ring-slate-800/80">
          <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
            <span className="text-[9px] text-slate-500">OUT-OF-ORDER SKIPPED (timestamp guard)</span>
            <span className={`font-semibold ${staleCount > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
              {staleCount}
            </span>
          </div>
        </div>
      </div>

      {/* In-Flight Commands Progress Queue */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0B101A] p-2.5">
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-200">
            <Send className="h-3.5 w-3.5 text-amber-400" />
            <span>IN-FLIGHT UPLINK QUEUE</span>
          </div>
          <span className="font-mono text-[10px] text-slate-500">AUTO-OVERRIDE ON RX</span>
        </div>

        {uplinkQueue.length === 0 ? (
          <div className="rounded bg-[#070B12] px-2.5 py-2 font-mono text-[10px] text-slate-500">
            No uplink packets in transit. Click map or drag waypoints to auto-transmit.
          </div>
        ) : (
          <div className="max-h-[120px] space-y-1.5 overflow-y-auto pr-0.5">
            {uplinkQueue.map((cmd) => {
              const total = cmd.arriveAt - cmd.sentAt;
              const held = !Number.isFinite(total);
              const progress = held
                ? 0
                : Math.max(0, Math.min(100, ((simTime - cmd.sentAt) / total) * 100));
              const eta = cmd.arriveAt - simTime;
              return (
                <div
                  key={cmd.id}
                  className="rounded border border-amber-500/25 bg-[#070B12] px-2 py-1.5 font-mono text-[10px]"
                >
                  <div className="mb-1 flex items-center justify-between">
                    <span className="truncate font-semibold text-amber-300">
                      CMD #{cmd.id} · {cmd.label}
                    </span>
                    <span className="ml-2 shrink-0 tabular-nums text-slate-300">
                      {held ? 'HOLD · LINK DOWN' : `ETA ${eta.toFixed(1)}s`}
                    </span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded bg-slate-900">
                    <div
                      className="h-full bg-amber-400 transition-all duration-100"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Mission Comms Event Log */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0B101A] p-2.5">
        <div className="mb-1.5 text-xs font-semibold tracking-wide text-slate-200">
          COMMAND & TELEMETRY LOG
        </div>
        <div className="max-h-[175px] space-y-1 overflow-y-auto pr-1 font-mono text-[10px]">
          {events.map((ev) => {
            const sol = getSolTimeInfo(ev.simTime);
            const icon =
              ev.kind === 'TX_SENT' ? (
                <Send className="mt-0.5 h-2.5 w-2.5 shrink-0 text-amber-400" />
              ) : ev.kind === 'RX_DISCARD' ? (
                <Trash2 className="mt-0.5 h-2.5 w-2.5 shrink-0 text-sky-400" />
              ) : ev.kind === 'STOP' ? (
                <AlertTriangle className="mt-0.5 h-2.5 w-2.5 shrink-0 text-rose-400" />
              ) : ev.kind === 'CMD' ? (
                <Waypoints className="mt-0.5 h-2.5 w-2.5 shrink-0 text-teal-400" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-2.5 w-2.5 shrink-0 text-emerald-400" />
              );

            return (
              <div
                key={ev.id}
                className="flex items-start gap-1.5 rounded bg-[#070B12] px-2 py-1 text-slate-300"
              >
                {icon}
                <span className="shrink-0 text-slate-500">
                  S{sol.sol} {sol.formattedClock}
                </span>
                <span className="leading-snug">{ev.message}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
