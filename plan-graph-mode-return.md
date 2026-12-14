# plan: route graph, point editing and RETURN

Scope: `prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript` only.
Source of truth for intent: `draft/draft.md` (click to set destination, move route points, automatic send,
rover discards old commands and keeps solved progress, RETURN home).

The graph is a reusable map of routes, separate from the ordered task sent to the rover. `append` and
`direct` keep their current behavior unless a change is stated below.

Status: slices 1-3, bridge action and one-network merge are implemented — model/geometry/path queries,
Earth-known route compilation and graph RETURN, editable net UI, explicit Bridge, and one `RouteGraph`
holding commanded legs, junctions and confirmed trail. Graph mode marks endpoints, forks and bends over
15° but leaves straight-through degree-two nodes implicit; Bridge keeps all node markers visible for
explicit picking. Screen-space node/edge picks stay constant at 260, 512 and 1024 CSS px; a node press navigates
and a drag beyond 4 CSS px moves it. Covered by `experiments/graph_check.ts` and
`experiments/graph_engine_check.ts`. Manual review remains.

## 0.9 Graph mode and route architecture

### Click modes and net seeding

- Three click modes: `append`, `direct`, `graph`. `append` and `direct` behave exactly as today.
  Switching mode never transmits by itself; the next map click uses the selected mode.
- The net is Earth's reusable route map. It starts empty except:
  - a stable HQ node at the base station;
  - a rover anchor node at the rover's reported position, added only when it is farther than
    `MIN_SEED_SEPARATION_PX` (16 px) from HQ, joined to HQ by a planned edge.
- One network holds every path. Operator-planned legs (append/direct destinations and graph clicks),
  graph junctions, and the driven trail all live in the same `RouteGraph`; append/direct keep their task
  semantics, but their geometry is stored in the net rather than in a second structure.
- A graph click with no reachable attachment creates a direct planned spur from the nearest net node to
  the destination. On a fresh net that is the rover anchor (HQ when no anchor was seeded), so the first
  click routes from where the rover is instead of from nowhere.

### Routing and editing behavior

- A graph click away from the net creates a destination node and attaches it at the **closest point on
  the net**, inserting a junction inside a segment when the projection is interior. An off-net rover joins
  at the closest point on the net by the same rule. This supersedes the earlier "lowest estimated total
  travel time" attachment: the operator expects a predictable snap to the nearest line, and under the
  uniform first model the cost optimum is always a vertex, so the two rules differ exactly when the
  closest line point is interior. A click on a node or edge navigates there without a new spur.
- An off-net rover connects directly to the nearest position on the net (an edge interior is allowed),
  inserting a junction inside a segment if needed. The connector is an explicit planned, unconfirmed leg,
  not a claimed driven trail; its estimated cost is shown and the command takes effect on receipt.
- An off-net start and goal must use at least one net edge: fly to a node, travel the net, fly to the
  destination. A start or destination already on the net may leave or arrive directly (partial-edge
  travel), so a route never detours to an endpoint for its own sake. Under the uniform first model an
  interior attachment is optimal only for an on-net endpoint; richer per-class speeds later make
  interior attachments meaningful.
- Estimates use only information available to Earth. Unknown ground uses a stated assumed speed, never
  hidden true terrain or future observations.
- Insert on a segment uses modifier + click with magnetic snapping to the closest point on the line.
  A preview is shown and the hit test uses a screen-space radius. Plain hover near a line never inserts
  a point or changes the ordinary click action.

### Graph model and geometry

- Owner `sim/graph.ts`: nodes `{ id, x, y }`, edges `{ id, a, b, polyline, status }` with stable ids and
  provenance `planned` or `confirmed`. HQ is a stable node. Edge geometry is a polyline so a confirmed
  curved path can be represented; a planned straight leg is a two-point polyline. A graph edge is not
  automatically a driven trail, and two crossing lines do not create a connection.
- Exact-position deduplication happens at creation only. There is no tolerance-based merging: near
  points, overlapping edges, shared junctions and intersecting-but-unconnected edges stay distinct.
- Deleting a node removes its incident edges and never joins the neighbours with a new edge. Moving a
  node moves its incident edges. No edit invents confirmed travel or new connectivity.
- Inserting on an edge splits it at the perpendicular projection clamped to the segment, then picks the
  minimum-distance segment. The split preserves geometry, direction, status and total cost, reuses an
  endpoint when the projection lands on it, and never creates a zero-length edge. Ties break
  deterministically.
- The same nearest-geometry primitive serves off-net joining and the insert-on-edge operation. UI
  hit-testing uses a screen-space radius; snapping/merging tolerance is a separate map-space policy and
  never depends on zoom.

### Task and execution

- A task is an ordered sequence of visits, independent of graph node ids. Each visit has its own id: the
  same node may occur more than once, and a return over solved nodes is not skipped. Unchanged
  outstanding visits keep their ids across command revisions so delayed solved reports still work;
  deliberate revisits get fresh ids. Graph edits never rewrite an already transmitted payload.
- A command payload is a snapshot of ordered coordinates. In-flight packets are immutable.
- The rover executes from its **actual** position to the first payload point. Earth plans from
  `lastReported` plus `prediction.stateAtArrival`; it never reads `trueRover` or future telemetry.
- An off-net start projects the estimated position to the nearest net point; the payload starts at that
  join and the connector (estimated position -> join) is drawn planned and unconfirmed. When the
  prediction is wrong the rover simply drives from where it is to the join — no special case, and the
  prediction is never described as the actual position.
- Only downlinked odometry establishes confirmed travel: each new stretch of the reported trail is
  folded into the net as `confirmed` edges (dense points fold into segments of at least
  `CONFIRMED_PATH_MIN_SEG_PX`), and the trail's start is joined to the existing net so the driven path
  stays connectable. Planned and confirmed knowledge stay visibly distinct.

### Edits while a command is in flight

- Net edits mutate Earth's graph only; they never alter packets already sent.
- When an edit changes the compiled rover task, a replacement command is sent under the existing ordering
  rules (newest id wins; a stale arrival is `SUPERSEDED`). Drag edits are throttled.
- An edit that changes only off-route net geometry sends nothing.
- The UI shows pending uplinks and draws planned net, active task and confirmed trail as distinct layers.

### Disconnected net

- The planner returns `PATH` or `NO_PATH` with a reason. `NO_PATH` logs a WARN, sends nothing and shows
  on-map feedback.
- A separate **bridge** action inserts an explicit planned edge between the reachable component and the
  destination's component. It is an operator decision and renders unconfirmed.
- An empty net, disconnected components and a missing route to HQ never fabricate a graph path.

### Planner

- A pure graph/query layer builds routes; UI and engine call it rather than implementing topology or
  shortest-path rules themselves. Graph mutation, route finding, task compilation and telemetry ingestion
  have named owners.
- Net travel uses Dijkstra over edge length divided by a stated assumed speed (uniform assumed speed
  first), between the two closest-point attachments. Ties break deterministically. A start and goal that
  snap to the same net point carry no net travel, so the route then traverses one full edge instead.
- Route finding never queries hidden ground truth, and never allocates in a physics/render frame loop;
  results update on edits or new data.

## 0.10 RETURN per click mode

- `direct`: abort the task by command and drive straight to HQ (unchanged).
- `append` / UI `route`: keep the queued-return intent — finish the current route before returning; the
  lowest estimated-time known path from its end to HQ replaces history retrace when graph routing is
  available. Edits, STOP, mode changes or another RETURN cancel or update the queue explicitly.
- `graph`: retain the net, replace the current task when the command reaches the rover, and navigate from
  the usable predicted start to HQ via the lowest estimated-time eligible path. HQ is a graph
  destination; RETURN is a task-replacement operation.
- A direct connector to the nearest net position is permitted and shown unconfirmed. History retrace is
  an alternative only when continuity to both start and HQ is established: the capped `reportedTrail` can
  lose its beginning and cross itself, so it is never asserted complete.
- Repeated RETURN, delayed or reordered packets, a changed position during OWLT, link loss and a rover
  already at HQ stay well-defined. The net survives return; replacement packets use distinct visit ids
  for intentional revisits and keep the stale-command ordering guard.

## Implementation slices

1. Graph model, geometry, split and path queries as an independently testable module with stable ids;
   cover invariants before any UI.
2. Compile routes into command snapshots from Earth-known state; wire graph mode and graph RETURN;
   handle delayed telemetry, progress reconciliation and no-path without leaking truth.
3. Graph/route insertion UI, previews and edit feedback; keep the append/direct controls usable.
4. Later: tolerance-based merging, richer cost models and session persistence, after their semantics are
   specified. No saving without a version/reset policy.

## Validation

From the prototype directory: `./node_modules/.bin/tsc --noEmit`, `npm run build`, and
`npx -y tsx experiments/route_skip_check.ts` (existing append/direct/return behavior must stay green).
Add failing assertions, not just logged metrics, in targeted graph/route checks.

- Geometry: perpendicular projection inside/outside endpoints, zero-length segments, polyline splits,
  total length preservation, endpoint reuse, deterministic ties, screen hit radius at different zooms.
- Topology and costs: branches, cycles, disconnected components, crossings without a junction, fastest
  estimated attachment versus nearest projection including an optimum inside an edge, partial-edge
  starts/goals including same-edge routing, deterministic ties, insert/remove/move without fabricating
  connectivity or confirmation. Changing hidden terrain alone must not change an estimate.
- Execution: start at HQ / direct-mode leg / mid-edge with no stale-head detour; intentional repeated
  visits are not dropped while already-solved visits in a revision still are; a split/edit while a
  command is in flight does not alter its payload; the planner never consults undisclosed truth.
- RETURN: each mode, repeated press, rover already home, missing/capped/discontinuous history,
  disconnected HQ, path over a loop, delayed telemetry, position drift, packet reorder and link loss;
  direct connectors visible and unconfirmed.
- Manual: view/edit a branched net, preview and insert on a segment at several zoom levels, verify
  straight degree-two nodes have no diamonds while endpoints/forks/bends do, and confirm Bridge shows all
  pickable nodes. Click a node to navigate without moving it and drag only after a deliberate gesture,
  navigate from HQ and mid-edge, observe distinct planned/confirmed/active routes during OWLT, clear
  no-path feedback, and confirm the existing direct/append controls still work.
