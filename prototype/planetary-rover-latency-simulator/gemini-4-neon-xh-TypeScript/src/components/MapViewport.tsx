// owns: canvas map interaction, graph gestures and route visualization
// edit for: pointer behavior, map overlays and hit-target feedback

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Compass,
  Grid3X3,
  Home,
  Layers,
  MapPin,
  Navigation,
  Radio,
  ShieldAlert,
  Gauge,
  Route,
  Spline,
  Waypoints,
} from 'lucide-react';
import { MissionSimulation } from '../sim/engine';
import {
  cssPixelsToMapRadius,
  GRAPH_EDGE_PICK_RADIUS_CSS_PX,
  GRAPH_NODE_DRAG_THRESHOLD_CSS_PX,
  GRAPH_NODE_PICK_RADIUS_CSS_PX,
  mapDeltaExceedsCssRadius,
} from '../sim/graphHitTesting';
import {
  BakedMapLayers,
  bakeStaticMapLayers,
  updateMeasuredRfLayer,
} from '../sim/mapRenderer';
import {
  drawRoverMarkers,
  planRoverMarkers,
  RoverMarkerInput,
} from '../sim/roverMarkers';
import { drawLinkWaves, drawMessengerDroneFlight } from '../sim/radioWaves';
import { RF_BLACKOUT_THRESHOLD_DBM, RF_WEAK_THRESHOLD_DBM } from '../sim/terrain';
import {
  MAP_SIZE,
  MapLayer,
  MapOverlays,
  RoverViewToggles,
  TerrainProbe,
  Vec2,
} from '../sim/types';

const ROVER_VIEW_TABS: Array<{
  id: keyof RoverViewToggles;
  label: string;
  title: string;
  dotClass: string;
  activeClass: string;
}> = [
  {
    id: 'reported',
    label: 'RPT',
    title: 'Last reported position (delayed by one-way light time)',
    dotClass: 'bg-sky-400',
    activeClass: 'bg-sky-500/20 text-sky-200',
  },
  {
    id: 'predicted',
    label: 'PRD',
    title: 'Predicted position when a signal sent now arrives',
    dotClass: 'bg-amber-400',
    activeClass: 'bg-amber-500/20 text-amber-200',
  },
  {
    id: 'truth',
    label: 'REAL',
    title: 'True rover position on the planet (debug view)',
    dotClass: 'bg-emerald-400',
    activeClass: 'bg-emerald-500/20 text-emerald-200',
  },
];

interface MapViewportProps {
  simRef: React.MutableRefObject<MissionSimulation>;
  layer: MapLayer;
  onChangeLayer: (layer: MapLayer) => void;
  overlays: MapOverlays;
  onToggleOverlay: (key: keyof MapOverlays) => void;
  view: RoverViewToggles;
  onToggleView: (key: keyof RoverViewToggles) => void;
  onReturnToBase: () => void;
  clickMode: 'append' | 'direct' | 'graph' | 'bridge';
  onChangeClickMode: (mode: 'append' | 'direct' | 'graph' | 'bridge') => void;
  targetMaxSpeed: number;
  onChangeTargetMaxSpeed: (speed: number) => void;
  onHoverProbe: (probe: TerrainProbe | null) => void;
  /** Used to know when terrain seed changed */
  terrainSeed: number;
}

export const MapViewport: React.FC<MapViewportProps> = ({
  simRef,
  layer,
  onChangeLayer,
  overlays,
  onToggleOverlay,
  view,
  onToggleView,
  onReturnToBase,
  clickMode,
  onChangeClickMode,
  targetMaxSpeed,
  onChangeTargetMaxSpeed,
  onHoverProbe,
  terrainSeed,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bakedRef = useRef<BakedMapLayers | null>(null);
  const measuredVersionRef = useRef<number>(-1);

  // Aspect-locked square canvas display size in CSS pixels
  const [canvasSize, setCanvasSize] = useState(512);
  const [hoverProbe, setHoverProbe] = useState<TerrainProbe | null>(null);
  const [draggingWpId, setDraggingWpId] = useState<number | null>(null);
  const [hoveredWpId, setHoveredWpId] = useState<number | null>(null);
  const [draggingGraphNodeId, setDraggingGraphNodeId] = useState<number | null>(null);
  const [graphInsertPreviewPt, setGraphInsertPreviewPt] = useState<{
    x: number;
    y: number;
    edgeId: number;
  } | null>(null);
  const [bridgeCursor, setBridgeCursor] = useState<Vec2 | null>(null);
  const lastDragSendMsRef = useRef<number>(0);
  const graphDragStartRef = useRef<Vec2 | null>(null);
  const graphDragMovedRef = useRef(false);

  // Keep latest props in refs so 60fps canvas loop doesn't tear down on prop change
  const layerRef = useRef(layer);
  layerRef.current = layer;
  // The render loop is mounted once, so mode must be read through a ref like the other render inputs
  const clickModeRef = useRef(clickMode);
  clickModeRef.current = clickMode;
  const overlaysRef = useRef(overlays);
  overlaysRef.current = overlays;
  const viewRef = useRef(view);
  viewRef.current = view;
  const hoveredWpRef = useRef(hoveredWpId);
  hoveredWpRef.current = hoveredWpId;
  const draggingWpRef = useRef(draggingWpId);
  draggingWpRef.current = draggingWpId;
  const hoverProbeRef = useRef(hoverProbe);
  hoverProbeRef.current = hoverProbe;
  const draggingGraphNodeRef = useRef(draggingGraphNodeId);
  draggingGraphNodeRef.current = draggingGraphNodeId;
  const graphInsertPreviewRef = useRef(graphInsertPreviewPt);
  graphInsertPreviewRef.current = graphInsertPreviewPt;
  const bridgeCursorRef = useRef(bridgeCursor);
  bridgeCursorRef.current = bridgeCursor;

  // Bake static layers whenever planet seed changes
  useEffect(() => {
    const sim = simRef.current;
    bakedRef.current = bakeStaticMapLayers(sim.map);
    measuredVersionRef.current = sim.measuredRfVersion;
  }, [terrainSeed, simRef]);

  // Keep strict 1:1 aspect ratio fitted cleanly to viewport container
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const side = Math.max(260, Math.floor(Math.min(rect.width, rect.height)));
      setCanvasSize(side);
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Convert pointer event -> 512x512 map coordinates
  const clientToMap = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const x = ((clientX - rect.left) / rect.width) * MAP_SIZE;
      const y = ((clientY - rect.top) / rect.height) * MAP_SIZE;
      if (x < 0 || x > MAP_SIZE || y < 0 || y > MAP_SIZE) return null;
      return { x, y };
    },
    []
  );

  const findNearestWaypoint = useCallback(
    (mx: number, my: number): number | null => {
      const sim = simRef.current;
      const hitRadiusMap = (12 / Math.max(260, canvasSize)) * MAP_SIZE;
      let bestId: number | null = null;
      let bestDist = hitRadiusMap;
      for (const wp of sim.plannedWaypoints) {
        const d = Math.hypot(wp.x - mx, wp.y - my);
        if (d < bestDist) {
          bestDist = d;
          bestId = wp.id;
        }
      }
      return bestId;
    },
    [canvasSize, simRef]
  );

  // Pointer interactions: click to set destination, drag route points (auto-send), right-click to remove WP
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pos = clientToMap(e.clientX, e.clientY);
    if (!pos) return;
    const sim = simRef.current;

    // Bridge mode: pick two net nodes to join with an explicit planned edge
    if (clickMode === 'bridge') {
      if (e.button === 2) {
        sim.graphBridgeCancel();
      } else if (e.button === 0) {
        const nodeRadiusMapPx = cssPixelsToMapRadius(
          GRAPH_NODE_PICK_RADIUS_CSS_PX,
          e.currentTarget.getBoundingClientRect().width
        );
        sim.graphBridgeClick(pos.x, pos.y, nodeRadiusMapPx);
      }
      return;
    }

    // Graph mode: the click edits the net, never the waypoint list
    if (clickMode === 'graph') {
      const mapCssWidth = e.currentTarget.getBoundingClientRect().width;
      const nodeHitRadiusMapPx = cssPixelsToMapRadius(GRAPH_NODE_PICK_RADIUS_CSS_PX, mapCssWidth);
      const edgeHitRadiusMapPx = cssPixelsToMapRadius(GRAPH_EDGE_PICK_RADIUS_CSS_PX, mapCssWidth);
      if (e.button === 2) {
        sim.graphRemoveNearestNode(pos.x, pos.y, nodeHitRadiusMapPx);
        return;
      }
      if (e.button !== 0) return;
      // Modifier + click inserts a junction on the hovered edge (magnetic snap)
      if (e.altKey || e.shiftKey) {
        sim.graphInsertOnEdge(pos.x, pos.y, edgeHitRadiusMapPx);
        return;
      }
      // A short press navigates; only a deliberate move edits the node position.
      const nodeId = sim.graphNodeAt(pos.x, pos.y, nodeHitRadiusMapPx);
      if (nodeId !== null) {
        graphDragStartRef.current = pos;
        graphDragMovedRef.current = false;
        setDraggingGraphNodeId(nodeId);
        lastDragSendMsRef.current = performance.now();
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      sim.graphClick(pos.x, pos.y, nodeHitRadiusMapPx, edgeHitRadiusMapPx);
      return;
    }

    if (e.button === 2) {
      // Right-click removes a waypoint if hovering one
      const wpId = findNearestWaypoint(pos.x, pos.y);
      if (wpId !== null) {
        sim.removeWaypoint(wpId);
        setHoveredWpId(null);
      }
      return;
    }

    if (e.button !== 0) return;

    // Check if grabbing an existing route waypoint
    const wpId = findNearestWaypoint(pos.x, pos.y);
    if (wpId !== null) {
      setDraggingWpId(wpId);
      lastDragSendMsRef.current = performance.now();
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // Otherwise click sets destination or appends route point (automatic transmit!)
    if (clickMode === 'direct' && !e.shiftKey) {
      sim.setDirectDestination(pos.x, pos.y);
    } else {
      sim.appendWaypoint(pos.x, pos.y);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pos = clientToMap(e.clientX, e.clientY);
    if (!pos) {
      setHoverProbe(null);
      onHoverProbe(null);
      setHoveredWpId(null);
      return;
    }

    const sim = simRef.current;
    const probe = sim.map.probe(pos.x, pos.y);
    setHoverProbe(probe);
    onHoverProbe(probe);

    if (clickMode === 'bridge') {
      setBridgeCursor({ x: pos.x, y: pos.y });
      return;
    }

    if (clickMode === 'graph') {
      if (draggingGraphNodeId !== null) {
        const start = graphDragStartRef.current;
        const mapCssWidth = e.currentTarget.getBoundingClientRect().width;
        if (!start) return;
        if (!graphDragMovedRef.current) {
          graphDragMovedRef.current = mapDeltaExceedsCssRadius(
            start,
            pos,
            GRAPH_NODE_DRAG_THRESHOLD_CSS_PX,
            mapCssWidth
          );
          if (!graphDragMovedRef.current) return;
        }
        const nowMs = performance.now();
        if (nowMs - lastDragSendMsRef.current >= 220) {
          sim.graphMoveNode(draggingGraphNodeId, pos.x, pos.y);
          lastDragSendMsRef.current = nowMs;
        }
      } else {
        // On a node the click would navigate, so no insert ghost there
        const mapCssWidth = e.currentTarget.getBoundingClientRect().width;
        const nodeRadiusMapPx = cssPixelsToMapRadius(GRAPH_NODE_PICK_RADIUS_CSS_PX, mapCssWidth);
        const edgeRadiusMapPx = cssPixelsToMapRadius(GRAPH_EDGE_PICK_RADIUS_CSS_PX, mapCssWidth);
        const onNode = sim.graphNodeAt(pos.x, pos.y, nodeRadiusMapPx) !== null;
        setGraphInsertPreviewPt(
          onNode ? null : sim.graphInsertPreview(pos.x, pos.y, edgeRadiusMapPx)
        );
      }
      return;
    }

    if (draggingWpId !== null) {
      // Smooth local move + automatic throttled transmit during drag
      const nowMs = performance.now();
      const shouldSend = nowMs - lastDragSendMsRef.current >= 220;
      sim.moveWaypoint(draggingWpId, pos.x, pos.y, shouldSend);
      if (shouldSend) {
        lastDragSendMsRef.current = nowMs;
      }
      return;
    }

    setHoveredWpId(findNearestWaypoint(pos.x, pos.y));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingGraphNodeId !== null) {
      const pos = clientToMap(e.clientX, e.clientY);
      const start = graphDragStartRef.current;
      if (pos && start) {
        const mapCssWidth = e.currentTarget.getBoundingClientRect().width;
        const wasDragged =
          graphDragMovedRef.current ||
          mapDeltaExceedsCssRadius(start, pos, GRAPH_NODE_DRAG_THRESHOLD_CSS_PX, mapCssWidth);
        if (wasDragged) {
          simRef.current.graphMoveNode(draggingGraphNodeId, pos.x, pos.y);
        } else {
          const nodeRadiusMapPx = cssPixelsToMapRadius(GRAPH_NODE_PICK_RADIUS_CSS_PX, mapCssWidth);
          const edgeRadiusMapPx = cssPixelsToMapRadius(GRAPH_EDGE_PICK_RADIUS_CSS_PX, mapCssWidth);
          simRef.current.graphClick(start.x, start.y, nodeRadiusMapPx, edgeRadiusMapPx);
        }
      }
      graphDragStartRef.current = null;
      graphDragMovedRef.current = false;
      setDraggingGraphNodeId(null);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
      return;
    }
    if (draggingWpId !== null) {
      const pos = clientToMap(e.clientX, e.clientY);
      if (pos) {
        // Always transmit final exact dropped position automatically
        simRef.current.moveWaypoint(draggingWpId, pos.x, pos.y, true);
      }
      setDraggingWpId(null);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
    }
  };

  const handlePointerLeave = () => {
    setGraphInsertPreviewPt(null);
    setBridgeCursor(null);
    if (draggingWpId === null) {
      setHoverProbe(null);
      onHoverProbe(null);
      setHoveredWpId(null);
    }
  };

  // Dedicated 60fps Canvas Render Loop
  useEffect(() => {
    let rafId = 0;

    const render = () => {
      const canvas = canvasRef.current;
      const sim = simRef.current;
      const baked = bakedRef.current;

      if (canvas && baked) {
        // Update RF Measured bitmap lazily only when new delayed measurements arrive
        if (measuredVersionRef.current !== sim.measuredRfVersion && baked.seed === sim.map.seed) {
          updateMeasuredRfLayer(baked, sim.map);
          measuredVersionRef.current = sim.measuredRfVersion;
        }

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssSide = canvas.clientWidth || canvasSize;
        const targetW = Math.round(cssSide * dpr);
        const targetH = Math.round(cssSide * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          const scale = cssSide / MAP_SIZE;
          const curLayer = layerRef.current;
          const ov = overlaysRef.current;
          const view3 = viewRef.current;

          // 1. Base 512x512 map bitmap scaled smoothly preserving 1:1 aspect
          ctx.imageSmoothingEnabled = true;
          const baseBitmap =
            curLayer === 'terrain'
              ? baked.terrain
              : curLayer === 'obstacles'
                ? baked.obstacles
                : curLayer === 'rf_predicted'
                  ? baked.rfPredicted
                  : baked.rfMeasured;
          ctx.drawImage(baseBitmap, 0, 0, cssSide, cssSide);

          // 2. Optional translucent overlays
          if (ov.obstaclesTint && curLayer !== 'obstacles') {
            ctx.drawImage(baked.obstaclesTint, 0, 0, cssSide, cssSide);
          }
          if (ov.contours) {
            ctx.drawImage(baked.contours, 0, 0, cssSide, cssSide);
          }

          // 3. Optional Coordinate Grid (64px intervals)
          if (ov.grid) {
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let g = 64; g < MAP_SIZE; g += 64) {
              const p = g * scale;
              ctx.moveTo(p, 0);
              ctx.lineTo(p, cssSide);
              ctx.moveTo(0, p);
              ctx.lineTo(cssSide, p);
            }
            ctx.stroke();
          }

          // 4. Base Station & RF Distance Rings
          const bs = sim.map.baseStation;
          const bsX = bs.x * scale;
          const bsY = bs.y * scale;

          if (ov.rfRings || curLayer === 'rf_predicted' || curLayer === 'rf_measured') {
            ctx.save();
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 5]);
            ctx.font = '500 9px "JetBrains Mono", monospace';
            ctx.fillStyle = 'rgba(125, 211, 252, 0.55)';
            for (const r of [100, 200, 300, 400]) {
              const sr = r * scale;
              ctx.beginPath();
              ctx.arc(bsX, bsY, sr, 0, Math.PI * 2);
              ctx.stroke();
              const lx = bsX + sr * 0.707;
              const ly = bsY - sr * 0.707;
              if (lx > 12 && lx < cssSide - 26 && ly > 12 && ly < cssSide - 12) {
                ctx.fillText(`${r}px`, lx + 2, ly - 2);
              }
            }
            ctx.restore();
          }

          // 5. Line-of-Sight Ray from Base Station -> Reported Rover (and hovered point)
          const rpt = sim.lastReported;
          const pred = sim.prediction.stateAtArrival;

          if (ov.losRay) {
            const drawLosLine = (tx: number, ty: number, dbm: number, faint: boolean) => {
              const color =
                dbm <= RF_BLACKOUT_THRESHOLD_DBM
                  ? faint
                    ? 'rgba(244, 63, 94, 0.45)'
                    : 'rgba(244, 63, 94, 0.8)'
                  : dbm <= RF_WEAK_THRESHOLD_DBM
                    ? faint
                      ? 'rgba(245, 158, 11, 0.4)'
                      : 'rgba(245, 158, 11, 0.75)'
                    : faint
                      ? 'rgba(52, 211, 153, 0.4)'
                      : 'rgba(52, 211, 153, 0.72)';
              ctx.save();
              ctx.strokeStyle = color;
              ctx.lineWidth = faint ? 1 : 1.35;
              ctx.setLineDash(faint ? [3, 4] : [6, 4]);
              ctx.beginPath();
              ctx.moveTo(bsX, bsY);
              ctx.lineTo(tx * scale, ty * scale);
              ctx.stroke();
              ctx.restore();
            };

            drawLosLine(rpt.x, rpt.y, rpt.measuredSignalDbm, false);
            if (hoverProbeRef.current) {
              drawLosLine(
                hoverProbeRef.current.x,
                hoverProbeRef.current.y,
                hoverProbeRef.current.predictedDbm,
                true
              );
            }
          }

          drawLinkWaves(ctx, sim, scale, bsX, bsY, pred.x, pred.y);
          drawMessengerDroneFlight(ctx, sim, scale, bsX, bsY);

          // 6. Confirmed Historical Breadcrumb Trail (reported by rover)
          if (sim.reportedTrail.length > 1) {
            ctx.save();
            ctx.lineWidth = 1.6;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            for (let i = 1; i < sim.reportedTrail.length; i++) {
              const a = sim.reportedTrail[i - 1];
              const b = sim.reportedTrail[i];
              ctx.strokeStyle = b.overSpeed
                ? 'rgba(244, 63, 94, 0.72)'
                : 'rgba(56, 189, 248, 0.45)';
              ctx.beginPath();
              ctx.moveTo(a.x * scale, a.y * scale);
              ctx.lineTo(b.x * scale, b.y * scale);
              ctx.stroke();
            }
            ctx.restore();
          }

          // 7. Old/Active Route currently reported on Rover (faint cyan dashed, shows what rover will drop when new CMD hits!)
          if (rpt.route.length > 0) {
            ctx.save();
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
            ctx.lineWidth = 1.2;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(rpt.x * scale, rpt.y * scale);
            for (const wp of rpt.route) {
              ctx.lineTo(wp.x * scale, wp.y * scale);
            }
            ctx.stroke();
            ctx.restore();
          }

          // 8. Lag Trajectory Arc: Reported (T - OWLT) -> Est. Now (T) -> Predicted @ RX (T + OWLT)
          const traj = sim.prediction.trajectory;
          if (traj.length > 1) {
            ctx.save();
            ctx.lineWidth = 2;
            // Phase 1: Reported -> Est Now (Cyan dotted)
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            let started = false;
            for (const pt of traj) {
              if (pt.phase === 'to_now') {
                if (!started) {
                  ctx.moveTo(pt.x * scale, pt.y * scale);
                  started = true;
                } else {
                  ctx.lineTo(pt.x * scale, pt.y * scale);
                }
              }
            }
            ctx.stroke();

            // Phase 2: Est Now -> Predicted @ Signal Arrival (Amber dashed)
            ctx.strokeStyle = 'rgba(245, 158, 11, 0.92)';
            ctx.setLineDash([5, 3]);
            ctx.beginPath();
            const nowPt = sim.prediction.stateAtNow;
            ctx.moveTo(nowPt.x * scale, nowPt.y * scale);
            for (const pt of traj) {
              if (pt.phase === 'to_arrival') {
                ctx.lineTo(pt.x * scale, pt.y * scale);
              }
            }
            ctx.stroke();
            ctx.restore();

            // Subtle dot at Estimated Now
            const distGap = Math.hypot(pred.x - rpt.x, pred.y - rpt.y);
            if (distGap > 3.5) {
              ctx.save();
              ctx.fillStyle = '#e2e8f0';
              ctx.beginPath();
              ctx.arc(nowPt.x * scale, nowPt.y * scale, 2.3, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }

          // 8b. Solved points stay visible as dim ticks: the plan keeps its history, and RETURN retraces it
          const done = sim.doneWaypoints;
          if (done.length > 0) {
            ctx.save();
            ctx.strokeStyle = 'rgba(52, 211, 153, 0.38)';
            ctx.lineWidth = 1.2;
            for (const wp of done) {
              const dx = wp.x * scale;
              const dy = wp.y * scale;
              ctx.beginPath();
              ctx.arc(dx, dy, 3.4, 0, Math.PI * 2);
              ctx.stroke();
              ctx.beginPath();
              ctx.moveTo(dx - 1.7, dy);
              ctx.lineTo(dx - 0.4, dy + 1.4);
              ctx.lineTo(dx + 2, dy - 1.6);
              ctx.stroke();
            }
            ctx.restore();
          }

          // 8c. The single route net: every commanded leg and every driven trail segment lives here.
          // Graph mode marks endpoints, forks and turns; bridge mode keeps all nodes pickable.
          {
            const g = sim.graph;
            const mode = clickModeRef.current;
            ctx.save();
            for (const id of g.edgeIdList()) {
              const edge = g.getEdge(id)!;
              const pts = g.edgePoints(edge);
              ctx.beginPath();
              ctx.moveTo(pts[0].x * scale, pts[0].y * scale);
              ctx.lineTo(pts[1].x * scale, pts[1].y * scale);
              if (edge.status === 'confirmed') {
                ctx.strokeStyle = 'rgba(45, 212, 191, 0.85)';
                ctx.setLineDash([]);
              } else {
                ctx.strokeStyle = 'rgba(45, 212, 191, 0.45)';
                ctx.setLineDash([4, 3]);
              }
              ctx.lineWidth = 2.2;
              ctx.stroke();
            }
            ctx.setLineDash([]);
            if (mode === 'graph' || mode === 'bridge') {
              for (const id of g.nodeIdList()) {
                if (mode === 'graph' && !g.shouldDrawNodeMarker(id)) continue;
                const n = g.getOrThrowNode(id);
                const nx = n.x * scale;
                const ny = n.y * scale;
                const isHq = id === g.hqNodeId;
                ctx.beginPath();
                ctx.moveTo(nx, ny - (isHq ? 7 : 5.5));
                ctx.lineTo(nx + (isHq ? 7 : 5.5), ny);
                ctx.lineTo(nx, ny + (isHq ? 7 : 5.5));
                ctx.lineTo(nx - (isHq ? 7 : 5.5), ny);
                ctx.closePath();
                ctx.fillStyle = isHq ? '#0f766e' : '#134e4a';
                ctx.fill();
                ctx.lineWidth = 1.4;
                ctx.strokeStyle = isHq ? '#5eead4' : '#2dd4bf';
                ctx.stroke();
              }
            }
            // Bridge preview: dashed line from the picked node to the pointer
            if (clickModeRef.current === 'bridge' && sim.bridgePendingNodeId !== null) {
              const from = sim.graph.getOrThrowNode(sim.bridgePendingNodeId);
              const cur = bridgeCursorRef.current;
              ctx.beginPath();
              ctx.moveTo(from.x * scale, from.y * scale);
              if (cur) ctx.lineTo(cur.x * scale, cur.y * scale);
              ctx.strokeStyle = '#2dd4bf';
              ctx.lineWidth = 1.6;
              ctx.setLineDash([5, 3]);
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.beginPath();
              ctx.arc(from.x * scale, from.y * scale, 9, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(45, 212, 191, 0.22)';
              ctx.fill();
            }

            // Insert preview: a ghost junction on the edge under the pointer
            const prev = clickModeRef.current === 'graph' ? graphInsertPreviewRef.current : null;
            if (prev) {
              const px = prev.x * scale;
              const py = prev.y * scale;
              ctx.beginPath();
              ctx.arc(px, py, 8, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(45, 212, 191, 0.18)';
              ctx.fill();
              ctx.beginPath();
              ctx.moveTo(px, py - 6);
              ctx.lineTo(px + 6, py);
              ctx.lineTo(px, py + 6);
              ctx.lineTo(px - 6, py);
              ctx.closePath();
              ctx.setLineDash([3, 2]);
              ctx.lineWidth = 1.4;
              ctx.strokeStyle = '#5eead4';
              ctx.stroke();
              ctx.setLineDash([]);
            }
            ctx.restore();
          }

          // 9. Operator's Planned / Transmitted Route Waypoints (Draggable!)
          const wps = sim.plannedWaypoints;
          if (wps.length > 0) {
            ctx.save();
            // Line from Predicted @ Arrival -> WP1 -> WP2 -> ...
            ctx.strokeStyle =
              clickModeRef.current === 'graph'
                ? 'rgba(94, 234, 212, 0.9)'
                : 'rgba(251, 191, 36, 0.85)';
            ctx.lineWidth = 1.75;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.moveTo(pred.x * scale, pred.y * scale);
            for (const wp of wps) {
              ctx.lineTo(wp.x * scale, wp.y * scale);
            }
            ctx.stroke();
            ctx.setLineDash([]);

            // Render each waypoint handle
            wps.forEach((wp, idx) => {
              const wx = wp.x * scale;
              const wy = wp.y * scale;
              const isHot = wp.id === hoveredWpRef.current || wp.id === draggingWpRef.current;
              const isFinal = idx === wps.length - 1;
              const safeHere = sim.map.getSafeSpeed(wp.x, wp.y);
              const isHazard = safeHere < sim.targetMaxSpeed;

              // Outer halo on hover/drag
              if (isHot) {
                ctx.beginPath();
                ctx.arc(wx, wy, 10, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
                ctx.fill();
              }

              // Node circle
              ctx.beginPath();
              ctx.arc(wx, wy, isHot ? 6.5 : isFinal ? 5.5 : 4.8, 0, Math.PI * 2);
              ctx.fillStyle = isHazard ? '#f43f5e' : isFinal ? '#f59e0b' : '#0f172a';
              ctx.fill();
              ctx.lineWidth = 1.6;
              ctx.strokeStyle = isHot ? '#fef3c7' : isHazard ? '#fda4af' : '#fbbf24';
              ctx.stroke();

              // Waypoint number label (graph mode draws the net's own node markers instead)
              if (clickModeRef.current !== 'graph') {
                ctx.font = '600 9px "JetBrains Mono", monospace';
                ctx.fillStyle = '#fef3c7';
                ctx.fillText(`W${idx + 1}`, wx + 8, wy - 5);
              }
            });
            ctx.restore();
          }

          // 10. Base Station Beacon Icon
          ctx.save();
          ctx.translate(bsX, bsY);
          // Subtle pulse aura
          ctx.beginPath();
          ctx.arc(0, 0, 10, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
          ctx.fill();

          // Diamond relay icon
          ctx.beginPath();
          ctx.moveTo(0, -6.5);
          ctx.lineTo(6.5, 0);
          ctx.lineTo(0, 6.5);
          ctx.lineTo(-6.5, 0);
          ctx.closePath();
          ctx.fillStyle = '#064e3b';
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = '#34d399';
          ctx.stroke();

          ctx.fillStyle = '#6ee7b7';
          ctx.beginPath();
          ctx.arc(0, 0, 2, 0, Math.PI * 2);
          ctx.fill();

          ctx.font = '700 9px "JetBrains Mono", monospace';
          ctx.fillStyle = '#a7f3d0';
          ctx.fillText('BASE', 9, 3);
          ctx.restore();

          // 11. The three rover views. Nothing here is optional-cosmetic: reported is what Earth knows,
          // predicted is where a signal sent now would find the rover, truth is the simulation itself.
          const markerInputs: RoverMarkerInput[] = [];
          if (view3.reported) {
            markerInputs.push({
              kind: 'reported',
              x: rpt.x,
              y: rpt.y,
              heading: rpt.heading,
              label: `RPT -${Math.max(0, sim.simTime - rpt.simTime).toFixed(0)}s`,
              alert: rpt.overSpeed > 0.04,
            });
          }
          if (view3.predicted) {
            markerInputs.push({
              kind: 'predicted',
              x: pred.x,
              y: pred.y,
              heading: pred.heading,
              label: `PRED +${sim.currentOwlt.toFixed(0)}s`,
            });
          }
          if (view3.truth) {
            markerInputs.push({
              kind: 'truth',
              x: sim.trueRover.x,
              y: sim.trueRover.y,
              heading: sim.trueRover.heading,
              label: 'REAL',
            });
          }
          ctx.font = '600 9px "JetBrains Mono", monospace';
          if (view3.predicted) {
            ctx.save();
            ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 2]);
            ctx.beginPath();
            ctx.arc(pred.x * scale, pred.y * scale, 8.5, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
          drawRoverMarkers(ctx, planRoverMarkers(markerInputs, scale, cssSide), scale);

          // 13b. On-map top-right live Uplink / Route Status Pill
          ctx.save();
          ctx.font = '600 10px "JetBrains Mono", monospace';
          if (sim.uplinkQueue.length > 0) {
            const latestCmd = sim.uplinkQueue[sim.uplinkQueue.length - 1];
            const startedAt = latestCmd.transmittedAt;
            const held = latestCmd.channel === 'HOLD' || startedAt === null || !Number.isFinite(latestCmd.arriveAt);
            const prog = held || latestCmd.oneWayDelay <= 0
              ? 0
              : Math.max(0, Math.min(1, (sim.simTime - startedAt) / latestCmd.oneWayDelay));
            const eta = Math.max(0, latestCmd.arriveAt - sim.simTime);
            const status = held ? 'HOLD' : `${latestCmd.channel} ETA ${eta.toFixed(1)}s`;
            const txt = `TX CMD #${latestCmd.id} • ${status}`;
            const tw = ctx.measureText(txt).width + 20;
            const bx = cssSide - tw - 8;
            const by = 8;
            ctx.fillStyle = 'rgba(24, 15, 4, 0.88)';
            ctx.fillRect(bx, by, tw, 22);
            ctx.strokeStyle = 'rgba(245, 158, 11, 0.65)';
            ctx.lineWidth = 1;
            ctx.strokeRect(bx, by, tw, 22);
            // Progress underline
            ctx.fillStyle = '#f59e0b';
            ctx.fillRect(bx, by + 20, tw * prog, 2);
            // Pulsing amber dot
            ctx.beginPath();
            ctx.arc(bx + 8, by + 10, 2.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#fde68a';
            ctx.fillText(txt, bx + 15, by + 14);
          } else if (sim.plannedWaypoints.length === 0 && rpt.route.length === 0) {
            const txt =
              clickModeRef.current === 'graph'
                ? 'STANDBY • GRAPH CLICK ROUTES VIA NET'
                : clickModeRef.current === 'bridge'
                  ? 'BRIDGE • CLICK TWO NODES TO JOIN THEM'
                  : 'STANDBY • CLICK MAP TO SEND ROUTE';
            const tw = ctx.measureText(txt).width + 14;
            const bx = cssSide - tw - 8;
            const by = 8;
            ctx.fillStyle = 'rgba(7, 12, 22, 0.84)';
            ctx.fillRect(bx, by, tw, 20);
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
            ctx.lineWidth = 1;
            ctx.strokeRect(bx, by, tw, 20);
            ctx.fillStyle = '#7dd3fc';
            ctx.fillText(txt, bx + 7, by + 13);
          }
          ctx.restore();

          // 14. Subtle scale bar (bottom-right)
          const barMapPx = 50;
          const barCss = barMapPx * scale;
          const bx1 = cssSide - 14 - barCss;
          const by1 = cssSide - 14;
          ctx.save();
          ctx.fillStyle = 'rgba(7, 10, 16, 0.72)';
          ctx.fillRect(bx1 - 6, by1 - 15, barCss + 12, 22);
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(bx1, by1 - 3);
          ctx.lineTo(bx1, by1);
          ctx.lineTo(bx1 + barCss, by1);
          ctx.lineTo(bx1 + barCss, by1 - 3);
          ctx.stroke();
          ctx.font = '500 9px "JetBrains Mono", monospace';
          ctx.fillStyle = '#cbd5e1';
          ctx.fillText('50 px (50s @ 1px/s)', bx1, by1 - 5);
          ctx.restore();

          ctx.restore();
        }
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [canvasSize, simRef]);

  const layerTabs: Array<{ id: MapLayer; label: string; icon: React.ReactNode }> = [
    { id: 'terrain', label: 'Heightmap', icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'obstacles', label: 'Obstacles', icon: <ShieldAlert className="h-3.5 w-3.5" /> },
    { id: 'rf_predicted', label: 'RF Predicted', icon: <Radio className="h-3.5 w-3.5" /> },
    { id: 'rf_measured', label: 'RF Measured', icon: <Compass className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-slate-800/90 bg-[#0B101A]">
      {/* Map Layer & Control Ribbon */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-2.5 py-2">
        {/* Layer Switcher */}
        <div className="flex flex-wrap items-center gap-1">
          {layerTabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => onChangeLayer(tab.id)}
              className={`flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                layer === tab.id
                  ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/50'
                  : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-200'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Click Mode + Cruise Speed Cap + Overlay Toggles */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Click behavior toggle */}
          <div className="flex items-center rounded border border-slate-800 bg-[#070B12] p-0.5 text-[11px]">
            <button
              onClick={() => onChangeClickMode('append')}
              title="Click adds route waypoints; drag any waypoint to move & auto-send"
              className={`flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors ${
                clickMode === 'append'
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Route className="h-3 w-3" />
              <span>Route</span>
            </button>
            <button
              onClick={() => onChangeClickMode('direct')}
              title="Click sets single direct destination & auto-sends"
              className={`flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors ${
                clickMode === 'direct'
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <MapPin className="h-3 w-3" />
              <span>Direct</span>
            </button>
            <button
              onClick={() => onChangeClickMode('graph')}
              title="Click routes the rover through the net; drag a node to move it; Alt/Shift+click an edge inserts a junction; right-click removes a node"
              className={`flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors ${
                clickMode === 'graph'
                  ? 'bg-teal-500/20 text-teal-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Waypoints className="h-3 w-3" />
              <span>Graph</span>
            </button>
            <button
              onClick={() => onChangeClickMode('bridge')}
              title="Bridge: click two net nodes to join them with an explicit planned edge; right-click cancels"
              className={`flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors ${
                clickMode === 'bridge'
                  ? 'bg-teal-500/20 text-teal-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Spline className="h-3 w-3" />
              <span>Bridge</span>
            </button>
          </div>

          {/* Commanded Flat Speed Limit (0.2 .. 1.0 px/s) */}
          <div
            className="flex items-center gap-1.5 rounded border border-slate-800 bg-[#070B12] px-2 py-1"
            title="Commanded flat-ground cruise speed limit (max 1.0 px/s). Lower speed reduces wear over obstacles."
          >
            <Gauge className="h-3 w-3 text-slate-400" />
            <span className="text-[10px] text-slate-400">CAP</span>
            <input
              type="range"
              min={0.2}
              max={1.0}
              step={0.05}
              value={targetMaxSpeed}
              onChange={(e) => onChangeTargetMaxSpeed(Number(e.target.value))}
              className="console-slider w-14"
            />
            <span className="w-[46px] font-mono text-[10px] font-semibold text-amber-300">
              {targetMaxSpeed.toFixed(2)}px/s
            </span>
          </div>

          {/* Compact overlay toggle buttons */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => onToggleOverlay('contours')}
              title="Toggle elevation contour lines"
              className={`rounded px-1.5 py-1 font-mono text-[10px] transition-colors ${
                overlays.contours
                  ? 'bg-slate-700/90 text-slate-100'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              CTR
            </button>
            <button
              onClick={() => onToggleOverlay('obstaclesTint')}
              title="Overlay boulder safe-speed hazard zones on map"
              className={`rounded px-1.5 py-1 font-mono text-[10px] transition-colors ${
                overlays.obstaclesTint
                  ? 'bg-rose-500/25 text-rose-200'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              OBS
            </button>
            <button
              onClick={() => onToggleOverlay('losRay')}
              title="Toggle Base Station Line-of-Sight ray"
              className={`rounded px-1.5 py-1 font-mono text-[10px] transition-colors ${
                overlays.losRay
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              LOS
            </button>
            <button
              onClick={() => onToggleOverlay('grid')}
              title="Toggle 64px coordinate grid"
              className={`rounded p-1 transition-colors ${
                overlays.grid ? 'bg-slate-700 text-slate-200' : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              <Grid3X3 className="h-3 w-3" />
            </button>
          </div>

          {/* Rover views: Earth's knowledge, its forecast, and the debug ground truth */}
          <div
            className="flex items-center gap-0.5 rounded border border-slate-800 bg-[#070B12] p-0.5"
            title="Reported = last downlink, Predicted = where a signal sent now would find the rover, Real = simulation truth (debug)"
          >
            {ROVER_VIEW_TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => onToggleView(tab.id)}
                title={tab.title}
                className={`flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                  view[tab.id] ? tab.activeClass : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${tab.dotClass}`} />
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          {/* Recall: retraces confirmed solved points back to the base station */}
          <button
            onClick={onReturnToBase}
            title={
              clickMode === 'direct'
                ? 'RETURN (direct): abort task, drive straight home'
                : clickMode === 'graph' || clickMode === 'bridge'
                  ? 'RETURN (graph): replace task, drive the lowest-time net path home'
                  : 'RETURN (route): queue after the route end point, then history path home'
            }
            className="flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/12 px-2 py-1 font-mono text-[10px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/22"
          >
            <Home className="h-3 w-3" />
            <span>RETURN</span>
          </button>
        </div>
      </div>

      {/* Aspect-Locked 1:1 512x512 Canvas Stage */}
      <div
        ref={containerRef}
        className="relative flex min-h-[300px] flex-1 items-center justify-center overflow-hidden bg-[#06090F] p-2"
      >
        <div
          className="relative shadow-[0_0_40px_rgba(0,0,0,0.65)] ring-1 ring-slate-700/80"
          style={{ width: canvasSize, height: canvasSize }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerLeave}
            onContextMenu={(e) => e.preventDefault()}
            style={{
              width: canvasSize,
              height: canvasSize,
              cursor:
                draggingWpId !== null || draggingGraphNodeId !== null
                  ? 'grabbing'
                  : hoveredWpId !== null
                    ? 'grab'
                    : 'crosshair',
            }}
            className="block touch-none select-none"
          />

          {/* Compact Layer Color Legend (bottom-left) */}
          <div className="pointer-events-none absolute bottom-2 left-2 rounded border border-slate-800/90 bg-[#070A10]/85 px-2 py-1 backdrop-blur-sm">
            {layer === 'terrain' && (
              <div className="flex items-center gap-2 font-mono text-[9px] text-slate-300">
                <span>0.30</span>
                <div className="h-2 w-20 rounded-sm bg-gradient-to-r from-[#181e2a] via-[#764838] to-[#ae7e62]" />
                <span>0.70 ELEV</span>
              </div>
            )}
            {layer === 'obstacles' && (
              <div className="flex items-center gap-2 font-mono text-[9px] text-slate-300">
                <span>4.0px/s</span>
                <div className="h-2 w-20 rounded-sm bg-gradient-to-r from-[#28313e] via-[#d79220] to-[#ee304a]" />
                <span>0.2px/s SAFE</span>
              </div>
            )}
            {(layer === 'rf_predicted' || layer === 'rf_measured') && (
              <div className="flex items-center gap-2 font-mono text-[9px] text-slate-300">
                <span>-125</span>
                <div className="h-2 w-24 rounded-sm bg-gradient-to-r from-[#221430] via-[#e1344e] via-[#f59e16] via-[#2abae8] to-[#10d794]" />
                <span>-46 dBm</span>
              </div>
            )}
          </div>

          {/* Subtle interaction hint (top-left) */}
          <div className="pointer-events-none absolute top-2 left-2 flex items-center gap-2 rounded border border-slate-800/80 bg-[#070A10]/80 px-2 py-1 text-[10px] text-slate-300 backdrop-blur-sm">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-sky-400" />
              Reported
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-amber-400" />
              Pred @ RX
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
              Real
            </span>
            <span className="hidden text-slate-500 sm:inline">
              • Click map to plot • Drag WP to reroute • Right-click WP to delete
            </span>
          </div>
        </div>
      </div>

      {/* Bottom Live Cursor Terrain Probe Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 bg-[#080C14] px-3 py-1.5 font-mono text-[11px] text-slate-400">
        {hoverProbe ? (
          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span>
              XY <strong className="text-slate-200">{Math.round(hoverProbe.x)}, {Math.round(hoverProbe.y)}</strong>
            </span>
            <span>
              ELEV <strong className="text-slate-200">{hoverProbe.elevation.toFixed(3)}</strong>
            </span>
            <span>
              SAFE{' '}
              <strong
                className={
                  hoverProbe.safeSpeed < targetMaxSpeed
                    ? 'text-rose-400'
                    : hoverProbe.safeSpeed < 1.5
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                }
              >
                {hoverProbe.safeSpeed.toFixed(2)} px/s
              </strong>
            </span>
            <span>
              BASE DIST <strong className="text-slate-200">{Math.round(hoverProbe.distanceFromBase)} px</strong>
            </span>
            <span>
              RF PRED{' '}
              <strong
                className={
                  hoverProbe.predictedDbm <= RF_BLACKOUT_THRESHOLD_DBM
                    ? 'text-rose-400'
                    : hoverProbe.predictedDbm <= RF_WEAK_THRESHOLD_DBM
                      ? 'text-amber-300'
                      : 'text-sky-300'
                }
              >
                {hoverProbe.predictedDbm.toFixed(1)} dBm
              </strong>
            </span>
            <span>
              RF MEAS{' '}
              <strong className="text-emerald-300">
                {hoverProbe.measuredDbm !== null ? `${hoverProbe.measuredDbm.toFixed(1)} dBm` : 'UNSURVEYED'}
              </strong>
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-slate-500">
            <Navigation className="h-3 w-3" />
            <span>512×512 Float32Array Heightmap (0.5 ± 0.2) • Hover terrain to probe elevation, safe speed & RF link</span>
          </div>
        )}
        <div className="text-[10px] text-slate-500">
          ASPECT 1:1 LOCKED
        </div>
      </div>
    </div>
  );
};
