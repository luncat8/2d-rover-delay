# Plan: route graph, point editing and RETURN

Scope: `prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript`.
Status: proposed design; choices below define graph routing and segment insertion. Resolve the remaining
open decisions before implementing behavior that depends on them.
The graph is a reusable map of routes, separate from the ordered task sent to the rover. Existing
`append` and `direct` behavior remains unchanged unless a change is explicitly agreed.

## Agreed routing and editing behavior

- A graph click away from the net creates a destination and chooses the attachment with the lowest
  **estimated total travel time**, not necessarily the point closest to the destination. Insert a
  junction inside a segment when needed. A click on a node or edge navigates there without a new spur.
- If the rover is off the net, connect it directly to the nearest position on the net, inserting a
  junction inside a segment if needed. This is an explicit planned, unconfirmed connector, not a
  claimed driven trail. Show the connector and its estimated cost; the command takes effect on receipt.
- Estimate travel time using only information available to Earth. Unknown ground must use an assumed
  speed or other estimate based on known data, never hidden true terrain or future observations.
- Insert on a segment with modifier + click and magnetic snapping to the closest point on the line.
  Show a preview and use a screen-space hit radius. Merely hovering near a line must not silently
  insert a point or change the ordinary click action.

## Open decisions

- Edits while commands are in flight: recommend graph-only edits change the Earth-side graph without
  mutating packets already sent; an active-task edit sends a replacement using existing command
  ordering rules. Show pending uplinks and distinguish planned from rover-reported routes.
- Graph lifetime: recommend retaining the net during the running mission, including RETURN and STOP;
  reset/new mission clears it. Browser reload persistence can follow separately.
- A disconnected net may have several components, and the nearest component may not connect to HQ or
  the destination. Decide whether the UI offers an additional direct bridge, a different component or
  a no-path result; do not silently imply disconnected components are connected.

## 0.9 Graph mode and route architecture

### Separate responsibilities

- **Graph:** stable node IDs and edge IDs, coordinates and connectivity. Edges represent traversable
  route geometry with explicit provenance/status: planned or confirmed by telemetry. A graph edge is
  not automatically a driven trail. Record enough geometry to represent a confirmed curved path;
  use a straight segment for an explicitly planned straight leg. Do not add a connection merely because
  two lines cross on screen. HQ is a stable node. Define whether existing direct/append legs become
  planned graph edges or only enter the graph after confirmation before wiring those modes in.
- **Task:** an ordered sequence of visits, independent of graph node IDs. Each visit has its own ID:
  the same node can occur more than once, and a return over solved nodes must not be skipped. Keep
  IDs for unchanged outstanding visits across command revisions so delayed solved reports still work;
  create fresh IDs for deliberate revisits. Graph edits never rewrite already transmitted payloads.
- **Execution and knowledge:** rover executes a snapshot of ordered coordinates and visit IDs via the
  existing command/telemetry protocol. Earth plans from reported telemetry and prediction at command
  arrival, not `trueRover` or future telemetry. Only downlinked odometry can establish confirmed
  travel; keep planned and confirmed knowledge visibly distinct. Resolve a clear rejoin when the
  prediction is wrong or the rover is in motion at command arrival; do not describe prediction as the
  actual position. Do not expose rover truth to the planner as an invisible shortcut.
- **Planner:** a pure graph/query layer builds routes; UI and engine call it rather than implementing
  topology or shortest-path rules themselves. Graph mutation, route finding, task compilation and
  telemetry ingestion have named owners. Rendering reads snapshots, never changes topology. Avoid
  graph rebuilding or search allocations in physics/render frame loops; update on edits or new data.

### Editing and geometry

- Support add/remove nodes and edges and explicit insertion into an edge. Inserting on an edge uses the
  closest point on its geometry: for each line segment clamp the perpendicular projection to its
  endpoints, then pick the minimum distance. Reuse an endpoint when the projection lands on it; avoid
  zero-length edges. A polyline edge is split at the projection, preserving its geometry, direction,
  status and total cost. Stable identities and deterministic tie-breaking prevent flicker and random
  topology changes. Treat degenerate segments explicitly.
- Use the same nearest-geometry primitive for off-net joining and the UI's **insert into route**
  operation, but keep their meanings separate from cost-optimized destination attachment: inserting a node on a line does not create a destination
  or move the rover; adding a branch creates a new leg. Provide a visible modifier-held hover preview of
  the projected position and the affected segment before insertion. Use a screen-space hit radius
  for selecting a segment; model snapping/merging tolerance is a separate map-space policy and must not depend on zoom.
- Deleting a node/edge or moving a node must not invent a confirmed shortcut or turn new geometry into
  confirmed travel. Do not silently join its neighbors with a new edge; show disconnection and update
  or invalidate affected tasks. Define explicit merge/overlap behavior before tolerance-based merging;
  near points, overlapping edges, shared junctions, and intersecting but unconnected edges are distinct
  cases. Keep initial exact-position deduplication separate from UI hit-testing.
- Integrate editing with existing waypoint drag/right-click interactions without making a plain click
  ambiguous. Label the modifier + click insertion gesture. Visualize the reusable net, selected node/edge, proposed branch and resulting route separately from the current
  rover route and historical breadcrumb trail.

### Routing and join

- Find minimum estimated-time paths on reachable edges using Dijkstra (or equivalent). The initial
  estimate is edge length divided by a stated assumed speed for each known/planned class, with a
  stated assumed speed for off-net legs. A uniform assumed speed is an acceptable first model; it
  reduces to shortest distance but still produces an estimate, not a promise of actual fastest travel.
  A future model may use only Earth-known terrain, speed, energy or RF information, including
  direction-dependent estimates. Never query hidden ground-truth terrain to score an unknown leg.
- For a graph click, minimize estimated total time: the off-net start connector if needed, the graph
  route from the join to the attachment, and the new direct leg from attachment to destination. Search
  reachable edge interiors as well as nodes; perpendicular projection alone is not always the best
  attachment when travel through the net has a cost. Specify and test the continuous-edge optimization
  and deterministic tie-breaking for the chosen cost model; do not approximate it silently with only
  vertices. Split the chosen edge and add the planned branch only after choosing the route.
- For a position on an edge, consider both endpoints with their partial-edge costs; a destination on
  the same edge also has a direct partial-edge candidate. This applies to the start and attachment, so
  a route does not first visit `route[0]` or unnecessarily reverse to an endpoint. Handle a rover at HQ,
  on a node, on a segment, or on a known direct-mode leg.
- If the rover's usable estimated position is off-net, project it to the geometrically nearest net
  position and create a direct planned connector, inserting a node if needed. Keep that connector
  distinct from confirmed travel and communicate that the actual rover position can differ at receipt.
  Empty net, disconnected components and no route to HQ require an explicit result rather than a
  fabricated graph path. Define numerical tolerances independently from rover arrival radius.
- Updating a task mid-flight must not force travel through stale route head points. A new command
  replaces the current task only when received; planning is based on Earth's prediction at arrival,
  not the hidden real position. Define how the actual execution joins the intended connector when the
  prediction differs, without exposing rover truth to Earth.

## 0.10 RETURN per click mode

- `direct`: preserve current behavior: abort the task by command and drive straight to HQ.
- `append` / UI `route`: preserve the queued-return intent: finish the current route before return;
  lowest estimated-time known path from its end to HQ may replace history retrace when graph routing
  is available.
  Specify whether edits, STOP, mode changes or another RETURN cancel/update the queue. Do not trigger
  an Earth-side decision from undisclosed `trueRover` progress: the current `routeEndReached()` check
  uses true state despite its Earth-confirmation description. Either queue the full return on the rover
  in the command or wait for confirmed telemetry, with the latency tradeoff explicit.
- `graph`: retain the net, replace the current task when the command reaches the rover, and navigate
  from the usable predicted start to HQ via the lowest estimated-time eligible path. HQ is a graph
  destination; RETURN is still a task-replacement operation, not necessarily identical to an ordinary add click.
- A direct connector to the nearest net position is permitted as described above; show it as unconfirmed.
  History retrace is an alternative only if continuity to both start and HQ is established. The current
  `reportedTrail` has a 1200-point cap, joins at a nearest sample and finally appends HQ; it can lose
  the beginning, encounter repeated crossings, or leave an unconfirmed gap. Never assert that it
  guarantees a complete retrace. If the chosen component is disconnected from HQ, apply the agreed
  disconnected-net policy once resolved; do not silently claim a graph path exists.
- Repeated RETURN, delayed or reordered packets, a changed position during OWLT, link loss, and a rover
  already at HQ must remain well-defined. The net survives return; a replacement packet gets distinct
  visit IDs for intentional revisits and retains the existing stale-command ordering guard.

## Implementation slices

1. Resolve the open decisions above; define explicit behaviors for mode switching,
   graph seeding, shared-node edits and uncertain joins. Inventory existing behavior and preserve its tests.
2. Add an independently testable graph model and geometry, split and path queries. Keep stable IDs,
   task visit identity and graph identity separate; cover invariants before connecting the UI.
3. Compile routes into command snapshots, using only Earth-known state, and integrate graph mode and
   graph RETURN. Address delayed telemetry, progress reconciliation and no-path without leaking truth.
4. Add graph/route insertion UI, previews and edit feedback. Keep current append/direct controls usable.
5. Later: tolerance-based merging, richer cost models and session persistence, after their semantics are
   specified. Avoid saving data without a version/reset policy.

## Validation

From the prototype directory: `./node_modules/.bin/tsc --noEmit`,
`npx -y tsx experiments/route_skip_check.ts`, `npx -y tsx experiments/radio_model_check.ts`,
`npx -y tsx experiments/packet_order_check.ts`, and `npm run build`. Add failing assertions, not just
logged metrics, in targeted graph/route checks. Keep existing behavior checks for direct and append.

- Geometry: perpendicular projection inside/outside endpoints, zero-length segments, polyline splits,
  total length preservation, endpoint reuse, deterministic ties, screen hit radius at different zooms.
- Topology and costs: branches, cycles, disconnected components, crossings without a junction,
  fastest estimated attachment versus nearest projection, including an optimum inside an edge,
  partial-edge starts/goals including same-edge routing, deterministic ties, insert/remove/move without
  fabricating connectivity or confirmation. Changing hidden terrain alone must not change an estimate.
- Execution: start at HQ/direct-mode leg/mid-edge, no stale-head detour; intentional repeated visits
  are not dropped while already-solved visits in a revision still are; split/edit while a command is
  in flight does not alter its payload. Prediction and planner never consult undisclosed truth.
- RETURN: each mode, repeated press, rover already home, missing/capped/discontinuous history,
  disconnected HQ, path over a loop, delayed telemetry, position drift, packet reorder and link loss;
  direct connectors are visible and remain unconfirmed. Cover queued-return changes and telemetry
  confirmation semantics.
- Manual: view/edit a branched net, preview and insert on a segment at several zoom levels, navigate
  from HQ and mid-edge, observe the distinct planned/confirmed/active routes during OWLT, and verify
  clear no-path feedback and existing direct/append controls.
