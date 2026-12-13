# findings & pitfalls

## rover route progress (gemini-4-neon-xh prototype)

- A "solved" waypoint must be matched by **id plus position**, not id alone. Earth's plan keeps a point
  after the rover drove it (the downlink lags), so the operator can drag that same id somewhere new —
  position-only or id-only matching either re-drives finished points or ignores a legitimate new goal.
- `RoverState` clones share `solvedWaypoints` by reference. Never `push` into it in `stepRoverPhysics`;
  append by replacing the array (`[...old, item]`). Same rule for anything else added to `RoverState`.
- Pruning the Earth-side plan needs the *emitting* time of the telemetry packet, not the receive time: a
  point can be solved, re-planned, and solved again while two packets are in flight. Compare the command's
  `appliedAt` against `lastReported.simTime`.
- Returns/retraces must be sent with **fresh ids**. Reusing solved ids makes the rover skip its own trail.

## repo housekeeping

- The sandbox may drop `node_modules/` between turns. `npx tsc` then silently installs the wrong
  `tsc@2.0.4` package and prints a red banner instead of type-checking; also `cmd | head; echo $?`
  reports head's exit, not the compiler's. Re-run `npm ci`, invoke `./node_modules/.bin/tsc --noEmit`
  directly, and gate commits on its real exit code.

- `.gitignore` has no trailing newline; `printf ... >> .gitignore` glues the new entry onto the last line
  and silently drops it from the ignore list. Rewrite the whole file instead.
- The prototype `vite.config.ts` needs `server.allowedHosts: true` or the Arena preview host is rejected
  with HTTP 403 (the sandbox serves from a generated `*.e2b.app` origin).
- `MapViewport.tsx` is ~975 lines; the canvas draw loop keeps growing. Next plan should split the draw
  passes into `sim/` modules (moves only, no behaviour change).
