# Picture tools

`make-pictures.mjs` orders generated pictures. `cut-out.mjs` cuts one object off its ground, on this machine.

## cut-out

    node tools/pictures/cut-out.mjs <file in pictures/> [--shadow keep|drop]

It writes `pictures/<name>-cut.webp` with a transparent ground. `keep` (the default) turns the shadow into
see-through black, so it falls on any new colour.

It is made for a studio picture of one object on a flat, even ground, with space around it. It stops and writes
nothing when the ground is not flat or the object touches three or more edges.

Look at every result on the new colour, zoomed in, before you use it. It does less well with:

- Glass and other see-through things. A glass jug of coffee fails: the dark drink is read as shadow and goes grey or black.
- A part of the object that is smooth and has nearly the colour of the shadow (warm crust on a red ground): a
  small bite can be taken out of the outline. Another picture, or a ground further from the object's colour, helps.
- Ground seen through a handle goes only when it has exactly the ground's colour; shadow seen through it stays.
- Fine things such as hair, steam or fur.
