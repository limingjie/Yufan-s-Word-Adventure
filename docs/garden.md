# Word Garden (`#/learner/garden`)

> Detail doc for [AGENTS.md](../AGENTS.md). The full-screen 3D voxel garden scene.

Full-screen (minus navbar) **3D scene** rendered with Three.js
(`js/lib/garden3d.js`). Soft rounded toy-like models on a grid of dirt+grass
blocks, one occupant per block. The renderer is transparent so the CSS sky
gradient on `.garden-fs` shows behind it.

## Sky & climate (`js/lib/sky.js`)

- **Rank no longer tints the sky** (rank 7/8 orange and rank 9/10 purple were
  removed — a Nature Sage garden was permanently purple).
- **Auto (default): sky follows local time.** Colours + 3D lighting
  interpolate continuously between hourly keyframes — dawn (warm peach
  horizon), morning, bright midday, afternoon, golden hour/dusk, evening,
  night (deep blue, stars fade in, window glow, calmer audio). Refreshed
  every minute and on tab return. Sun/moon emoji arcs across the sky;
  clouds drift slowly (paused under `prefers-reduced-motion`).
- **Climate popover** (🌤️ button in the top bar, same pattern as audio
  controls): Sky **Auto / Day / Night** + Weather **Clear / Cloudy / Rain /
  Snow**, persisted per browser in `localStorage` (`gardenClimate`). No
  external weather API, no location permission. Cloudy = extra darker
  clouds + dimmer light; rain/snow = capped particle overlay
  (pointer-events none, hidden under reduced motion) + tinted sky/light.
  Manual changes transition colours/lighting smoothly (~0.9s).
- **Shop theme ownership:** Auto night is free for everyone (it is just the
  real time). **Night Theme** (120🪙) unlocks *forcing* Night anytime
  (🔒 in the popover until owned); **Sunny Day** (20🪙) adds extra-warm
  light during Auto/Day daytime. Buying/using a theme card in the shop sets
  Night / Auto respectively. A previously saved manual Night migrates to
  the climate setting; the old forced Sunny-Day default migrates to Auto.

## Stored layout (positions are persisted, not derived)

The layout is **authoritative state**, not recomputed from word order. Every plant
and every placeable item remembers a fixed integer `(col, grid_row)`:
- Plant positions live in **`garden_plants`** (`getGardenPlants` / `setPlantPosition(s)`).
  A word with no row there has no home yet → the garden auto-assigns the nearest
  free cell on open and persists it (`onAssignHomes`).
- Placeable items store `col / grid_row / rotation` on their **`garden_items`** row
  (`placeGardenItem`); `col == null` means the item is still in the tray (unplaced).

The rendered field is the **bounding box of all entities + a 2-cell padding ring**
on every side (so there's always room to rearrange); dropping near an edge
auto-grows the field on the next rebuild. World position: `worldX(col)`/`worldZ(row)`
centre the box at the origin (edits keep the origin fixed so growing the field
never shifts existing plants/items).

**Performance (large gardens, iPad Safari).** A mature garden is ~2,400 word
plants on a ~55×55 field; building every block/plant/detail as its own mesh
was ~24k meshes / ~39k draw calls and lost the WebGL context on place/move.
The scene is now layered: ground (blocks, cushions, decor, connecting tiles)
and word plants are collapsed into `InstancedMesh` buckets by
geometry+material (plant sway/bob runs in the vertex shader; taps pick plants
by cell lookup along the ray, items by a spatially filtered raycast), while
placed items stay individual groups.
`buildLayout()` (full) runs on load — plants accumulate in rAF slices with a
"Growing plants…" note — and edits go through `refreshAfterEdit()`: only the
ground layer (surface/network edits) and/or the one edited item rebuild;
plants are never touched by item edits, and `growPlant` swaps a single plant.
Edit work is gated by `gardenEditPlan()` (pure, unit-tested): the holiday
layer rebuilds only on a bounds change or a building/cottage/lamp/round-tree
edit (not on road/tile/pond placement), crosswalk reconcile runs only on
road/crosswalk/roundabout edits, vehicles re-anchor only when their own
network changed, and night-glow applies only to freshly built groups.
Crosswalk/animal reconcile share one `computeCells()` map instead of one per
crosswalk/animal. Grass cushion/decor templates are cached across ground
rebuilds. Plants/grass decor/tile detail don't cast shadows; the shadow map
re-renders only on layout change or ~10fps while movers animate (edit-only
while arranging/shopping). Touch devices get no MSAA, pixel ratio 1.25 (1.0
for fields over ~2,500 cells), PCF shadows at 1024, and a ~30fps cap while
idle, arranging, or shopping (ambient animation freezes in Arrange/shop;
camera, drag preview, arrival bounce and particles stay live). Rendering
pauses entirely when the tab is hidden or the canvas is offscreen
(`IntersectionObserver`).

## Ground surface, elevated track, and occupant

Each block has one **ground surface** (`grass` default · `road` · `trail` · `sidewalk` · `rail` · `crossing` ·
`fence` · `runway` · `ocean` · `beach` · `parking` · `roadbridge` · `railbridge` · `water`(pond) · `stone`(fountain)) and at most one **occupant** (`plant` ·
vehicle(`car`/`bike`/`bus`/`train`/`monorailtrain`/`traincar`/`privatejet`/`ferry`) · `structure` · `animal`). A **car/bike/bus needs a road** under it, a **train
needs a rail**, a **monorail train needs monorail track**, and a **private jet needs runway**; a plant only grows on grass — so a plant must be **moved before**
its block can become track/fence. `computeCells(skipRef)` derives the occupancy
map for validation/render. Elevated **Monorail Track / Monorail Bridge** can overlay road and rail ground surfaces without replacing their vehicle routes; monorail routing is stored separately from the ground surface. **Bridges are overlay decks, not ground surfaces:** Road Bridge, Rail Bridge, Monorail Bridge and the 2×1 Stone Footbridge are placed **on ocean blocks** (`cell.bridgeSurface`, ocean stays `cell.surface`); removing a bridge leaves the ocean. **Every deck is raised** (`BRIDGE_DECK_LIFT` = 1.1 above its normal height, `bridgeElevation()` in `garden3d.js`) on corner piers (outside both the boat channel and the vehicle lane), so boats/ferries sail under all bridge types. The connecting road/rail/trail/sidewalk/monorail on each bank **ramps up to the deck** — over two approach cells when the approach runs straight, otherwise over the single bank cell — and vehicles, train cars and walkers follow the same elevation map (height + pitch), so motion and geometry never disagree. Legacy bridges placed on grass beside ocean still render/route, and ocean can be laid under them to convert them. No schema change — overlay is two `garden_items` rows sharing a cell, like monorail-over-road and crosswalk-over-road. Other ground surfaces remain exclusive — road, rail and
fence never share a cell; the **`crossing` tile** is its own surface that *both*
networks treat as drivable (cars/buses: road+crossing; trains: rail+crossing; jets: runway only — see
`carries()`). **Crosswalks are a road overlay**: zebra markings sit on top of a road
tile without replacing its surface or interrupting vehicle routes; the bars run
parallel to the road.

## Placeable playset — Arrange mode

The **Road / Trail / Sidewalk / Highway / Rail / Monorail Track / Monorail Bridge / Level-Crossing / 4-Way Roundabout / Fence / Runway Block / Ocean Block / Beach Block / Parking Lot / Road Bridge / Rail Bridge / Crosswalk Overlay / Transit Station / Monorail Station / Control Tower / Airport Terminal / Gas Station / Restaurant / Supermarket / School with Playground / Ferry Terminal / Basketball Court / City Hall / Church / Museum / Store / Library / Parkade / Street Label / Castle / Apartment Building / Mountain / Slide / Swing Set / Seesaw / Sandbox / Climbing Frame / Merry-Go-Round / Pendulum Ride / Roller Coaster / Car / Bike / Bus / Double-Decker Bus / Ice Cream Truck / Train / Monorail Train / Train Car / Private Jet / Boat / Ferry / Pedestrian** shop items are dragged
onto chosen blocks:
- Playground pieces occupy one grass block and use bright, soft rounded pastel models (slide, A-frame swings with swinging seats, rocking seesaw, sandbox, climbing dome, carousel with chubby horses, pendulum gondola, pink oval roller coaster). The pendulum ride is a compact background landmark. The **roller coaster is a big 4×3 ride** (3×4 rotated, 180 coins): station platform with striped canopy, chain lift hill, steep drop, vertical loop and banked turn on instanced ties/supports, with a 3-car train (riders, hands up) running continuously — slow on the lift, fast through the valley/loop, easing into the station — plus night chase lights. New placement/move/rotation needs the whole footprint clear; a coaster placed before the footprint existed is grandfathered (renders and runs even if its new cells hold plants/items, nothing is evicted).
- **Shop sheet**: solid (non-translucent) sheet with an opaque sticky
  header (title/coins/search/category chips) — cards never bleed through
  or above it while scrolling. Cards are compact: price is a pill on the
  thumbnail and inside the Buy button (`Buy · 🪙 6`, bulk `Buy ×3 · 🪙 18`
  beside a small stepper pill), one control row, so the 3D thumbnail
  gets the space.
- **🛒 Shop → buy** a placeable → it lands in the **tray** (now a **top sheet**,
  sized to its content so it can't be clipped by iOS/iPadOS browser chrome) instead
  of the scene. Roads/rails/crossings/runways are cheap, vehicles/stations/towers pricier; buy
  as many as you like. After buying, an **Added to tray** card offers **Place now →**
  / **Keep shopping**: Place now closes the shop, enters Arrange with the bought
  item preselected (tray chip highlighted, hint “👆 Tap a square to place …”,
  ✕ Cancel / Esc disarms, dragging a chip or the garden still works — an invalid
  square keeps it armed with the usual hint). A bulk buy chains tap-to-place
  through the purchase, remaining count shown in the tray. Placing a squishy
  prompts afterwards: the Glitter Bun opens its colour/lid/face panel with a
  customise toast, other squishies offer “✓ Done — tap to squish”. Every newly
  placed item (tap or drag drop) lands with an
  **arrival bounce + sparkle + soft pop** (`arrivalDelight` in garden3d.js,
  `placementSound` in audio.js): squishies reuse their tap spring,
  buildings/vehicles/decor get a small generic squash, surface tiles sparkle
  only. Reduced motion skips bounce/sparkle; the pop respects the Sounds toggle.
- **✋ Arrange** toggles arrange mode: shows the tray, and makes taps **select/move**
  instead of running review. Drag a tray chip onto a block to place it; drag a
  placed item, a **plant**, or a **structure** to move it; tap a placed item to
  **↻ Rotate** / **🗑 Remove** (remove refunds coins, since the balance is derived).
  Empty-block drags still orbit the camera. Invalid drops show a hint (`onInvalidDrop`).
- **↩ Undo / ↪ Redo (Arrange, 20 steps):** snapshot history in
  `pages/garden.js` over the controller's `getLayoutSnapshot()` /
  `applyLayoutSnapshot()` (placed items with rotation + paint/style
  metadata, plus plant positions). Every move/place/remove/rotate/restyle
  is one coalesced step (animal re-homing included); purchases reset the
  baseline and are not undoable. Undo/redo diff snapshots and persist the
  difference: undoing a place returns the item to the tray, undoing a
  remove re-buys it (new row id remapped through history, coins derived
  so refund/charge stay exact), redoing a remove deletes + refunds again.
  Buttons live in the Arrange toolbar; keyboard Ctrl/⌘+Z and
  Ctrl/⌘+Shift+Z / Ctrl+Y in Arrange mode (not while typing). Read-only
  Visit Garden has no history. Undo during a bulk Place-now chain disarms
  the chain (remaining items stay in the tray).
- **🌱 Auto-arrange plants (Arrange):** one tap groups every word plant by
  kind/species, then level ascending (word/id tie-breaks, fully
  deterministic), **inside the area the plants already occupy** — candidate
  cells are exactly the current plant cells, so the plant area keeps its
  shape and place and empty grass elsewhere is never filled. Cells form
  connected patches (geographic order) filled in snake order so the level
  gradient reads along the row; a kind is placed whole whenever it fits
  the rest of a patch (a later fitting kind jumps ahead rather than
  splitting a big kind). Blocked cells are never used: surfaces,
  building/structure/squishy/decor footprints (including grandfathered
  cottage/coaster overlap), animals, vehicles, crosswalks,
  bridge/monorail overlays. Only when duplicates (plants sharing a cell),
  blocked original cells, or unpositioned plants leave fewer candidate
  cells than plants does the area grow — by exactly the shortfall, one
  cell at a time touching the existing area, holes/notches first — and
  the preview reports how many extra cells were needed and why; the
  field bounds are only a search limit for that growth, growing ring by
  ring if the field itself has no room. Pure planner in
  `js/lib/auto-arrange.js` (`planAutoArrange`, tests in
  `tests/auto-arrange.test.mjs`); the scene supplies blocked
  cells/species and applies positions by moving plant instances only —
  no ground, item or holiday rebuild. UI is preview-first: **Keep this
  layout** persists changed plants in one batch upsert and pushes exactly
  one undo step; **Cancel**/Esc/leaving Arrange restores the original
  snapshot with nothing saved. Layout is locked during preview
  (orbit/zoom still work).
- **In-context help (?):** `showContextHelp("garden" | "shop" | "arrange")`
  in `js/lib/help.js` — short visual cards per surface. Garden topbar ?
  opens garden help (with a hand-off to the earn/rank help), the shop
  header and Arrange toolbar have their own ? buttons.
- **Large buildings** reserve their full centered footprint: Gas Station and Restaurant are 2×3; Basketball Court is 3×6; City Hall and Church are 2×2; Store is 1×2; Museum is 6×5; Supermarket, School with Playground, Ferry Terminal, Library, Parkade, Castle, and Apartment Building are 5×5; Mountain is 8×8. Apartment Buildings cost 300 coins; a Mountain costs 100 coins. The school includes a playground model. The ferry terminal requires three contiguous ocean blocks along one edge and turns its three visible berths toward them. Every footprint cell is reserved, selectable, and included in field bounds. Street Labels occupy one cell, use a green sign, and can be customized from the selected-item panel; the text is stored on that garden item.
- **Highway** tiles look distinct from local roads but join the same road network, so cars and buses use either kind of tile.
- **Trails** cost the same as a Road (5 coins), connect visually to adjacent Trail tiles, and are pedestrian-only; vehicles cannot drive on them.
- **Sidewalks** cost 1 coin, must touch a road, and auto-connect to adjacent Sidewalk tiles. They are pedestrian-only and cannot carry vehicles.
- **Mountain tunnels:** Road and Rail tiles can be placed on Mountain footprint cells. These tiles remain part of their normal route networks but are hidden under the voxel mountain; connected route exits show a matching road or rail portal, and vehicles disappear through the tunnel and emerge at the other side. Other surfaces cannot be placed on the Mountain.
- **Grabbing is block-cell based** (`occupantAt`), with a sprite raycast tried
  first for roaming vehicles. Raycasting the small, mostly-transparent emoji
  sprite directly was unreliable (a near-miss orbited the camera instead of
  grabbing); the whole 1×1 block under the finger is a big, dependable target, so
  plants and the sprite-less **pond** are easy to move.
- **Roads/trails/rails/monorail/fences/runways auto-connect**: adjacent track/fence/runway slabs sit flush and grow
  centre markings, rails or fence rails/posts toward connected neighbours
  (straight → curved rail corner → cross). A fence costs **1 coin**, is a normal surface tile,
  and blocks ground-animal movement.
- **Runways** are valid for jets only when they form a **straight connected segment
  of at least 10 runway blocks** (`runwayInfo`). Valid segments draw runway
  threshold/centre markings in either axis and blink edge lights at night.
- **Ocean playset:** Ocean Blocks form the boat network, Beach Blocks mark the shoreline, and Boats
  and Ferries sail across connected ocean cells. Road Bridges and Rail Bridges are placed on ocean blocks and join only their matching network across both banks (cars/trains cross the deck); the Stone Footbridge spans ocean/trail/sidewalk/beach and pedestrians cross it between trail/sidewalk banks. All bridge decks are raised on corner piers, so boats and ferries sail underneath road, rail, footbridge and monorail bridges alike; bank roads/rails/trails ramp up to deck height. Cars may be placed on Parking Lots; each occupied parking space adds
  one derived coin to the wallet. Car paint is stable per purchased car (red, blue, or green).
- **Pedestrians and crosswalks:** Pedestrians are bought into the tray like
  everything else; the learner places the home cell (grass, Sidewalk or Trail)
  with Place now or a tray drag, and the pedestrian **spawns at that home**
  each garden load. The home also sets the fence-connected roaming area. Their
  outfits vary and remain stable during that garden session. About 85% follow connected
  Sidewalk / Trail routes, using Crosswalk overlays to cross roads; the remaining 15% roam
  freely. Pedestrians can be placed on grass, Sidewalks, or Trails. Walker speeds vary by
  species, with faster paces for pedestrians and nimble animals and slower paces for heavier
  animals.
- **Vehicles are soft rounded pastel 3D models** (`buildCar`/`buildBike`/`buildBus`/`buildIceCreamTruck`/`buildTrain`/`buildMonorailTrain`/`buildBoat`/`buildFerry`/`buildTrainCar`/`buildPrivateJet` — chunky rounded bodies, big wheels, cute faces with eyes/cheeks, shared geometries only, `castShadow` on main volumes only —
  no external assets) that **drive the connected network**: cars and the blue bus follow
  **road+crossing** cells, trains/train cars **rail+crossing** cells, monorail trains **monorail+monorail-bridge** cells (`carries()` predicate;
  `trackNeighbours` = graph edges). The double-decker bus and the **ice cream truck** (70 coins, Attractions — pink/cream
  serving truck with striped awning, menu board, driver and a giant cone with cherry
  on the roof, night-glowing sign/window) follow the same road network, keep-right,
  queue, signal/crossing and station-dwell rules as a standard bus. Its shop
  thumbnail renders the real model via `buildVehicleModel`. The private jet chooses a valid departure
  runway and an arrival runway/direction, rolls down the runway, climbs into a
  smooth cubic flight path, then aligns to final approach and rolls out on landing;
  short/broken runways leave it parked. Ground vehicles **turn to face travel** and **arc through
  corners** — each cell is traversed edge→edge (straight = line, corner =
  quarter-circle arc, dead end = in-and-out); at a junction the exit is random,
  never an immediate reverse unless there's nowhere else. Motion state
  (`vehicleState`, by item id) **persists across rebuilds** and is **re-routed** by
  `reconcileVehicle` when track moves/disappears; dragging a vehicle restarts it.
  Soft car hum / train whistle (`vehicleSound`) while moving, passed through
  the global ambience gate (below). Vehicles **freeze in Arrange mode**. Stored cell is the
  *home*; the live driving position is runtime-only.
- **Level crossings** are a **dedicated `crossing` tile** (its own shop item), so
  Decision #10's one-surface-per-block rule is untouched: a crossing cell renders a
  road slab **and** rails (no tie slab — rails sit in the road), auto-connecting to
  road neighbours on one axis and rail neighbours on the other. It belongs to both
  networks via `carries()`. `buildCrossingSignal` draws two boom gates (one per road
  approach, placed at the right road corner with the crossbucks/lights facing incoming road traffic) that **lower across the road** with flashing
  lamps when a train is on/entering the crossing (`trainAtCrossing`); approaching
  road vehicles hold behind the crossing cell.
- **Traffic rules:** road vehicles **keep right** (a `LANE` lateral offset; trains stay
  centred). **Canada-style traffic lights** (`buildTrafficLight` — four far-side,
  right-corner poles with 3-lamp red/amber/green heads facing incoming traffic and mast arms stretching left over the incoming lane) are auto-placed only on **4-way** road
  junctions (`lightCells`); a state machine (`axisStates`: green→yellow→all-red per
  axis) drives north/south and east/west alternately, and road vehicles hold before the junction unless
  their axis is green (`canGo`). **3-way (T) junctions get three right-side stop signs**
  (`buildStopSign`, `stopCells`) — a one-shot ~0.8 s mandatory halt
  (`signDwell`/`stopAt`) before entering. Road vehicles also **queue** behind a
  same-direction vehicle (per-frame occupancy snapshot) and **slow through curves**.
- **Transit stations** (`buildStation`, a placeable that needs an **adjacent rail or
  road**) auto-rotate to face the neighbouring transit cell. They mark neighbouring
  rail cells (`stationRailCells`) for trains and road cells (`stationRoadCells`) for
  buses; trains dwell ~2.5 s and buses ~2.0 s (`st.dwell`) then continue.
- **Monorail stations** are elevated: platform top level with the train floor/doors beside the beam, platform screen gates with door gaps, canopy, hanging sign and clock, benches and night-glowing lamp, an animated escalator (moving steps) plus stairs and a glass elevator shaft down to the ground plaza. Placement stays 1×1 beside the track for compatibility; the platform front and escalator foot overhang the tile slightly. Stations face adjacent monorail track and mark its cells for a ~2.5 s train dwell. Monorail track is elevated and auto-connects; monorail bridges share the route network over ocean blocks.
- **Structures (pond/fountain/cottage)** are **unlimited** (buy as many as you like;
  they stack) **placeable tray items**: buying one offers Place now / Keep
  shopping like any placeable, the learner taps or drags it onto clear grass
  (cottage is a **two-floor 2×2** house with balcony and needs four clear grass blocks; pond/fountain 1×1),
  and it remembers `col/grid_row`. A cottage placed when it was 1×1 keeps its
  anchor, grows over the neighbouring cells without evicting anything already
  there, and needs a clear 2×2 only when moved. Unplaced rows (including legacy
  ones) wait in the tray; already-placed ones keep their saved spot. All are
  soft rounded pastel models (`buildHouse`/`buildFountain`/`buildPond` — pond =
  water tile + lily pads/lotus/reeds); building/station windows **glow at
  night** (`updateNightGlow` swaps `userData.glow` meshes). The gnome and **roaming animals** walk freely, ignoring
  blocks.
- **Control Tower** is a premium placeable airport structure (`tower: true`) that
  needs an empty grass block. Its tall rounded cabin and beacon turn on at night.
- **Airport Terminal** is a placeable airport structure that needs an empty grass
  block beside an existing runway. It faces the nearest runway and generates a
  visible gate. Airplanes can be styled per item with Air Canada, Westjet, Flair,
  China Eastern, or Air China colours and Gloss, Matte, or Metallic coating.
- **Every building/structure can change orientation** — footprint buildings,
  pond/fountain/cottage, transit/monorail stations, control tower, airport
  terminal, ferry terminal, attractions, decor and squishies all show
  **↻ Rotate** in the Arrange panel (desktop: **R** with an item selected),
  cycling 0°/90°/180°/270° and persisting on `garden_items.rotation`
  (`isRotatableCode`). Square/1×1 footprints rotate visually (front, sign,
  awning turn) with the same reserved cells; non-square footprints swap
  width/depth and must pass move validation, otherwise the rotation is
  rejected with a toast and nothing changes. Stations, the ferry terminal
  and the airport terminal still auto-face their road/rail/ocean/runway
  neighbour — stored rotation is a manual offset from that facing (0 = auto),
  and dwell/berth/gate rules are unchanged. Mountain rotation recomputes
  tunnel portals. Holiday wreaths/lights follow the rotated front facade.
  Auto-connecting tiles, vehicles and animals are not rotatable.

- **Plants** are **soft rounded growth-stage models** (`buildPlant(level, seed)`,
  group tagged `userData.wordId`) — 6 stages mapped to SRS mastery (seed mound →
  seedling → budding bush → signature bloom → bigger/multi-bloom → golden with a
  glowing ring and occasional ✨ sparkles). Each word gets one of **6 species**
  (tulip, sunflower, rose bush, cherry-blossom tree, pine, mushroom + clover)
  chosen by a deterministic hash of `id:word`, so the same word always grows the
  same species and the garden reads as a varied flower field. Plants sway in the
  wind (phase by position), pop with a squash bounce when they grow or are tapped
  (tap also bursts ✨🌸💗 particles, pooled/capped), and use only shared
  geometries/materials (≤13 meshes/plant) for iPad Safari safety. Due plants
  **droop** (tilt), bob more eagerly, and float a 💧. Tapping
  a due plant runs a **quick inline review right in the popup** (Water it → I knew
  it / Forgot): it calls `completeReview` + `recordTestResult` + `runAfterActivity`,
  then `controller.growPlant()` swaps in the next growth stage with a pop and the
  top-bar counts/wallet update live — no jump to the review page. (The top-bar
  "Review all →" still opens a full session.)
- **Top action bar** merges everything: rank + Sunlight, per-mastery counts, 🌤️ sky/weather (climate) popover,
  (🌱🌿🌷🌳🏆 from `gardenStats`), the 🪙 wallet, 🛒 Shop, 🔊 sound-controls popover,
  `?` help (a round white circle chip — the shared `.help-btn`), and the
  "💧 N need watering → Review" CTA. (No Add/Quiz buttons here — those are
  reached from the nav tabs / Home; the garden bar is review-focused.)
- **Garden Shop** (bottom sheet) spends coins via `buyGardenItem()`/`buyGardenItems()`, laid out as a
  **card grid grouped by category** (`cat`: paths · transit · attractions · waterfront ·
  structures · squishies · animals · decor · themes). Only `bulkBuy` goods (22 of 101 catalog entries: connecting/surface tiles —
  road/highway/sidewalk/trail/rail/monorail+bridge/runway/crossing/crosswalk/
  parking/roundabout/fence/bridges/ocean/beach — plus row-planted street
  furniture lamps/benches/round+palm trees and street labels) have a −/＋
  quantity stepper so several can be bought in one validated purchase;
  everything else (buildings, stations, vehicles, animals, attractions,
  squishies, decor landmarks/critters, themes, hints) buys exactly one per
  Buy tap, quantity forced to 1 in `buy()` (see `isBulkBuy` in coins.js). Items **stack** (decorations show ×count;
  themes/boosters/gnome are one-off). Each purchase adds one instance live and
  persists (`getGardenItems`): placeables (including pond/fountain/cottage,
  animals and pedestrians) to the tray, critters/gnome via `addDecoration`. Boosters are cosmetic only.
- **Ground animals** (cat/dog/rabbit/chicken/pig/cow/deer/bear — `buildAnimal`) are
  soft rounded models (big heads, cheeks, chunky legs; walk-leg/arm animation hooks unchanged) with **learner-placed home cells** in `garden_items`: buying
  one goes to the tray (Place now / drag onto clear grass), and unplaced
  legacy rows wait in the tray too. In Arrange mode, animals can be
  selected/moved/removed like other positioned items. Animal homes are **soft**:
  if a plant/surface/item takes an animal's saved home block, the animal is
  automatically re-homed to the nearest free grass block and persisted. Their live
  walking position is runtime-only: `pickWalkerTarget` flood-fills the connected
  non-fence region containing the home cell, and the per-frame walker guard
  rejects entering fence cells or leaving that region. The gnome still roams
  freely and sleeps at the cottage at night.
- **Critters** (butterflies/bees/bird — soft rounded `buildCritter`, wings flap via
  `userData.wing`) wander slowly with random behaviour —
  free flight, landing on a plant, or grouping up — show speech bubbles, and make
  their natural sound on a per-critter cooldown (bees buzz, birds tweet,
  butterflies silent).
- **Squishies** (`js/lib/squishies.js` models, `cat: "squishies"` in the shop):
  thirteen soft rounded placeables — Strawberry/Peach (1×1, 15🪙),
  Frog/Bunny/Donut (1×1, 20🪙), Cat Paw with bow (1×1, 25🪙), Boba Tea and
  Cake Slice (2×2, 60/70🪙), Toast Loaf (4×2, 120🪙), Butter Bar with a bite
  on a dish (5×1, 150🪙), Giant Panda and Giant Cat (3×3, 200🪙), and the
  **Glitter Bun** (1×1, 35🪙): a pleated glitter bao in a woven bamboo
  steamer. Bought in the default variant (squishies always buy one, no
  quantity stepper); colour/style customisation — 8 colours (iridescent,
  gold, clear glitter, pink, red, blue, purple, dark blue) × lid style
  (ajar / beside / on top) × face (happy / wink / sleepy) — happens after
  placing, in Arrange. Each bun stores its own variant in the existing
  `garden_items.paint` column as `bun:<color>:<lid>:<face>` (no schema
  change), tray chips group by variant, and a placed bun can be restyled
  per-item from the Arrange panel. Glitter specks twinkle and the lid bobs
  with the breathing. Bought into
  the tray like structures, multiples allowed; the whole footprint is
  reserved/selectable/in field bounds and must sit on clear grass (not
  water/road/rail/runway/crossing, no stacking; a roaming animal whose home
  is covered re-homes). All breathe with idle squash-and-stretch anchored at
  the base (per-item phase; bigger = slower/deeper). In normal mode a short
  tap (<6 px, <400 ms — orbit drags and Arrange mode are unaffected) presses
  a squishy flat and it bounces back through a damped-spring overshoot
  (~1 s) with heart/sparkle particles and a soft synthesized boing;
  press-and-hold squashes it until released. The **Giant Cat** blinks,
  twitches its ears, flicks its curled tail, occasionally stretches/yawns
  and meows softly (synthesized formant meow, rate-limited); tap = squash +
  meow, hold = purr with a tremble, and after ~60 s untouched it falls
  asleep (eyes shut, slow breathing, 💤 particles) until tapped awake. The
  **Giant Panda** nibbles its bamboo in occasional bursts. Animation pauses
  with the render loop when the page is hidden; particles are a capped,
  reused sprite pool.
- **Connecting tiles** (road/highway/sidewalk/trail/rail/monorail/crossing/
  fence/runway/roundabout/crosswalk/parking/ocean/beach/bridges) use the soft
  pastel concept-art style, chunky and toy-like: light warm-grey asphalt with
  bold yellow dashes, white edge lines and cream kerbs with rounded junction
  corners, wide cream paver sidewalks, sandy trails with stepping stones,
  raised gravel rail beds with chunky wooden sleepers and shiny steel rails,
  red/white striped crossing booms, tall white picket fences, thick cream
  monorail beams with pink guide stripes on big capped pillars, bold zebra
  crosswalks, runway threshold bars with edge lines/lights, a fountain
  roundabout island with a flower ring, timber crossing decks, vivid
  foam-scalloped ocean/beach with shells/starfish, kerbed marked parking
  bays, and raised railed timber-plank bridge decks on corner stone piers with ramped bank approaches. Warm sunlight
  with soft shadows. Geometry only — surfaces, adjacency, routing and
  validation are unchanged, and markings repeat per tile so seams stay flush
  at straight/corner/T/cross/end joins. Tile/decor detail reuses shared
  unit geometries/materials (iPad Safari GPU-memory safety; pixel ratio is
  capped on coarse pointers (see Performance above) and the WebGL context is force-released
  on dispose).
- **Decor extras** (`decor: true` in the shop, `buildDecor` models): Pink
  Dinosaur (80🪙), Duck (30🪙, may sit on water/ocean/beach), Street Lamp
  (25🪙, glows at night), Park Bench (30🪙), Round Tree (40🪙), Palm Tree
  (40🪙), Stone Footbridge (60🪙, 2×1, may span ocean/trail/sidewalk/water/beach, pedestrians cross),
  Windsock (25🪙), Life Ring Post (20🪙) and Seagull (20🪙). Bought into the
  tray like squishies; footprint reserved/selectable/in bounds; grass by
  default plus each item's `decorSurfaces`; rotate in Arrange mode.
- **Grass tiles** are two-tone checkerboard cushions with sparse deterministic
  decoration (tiny flowers/clover/pebbles/tufts seeded by `(col,row)`, ~18% of
  empty grass tiles, shared cached geometries) — purely visual, no
  surface/occupancy change, and decoration is hidden under occupants.
- **Audio** (`js/lib/audio.js`): soft synthesized sound, no files — generative
  music-box melody (pentatonic random walk, varied phrases) over a warm chord
  pad with generated-impulse reverb + feedback delay; night theme is calmer,
  sparser and darker. Critter/vehicle sounds are soft/filtered and random
  ambience passes one global gate (at most one ambient sound every ~20–40s
  total, not per critter); tap sounds (squishy boing/meow/purr) always play
  and duck the music briefly. Separate Music / Sounds / Ambience controls
  (on/off + volume sliders) in the 🔊 popover, persisted in localStorage
  (`gardenAudioSettings`, migrating the old `gardenMusicOn`); quiet defaults
  (music 35%, sounds 70%). Starts on first tap (autoplay rules), resumes after
  tab switches, stops + suspends on leaving the garden.
- **Help** (`js/lib/help.js`): the `?` button (home + garden) opens a modal
  explaining how Sunlight and Coins are earned.
- **Controls:** pointer-based — 1 finger orbit, 2-finger pinch zoom + two-finger
  pan, mouse-wheel zoom, tap to select, idle auto-spin (no extra addon; avoids a
  2nd Three.js copy). Wheel/pinch zoom anchors to the pointer or pinch midpoint,
  so the garden can zoom toward any field area instead of only the scene centre.
  The 3×3 nav pad (pan / zoom / ⌖ set-centre / ◎ recenter / ⛶ fit) supports
  hold-to-repeat pan and zoom. Layout fits the *visible* viewport
  (`visualViewport` height + `dvh` + safe-area insets) so the pad, popup, shop
  sheet and tray stay reachable under iOS Safari's dynamic toolbar / home
  indicator on iPhone and iPad, portrait and landscape. Scene is disposed +
  music stopped on navigation (RAF/GL freed) via a `hashchange` listener.
- **Buildings/structures** (cottage, city hall, church, museum, store, library,
  parkade, castle, apartment, gas station, restaurant, supermarket, school,
  ferry/transit/monorail stations, control tower, airport terminal, basketball
  court, pond, fountain, mountain, street label) use the same soft pastel
  style: cream walls, terracotta/pink/teal/blue roofs, rounded volumes
  (size-cached rounded-box geometry), striped awnings, chunky framed windows
  glowing warm at night, and a readable sign/icon per type (strawberry store,
  book library, chef-hat restaurant, P parkade, clock city hall/school).
  Geometry/palette only — footprints, placement, rotation and prices are
  unchanged. Shared geometries/materials only, `castShadow` on main volumes
  only; the mountain is stepped slabs (base still fills 8×8 so tunnel
  roads/rails stay hidden, portals unchanged).
- **Vehicles/animals/attractions/critters/gnome/pedestrian/signals** (Phase 3)
  use the same soft pastel style: pastel cars/buses (double-decker pink/cream),
  teal-and-pink train with cream coaches, cream/pink monorail, sailboat and
  ferry with faces, chubby private jet (airline colours/decals kept), bike with
  basket and rider, big-headed animals with cheeks, chubby gnome and
  pedestrians, pink traffic-light/stop-sign/crossing-signal posts. Geometry/
  palette only — footprints, surfaces, rotation, prices, routing and animation
  hooks (`walkLegs`/`walkArms`, swing/seesaw/carousel/pendulum/coaster, wing
  pivots, traffic heads, crossing gates) are unchanged. Shared geometries/
  materials only; the `vbox`/`vellipsoid`/`vcyl`/`vcone` helpers are the
  shared-unit-geometry versions from the performance work (no per-mesh
  unique geometry).

- **Flying critters/jet/seagull/windsock** use thick rounded patterned wings
  (no flat membranes): striped bee, blue bird with fanned tail, pink/blue
  butterfly with spots, all with correct body axis vs travel and flap pivots.
  The private jet pitches/banks in flight and retracts its gear in cruise;
  the seagull looks around, the windsock sock sways in the breeze.
- **Sky sun/moon/clouds** are soft SVG shapes (smiling sun with rays, crescent
  moon + stars, puffy clouds) keeping the time arc, drift and weather tints.
  Shop cards show their emoji on a pastel category chip (themes/hints get a
  gradient chip); real 3D thumbnails were skipped — the model builders are
  not exported and a second WebGL context risks iPad Safari context loss.
- **Shop sheet:** cream-glass bottom sheet with sticky header (coin pill,
  search, category chips incl. All). Cards show footprint + Owned ×N badges,
  "Need N more 🪙" instead of a silently disabled Buy, and a −/＋ stepper
  (no number input / iOS keyboard) only on `bulkBuy` tiles/furniture.
  Card thumbnails are the item's **real 3D model rendered lazily with the
  garden's existing WebGL renderer** (`controller.shopThumbnail`, cached per
  code — deliberately no second WebGL context, iPad Safari context cap);
  tiles/themes/hints keep pastel emoji cards (no standalone model).
- **Candy rain** (🍬, free for everyone, never shop-gated): an independent
  layer toggle in the climate popover, layered over any weather (snow +
  candy, rain + candy, …) — wrapped candies, lollipops and gumdrops (SVG,
  pastel, capped at 42 alone / 30 combined with trimmed rain/snow counts,
  pointer-events none, off with reduced motion). The pink-warm sky tint
  blends weaker over rain/snow so their grey still reads. Persisted as
  `candy: boolean`; old saved `weather: "candy"` migrates to clear + candy on.
- **Raining cats & dogs** (🐱🐶, free for everyone, never shop-gated): a
  second independent fun-layer toggle beside candy in the climate popover,
  layered over any weather and stacking with candy (snow + candy + cats &
  dogs all at once). Round pastel SVG pets — tabby / black / cream / grey
  cats, corgi-ish / floppy-ear / spotted / golden dogs, paw prints — drift
  down gently with a small tilt (never tumbling), every third under a
  parachute, a few with tiny meow/woof bubbles. Counts trim as layers
  combine: pets 28 alone / 22 with weather or candy / 16 with both; candy
  42 / 30 / 28 (with pets on clear) / 20 (all three); rain 70/52/40, snow
  55/42/32, spring petals 30/22/16 (worst case snow + candy + pets = 68
  pieces). Pointer-events none, off with reduced motion. The cream-peach
  sky tint blends weaker over rain/snow and under candy; the climate button
  icon shows the combo (🐱🐶 alone, 🍬🐾 with candy, 🌨️🍬🐾 over snow).
  Persisted as `catsdogs: boolean`; older saved settings without the field
  load as off.
- **Seasonal holiday decor** (free, auto by local date; `sky.js`
  `holidayForDate`/`resolveHoliday`, climate popover Holiday: Auto/Off/
  preview): 🎄 Christmas Dec 1–31 (big tree + gifts, snowmen, wreaths,
  string lights), 🎃 Halloween Oct 1–31 (pumpkins, ghosts, bats, lights),
  🏮 Lunar New Year 7 days before → 15 days after the new year (lantern
  strings, gold ingots, firecrackers; date table 2025–2040, lanterns win
  over Valentine's from 3 days before), 💗 Valentine's Feb 1–14 (hearts,
  rose bushes, bunting), 🍁 Canada Day Jun 25–Jul 7 (flags with maple leaf,
  red/white bunting and balloons), 🌸 Spring/Easter April (blossom trees,
  eggs, bunnies, falling petals). Decor is a deterministic 3D overlay on
  empty grass + building fronts + lamps/trees — no layout or DB change,
  shared geometry/materials, rebuilt only on layout edits. Decor is an
  award that grows with the garden (`sky.js holidayTier`, Lv1–5 by plant
  count 0/200/700/1500/2500 or Sunlight 0/1k/5k/20k/50k, whichever is
  higher; climate popover shows the level + next-tier hint): higher tiers
  spread more clusters across field quadrants (ground 12→20, attachments
  8→12), add quadrant heroes (1→4: big tree / pumpkin patch / lantern
  arch / heart / flag / blossom) and scale pieces up (×1.0→×1.7) so they
  read on a 55×55 garden. Static holiday meshes are merged by material
  (animated bulbs stay individual), no shadow casters — measured 241
  holiday meshes at Lv5, under the ~300 cap. Blinking is designed per
  holiday: Christmas multicolour chase + star glow pulse, Halloween candle
  flicker + ghost bob/fade + pumpkin glow, Lunar lantern warm pulse + gold
  sparkle, Valentine heartbeat pulse, Canada Day red/white sparkle, spring
  petal shimmer + egg glow — shared-material emissive choreography plus
  per-object scale/opacity phase (no per-bulb materials), static under
  prefers-reduced-motion.
- **Compact chrome:** slimmer site navbar (38px logo, tighter padding) and
  garden topbar — watering/Arrange merge into the top row when it fits and
  wrap below on narrow screens; topbar buttons are 36px on mouse/trackpad
  desktops and stay ≥40px on touch devices.

`js/lib/garden.js` still exports `gardenStats(words)` (per-mastery counts).

**Huge holiday heroes.** Hero decor scales with tier and field size: at
Lv5 on a ~55×55 field the main hero is ~9 cells tall (5-tier Christmas
tree with spiral chase lights, star, glow beacon + ground ring, snowman
and gifts at the base; lantern arch / pumpkin patch / heart / flag /
blossom tree scale proportionally), secondary heroes ~half that.
Placement prefers the largest empty-grass clearance near centre/quadrant
targets so heroes are not buried in dense plants. Static meshes merge by
material, no shadow casters, mesh cap unchanged.

**Border chasing lights.** A perimeter string runs around the land edge,
laid out per side into ~6-cell post spans that land exactly on the corners
(thicker corner posts, solid instanced wire through exact corners, bulbs
hanging from the wire on sockets at even ~1.25-cell spacing, cap 240).
Instanced bulbs in 16 phase groups so
a chase wave, slow colour wave (warm/cool tint) and per-phase twinkle
travel around the border in ~16 draw calls; only material colours and
halo opacity update per frame (no instance uploads), and the halo is
split by the same phases so the glow chases with the bulbs). Shape/palette
per holiday: Christmas multicolour bulbs + star post tops, Halloween
orange/purple pumpkin lanterns (flicker), Lunar red/gold lanterns with
tassels (warm pulse), Valentine pink/red hearts (heartbeat), Canada
red/white maple leaves (sparkle), spring pastel eggs (shimmer). Density
scales with tier (~1.25 cells Lv1-2, ~1.1 cells Lv3-5, hard cap 240
bulbs — ~180 on a 55x55 field), strong halo glow at night, dimmer but clearly
visible chase by day, steady static glow under reduced motion. Visual overlay on the border edge only; never
blocks placement/arrange. `__gardenHoliday.border` reports bulb/post counts.

**Holiday fireworks.** Occasional sky-background bursts (one 2D canvas in
the sky decor layer, pointer-events none, particle cap 420, shells 2-3
every 6-12s, first burst ~1.2s after entering/enabling). Shapes/colours
per holiday: Christmas red/green/gold stars + snowflakes, Lunar red/gold
peony + willow trails, Halloween orange/purple pumpkin + ghost sparkles
(gentle), Valentine pink heart bursts, Canada red/white maple bursts,
spring pastel flowers. Alpha scales with nightFactor (subtle by day,
strong dusk/night); no sound. Climate popover Fireworks On/Off (default
on, persisted as `fireworks` in gardenClimate; older settings load on),
respects Holiday Auto/Off/preview, off under prefers-reduced-motion and
when the tab is hidden.

Camera near/far scale with distance and field size (near ≈ 2% of distance,
far = distance + field diagonal + 60): a fixed near=0.1/far=200 lost depth
precision at fit distance on large fields, making ground layers z-fight and
parts vanish while orbiting. Perimeter/merged holiday meshes are not frustum
culled (few draws, field-spanning bounds).

### Placement performance
There is no far-LOD tier, adaptive quality governor, or `__gardenPerf`
diagnostic (an earlier draft of this section described them; they were
never implemented). The placement-path performance work is the edit gating
described under Performance above: holiday rebuilds, crosswalk/animal
reconcile, vehicle re-anchoring and night-glow are scoped to the edits that
can actually affect them, tap picking is cell-lookup + spatially filtered
raycast instead of a whole-garden raycast, and Arrange/shop freeze ambient
animation at a ~30fps cap so edits get the frame budget. One visible
trade-off: holiday ground decor is not re-scattered when a road/tile is
placed under it, so a decor piece can briefly overlap a new tile until the
next bounds/building/cottage/lamp/tree edit (or reload) rebuilds the layer.

Shop sheet closes on any pointerdown outside it (garden canvas, toolbar, nav pad); clicks inside the sheet or on the Shop button do not close it. Shop thumbnails use bounding-sphere camera fit + `object-fit: contain` so models are never cropped.


## Visit Garden (read-only)

Another learner's garden can be visited read-only from the leaderboard
(`#/learner/garden/visit/:id`; parent: `#/parent/garden/visit/:id`).
Visibility is **learner-controlled and private by default**:
`profiles.garden_public` (Settings → Privacy → “Let other learners visit
my garden”, off by default) is separate from leaderboard `is_public`;
the Visit button appears only when it is on (otherwise “🔒 Private
garden”), and the parent/owner can always view. RLS mirrors this:
`garden_items`/`garden_plants` SELECT is own/parent/`garden_public`
owner only, and `words`/`review_schedule` gain a `garden_public` SELECT
policy for the plant popup. Read-only means orbit/zoom, tap squishies,
and tap plants for word + pronunciation — no shop, arrange, review,
climate/settings writes, or layout persistence. Climate choice is
per-browser localStorage, so a visit shows the neutral Auto sky/holiday
rather than the owner's saved climate or the visitor's. Leaderboard
garden-derived numbers (plants/items, coins left) are masked 🔒 while a
garden is private. Deploy order: run `sql/tmp_garden_public.sql` once
(same DDL merged into `sql/SUPABASE_SETUP.sql`), then delete the tmp
file; before it runs, every garden reads as private.

## Farm: seeds, crops and the cargo plane

- The shop's **🌱 Farm Seeds & Cargo** category sells 36 seed kinds
  (12 small / 12 medium / 12 big, catalog in `js/lib/farm.js`). Small seeds
  cost 2–4 coins and grow to 2×2 in 4 days (sell 2–7 each); medium 5–10 →
  3×3 in 6 days (sell 7–15); big 10–20 → 4×4 in 9 days (sell 15–30).
  A seed starts on 1×1 but its **whole final footprint is reserved at
  planting** and must be completely empty grass — no surfaces, items,
  word plants or other crops — so a growing crop can never overlap.
- A planted crop **cannot be moved or removed**, and planting is not
  undoable (Arrange history is cleared when a seed is planted). Growth is
  by whole days: seed → sprout → plant/tree → fruiting → ripe; the model
  grows from 1×1 to its final size over the same days. Yield (1–20 of the
  same crop) and each item's sell price are deterministic (same hash in
  JS and SQL), so the tray shows real prices before selling.
- Tap a ripe crop → **Collect** → the harvest goes to the persistent
  **🧺 Harvest tray** (`farm_harvest_items`). Tap the tray, choose up to
  **50 things**, and **Sell by cargo plane**: renting a plane costs half
  the sale price (rounded down); buying your own **Cargo Plane** (500
  coins, rests on a runway) makes every trip free. The plane flies off
  and (when owned) comes back. Sale income is a `farm_sales` ledger row
  whose net feeds the derived coin balance — never a stored balance.
- Planting / collecting / selling run through SQL RPCs
  (`farm_plant_crop` / `farm_collect_crop` / `farm_sell_harvest`) with row
  locks, so nothing can be collected or sold twice. Deploy order: run
  `sql/tmp_farm_seeds_cargo.sql` in the Supabase SQL Editor once; until
  then the farm reads as empty and planting explains the setup step.

## Fishing: ocean nets, sorting the catch and the Harbour Air seaplane

- **The garden itself is a reward activity** (Mingjie, 2026-12-25):
  the garden page opens only once **all of today's missions are done at
  the learner's pass rate** (locked screen listing what is missing;
  visits are never gated), and time in the garden is capped at the
  learner's `garden_daily_minutes` per day (default 10; 0 = no limit) —
  a ⏱️ countdown chip in the top bar, accrued server-side by
  `garden_heartbeat` into `garden_time` only while the page is open and
  visible, and a time-up overlay at zero. Deploy:
  `sql/tmp_daily_limits.sql`.
- **Fishing is a reward activity** (Mingjie, 2026-12-24): the panel
  unlocks only once **all of today's missions are done** (checked in the
  garden page with `buildMissions`/`allMissionsDone`, like Tiny Lander's
  unlock; the locked panel lists what is still missing), and the learner
  gets their configured **fishing minutes per day**
  (`fishing_daily_minutes`, default 5; 0 = no limit).
  Time counts only while the fishing panel is open: the
  `fishing_heartbeat` RPC accrues it server-side (date computed in
  America/Vancouver, max +15 s per heartbeat, `fishing_time` table), a
  closing heartbeat with `p_playing = false` banks the last seconds, and
  `fishing_cast` itself refuses once the day's 300 seconds are used up.
  A cast already paid for can always be sorted after time runs out, and
  selling kept catch from the Harvest tray is not time-gated. Deploy:
  run `sql/tmp_daily_limits.sql` once in the Supabase SQL Editor.
- The **🎣 Fishing** button opens the fishing panel. The garden needs at
  least one **ocean block**: put the net in the ocean, then **⬆ Haul up**
  — each cast costs **50 coins** and hauls up **1–5 sea animals** that
  really live around Victoria, BC (catalog in `js/lib/fishing.js`: 12 fish
  such as Copper Rockfish, Lingcod, Chinook Salmon and Pacific Halibut,
  plus Red Rock, Dungeness and Graceful crabs), each sized inside its
  species' realistic range. Fish size classes roll small 50% / medium 25%
  / large 23% / extra-large 2%; crab carapace bands roll under 115 mm 25%
  / 115–130 mm 50% / 131–160 mm 23% / 161+ mm 2% (each animal is 65%
  fish, 35% crab). Generation is server-side in the `fishing_cast` RPC
  with the same FNV-1a hash and constants as the JS, so the catch is
  exactly what the tests describe.
- When the net comes up, the catch is a labelled list ("Copper Rockfish —
  small", "Red Rock Crab 174 mm"). Tap an animal and **🌊 Throw back** to
  release it — anything may be thrown. A crab **under 115 mm cannot be
  kept**: finishing sorting with one in the keep pile records a
  **200-coin fine per undersized crab** on the cast ledger. **🧺 Go in
  the tray** (`fishing_keep_catch`) sends the kept animals to the tray and
  throws back everything else.
- The **Catch Tray** lives inside the Harvest tray panel: every animal is
  listed on its own row with a drawn picture and a label — `Fish: <name>,
  size: <class> (<cm> cm)` or `Crab: <name>, size: <mm> mm` — and its own
  sell price. Selling works exactly like farm produce: pick animals, sell
  by cargo plane, max 50 per trip, rent is half the gross (rounded down)
  or free with an owned Cargo Plane (`fishing_sell_catch` →
  `fishing_sales` ledger). Fish sell by class (small 10–20, medium 20–30,
  large 30–50, extra-large up to 1000 for a near-maximum specimen); crabs
  by size (115–130 mm: 10–30; 131–160 mm: 30–60; 161+ mm: up to 1000 at
  the species' maximum). Cast costs and fines are ledger rows too
  (`fishing_casts`), so derived coins (`getUserCoins`) include fishing
  spend and fishing income — never a stored balance. Deploy order: run
  `sql/tmp_fishing.sql` in the Supabase SQL Editor once (needs the farm
  section first — it reuses `farm_hash32`); until then fishing reads as
  empty and casting explains the setup step.
- A blue **Harbour Air seaplane** visits gardens whose ocean forms a
  **straight run of at least 10 ocean blocks** (horizontal or vertical):
  it lands on the run, taxis, rests on the water, then takes off, on a
  slow loop. Gardens without such a run simply never see it. The run
  detection is the pure `findOceanRun` in `js/lib/fishing.js`; the plane
  is a voxel model with floats and a HARBOUR AIR sign, built in
  `garden3d.js` like the cargo plane.
