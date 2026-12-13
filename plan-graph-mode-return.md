# plan: graph mode — 3rd click mode, reusable route nets, RETURN as a plain point

Draft: the map keeps a persistent net of nodes and driven segments that routes reuse. Adding a
point attaches it to the net at its nearest position instead of extending a linear tail, and
returning to HQ is not a special command — it is adding a point at the HQ position.

## 0.9 graph mode (third click mode: append | direct | graph)

- The click-mode control gains `graph` beside `append` and `direct`.
- Net model: nodes (map points, deduplicated by position) and edges (known segments between
  nodes). A route is a path through the net. Routes persist and are reused across commands —
  keeping and reusing nets is part of the gameplay.
- Adding a point in graph mode:
  1. search for the nearest position on the existing route/net — not the end of the route;
  2. move to that position along existing points (no new straight cut across unknown ground);
  3. create a new node there if the position is not already a node;
  4. proceed from that node to the newly added point (new edge), which becomes the route head.
- New points therefore spur off the net at its closest point rather than appending to the tail.
- Route join (needed by `route` mode today, formalized by the net): when a new route branches
  from HQ or from nodes created in direct mode, the rover must search through the existing route
  from the position it is actually at — join at the nearest reachable point and proceed from
  there. It must never be dragged back to old points at the route head first. Known gap: the
  active segment always starts at `route[0]`, so a branch added while the rover is elsewhere
  sends it to stale points before the new work begins.

## 0.10 RETURN per click mode (HQ is just a point)

- Returning to HQ is not a special case: it is "add a point at the HQ position" and route to it.
  The net absorbs HQ like any other node.
- `direct` mode: abort the current task and move straight home.
- `route` (append) mode: add the return as a command after the route's end point — the current
  route finishes first — then find the fastest path home through points.
- `graph` mode: keep the route points (the net is never cleared), abort the current segment,
  then find the fastest path home through points.
- "Fastest path home through points" is a path over known points (net edges, confirmed history);
  where no net segment is known, the confirmed-history retrace is the fallback so the trip never
  shortcuts across unvisited ground.
- Returning never deletes the route: the net survives the trip and is reused next time.

## later: better graph manager

- Tolerance-based node merging, net visualization, path-cost metrics (distance, terrain, RF),
  route editing (insert / split / remove nodes), persistence across sessions.
