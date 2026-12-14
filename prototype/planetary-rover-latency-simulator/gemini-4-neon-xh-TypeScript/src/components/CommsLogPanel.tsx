// owns: channel selection, drone controls, queue status and comms log
// edit for: channel availability, packet progress and dispatch feedback

import React from 'react';
import { Radio, Send, Trash2, CheckCircle2, AlertTriangle, Waypoints } from 'lucide-react';
import { getSolTimeInfo } from '../sim/solar';
import type { MessengerDroneMission } from '../sim/messengerDrone';
import type { CommandPacket, CommsEvent, RadioChannel, RadioMode } from '../sim/types';

const RADIO_MODES: Array<{ mode: RadioMode; active: string; title: string }> = [
  { mode: 'AUTO', active: 'border-amber-400/60 bg-amber-500/20 text-amber-200', title: 'DIRECT → DRONE after 3s in good weather; otherwise SPACE when available → HOLD' },
  { mode: 'DIRECT', active: 'border-sky-400/60 bg-sky-500/20 text-sky-200', title: 'Force the direct surface-radio channel.' },
  { mode: 'DRONE', active: 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200', title: 'Force messenger drone; requires direct outage, weather ≤ ×4 and an idle drone.' },
  { mode: 'SPACE', active: 'border-violet-400/60 bg-violet-500/20 text-violet-200', title: 'Force the planet-to-planet link; packets hold during space-weather blackouts.' },
];

interface CommsLogPanelProps {
  simTime: number;
  rttSec: number;
  owltSec: number;
  weatherFactor: number;
  obstacleFactor: number;
  linkDistPx: number;
  uplinkQueue: CommandPacket[];
  downlinkCount: number;
  directMissCount: number;
  droneMission: MessengerDroneMission | null;
  droneBufferCount: number;
  droneBufferOverflowCount: number;
  directLinkUp: boolean;
  directOutageRealSec: number;
  channelMode: RadioMode;
  lastActiveChannel: RadioChannel;
  spaceLinkUp: boolean;
  spaceWeatherFactor: number;
  spaceRttSec: number;
  onChangeChannelMode: (mode: RadioMode) => void;
  onLaunchDrone: () => void;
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
  directMissCount,
  droneMission,
  droneBufferCount,
  droneBufferOverflowCount,
  directLinkUp,
  directOutageRealSec,
  channelMode,
  lastActiveChannel,
  spaceLinkUp,
  spaceWeatherFactor,
  spaceRttSec,
  onChangeChannelMode,
  onLaunchDrone,
  staleCount,
  events,
}) => {
  const rttNorm = Math.max(0, Math.min(100, (rttSec / 200) * 100));
  const droneStatus = droneMission
    ? `${droneMission.launchMode} · ${droneMission.phase}`
    : directLinkUp
      ? 'STANDBY · DIRECT UP'
      : weatherFactor > 4
        ? 'AUTO PAUSED · WEATHER'
        : channelMode === 'AUTO'
          ? `AUTO IN ${Math.max(0, 3 - directOutageRealSec).toFixed(1)}s`
          : channelMode === 'DRONE'
            ? 'MANUAL READY'
            : `AUTO OFF · ${channelMode}`;
  const droneEtaSec = droneMission
    ? droneMission.phase === 'OUTBOUND'
      ? Math.max(0, droneMission.pickupAt - simTime)
      : Math.max(0, droneMission.returnAt - simTime)
    : 0;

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
            <div className="text-[9px] text-slate-500">DIRECT MISSES</div>
            <div className={`font-semibold ${directMissCount > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
              {directMissCount}
            </div>
          </div>
        </div>

        <div className="mt-1.5 grid grid-cols-2 gap-1.5 font-mono text-[10px] tabular-nums">
          <div className="rounded bg-[#070B12] px-2 py-1 ring-1 ring-slate-800/80">
            <div className="text-[9px] text-slate-500">HELD REPORTS</div>
            <div className="font-semibold text-emerald-300">{droneBufferCount} buffered</div>
          </div>
          <div className="rounded bg-[#070B12] px-2 py-1 ring-1 ring-slate-800/80">
            <div className="text-[9px] text-slate-500">BUFFER DROPS</div>
            <div className={`font-semibold ${droneBufferOverflowCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
              {droneBufferOverflowCount}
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

      <div className="rounded-lg border border-violet-900/60 bg-[#0B101A] p-2.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="text-xs font-semibold tracking-wide text-slate-200">CHANNEL SELECTION</div>
          <span className="font-mono text-[10px] text-slate-400">MODE {channelMode} · LAST {lastActiveChannel}</span>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {RADIO_MODES.map(({ mode, active, title }) => (
            <button
              key={mode}
              type="button"
              aria-pressed={channelMode === mode}
              title={title}
              onClick={() => onChangeChannelMode(mode)}
              className={`rounded border px-1 py-1.5 font-mono text-[9px] font-semibold transition-colors ${
                channelMode === mode
                  ? active
                  : 'border-slate-800 bg-[#070B12] text-slate-400 hover:border-slate-600 hover:text-slate-200'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
        <div className="mt-2 flex items-center justify-between rounded bg-[#070B12] px-2 py-1 font-mono text-[10px] tabular-nums">
          <span className="text-slate-500">SPACE RADIO RTT</span>
          <span className={spaceLinkUp ? 'text-violet-300' : 'text-rose-400'}>
            {spaceLinkUp ? `${spaceRttSec.toFixed(1)}s · WX ×${spaceWeatherFactor.toFixed(1)}` : `NO SIGNAL · WX ×${spaceWeatherFactor.toFixed(1)}`}
          </span>
        </div>
        <div className="mt-1 text-[9px] leading-relaxed text-slate-500">
          AUTO uses direct, then drone after 3s in good weather, then space; forced unavailable modes stay on HOLD.
        </div>
      </div>

      <div className="rounded-lg border border-emerald-900/70 bg-[#0B101A] p-2.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-200">
            <Radio className="h-3.5 w-3.5 text-emerald-400" />
            <span>MESSENGER DRONE</span>
          </div>
          <span className="font-mono text-[10px] text-emerald-300">{droneStatus}</span>
        </div>
        {droneMission ? (
          <div className="mb-2 rounded bg-[#070B12] px-2 py-1.5 font-mono text-[10px] tabular-nums">
            <div>{droneMission.phase === 'OUTBOUND' ? 'ROVER ETA' : 'HQ ETA'} {droneEtaSec.toFixed(1)}s</div>
            <div className="text-slate-400">
              PAYLOAD {droneMission.commandCount} CMD · {droneMission.telemetry.length} REPORT
            </div>
          </div>
        ) : (
          <div className="mb-2 rounded bg-[#070B12] px-2 py-1.5 font-mono text-[10px] text-slate-400">
            {directLinkUp
              ? 'Direct radio is available; a messenger is not required.'
              : weatherFactor > 4
                ? 'Drone flight is inhibited until weather reaches ×4.0 or better.'
                : channelMode === 'AUTO'
                  ? 'AUTO dispatches after three seconds without direct radio.'
                  : channelMode === 'DRONE'
                    ? 'DRONE mode dispatches immediately when a message is ready.'
                    : `${channelMode} is forced; automatic drone fallback is disabled.`}
          </div>
        )}
        <button
          onClick={onLaunchDrone}
          title="Manual dispatch requires direct radio to be down and weather at or below ×4.0."
          className="flex w-full items-center justify-center gap-1.5 rounded border border-emerald-700/80 bg-emerald-950/60 px-2 py-1.5 font-mono text-[10px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-900/60"
        >
          <Send className="h-3 w-3" />
          <span>MANUAL DISPATCH</span>
        </button>
      </div>

      {/* In-Flight Commands Progress Queue */}
      <div className="rounded-lg border border-slate-800/90 bg-[#0B101A] p-2.5">
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-200">
            <Send className="h-3.5 w-3.5 text-amber-400" />
            <span>IN-FLIGHT UPLINK QUEUE</span>
          </div>
          <span className="font-mono text-[10px] text-slate-500">NEWEST WINS ON RX</span>
        </div>

        {uplinkQueue.length === 0 ? (
          <div className="rounded bg-[#070B12] px-2.5 py-2 font-mono text-[10px] text-slate-500">
            No uplink packets in transit. Click map or drag waypoints to auto-transmit.
          </div>
        ) : (
          <div className="max-h-[120px] space-y-1.5 overflow-y-auto pr-0.5">
            {uplinkQueue.map((cmd) => {
              const startedAt = cmd.transmittedAt;
              const held = cmd.channel === 'HOLD' || startedAt === null || !Number.isFinite(cmd.arriveAt);
              const progress = held || cmd.oneWayDelay <= 0
                ? 0
                : Math.max(0, Math.min(100, ((simTime - startedAt) / cmd.oneWayDelay) * 100));
              const eta = Math.max(0, cmd.arriveAt - simTime);
              return (
                <div
                  key={cmd.id}
                  className="rounded border border-amber-500/25 bg-[#070B12] px-2 py-1.5 font-mono text-[10px]"
                >
                  <div className="mb-1 flex items-center justify-between">
                    <span className="truncate font-semibold text-amber-300">
                      CMD #{cmd.id} · {cmd.channel} · {cmd.label}
                    </span>
                    <span className="ml-2 shrink-0 tabular-nums text-slate-300">
                      {held ? `HOLD · ${cmd.requestedMode}` : `ETA ${eta.toFixed(1)}s`}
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
