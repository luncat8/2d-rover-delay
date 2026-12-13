minimal js html

draw 2 planets round orbit around 1 star

time runs in real seconds, so the outer planet completes one orbit every 60 s.
adjust units scale so minimal roundtrip is is ~10s irl. it is separate from planet rotation animation.

gui
sliders distance planet to star. Defaults are 5 and 7,
sliders planets and signal speed
slider global animation speed button and button to copy settings to clipboard (js , not json)

balance panel:
distance factor
slider desired min delay
slider desired max delay
weather factor
weather factor 1...x

automatically recalculate using desired values. no need to be super precise or use difficult N-equation system. think how to do this.


1 plot distance between 2 planets and signal latency  vs time


add function that return signal round-trip between planets, rescale so minimal is 10s irl


print distance and time on map.

button [send message]
draw example message on map as increasing signal circle from sender (planet's color, thin). intersection circle with planet. attention to intersection nearest side

note signal circle is not moving with planet

goal of prototype - find good parameters to fit in main game, so read draft/draft.md to understand where we will use model. finally we need just math formulas to get delay and draw plot of distance based and total (with weather factor) delay
