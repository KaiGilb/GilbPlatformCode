# Picture tools

`make-pictures.mjs` orders generated pictures. `cut-out.mjs` cuts one object off its ground, on this machine.
`ground-color.mjs` says which colour a photo's ground has.

## ground-color

    node tools/pictures/ground-color.mjs <picture...>

For a photo that stands on a field of its own colour, so that no rectangle shows. For each picture it prints the
median colour of the four edges, how far each side differs from it, and a verdict:

- `even: safe on a field of this colour`
- `uneven on the <side>: an edge will show` (a shadow, a light that falls off, or the object reaching that side)

The difference is the largest Delta E (CIE76) on that side; up to 5 passes. About 2 is the smallest an eye sees, so
look at the result. Put the colour under `color.fields` in `design-tokens.json`, then use
`background: var(--brand-field-<name>)`.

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
