// owns: application snapshots, simulation controls and panel composition
// edit for: top-level wiring and live UI refresh

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Calendar, Radio } from 'lucide-react';
import { CommsLogPanel } from './components/CommsLogPanel';
import { LightCalendarPanel } from './components/LightCalendarPanel';
import { MapViewport } from './components/MapViewport';
import { TelemetryPanel } from './components/TelemetryPanel';
import { TerrainRfProfile } from './components/TerrainRfProfile';
import { TopBar } from './components/TopBar';
import { MissionSimulation } from './sim/engine';
import type { MessengerDroneMission } from './sim/messengerDrone';
import { getSolTimeInfo, SolTimeInfo } from './sim/solar';
import {
  CommandPacket,
  CommsEvent,
  MapLayer,
  MapOverlays,
  RadioChannel,
  RadioMode,
  RoverState,
  RoverViewToggles,
  TerrainProbe,
} from './sim/types';

interface UiSnapshot {
  simTime: number;
  solInfo: SolTimeInfo;
  rttSec: number;
  owltSec: number;
  rttTrend: number;
  weatherFactor: number;
  obstacleFactor: number;
  linkDistPx: number;
  telemetryAgeSec: number;
  reported: RoverState;
  predicted: RoverState;
  arrivalTime: number;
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
  spacePlanetRttSec: number;
  spaceWeatherFactor: number;
  spaceRttSec: number;
  spaceLinkUp: boolean;
  staleCount: number;
  events: CommsEvent[];
  measuredCells: number;
  measuredDeltaMean: number;
}

function captureSnapshot(sim: MissionSimulation): UiSnapshot {
  const meanDelta =
    sim.map.measuredCells > 0
      ? sim.map.measuredDeltaSum / sim.map.measuredCells
      : 0;
  const space = sim.currentSpaceRadioConditions;
  return {
    simTime: sim.simTime,
    solInfo: getSolTimeInfo(sim.simTime),
    rttSec: sim.currentRtt,
    owltSec: sim.currentOwlt,
    rttTrend: sim.currentRttTrend,
    weatherFactor: sim.currentWeatherFactor,
    obstacleFactor: sim.currentObstacleFactor,
    linkDistPx: sim.currentLinkDistPx,
    telemetryAgeSec: sim.telemetryAgeSec,
    reported: sim.lastReported,
    predicted: sim.prediction.stateAtArrival,
    arrivalTime: sim.prediction.arrivalTime,
    uplinkQueue: [...sim.uplinkQueue],
    downlinkCount: sim.downlinkQueue.length,
    directMissCount: sim.directMissedTelemetryCount,
    droneMission: sim.messengerDrone.mission,
    droneBufferCount: sim.messengerDrone.telemetryBuffer.length,
    droneBufferOverflowCount: sim.messengerDrone.bufferOverflowCount,
    directLinkUp: sim.trueRover.radioLinkOk,
    directOutageRealSec: sim.messengerDrone.directOutageRealSec,
    channelMode: sim.channelMode,
    lastActiveChannel: sim.lastActiveChannel,
    spacePlanetRttSec: space.planetRttSec,
    spaceWeatherFactor: space.weatherFactor,
    spaceRttSec: space.totalRttSec,
    spaceLinkUp: space.available,
    staleCount: sim.staleTelemetryCount,
    events: [...sim.commsLog],
    measuredCells: sim.map.measuredCells,
    measuredDeltaMean: meanDelta,
  };
}

export function App() {
  const simRef = useRef<MissionSimulation | null>(null);
  if (simRef.current === null) {
    simRef.current = new MissionSimulation(4207);
  }
  const typedSimRef = simRef as React.MutableRefObject<MissionSimulation>;

  const [terrainSeed, setTerrainSeed] = useState(4207);
  const [simSpeed, setSimSpeed] = useState(10);
  const [paused, setPaused] = useState(false);
  const [layer, setLayer] = useState<MapLayer>('terrain');
  const [clickMode, setClickMode] = useState<'append' | 'direct' | 'graph' | 'bridge'>('append');
  const [targetMaxSpeed, setTargetMaxSpeed] = useState(1.0);
  const [rightSubTab, setRightSubTab] = useState<'light' | 'comms'>('light');
  const [hoverProbe, setHoverProbe] = useState<TerrainProbe | null>(null);

  const [overlays, setOverlays] = useState<MapOverlays>({
    contours: true,
    obstaclesTint: false,
    rfRings: false,
    losRay: true,
    grid: false,
  });
  const [roverView, setRoverView] = useState<RoverViewToggles>({
    reported: true,
    predicted: true,
    truth: false,
  });

  const [snap, setSnap] = useState<UiSnapshot>(() => captureSnapshot(typedSimRef.current));

  // Main real-time simulation loop (60fps physics + throttled 18Hz React telemetry refresh)
  useEffect(() => {
    let rafId = 0;
    let lastFrameMs = performance.now();
    let lastUiSyncMs = 0;

    const frame = (nowMs: number) => {
      const dtReal = (nowMs - lastFrameMs) / 1000;
      lastFrameMs = nowMs;

      const sim = typedSimRef.current;
      sim.tick(dtReal);

      if (nowMs - lastUiSyncMs >= 55) {
        lastUiSyncMs = nowMs;
        setSnap(captureSnapshot(sim));
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [typedSimRef]);

  const handleTogglePause = useCallback(() => {
    const sim = typedSimRef.current;
    sim.paused = !sim.paused;
    setPaused(sim.paused);
    setSnap(captureSnapshot(sim));
  }, [typedSimRef]);

  const handleChangeSimSpeed = useCallback(
    (speed: number) => {
      const clamped = Math.max(1, Math.min(100, speed));
      typedSimRef.current.simSpeed = clamped;
      setSimSpeed(clamped);
    },
    [typedSimRef]
  );

  const handleStopRover = useCallback(() => {
    const sim = typedSimRef.current;
    sim.clearRouteAndStop();
    setSnap(captureSnapshot(sim));
  }, [typedSimRef]);

  const handleResetSite = useCallback(() => {
    const sim = typedSimRef.current;
    sim.reset(sim.map.seed);
    setTargetMaxSpeed(sim.targetMaxSpeed);
    setSnap(captureSnapshot(sim));
  }, [typedSimRef]);

  const handleNewPlanet = useCallback(() => {
    const newSeed = Math.floor(1000 + Math.random() * 89999);
    const sim = typedSimRef.current;
    sim.reset(newSeed);
    setTerrainSeed(newSeed);
    setTargetMaxSpeed(sim.targetMaxSpeed);
    setSnap(captureSnapshot(sim));
  }, [typedSimRef]);

  const handleToggleOverlay = useCallback((key: keyof MapOverlays) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleToggleView = useCallback((key: keyof RoverViewToggles) => {
    setRoverView((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleReturnToBase = useCallback(() => {
    const sim = typedSimRef.current;
    sim.commandRoverHome(clickMode);
    setSnap(captureSnapshot(sim));
  }, [typedSimRef, clickMode]);

  const handleLaunchDrone = useCallback(() => {
    const sim = typedSimRef.current;
    sim.launchMessengerDrone();
    setSnap(captureSnapshot(sim));
  }, [typedSimRef]);

  const handleChangeChannelMode = useCallback(
    (mode: RadioMode) => {
      const sim = typedSimRef.current;
      sim.setChannelMode(mode);
      setSnap(captureSnapshot(sim));
    },
    [typedSimRef]
  );

  const handleChangeTargetMaxSpeed = useCallback(
    (speed: number) => {
      setTargetMaxSpeed(speed);
      const sim = typedSimRef.current;
      sim.setTargetMaxSpeed(speed);
      setSnap(captureSnapshot(sim));
    },
    [typedSimRef]
  );

  // Keyboard shortcuts: Space = Pause/Resume, Esc = STOP, 1-4 = Map Layers
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePause();
      } else if (e.code === 'Escape') {
        handleStopRover();
      } else if (e.key === '1') {
        setLayer('terrain');
      } else if (e.key === '2') {
        setLayer('obstacles');
      } else if (e.key === '3') {
        setLayer('rf_predicted');
      } else if (e.key === '4') {
        setLayer('rf_measured');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePause, handleStopRover]);

  return (
    <div className="flex min-h-screen flex-col bg-[#070A10] text-slate-100 lg:h-screen lg:overflow-hidden">
      {/* Top Mission Telemetry & Sim Speed Bar */}
      <TopBar
        solInfo={snap.solInfo}
        rttSec={snap.rttSec}
        owltSec={snap.owltSec}
        rttTrend={snap.rttTrend}
        inFlightCount={snap.uplinkQueue.length}
        radioLinkOk={snap.directLinkUp}
        simSpeed={simSpeed}
        paused={paused}
        onTogglePause={handleTogglePause}
        onChangeSimSpeed={handleChangeSimSpeed}
        onStopRover={handleStopRover}
        onResetSite={handleResetSite}
        onNewPlanet={handleNewPlanet}
      />

      {/* Main Mission Workspace */}
      <main className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 p-2.5 lg:grid-cols-[1fr_396px] xl:grid-cols-[1fr_424px]">
        {/* Left/Center Primary Stage: Aspect-Locked 512x512 Map + Live Heightmap vs RF Profile */}
        <section className="flex min-h-0 flex-col gap-2.5">
          <MapViewport
            simRef={typedSimRef}
            layer={layer}
            onChangeLayer={setLayer}
            overlays={overlays}
            onToggleOverlay={handleToggleOverlay}
            view={roverView}
            onToggleView={handleToggleView}
            onReturnToBase={handleReturnToBase}
            clickMode={clickMode}
            onChangeClickMode={setClickMode}
            targetMaxSpeed={targetMaxSpeed}
            onChangeTargetMaxSpeed={handleChangeTargetMaxSpeed}
            onHoverProbe={setHoverProbe}
            terrainSeed={terrainSeed}
          />

          <TerrainRfProfile
            map={typedSimRef.current.map}
            reported={snap.reported}
            predicted={snap.predicted}
            hoverProbe={hoverProbe}
            measuredCells={snap.measuredCells}
            measuredDeltaMean={snap.measuredDeltaMean}
          />
        </section>

        {/* Right Telemetry, Power Bus & Mission Calendar/Comms Deck */}
        <aside className="flex min-h-0 flex-col gap-2.5 lg:overflow-y-auto lg:pr-0.5">
          <TelemetryPanel
            map={typedSimRef.current.map}
            reported={snap.reported}
            predicted={snap.predicted}
            telemetryAgeSec={snap.telemetryAgeSec}
            owltSec={snap.owltSec}
          />

          {/* Mission Sub-Deck Switcher: Light Calendar vs Uplink Queue & Comms Log */}
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-[#0B101A] p-1">
              <button
                onClick={() => setRightSubTab('light')}
                className={`flex items-center justify-center gap-1.5 rounded py-1.5 text-xs font-medium transition-colors ${
                  rightSubTab === 'light'
                    ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                }`}
              >
                <Calendar className="h-3.5 w-3.5" />
                <span>Light Calendar</span>
              </button>
              <button
                onClick={() => setRightSubTab('comms')}
                className={`flex items-center justify-center gap-1.5 rounded py-1.5 text-xs font-medium transition-colors ${
                  rightSubTab === 'comms'
                    ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                }`}
              >
                <Radio className="h-3.5 w-3.5" />
                <span>Comms & Queue</span>
                {snap.uplinkQueue.length > 0 && (
                  <span className="rounded bg-amber-500/25 px-1.5 py-0.2 font-mono text-[10px] font-bold text-amber-300">
                    {snap.uplinkQueue.length}
                  </span>
                )}
              </button>
            </div>

            {rightSubTab === 'light' ? (
              <LightCalendarPanel
                simTime={snap.simTime}
                reportedSimTime={snap.reported.simTime}
                arrivalSimTime={snap.arrivalTime}
                rttNowSec={snap.rttSec}
                spacePlanetRttSec={snap.spacePlanetRttSec}
                spaceWeatherFactor={snap.spaceWeatherFactor}
                spaceRttSec={snap.spaceRttSec}
                spaceLinkUp={snap.spaceLinkUp}
                spaceActive={snap.channelMode === 'SPACE' || snap.lastActiveChannel === 'SPACE'}
              />
            ) : (
              <CommsLogPanel
                simTime={snap.simTime}
                rttSec={snap.rttSec}
                owltSec={snap.owltSec}
                weatherFactor={snap.weatherFactor}
                obstacleFactor={snap.obstacleFactor}
                linkDistPx={snap.linkDistPx}
                uplinkQueue={snap.uplinkQueue}
                downlinkCount={snap.downlinkCount}
                directMissCount={snap.directMissCount}
                droneMission={snap.droneMission}
                droneBufferCount={snap.droneBufferCount}
                droneBufferOverflowCount={snap.droneBufferOverflowCount}
                directLinkUp={snap.directLinkUp}
                directOutageRealSec={snap.directOutageRealSec}
                channelMode={snap.channelMode}
                lastActiveChannel={snap.lastActiveChannel}
                spaceLinkUp={snap.spaceLinkUp}
                spaceWeatherFactor={snap.spaceWeatherFactor}
                spaceRttSec={snap.spaceRttSec}
                onChangeChannelMode={handleChangeChannelMode}
                onLaunchDrone={handleLaunchDrone}
                staleCount={snap.staleCount}
                events={snap.events}
              />
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}

export default App;
