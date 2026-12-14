# plan: signal channels — direct radio, packet ordering, link animation, messenger drone, space radio

Scope: `prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript` only.
Source of truth for intent: `draft/draft.md` (direct radio formula, 1/4 s reports, timestamp/seq skip,
drone fallback, space radio) and `prototype/space-latency/conclusion.md` (planet-planet round-trip math,
plot switching).

## 0.3 direct radio delay model

Replaces the global 10..100 s drifting RTT. One-way delay of a message sent while the rover sits at
distance `d` from the HQ tower:

	owlt = 2s * (d / MAP_DIAG) * weather * obstacle

- distance: `MAP_DIAG = 512 * sqrt(2)` px; a message crossing the whole map costs 2 s in clear
  conditions. Geometry is frozen at send time — one straight-path calculation per message, no mid-flight
  re-simulation (draft open question, deferred to settings).
- weather: `getWeatherFactor(simTime)` in `solar.ts` — exponential map of the current per-Sol dust
  opacity, clamped to `τ ∈ [0.04, 0.30]`: `exp(((τ - 0.04) / 0.26) * ln(50))`. Anchors in
  `radio_model_check.ts`: τ=0.04 → 1× (clear), τ=0.14 → ~4.5× (average), τ=0.24 → ~20× (bad), and
  τ≥0.30 → 50× (dust cap). Constant within a Sol, so the light calendar can forecast it per Sol.
- obstacle: relief-only loss read back from the baked predicted RF map:
  `reliefDb = max(0, (RF_TX_BASE_DBM - fspl(d)) - predictedDbm(rover))` with the same
  `fspl(d) = 20*log10(1 + 0.32*d)` curve the map was baked with. `obstacle = 2 ** (reliefDb / 12dB)` —
  a grazing small hill (~13 dB diffraction) ≈ 2.2×, matching the draft's worked example
  (1.8s × 5.1 × ~2.1 ≈ 20s). As relief loss eats the link margin the factor climbs steeply; below
  `RF_BLACKOUT_THRESHOLD_DBM` the link is down and the message is held (effective delay = ∞).
- RTT = 2 × owlt (symmetric medium). weather × obstacle can push a one-way delay into minutes in the
  rare worst case — intended ("up to infinity").
- Hold rule: a packet without its requested channel gets `arriveAt = Infinity`; when that channel opens,
  the engine stamps `arriveAt = now + owlt(current geometry)` before delivery. Direct downlink is never
  sent over a failed direct link; heartbeat reports remain in the bounded channel buffer for drone flight
  or later release. Direct-miss telemetry remains counted for the operator.
- Ownership: new `sim/radio.ts` composes the delay (distance × weather × obstacle) so the later channels
  land in the same file; `solar.ts` owns dust → weather; `terrain.ts` exports `getReliefLossDb(x, y)`.
- `getRoundTripDelay` / `getOneWayDelay` / `getRttTrend` drift functions are deleted (no dead code).
  The top-bar trend becomes the weather drift of the current geometry.
- UI: TopBar subtitle "Direct Surface Radio"; CommsLog card "DIRECT RADIO DELAY" with a 0..200 s gauge
  plus `WX` / `OBS` / `DIST` readouts and `HOLD` instead of an infinite ETA; light chart and calendar
  show link RTT at the current geometry × per-Sol weather on a 0..200 s scale.

## 0.4 packet ordering (timestamp skip)

Variable delays make reordering reachable: the rover driving toward the tower shortens later sends,
weather and relief shift between sends.

- Downlink: the delivery loop scans the whole queue for `arriveAt <= now` instead of blocking on the
  head (head-of-line blocking stalls ready packets). A packet applies only when its timestamp
  (`state.simTime`) is newer than the currently applied report — otherwise it is skipped; Earth's state
  never travels backwards. Measured-RF recording, breadcrumb append and waypoint pruning run only for
  applied packets.
- Uplink: an arrived command applies only when `id > rover.lastCmdId`. A stale arrival (an older
  command that outlived a newer one) is marked `SUPERSEDED` and logged `RX_DISCARD`; it never re-loads
  an old route. Newest-wins inside a single arrival batch stays as is.
- Guards are O(queue) inside the existing 10 Hz step.

## 0.5 link animation (uplink, downlink, beacon)

Draft: animate HQ→rover, rover→HQ, and rover reports at ~1/4 s to show the link is alive; interpolate.

- Heartbeat cadence: one report every ~2 s of real time (`2 × simSpeed` sim seconds), so a message
  visibly crosses the link at any speed instead of the stream becoming a solid beam. Emit continues
  whenever the link is up, independent of movement — that stream is the beacon. Packets carry the
  driven sub-path (buffered odometry at ~1.8 px), so Earth's confirmed trail — drawn on the map and
  retraced by RETURN — stays dense no matter how sparse the heartbeat is.
- New owner `sim/radioWaves.ts`: `drawLinkWaves(ctx, sim, ...)` — one draw pass for both directions:
  - uplink: amber dot + expanding ring interpolated `sentAt → arriveAt` along base → predicted rover
    position (moved out of the MapViewport LOS pass as a pure move first, no behavior change);
  - downlink: sky dot per in-flight `downlinkQueue` packet interpolated `emittedAt → arriveAt` along
    packet position → base, alpha fading with age;
  - held packets render parked at the base station, dim. DIRECT is amber, SPACE violet, DRONE green,
    and HOLD slate; drone missions use a distinct flight marker rather than a radio-wave dot.
- Minimum visual presence: every crossing lives at least 1.0 s of real screen time (× simSpeed when the
  clock runs faster), because a low-latency flight at high zoom would otherwise flash by within a single
  frame. One pulse per crossing — held commands restamp in place, never re-spawn — and packets parked
  in queue draw as a dim dot at the station instead of a moving circle.
- MapViewport keeps only the call inside its draw pass.

## 0.6 messenger drone channel

- Availability: direct link down AND weather factor ≤ 4× (good weather). Flight time is
  distance-proportional: `50s * d / MAP_DIAG` one way (full map span = 50 s ≈ 14.5 px/s, comfortably
  faster than the rover).
- One drone mission = round trip: out with every eligible held AUTO/DRONE uplink command batched at
  launch, back with the AUTO/DRONE telemetry buffered by pickup time (24 reports, oldest dropped).
  Forced DIRECT/SPACE packets are not silently converted to drone traffic. Reports arriving after pickup
  remain buffered for the next mission or for their requested channel to recover.
- AUTO waits until the direct outage has lasted ≥ 3 real seconds, weather is good and the drone is idle.
  Manual DRONE mode dispatches immediately when available; manual dispatch refuses and logs a WARN when
  direct is up, weather is bad, the drone is busy, or there is no eligible payload.
- Animation: a drone marker and flight path in `radioWaves.ts`, visually distinct from radio dots.

## 0.7 space radio channel

- Planet-planet round trip per `prototype/space-latency/conclusion.md`: `roundTripAt(t)` uses rA = 1 AU,
  rB = 3 AU, outer period = 60 s, inner period = `60 * (1/3)^1.5` s and `signalSpeed = 0.4 AU/s`.
  Orbital phases are sampled at `simTime / 100`, slowing separation changes by 100× without changing
  the 10..20 s geometric RTT. Each packet freezes the weathered RTT at send time. Planets are not drawn —
  accepted simplification for this game mode (conclusion.md).
- Space weather uses the same 100× time scale and a deterministic blend of slow sines, remapped to 1..5×
  by an eighth-power curve. The top ~7% of the weather index is a no-signal blackout (~2% of simulated
  time); total RTT is `Infinity` while blacked out, otherwise `planetRtt * weatherFactor`.
- Plot per conclusion.md: one shared chart samples the 10..20 s planet-only RTT and the weathered
  total RTT (0..100 s; blackout gaps) over two synodic periods before now and one after (≈1,430
  simulation seconds per period). Buttons focus either series; when SPACE is the selected/most recent
  active channel, the weathered series is highlighted.

## 0.8 channel selection

- Modes AUTO / DIRECT / DRONE / SPACE are buttons in the comms panel. The selected mode is captured
  on each new uplink command and downlink report; changing the selector never rewrites an in-flight packet.
- AUTO resolves per packet: direct up → DIRECT; otherwise good local weather waits for the 3 s AUTO
  drone fallback (held during an active mission); otherwise an available space link → SPACE; if all
  applicable channels are unavailable, HOLD until that requested path opens. Manual modes force their
  channel; an unavailable forced channel holds the packet and logs one WARN for that outage.
- Packet `channel` records the actual leg (`DIRECT`, `DRONE`, `SPACE`, `HOLD`) and `requestedMode`
  preserves the mode that should release a held packet. Animations use channel colours, queue rows and
  command logs name the actual channel, and space transmissions use half of the weathered RTT.

## not in this plan

- draft open questions (low priority, optional settings): diffraction behind narrow mountains beyond the
  baked relief model, mid-flight signal re-simulation as the rover moves.
- draft "then": light-vs-weather dust accumulation with wind clearing, radio-strength map refinement —
  separate plan.

## validation

- L0: `npx tsc --noEmit` after each edit batch.
- L1: `npx tsx experiments/route_skip_check.ts`, `radio_model_check.ts` (direct weather/obstacle/distance
  anchors), `packet_order_check.ts` (inverted arrivals never regress state), `drone_check.ts` (buffer,
  dispatch and round trip), `space_radio_check.ts` (10..20 s orbit RTT, 1..5× weather, ~2% blackout),
  and `channel_selection_check.ts` (forced/AUTO selection, HOLD and recovery).
- L2 at plan completion: `npm run build`.
- Manual pass list:
  - RTT pill and comms gauge show a direct-link value: single-digit seconds near the tower in clear
    weather, tens of seconds in dust, growing behind ridges (WX/OBS readouts move).
  - Click a distant waypoint: DIRECT amber, SPACE violet, and DRONE green transmission markers match
    the channel in the queue and log; telemetry uses the same channel colour. Unavailable forced modes
    show HOLD/WARN and release over that same channel when it returns.
  - Switch AUTO / DIRECT / DRONE / SPACE: AUTO follows direct → drone after 3 s in good dust weather →
    space; forced modes do not silently fall back. Direct recovery flushes held direct reports.
  - Launch a drone manually and verify its outbound/return path, batched command arrival, buffered report
    return and one-oldest-drop behavior at capacity.
  - Space chart: focus PLANET-PLANET vs WITH SPACE WEATHER on the same plot; SPACE mode highlights the
    weathered series, 10..20 s baseline varies with orbit, and blackout appears as a gap/NO SIGNAL.
  - Drag a waypoint mid-flight: the newest command wins; a stale late arrival logs RX_DISCARD and never
    reverts the route.
  - Light chart RTT line and per-Sol calendar cards equal current geometry × that Sol's weather; legend
    reads 0..200 s.
  - No console errors; frame rate stays smooth at 100× with a full downlink stream.
