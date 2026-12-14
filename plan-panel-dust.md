# plan: solar exposure, rover panel dust and wind clearing

Scope: `prototype/planetary-rover-latency-simulator/gemini-4-neon-xh-TypeScript`.

Atmospheric dust opacity remains the shared weather input: it attenuates daylight and increases direct-radio delay. Solar-panel dust is separate, persistent rover state so a gust or a weather change does not instantly reset the panel.

- `RoverState.panelDust` is fractional coverage in `[0, 1]`, starts clean, and travels through cloned, predicted and downlinked rover states.
- Coverage increases at `0.00022 × dustOpacity` per simulation second. A repeatable afternoon gust peaks at 14:24 local Sol time and clears `0.00012 × gustStrength` coverage per second; coverage is clamped to `[0, 1]`.
- Solar output retains its existing chassis-wear penalty and adds a panel transmission factor of `1 - 0.55 × panelDust`.
- Telemetry compares reported and predicted panel dust so delayed measurements remain distinct from the forecast.

Validation: from the prototype directory, run `npx tsx experiments/solar_dust_check.ts`, `npx tsc --noEmit`, and `npm run build`. The experiment covers weather-to-light attenuation, deposition, gust clearing, bounds and reduced solar output.
