// owns: headless checks for atmospheric light and persistent rover panel dust
// edit for: dust deposition, wind scouring and solar-output response

import {
  advancePanelDust,
  computeLocalSolarInsolation,
  getDustOpacityForSol,
  getPanelWindStrength,
  SOL_DURATION_SEC,
} from '../src/sim/solar';
import { cloneRoverState, createInitialRoverState, stepRoverPhysics } from '../src/sim/physics';
import { PlanetaryMap } from '../src/sim/terrain';

const clearSol = 1;
const stormSol = 4;
const clearNoon = (clearSol - 1) * SOL_DURATION_SEC + SOL_DURATION_SEC / 2;
const stormStart = (stormSol - 1) * SOL_DURATION_SEC;
const gustTime = stormStart + SOL_DURATION_SEC * 0.6;
const clearOpacity = getDustOpacityForSol(clearSol);
const stormOpacity = getDustOpacityForSol(stormSol);
const calmWind = getPanelWindStrength(stormStart);
const gustWind = getPanelWindStrength(gustTime);
const dustBefore = 0.25;
const dustAfterDeposition = advancePanelDust(dustBefore, stormStart, 100);
const dustAfterWind = advancePanelDust(dustBefore, gustTime, 100);
const dustAtCap = advancePanelDust(0.99, stormStart, 1e6);
const dustAtFloor = advancePanelDust(0.01, gustTime, 1e6);

const clearLight = computeLocalSolarInsolation(clearNoon, 0, 0);
const stormLight = computeLocalSolarInsolation(stormStart + SOL_DURATION_SEC / 2, 0, 0);
const map = new PlanetaryMap(4207);
const cleanStart = createInitialRoverState(map, clearNoon);
const dustyStart = cloneRoverState(cleanStart);
dustyStart.panelDust = 0.5;
const cleanStep = stepRoverPhysics(cleanStart, map, 0.1, true);
const dustyStep = stepRoverPhysics(dustyStart, map, 0.1, true);

const pass =
  stormOpacity > clearOpacity &&
  calmWind === 0 &&
  gustWind > 0.99 &&
  dustAfterDeposition > dustBefore &&
  dustAfterWind < dustBefore &&
  dustAtCap === 1 &&
  dustAtFloor === 0 &&
  stormLight < clearLight &&
  dustyStep.power.solarW < cleanStep.power.solarW;

console.log(
  `dust_tau_clear=${clearOpacity.toFixed(3)} dust_tau_storm=${stormOpacity.toFixed(3)} ` +
    `wind_calm=${calmWind.toFixed(2)} wind_gust=${gustWind.toFixed(2)} ` +
    `panel_dust_deposit=${(dustAfterDeposition - dustBefore).toFixed(4)} ` +
    `panel_dust_wind_clear=${(dustBefore - dustAfterWind).toFixed(4)} ` +
    `panel_dust_bounds=${dustAtFloor.toFixed(2)}..${dustAtCap.toFixed(2)} ` +
    `light_clear=${clearLight.toFixed(3)} light_storm=${stormLight.toFixed(3)} ` +
    `solar_clean_w=${cleanStep.power.solarW.toFixed(2)} solar_dusty_w=${dustyStep.power.solarW.toFixed(2)} ` +
    `pass=${pass}`
);
if (!pass) process.exit(1);
