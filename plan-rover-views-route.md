# plan: three rover views on the map + route progress that survives a command update

Scope: `prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript` only.
Source of truth for intent: `draft/draft.md` ("draw rover: last reported, predicted, debug real" and
"rover continue movement with updated task (do not restart task) ... discard old commands, know what
points were already solved and what current segment").

## 0.1 rover views (map marker pass)

Three markers exist in the sim already: `lastReported` (Earth knowledge, T-OWLT), `prediction.stateAtArrival`
(Earth forecast at T+OWLT), `trueRover` (debug truth). They must read as three different things, not three
triangles on top of each other.

- shape: all three are the 9px triangle (draft). Reported = solid fill, predicted = translucent fill + dashed
  outline, real = thin outline only.
- colour: reported cyan (rose while over safe speed), predicted amber, real green (debug).
- label: one pill each, `RPT -Ns`, `PRED +Ns`, `REAL`. Pills are placed in priority order and pushed to a
  free corner when their default spot is taken by an earlier pill.
- collapse rule: a marker whose centre sits within 9 css px of a higher-priority kept marker is not drawn as
  a triangle. It becomes a 2px colour dot (dark ring) and contributes no label; the kept pill gains `=PRED`
  / `=REAL` so the collapse is quantified instead of silent. Priority: reported > predicted > real.
- toggles: `RPT`, `PRD`, `REAL` in the map ribbon. Drawing happens in one module so the rule lives in one place.

## 0.2 route progress (do not restart a solved point)

Defect today: a command arrival does `route = command.waypoints`. The operator plan still holds points the
rover already drove through (Earth learns about them only after the downlink), so the rover drives backwards
to re-solve them.

- rover records solved waypoint ids (`RoverState.solvedWaypointIds`, append-only, capped). Shared by
  reference between physics steps because it is copy-on-write — clones never push in place.
- command arrival filters out solved ids. The active segment (`route[0]`) is not solved yet, so it survives
  the replacement and the rover keeps rolling instead of stopping and restarting.
- Earth prunes a planned point only when a telemetry packet proves the rover solved it. Pruned points move
  to `doneWaypoints` and stay on the map as dim ticks, so the plan history stays readable.
- `RETURN` command (superseded in scope by `plan-graph-mode-return.md` §0.10, which splits RETURN
  per click mode): retraces the confirmed history trail (`reportedTrail`) as a transmitted payload —
  joined at the copy nearest the predicted position and never past the farthest point from the base,
  so a partially completed return continues home instead of unwinding, and a repeat press mid-retrace
  resumes from where the rover is. Fresh route ids (old ids are solved and would be skipped), base
  station appended last — the actual driven path, no straight-line shortcuts between plan points.
  The payload never enters the operator's editable plan: no waypoint circles, no route line. The trail
  stays dense because every telemetry packet carries the buffered odometry accumulated since the
  previous report. Per click mode: `direct` aborts the task and goes straight home; `route` (append)
  with a pending plan queues the return and fires it once Earth confirms the plan empty; an empty
  plan fires immediately.

## validation

- `npx tsc --noEmit`, `npm run build`.
- manual: plot 3 points, let the rover solve the first, move the last one mid-flight — rover must keep heading
  to the current target, never reverse. `REAL` marker must sit under the prediction while it is accurate and
  separate visibly when terrain slows the rover. `RETURN` must retrace history from the join point to
  the start plus base, leave the operator plan untouched, and continue home when pressed again mid-retrace.
