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
- weather: `getWeatherFactor(simTime)` in `solar.ts` — exponential map of the existing per-Sol dust
  opacity `τ ∈ [0.04, 0.42]` onto `[1, 50]`: `50 ** ((τ - 0.04) / 0.38)`. Anchors: τ=0.04 → 1× (clear,
  rare), τ=0.17 → 4× (average, LIGHT_HAZE boundary), τ≈0.30 → 20× (bad, DUST_VEIL), τ=0.42 → 50× (max,
  rare). Constant within a Sol, so the light calendar can forecast it per Sol.
- obstacle: relief-only loss read back from the baked predicted RF map:
  `reliefDb = max(0, (RF_TX_BASE_DBM - fspl(d)) - predictedDbm(rover))` with the same
  `fspl(d) = 20*log10(1 + 0.32*d)` curve the map was baked with. `obstacle = 2 ** (reliefDb / 12dB)` —
  a grazing small hill (~13 dB diffraction) ≈ 2.2×, matching the draft's worked example
  (1.8s × 5.1 × ~2.1 ≈ 20s). As relief loss eats the link margin the factor climbs steeply; below
  `RF_BLACKOUT_THRESHOLD_DBM` the link is down and the message is held (effective delay = ∞).
- RTT = 2 × owlt (symmetric medium). weather × obstacle can push a one-way delay into minutes in the
  rare worst case — intended ("up to infinity").
- Hold rule: an uplink command transmitted while the link is down gets `arriveAt = Infinity`; when the
  link comes back the engine re-stamps `arriveAt = now + owlt(current geometry)` before delivery. Downlink
  is never emitted while the link is down (unchanged: counted as LOS drop).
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
  - held packets render parked at the base station, dim.
- Minimum visual presence: every crossing lives at least 1.0 s of real screen time (× simSpeed when the
  clock runs faster), because a low-latency flight at high zoom would otherwise flash by within a single
  frame. One pulse per crossing — held commands restamp in place, never re-spawn — and packets parked
  in queue draw as a dim dot at the station instead of a moving circle.
- MapViewport keeps only the call inside its draw pass.

## 0.6 messenger drone channel

- Availability: direct link down AND weather factor ≤ 4× (good weather). Flight time is
  distance-proportional: `50s * d / MAP_DIAG` one way (full map span = 50 s ≈ 14.5 px/s, comfortably
  faster than the rover).
- One drone mission = round trip: out with every pending uplink command (batched at launch), back with
  the telemetry buffered while the link was down (bounded buffer, oldest dropped).
- AUTO launches when the link has been down ≥ 3 s, weather good, drone idle. Manual DRONE mode launches
  on demand and refuses with a WARN log when weather is bad.
- Animation: a drone marker and flight path in `radioWaves.ts`, visually distinct from radio dots.

## 0.7 space radio channel

- Planet-planet round trip per `prototype/space-latency/conclusion.md`: `roundTripAt(t)` with
  `signalSpeed = 0.4 AU/s`, orbits rA = 1 AU, rB = 3 AU → separation 2..4 AU → RTT 10..20 s (draft
  minimum 10 s). Planets are not drawn — accepted simplification for this game mode (conclusion.md).
- Space weather factor: deterministic bands over slow sines — mostly 1×, up to 5×, blackout rare
  (~2% of time) — applied multiplicatively to the planet-planet RTT.
- Plot per conclusion.md: one canvas, two series (planet-planet RTT, total RTT with space weather),
  switched by buttons; the active transmission type highlights its series.

## 0.8 channel selection

- Modes AUTO / DIRECT / DRONE / SPACE as buttons in the comms panel. AUTO resolves per message:
  direct up → DIRECT; else weather good → DRONE; else space link up → SPACE; else HOLD until any
  channel opens. Manual modes force a channel; an unavailable channel holds the message with a WARN log.
- Every packet records its channel: animation colours by channel, log lines name it.

## not in this plan

- draft open questions (low priority, optional settings): diffraction behind narrow mountains beyond the
  baked relief model, mid-flight signal re-simulation as the rover moves.
- draft "then": light-vs-weather dust accumulation with wind clearing, radio-strength map refinement —
  separate plan.

## validation

- L0: `npx tsc --noEmit` after each edit batch.
- L1: `npx tsx experiments/route_skip_check.ts` (engine touched), `npx tsx experiments/radio_model_check.ts`
  (weather anchors τ=0.04→1×, τ=0.17→4×, τ=0.42→50×; obstacle 0 dB→1×, 13 dB→~2.2×; full-span distance →
  2 s), `npx tsx experiments/packet_order_check.ts` (inverted arrivals never regress
  `lastReported.simTime`; stale command arrival never re-loads an old route).
- L2 at plan completion: `npm run build`.
- Manual pass list:
  - RTT pill and comms gauge show a direct-link value: single-digit seconds near the tower in clear
    weather, tens of seconds in dust, growing behind ridges (WX/OBS readouts move).
  - Click a distant waypoint: amber uplink dot travels base → rover; sky downlink dots stream back
    continuously while the link is up; queue ETA counts down, shows HOLD while the link is down and
    resumes when it returns.
  - Drag a waypoint mid-flight: the newest command wins; a stale late arrival logs RX_DISCARD and never
    reverts the route.
  - Light chart RTT line and per-Sol calendar cards equal current geometry × that Sol's weather; legend
    reads 0..200 s.
  - No console errors; frame rate stays smooth at 100× with a full downlink stream.
