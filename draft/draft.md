
# my idea (keep changes minimal, and short)

user control rover on distant planet
there is some delay, changing slowly 10s .. 100s between user send command and rover receive it and send video signal back.

## rover

engine
max speed on flat 1px/s
max safe 4px/s

battery 
solar charger
radio


### heightmap

- heightmap 512 * 512, typed array (Float32Array), values 0...1
default is 0.5 +-0.2  2d simplex-like noise

render scale to screen, keep aspect

### GUI

- simulation speed 1 ... 100x
- click to set destination
- move route points on map, automatic send. rover discard old commands as soon as receive new

#### view

charge level
power of each equipment 

last reported and predicted at time of current signal reach it


