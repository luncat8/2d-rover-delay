// owns: boot/wiring only, $ and shared S
// edit for: load order, boot, wiring
const $ = id => document.getElementById(id);
const S = { now: 0, speed: 20 };

terrainInit();
linkInit();
uiInit();
