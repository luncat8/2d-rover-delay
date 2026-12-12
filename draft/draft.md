
# my idea (keep changes minimal, and short)

user control rover on distant planet
there is some delay,  round trip changing slowly 10s .. 100s between user send command and rover receive it and send video signal back.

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
- move route points on map, automatic send. rover discard old commands as soon as receive new. rover drop the rest of the old route immediately


#### view

charge level
power of each equipment 

last reported and predicted at time of current signal reach it


## next

- light chart calendar
- radio distance from base station and view map of signal strength: predated and measured. better heightmap vs radio signal strength





