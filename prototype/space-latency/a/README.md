# Space latency laboratory

The orbit radii are in arbitrary units. The outer-planet period slider sets how many simulation seconds the outer planet takes for one orbit (default 60 s). The inner planet's period follows Kepler scaling, `inner = outer × (r_in / r_out)^1.5`, so it is shorter. Changing the period only changes the animation: it never changes delay calibration or weather. Changing it mid-playback keeps both planets at their current positions. The separate signal-speed slider sets the clear-weather propagation speed and updates the minimum delay calibration. Animation speed changes the passage of simulation time, including both orbit and signal animation. At 1×, one simulation second is one real second.

Suggested workflow: set the period for a good animation, then tune the desired minimum and maximum delay, then adjust the weather factor. None of these steps moves the planets or changes the other calibrated delays.

For radii `r1 < r2`, the closest and farthest center-to-center distances are `r2 - r1` and `r1 + r2`. Calibration uses:

```js
const distanceFactor = desiredMinDelay / (r2 - r1);
const maxWeatherFactor = desiredMaxDelay / ((r1 + r2) * distanceFactor);
const roundTripDelay = (distance, weatherFactor) => distance * distanceFactor * weatherFactor;
const oneWaySignalSpeed = 2 / (distanceFactor * weatherFactor);
```

The desired maximum is constrained to at least the clear-weather delay at maximum separation; weather ranges from 1 to the calibrated maximum (capped at 20). Changing the clear-weather signal speed or maximum weather factor adjusts the corresponding desired delay. Changing the current weather factor only changes the total delay, not the desired minimum or maximum. Weather is a constant selected value, not a weather simulation. The chart forecasts distance, clear-weather delay, and delay at the selected weather factor over the next 120 simulation seconds. The distance axis is on the left and delay axis is on the right.

The displayed delay is the instantaneous center-to-center round-trip estimate, suitable for the game model. The message animation instead propagates an expanding circle from the fixed launch point, intersects the nearest edge of a moving planet, and launches a return wave from there. Consequently its measured trip time can differ from the estimate. Changing parameters during a flight affects its subsequent propagation. Sending again replaces the current example message.

## Source map

- `model.js` — orbit periods, calibration, delay, and signal propagation formulas, plus `applyChange` for slider edits.
- `controls.js` — sliders, calibration wiring, and JavaScript settings export.
- `visuals.js` — orbital map and forecast chart.
- `main.js` — boot, playback, and coordination.
- `style.css` — layout and visual styling.

Run the model checks with `node prototype/space-latency/test-model.js`.
