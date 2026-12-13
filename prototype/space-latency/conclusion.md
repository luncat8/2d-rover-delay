
visually ok planet speed like 60s period cause signal slower then planet... so i suggest to not draw signal as realistic circles (and not draw space map in this early version unless it need), because animation of planet has unrealistic speed and just orient on math formula that give waves of distance between planet and assume signal travel exact this distance without calculating what planets move between signal start and arrive. this is acceptable simplification in this game mode with fast planets.
i suggest in rover game use only plot of roundtrip planet-planet and total plot with weather factor on same canvas. and switch them with buttons and with actual transmission type changed by HQ/rover.

suggested math by LLM:

// ---------- Round-trip signal model (pure functions, no DOM or globals) ----------
const OUTER_PERIOD_S = 60; // seconds for the outer planet's orbit at planetRate = 1

function orbitalPeriod(r, rMax) {
  return OUTER_PERIOD_S * Math.pow(r / rMax, 1.5);
}

/**
 * Signal round-trip time (seconds) at simulated time t.
 * @param {number} t            simulated time in seconds
 * @param {object} opts
 * @param {number} opts.rA      orbit radius of planet A (AU)
 * @param {number} opts.rB      orbit radius of planet B (AU)
 * @param {number} [opts.planetRate=1]    planet speed multiplier
 * @param {number} [opts.signalSpeed=1.0] signal speed (AU per simulated second)
 */
function roundTripAt(t, { rA, rB, planetRate = 1, signalSpeed = 0.4 }) {
  const rMax = Math.max(rA, rB);
  const TA = orbitalPeriod(rA, rMax);
  const TB = orbitalPeriod(rB, rMax);
  const thA = (2 * Math.PI * t * planetRate) / TA;
  const thB = (2 * Math.PI * t * planetRate) / TB;
  const d = Math.sqrt(rA * rA + rB * rB - 2 * rA * rB * Math.cos(thA - thB));
  return (2 * d) / signalSpeed;
}

/**
 * Samples the round-trip time over [tStart, tEnd].
 * Returns { times, values, min, max } with Float64Arrays of length samples + 1.
 */
function roundTripSeries({
  rA, rB,
  tStart = 0,
  tEnd,
  samples = 200,
  planetRate = 1,
  signalSpeed = 1.0
}) {
  const times = new Float64Array(samples + 1);
  const values = new Float64Array(samples + 1);
  let min = Infinity, max = -Infinity;

  for (let i = 0; i <= samples; i++) {
    const t = tStart + ((tEnd - tStart) * i) / samples;
    const rt = roundTripAt(t, { rA, rB, planetRate, signalSpeed });
    times[i] = t;
    values[i] = rt;
    if (rt < min) min = rt;
    if (rt > max) max = rt;
  }
  return { times, values, min, max };
}

