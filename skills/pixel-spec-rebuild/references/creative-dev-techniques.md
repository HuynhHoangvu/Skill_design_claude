# Creative-dev / agency-site technique catalogue

A reference list of the recurring techniques behind "Awwwards-style" interactive
pages (scroll-driven WebGL scenes, generative backgrounds, magnetic cursors).
These are standard, reusable patterns — not invented per-project. Use this list
to pick the right building block instead of writing ad hoc animation code.

## Table of contents
1. Layout / projection tricks
2. Motion & easing
3. Procedural backgrounds
4. Asset & performance patterns
5. Scroll & input patterns
6. Cursor / hover interaction

---

## 1. Layout / projection tricks

**Azimuthal-equidistant projection** (lattice → sphere/dome)
Take a flat grid of items at offset `(u, v)`. Compute `d = |u,v|` (planar
distance), `theta = d / R` (angle from center), `s = sin(theta)/theta`.
Screen position becomes `(u*s, v*s)`, radius shrinks toward the rim, and a
`cos(theta)` term gives you a depth/z value for draw-order and fog. This is
literal map-projection math (how a globe is flattened), reused to turn a flat
grid into a "ball" or "dome" of elements. Great for hero sections that want a
spherical cluster of cards/images that can "unroll" into a flat grid by
interpolating `theta` toward a linear mapping.

**Infinite tiling lattice**
Instead of laying out N items once, define a periodic grid with period
`(C, R)` (columns × rows) and map any integer cell `(i, j)` to
`item[(j mod R)*C + (i mod C) mod N]`. The visible viewport just samples
whatever cells are on-screen — the grid has no edges, so panning/scrolling
never runs out of content. Shuffle item order with a cheap hash
(`hash(id, salt)`) so repeats don't look obviously periodic up close.

**Scroll-controlled camera "states" via interpolation, not separate scenes**
Define 2+ layout functions over the same data (e.g. sphere-layout and
grid-layout). Drive a single `t` value (0..1) from scroll position and lerp
every visual property (position, size, opacity) between the two layouts with
an eased `t`. The "transition" is never animated explicitly — it falls out of
interpolating two static layouts.

## 2. Motion & easing

**Critically-damped spring ("smoothTime" damping)**
Instead of `value += (target - value) * 0.1` (framerate-dependent, no sense of
"time to settle"), use the analytic critically-damped spring formula:
```
omega = 2 / smoothTime
x = omega * dt
exp = 1 / (1 + x + 0.48*x*x + 0.235*x*x*x)
value = target + (value - target) * exp
```
This is the formula behind `maath`/`drei`'s `easing.damp` (popular in R3F/Three.js
work). `smoothTime` is "roughly how many seconds to settle," and the result is
framerate-independent and visually smoother than a naive lerp. Use this for
cursor-follow, camera pans, zoom transitions — anywhere something should
"catch up" to a target rather than jump.

**Named cubic easings for discrete transitions**
`easeInOutCubic`, `easeOutExpo`, etc. — standard eased curves (see
easings.net) for things that have a fixed duration (a scroll-snap animation,
a filter-change animation), as opposed to the damped-spring approach above
which is for continuously-moving targets with no fixed end time.

**Idle motion that pauses on interaction**
Add a small constant drift to a param (`target += dt * idleSpeed`) only while
the user isn't interacting (`* (1 - cursorPresence)` or similar), so a hero
scene feels alive at rest but goes still and controllable the moment the user
engages. Cheap but effective "liveliness" trick.

## 3. Procedural backgrounds

**Value/Perlin noise, fractal-summed (multiple octaves)**
```
noise(x,y) = smoothstep-interpolated hash lattice noise
fractal(x,y) = noise(x,y)*0.62 + noise(2.1x,2.1y)*0.28 + noise(4.3x,4.3y)*0.10
```
Summing a few octaves at increasing frequency/decreasing amplitude gives
natural-looking "terrain-like" variation from a few lines of code — no
texture download needed. The hash function is typically a one-line sine-based
pseudo-random: `frac(sin(x*127.1 + y*311.7) * 43758.5453)`.

**Marching squares (contour/isoline extraction)**
Given a scalar field (e.g. the fractal noise above) sampled on a grid, walk
each grid cell, compare the 4 corner values against a threshold, and look up
which edges the isoline crosses (16-case table) to draw a topographic-style
line. Run it for several threshold levels (`0.18 → 0.90` in small steps) to
get a dense field of flowing contour lines — a cheap, CPU/2D-canvas way to
get an organic, generative background instead of a static image.

## 4. Asset & performance patterns

**Sprite-sheet atlasing**
Pack many images into a few large texture sheets, then address each item by a
pixel rectangle `(x, y, w, h)` converted to UV `repeat`/`offset`
(`repeat = w/sheetW, h/sheetH`; `offset = x/sheetW, 1-(y+h)/sheetH` — note the
Y-flip for texture coordinates). This cuts texture binds/HTTP requests from
"one per item" to "one per sheet." Clone the base texture per-instance (cheap)
rather than re-uploading pixels, so every item can have its own UV rect while
sharing one GPU upload.

**Mesh/object pooling**
Pre-allocate a fixed pool of reusable mesh objects (e.g. 500-600) rather than
creating/destroying one per visible item per frame. Each frame, compute which
logical items are visible, sort/assign them to pool slots, and hide the
unused remainder (`visible = false`). Avoids GC churn and draw-call setup
cost in a scene where "what's visible" changes every frame (infinite
pan/zoom).

**Depth via renderOrder, not z-position**
For 2D-billboard-style scenes (camera-facing planes), disable `depthTest`/
`depthWrite` and control stacking purely via `renderOrder`/draw-order
(computed from a pseudo-depth or interaction state like hover amount). Avoids
z-fighting and lets you force "the hovered/focused item always draws on top."

## 5. Scroll & input patterns

**Smooth-scroll library driven manually**
Libraries like Lenis provide eased scroll physics but don't render anything
themselves — call their `raf(timestamp)` inside your own render loop (instead
of the library's `autoRaf`) so the scroll state and the WebGL frame are
always in sync, with no phase lag between them.

**Scroll position as a state-machine driver, not literal scrolling**
Map raw scroll pixels to one or more 0..1 progress values
(`zoom = clamp(scrollY/vh, 0, 1)`, `focus = clamp(scrollY/vh - 1, 0, 1)`).
Those progress values — not the scroll position itself — drive every visual
interpolation. "Sections" in the DOM just exist to give the user something
natural to scroll through; the real state lives in the derived progress
values. Often paired with scroll-snapping (stop scrolling → animate to
nearest whole section) and a "parked" mode where the page scroll is suspended
(`lenis.stop()`) and wheel/drag input is repurposed to pan a 2D canvas
instead.

**Velocity-based throw/inertia on release**
Track pointer velocity during a drag (delta position / delta time, clamped to
a sane max), and on release apply it as an initial "throw" added to the pan
target, then let the damped spring (section 2) bring it to rest. Makes free
panning feel physical instead of stopping dead on pointer-up.

## 6. Cursor / hover interaction

**Gaussian-falloff "magnetic cursor" magnifier**
For every candidate item, compute `r` = distance from a damped cursor
position, then `g = exp(-(r/R0)^2)`. Use `g` to scale up size and optionally
push the item outward away from the cursor, proportional to `g`. Because it's
applied to *every* nearby item (not just a single hit-tested target), you get
a smooth "magnifying glass" effect where neighbors bulge less as distance
increases, rather than one element snapping to a hovered state.

**Screen-space hit testing instead of raycasting, for camera-facing planes**
When every object is a camera-facing billboard at a known screen position/size,
it's often cheaper and simpler to hit-test in 2D screen space (is the cursor
within the item's projected box?) than to run a full 3D raycast — especially
when you need "closest by a custom depth/z-order," not just "first hit."
