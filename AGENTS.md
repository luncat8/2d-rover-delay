# AGENTS.md

these are not strict rules, use best.

## main style (keep prototypes/ style as is)

- use a single tab indentation. LF end.
const $ = id => document.getElementById(id);
- avoid deep nesting of braces { } and long if-else; flatten with early returns, helper functions, or flat data tables.
- avoid duplication of code.
- avoid allocations in the hot path (per-frame loop, sim, render): no new {}, [], object literals, closures, or string concat in the frame loop; reuse preallocated buffers / typed arrays / scratch objects; allocate once at setup, mutate in place per frame.
- comments say why and decisions only. what-code-does belongs in names.
- 0-2 comments per function is normal. 3+ usually means names or structure are wrong — rename or restructure, don't comment.
- no banners, no commented-out code, no TODOs in code — that goes to plan or findings instead.

good:
	// 2x step: halves samples, still >60fps (plan 0.3, log 11-02)
not good:
	// increment i
	// loop over items

- no legacy support, no old versions, no outdated browsers, no leftovers and no over protecting from unreal edge cases. we need clean architecture.

good:
obj.action(obj.data)
obj.data.action()

not good:
getObj().data().action()

## runtime

- file:// friendly, classic <script> tags, no modules, no build.
- guard module.exports so files also run under node.
- no internet links: vendor any lib as a local js file.

## architecture

- index.html defines script load order. plain top-level globals, no per-file IIFE, no modules.
- one composer file owns root, $, shared objects and the boot tail. it implements nothing.
- feature files own their state and DOM refs. never reach into another file's internals.
- shared code gets a named owner. no junk drawers: no state.js, utils.js, misc.js, common.js.
- no definition-time cross-file reads: other files' code is called from inside functions only.
- top-level names must not collide with index.html ids (window[id] binding). check before adding any global. on collision: rename the newer binding; collision patterns -> findings.

## files

- every source file starts with a 1-2 line header:
	// owns: input handling and rebinding
	// edit for: key maps, bind changes
- relevance is decided from head -12. never read a full file just to learn what it is.

- keep this map updated when ownership changes:
	main.js — owns boot/wiring only. edit for load order, boot, wiring.
	ui.js — owns <ui concern>. edit for <ui changes>.
	prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript/src/App.tsx — owns application snapshots and panel wiring. edit for top-level controls and refresh.
	prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript/src/components/CommsLogPanel.tsx — owns channel status, dispatch controls and comms log. edit for queue and radio UI.
	prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript/src/components/LightCalendarPanel.tsx — owns light-calendar forecasts and latency charting. edit for direct/space RTT series.
	prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript/src/components/MapViewport.tsx — owns map rendering and pointer gestures. edit for graph hit targets, gestures and overlays.
	prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript/src/sim/engine.ts — owns rover simulation, radio routing and graph task compilation. edit for channel delivery, graph actions and telemetry.
	prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript/src/sim/graphHitTesting.ts — owns screen-space graph pick radii and gesture thresholds. edit for display-size conversion.
	prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript/src/sim/messengerDrone.ts — owns drone mission timing and outage telemetry buffer. edit for availability and payload handoff.
	prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript/src/sim/radio.ts — owns direct, drone and space radio timing models. edit for channel delay formulas.
	prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript/src/sim/radioWaves.ts — owns channel-coloured radio and drone animations. edit for transmission visuals.
	prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript/src/sim/types.ts — owns simulation state and packet contracts. edit for shared data shapes.
- new code goes to its owner, never appended "because the file is already there". no owner exists -> new file + header + map entry.
- Keep files under ~600 lines where practical. Go beyond that only with a reason
- moves are pure moves: contiguous ranges, snap to enclosing declarations, no behavior change.
- refactor or dedup mixed into a move = defect. separate plan, record the idea as a finding.

- findings-pitfalls.md — notes and pitfalls for LLM agents.
- skills/ — write if found a good way to do something.
- archive/ — implemented plans, worklogs.

## plans

- plan*.md is NOT the implementation log. final plan = standalone design artifact, written as if implemented today: no references to chat, to what was tried, or to what was done. usable for a fork or reimplementation.
- plan numbers (0.1, gui.1) identify subjects, not version or execution order. ok to continue old numbers by subject and implement in any useful order.
- drafts (0.1.x-draft.md) — human thoughts about goals and design. user prompts may be stored as drafts to keep a reference of the global task.

## worklogs


## experiments

- experiments/ — node measurement scripts.
- logs are machine format: fixed keys, fixed units, one line per metric.
	fps_pre=58 fps_post=61 step=2x plan=0.3
	a log a human must parse is a defect.
- comparison = a ~15-line node script: diff two logs by key, flag |delta| > 5%. conclusion (1 sentence + numbers) -> findings, raw stays in logs.
- keep only runs that produced a decision. prune the rest when the plan closes.

## Validation

Scope = blast radius of the change. Never "run everything to be safe".

| Level | What | When | Cost |
|---|---|---|---|
| L0 | `node --check` on changed scripts | Every edit batch | Seconds |
| L1 | Targeted smoke of the touched area (e.g. `dom_smoke`) | After a behavior change or a code move | Short |
| L2 | Full suite + manual pass list | Plan completion, handoff, or shared/boot files touched | Long |

- Leaf file touched: run L1 at most.
- Shared or boot file touched (`index.html`, script load order, global namespace, composer, event bus): run L2.
- A previous stage's validation still stands until something it covers changes. Do not rerun to feel safe.
- Batch checks at checkpoints. Never run per file inside one move. Running the full suite is wasted CPU.
- Manual pass list (look, sound, feel, interaction) lives in the plan.
- commit must be logical change that passes L0 and L1 on its own (keeps `git bisect` reliable).

## workflow

before make decision - ask user.
make suggestions, think about how this will be in gameplay.
if something not clear or missing - ask.
before end report you ask is all ok and suggest continue or finish.
we make sci-fi simulation, no cartoons, no fighting, do not scarify atmosphere to gameplay and gameplay to balance
ask using toolcall, stop tag cause end of session so you do it only after all current task done and after prompt for next session prepared


## sandbox

- git push returns "Invalid username or token" is ok, no need to investigate or report - i will apply manually

## current workstream



## housekeeping

- this file is editable law: a rule that produced a bad outcome gets fixed in place, never worked around.
- prune dead rules when a plan closes.
