
keep changes minimal, and short, separate github commit


# my idea

- user HQ control distant rover R1 on the planet surface

## signal system and round trip:

- there is some delay, between user send command and rover receive it and send data signal back with position report of position, status, possible not yet implemented features like video.

rover continue movement with updated task (do not restart task, see time stamp, think how better to implement)

draw rover: 
- last reported position
- predicted position (where should be according to last reported position + plan)
- debug : real position (can be hidden in game settings).
same for status data (battery charge, etc)

animate radio messages: from HQ to rover, back, and also rover's reports with some frequency like 1/4s irl after last message to visualize it is active. real messages go more frequent to better visual. think how to make it smooth/interpolate animation.

use time stamp or sequential num to skip out of order messages.


### direct radio:

depends on:
- distance 0...2s across map
- map obstacles, relief drop connection speed up to infinity, think good about formula
- weather. clear 1x (no change, rare). average factor 4x slower then clear. bad weather ...20x. max weather factor 50x = rare.
example: 1.8s across map *5.1 near normal weather * obstacle_factor (behind small hill ~ HQ radio tower height ~ rover antenna height) = 20s

open questions (low priority, next version, optional in game settings):
- radio diffraction behind narrow mountains
- simulate signal during time because rover movement and environment changes VS once calculated then send like straight message

### messenger flying drone

if signal lost and weather is good - possible to deliver message by flying drone. 50s across map

### space radio

depends on 
- distance to other planet. i suggest minimal planet-planet roundtrip is same as normal weather direct radio at medium distance, e.g. 10s
- space weather 1x = often ... 5x ... no signal = rare.

prototype/space-latency/conclusion.md


## rover

triangle 9px

engine
max speed on flat 1px/s
max safe 4px/s on flat ground. other conditions by obstacles map

mass, inertia, friction. breaking and starting = waste of energy.

battery 
solar charger
radio

end of route, no commands = stop.

### map

- heightmap 512 * 512, typed array (Float32Array), values 0...1
default is 0.5 +-0.2  2d simplex-like noise


obstacles map - cause lower safe level, less then this level - gradually increased wearing

render scale to screen, keep aspect

Show the lag, position reported and predicted position at the time of receive transmission


### GUI

- simulation speed 1 ... 100x
- click to set destination
- move route points on map, automatic send. rover discard old commands as soon as receive new. rover drop the rest of the old route immediately, know what points was already solved and what current segment


#### view

charge level
power of each equipment 

last reported and predicted at time of current signal reach it


## then

- light chart calendar.
- light vs weather, dust accumulation on rover and wind clear 
- radio distance from base station and view map of signal strength: predicted and measured. better heightmap vs radio signal strength

