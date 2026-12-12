# The 3D world: how the pieces fit

The app draws one WebGL scene (three.js r187, vendored in `public/vendor/three/`, imported by relative path,
no import maps, no CDN) behind the interface. Three parts share it:

| File | Owns |
| --- | --- |
| `stage.js` | renderer, camera and framing, image-based lighting, the studio light rig, bloom, frame loop, quality tiers, picking |
| `bear3d.js` (+ `bear/…`) | the bear: model, fur, face, animation, outfits, particles |
| `room3d.js` (+ `room/…`) | the room: architecture, materials, window sky and weather, room lighting, shelf, props, seasons, keepsakes |

`public/lab/world.html` composes all three with URL switches; `node scripts/world-shots.mjs <dir> name="query" …`
screenshots it (phone 412×915 @2x by default, `--desktop` for 1440×900).

## Space

- Units are metres. Floor at y = 0. The bear sits at the origin facing +Z, toward the camera.
- The bear is a 40 cm seated teddy: his seat touches the floor at y≈0, head top ≈ 0.43 (ears ≈ 0.46),
  shoulders ≈ ±0.12, feet reach z ≈ +0.12. The stage frames the box center (0, 0.23, 0), height 0.5.
- The camera looks along (0, -0.16, -1) from about 1–1.6 m away (vertical FOV 34°) with a view offset that
  slides the bear into the layout's box; on a phone he fills the middle ~46% of the height, on a wide
  screen he sits left of centre. The room must look composed for both (back wall about 1.4 m behind him,
  room at least ±2.4 m wide, ceiling out of view, a shelf about 0.62 m up the wall behind him, so it stays in frame on phones and desktops).
- `stage.focusOn({ point, size, amount, rise })` takes a close look at a point (the opening-night show uses it
  for the frame on his shelf): the camera stays put, turns and narrows its lens so `size` metres fill the
  screen's height at amount 1, rising to `rise` above the point if it is lower; `focusOn(null)` ends it.

## Items

Anything added with `stage.add(item)` is `{ group, kind?, update(dt, nowMs, stage), setQuality?(q), attach?(stage), dispose?() }`.
`dt` is seconds (clamped to 1/20). The stage calls `update` once per frame before rendering.

## Bear3D (`export class Bear3D`, constructor `({ stage })`, kind `'bear'`)

Same public API as the SVG bear in `public/js/bear.js`, which the app already calls:

- `setMood(mood, holdMs = 7000)` (0 = hold until changed), `setBaseMood(mood)`; moods: neutral, happy, excited,
  love, curious, thinking, shy, sad, surprised, sleepy, proud, silly, drowsy, focused (see MOODS in bear.js).
- `setMode(mode)`: idle, listening, thinking, building (spectacles + fountain pen), sleepy (nightcap, dozing).
- `act(name)`: wave, hug, nod, shake, bounce, dance, spin, giggle, shrug, clap, celebrate, peek, think, hammer, yawn,
  bow (a theatrical seated bow), heart (both paws to his heart). The drawn bear does bow as nod and heart as hug.
- `voice(level 0..1, bright 0..1)`: lip sync from the speaker; `get talking`.
- `lookAt(x, y)` in −1..1 relative to his face (+x her right on screen, +y down), `lookAt(null)` lets him wander.
- `setBedtime(on)`: nightcap on, drowsy, still able to talk.
- `setOutfit(outfit)`: `{ pieces: [...] }` (format in `outfit-catalog.js`), or `null` for just his scarf.
  Older outfits that only have SVG `head/neck/body/back` strings are ignored (he wears his scarf).
- `setFur(on)`: false = no fur shells (fast path).  `burst(kind, n)`: heart, sparkle, note, z, dot, confetti.
- `headAnchor()`: an Object3D at the middle of his face (used to aim his gaze at a screen point).
- `setOnStage(on)`: while true he stays home on his rug and does nothing by himself (no idle acts, no pastimes,
  no walking to his furniture); the opening-night show directs him.
- `dispose()`.

## Room3D (`export class Room3D`, constructor `({ stage })`, kind `'room'`)

- `setSky(kind)`: dawn, day, dusk, night (eases over ~2 s; drives sky, sun or moon, room light, exposure).
- `setWeather(kind | null, { temp, units })`: clear, partly, cloudy, fog, drizzle, rain, snow, storm.
- `setSeason(season | null)`: holidays, valentines, halloween, harvest, winter, spring, summer, autumn.
- `setKeepsakes(ids)`: one-week (framed photo), one-month (brass floor lamp), hundred-days (potted tree),
  one-year (oil portrait of the bear), fifty-memories (stack of cloth-bound books).
- `setShelf(items, more)`: items `[{ id, name, state: 'live'|'new'|'building', icon, svg }]`, oldest first;
  `svg` is a sanitized drawing for viewBox 0 0 120 120 (or null); `more` = how many did not fit.
- `setBedtime(on)`: lamplight, dimmer room.
- `windowAnchor()`: an Object3D at the top-left corner of the window opening (the app puts the temperature there).
- `setOpeningFrame({ url, aspect } | null, { hidden })`: the opening-night photo in a small brass frame on the shelf
  (her ticket stub tucked in behind its corner),
  next to the plant (the texture comes from a login-guarded `/api/opening/…` URL; never bundle it). `hidden` keeps it
  out of sight until `showOpeningFrame()`, so the show can fly the photo in first. `openingPhoto()` returns the
  photo's mesh (the show projects its corners to land the flying photo exactly on it).
- Pickable things carry `userData.pick`: `{ type: 'skill', id }`, `{ type: 'more' }`, `{ type: 'decor', id }`,
  `{ type: 'wardrobe' }`, `{ type: 'keepsake', id }` (`id: 'opening'` for the opening-night frame). `stage.pick(x, y)` returns the payload.
- The room owns its lights and may set `stage.renderer.toneMappingExposure`, `stage.scene.environmentIntensity`
  and `stage.bloom` (if present) per time of day. When the room is hidden the stage's studio rig lights the bear.

## Budget (her phone is a Pixel 9; it must stay smooth and cool)

- Whole scene: under ~250 draw calls and ~400k triangles at `high`; textures generated at start-up, ≤ 1024²
  each, start-up work under ~1.5 s on a phone (≈ 250 ms on this Mac).
- `setQuality('high'|'medium'|'low')`: medium halves fur shells and drops minor effects; low drops shells and
  shadows from small props. No per-frame allocations in `update`.
- No network, no external assets: everything is modelled and textured in code.
