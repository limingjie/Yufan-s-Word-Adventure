// ============================================================================
// garden3d.js — full-screen 3D Word Garden (Three.js, voxel blocks)
// ============================================================================
// Loaded as an ES module from CDN (no build step — same mechanism as Supabase).
// The garden is a grid of Minecraft-style dirt+grass blocks; each word's plant
// (an emoji billboard sprite) stands on its own block. Flat solid colours, no
// gradients. Shop creatures wander with slow, varied behaviour.
//
// LAYOUT IS STORED, NOT DERIVED. Every plant and every placeable item remembers
// a fixed integer (col, grid_row). The rendered field is the bounding box of all
// entities + a 2-cell padding ring on each side (so there's always room to drag
// things around); dropping near an edge auto-grows the field next rebuild.
//
// Each block has one ground surface plus an optional elevated monorail layer:
//   • surface  — grass (default) | road | trail | sidewalk | rail | crossing | fence | runway | ocean | beach | parking | bridge | crosswalk
//   • elevated — monorail track/bridge; can overlay road or rail
//   • occupant — one of: plant | vehicle(car/bus/train/traincar/privatejet) | structure | animal | (none)
// A car/bus needs a road surface, a train needs rail, and a jet needs runway. One occupant per
// block, so a plant must be moved before its block can become a road/rail.
//
// createGarden(canvas, opts) → controller
//   opts.words     [{ id, word, review_level }]
//   opts.dueIds    Set of word ids needing water
//   opts.plantPos  Map<wordId,{col,row}>  stored plant positions (may be partial)
//   opts.placed    [{ id, code, col, row, rotation }]  placed items (positions set)
//   opts.items     [item_code, …]  free decorations (sky critters / gnome) —
//                  duplicates allowed, they stack
//   opts.night / opts.warm  bool theme flags
//   opts.onPlantClick(wordId)               tap a plant (normal mode → review)
//   opts.onAssignHomes([{wordId,col,row}])  words that had no stored position
//   opts.onItemMoved(id,col,row,rotation,metadata) a placed item was dropped/rotated/styled
//   opts.onItemRemoved(id)                  a placed item was removed
//   opts.onPlantMoved(wordId,col,row)       a plant was dragged to a new block
//   opts.onSelectItem(id|null)              a placed item was selected/deselected
//   opts.onInvalidDrop(reason)              a drop was rejected (show a hint)
//   opts.onItemPlaced(id, code)             a tray item was newly placed
//                                           (drag drop or Place-now tap)
//   opts.farmCrops [{ id, purchase_id, crop_code, col, grid_row,
//                     planted_at, harvested_at }]  farm crops (not placed items)
//   opts.onFarmCropClick(crop)              tap a farm crop (normal or Arrange)
//   opts.onFarmPlant({ seedItemId, code, cropCode, col, row, crop })
//                                           a seed was planted (optimistic crop
//                                           already shown; page persists, then
//                                           refreshFarmCrops / removeFarmCrop)
// Controller also: addFarmCrop(crop), removeFarmCrop(id),
// refreshFarmCrops(crops), flyCargoPlane({ owned }) -> Promise.

import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/+esm";

import { masteryEmoji } from "./srs.js";
import { SHOP } from "./coins.js";
import { creatureSound, vehicleSound, squishySound, placementSound } from "./audio.js";
import { buildGrassCushion, buildGrassDecoration, buildSquishy, formatBunVariant, parseBunVariant } from "./squishies.js?v=bun1";
import { planAutoArrange as planPlantAutoArrange } from "./auto-arrange.js?v=auto2";
import {
    FARM_CROP_BY_CODE,
    cropStage,
    farmFootprintCells,
    seedCodeForCrop,
    cropCodeFromSeedCode,
} from "./farm.js";
import { findOceanRun } from "./fishing.js";

const PHRASES = ["Great!", "Yay!", "Nice!", "Wow!", "Bloom! 🌸", "Keep going!", "Lovely!", "Hello! 👋", "So pretty!"];
const STRUCTURE_CODES = ["pond", "fountain", "cottage"];
const BUILDING_CODES = new Set([
    "gasstation",
    "restaurant",
    "supermarket",
    "school",
    "ferryterminal",
    "basketballcourt",
    "cityhall",
    "church",
    "museum",
    "store",
    "library",
    "parkade",
    "streetlabel",
    "castle",
    "apartmentbuilding",
    "mountain",
]);
const ATTRACTION_CODES = new Set([
    "slide",
    "swings",
    "seesaw",
    "sandbox",
    "climbingframe",
    "merrygoRound",
    "pendulumride",
    "rollercoaster",
]);
// Every building/structure (plus attractions, decor and squishies) can be
// rotated in Arrange mode — square footprints rotate visually (front, sign
// and awning turn) even though the reserved cells do not change. Tiles,
// vehicles and animals auto-face/auto-connect and are not rotatable.
export function isRotatableCode(code) {
    const info = SHOP[code];
    return !!(
        BUILDING_CODES.has(code) ||
        STRUCTURE_CODES.includes(code) ||
        ATTRACTION_CODES.has(code) ||
        info?.station ||
        info?.monorailStation ||
        info?.tower ||
        info?.terminal ||
        info?.decor ||
        info?.squishy
    );
}
const PAD = 2; // always keep 2 empty rings around the content
const SP = 1.0; // blocks sit flush, Minecraft-style
const TOP = 0.5; // block top surface y
const PATH_WALKER_SHARE = 0.85;
const WALKWAY_SURFACES = new Set(["sidewalk", "trail"]);
// Ground-mover speeds in cells per second.
const WALKER_SPEED_RANGES = {
    pedestrian: [0.75, 1.0],
    cat: [0.65, 0.9],
    dog: [0.85, 1.15],
    rabbit: [1.0, 1.35],
    chicken: [0.45, 0.7],
    pig: [0.45, 0.7],
    cow: [0.35, 0.55],
    deer: [0.8, 1.1],
    bear: [0.4, 0.65],
};
const MONORAIL_SURFACES = new Set(["monorail", "monorailbridge"]);
// Bridge overlay surfaces: a bridge is a deck OVER a ground surface (ocean),
// not a replacement for it — same layered model as monorail-over-road and
// crosswalk-over-road. cell.surface stays "ocean", cell.bridgeSurface carries
// the deck, so removing the bridge leaves the ocean behind. Legacy bridges
// placed on grass (pre-overlay) keep surface="roadbridge"/"railbridge" and
// also set bridgeSurface, so routing/rendering treat both forms alike.
const BRIDGE_SURFACES = new Set(["roadbridge", "railbridge"]);
const cellKey = (c, r) => `${c}:${r}`;

// Which vehicle network a cell carries, bridge overlays included. Pure and
// exported for logic tests: road/rail decks over ocean carry cars/trains,
// and every bridge deck is raised high enough that boats/ferries sail
// underneath, so a bridge overlay never blocks the water network.
export function cellCarries(cell, vehSurf) {
    if (!cell) return false;
    if (vehSurf === "water") return cell.surface === "ocean";
    if (vehSurf === "monorail")
        return cell.monorailSurface === "monorail" || cell.monorailSurface === "monorailbridge"
            || cell.surface === "monorail" || cell.surface === "monorailbridge";
    if (vehSurf === "road")
        return ["road", "crossing", "parking", "roadbridge", "roundabout"].includes(cell.surface)
            || cell.bridgeSurface === "roadbridge";
    if (vehSurf === "rail")
        return ["rail", "crossing", "railbridge"].includes(cell.surface)
            || cell.bridgeSurface === "railbridge";
    return cell.surface === vehSurf;
}

// ── Raised bridges ──────────────────────────────────────────────────────────
// Every bridge deck (road / rail / stone footbridge / monorail) sits
// BRIDGE_DECK_LIFT above its normal height so boats and ferries (mast/funnel
// tops ~1.5 world units) pass underneath. Supports stand at the four deck
// CORNERS only: a pier beside the deck edge sits in the boat channel (boats
// cross under the span, through both side-pier positions), and a pier on the
// span centreline sits in the vehicle lane where the bank ramp arrives.
// Corner piers at (±0.46, ±0.46) clear both — the widest boat (ferry, half
// width ~0.34 incl. life rings) and the widest vehicle (half width ~0.26)
// pass with margin. The connecting road/rail/trail/monorail on each bank ramps up
// to the deck: over two approach cells when the approach runs straight
// (half the lift per cell), otherwise over the single bank cell. Pure and
// exported for logic tests; rendering and vehicle/walker height both read
// this one elevation map so geometry and motion can never disagree.
// info = { kind: "deck"|"ramp"|"link", center, slope, dc, dr } where center
// is the lift at the cell centre, slope the lift gained per cell toward the
// bridge along (dc, dr), so lift at offset (dx, dz) from the centre is
// center + (dx*dc + dz*dr) * slope — continuous across cell edges.
export const BRIDGE_DECK_LIFT = 1.1;
// Corner-pier geometry (see above): offset from the cell centre on both
// axes, and pier radius. Inner pier edge sits 0.37 from either centreline.
export const BRIDGE_PIER_OFFSET = 0.46;
export const BRIDGE_PIER_RADIUS = 0.09;
export function bridgePierPositions() {
    const o = BRIDGE_PIER_OFFSET;
    return [[-o, -o], [o, -o], [-o, o], [o, o]];
}
// A ramp tile tilted by atan(slope) projects only cos(tilt) of its length
// onto the ground, leaving a horizontal gap at both seams (0.06 cells at
// slope 0.55, 0.16 at slope 1.1). Stretching the tile along the slope axis
// by hypot(1, slope) makes its projection exactly one cell again.
export function rampStretch(slope) {
    return Math.hypot(1, slope || 0);
}
const BRIDGE_NETWORKS = {
    road: {
        deck: (cell) => cell?.bridgeSurface === "roadbridge" || cell?.surface === "roadbridge",
        approach: (cell) => cell?.surface === "road",
    },
    rail: {
        deck: (cell) => cell?.bridgeSurface === "railbridge" || cell?.surface === "railbridge",
        approach: (cell) => cell?.surface === "rail",
    },
    walk: {
        deck: (cell) => cell?.bridgeSurface === "footbridge",
        approach: (cell) => cell?.surface === "trail" || cell?.surface === "sidewalk",
    },
    monorail: {
        deck: (cell) => cell?.monorailSurface === "monorailbridge" || cell?.surface === "monorailbridge",
        approach: (cell) => cell?.monorailSurface === "monorail" || cell?.surface === "monorail",
    },
};
export function bridgeLiftAt(info, dx = 0, dz = 0) {
    if (!info) return 0;
    return info.center + (dx * info.dc + dz * info.dr) * (info.slope || 0);
}
export function bridgeElevation(cells) {
    const out = new Map();
    const get = (c, r) => cells.get(cellKey(c, r));
    const set = (c, r, net, info) => {
        const key = cellKey(c, r);
        const entry = out.get(key) || {};
        const prev = entry[net];
        if (prev?.kind === "deck") return;
        if (prev && info.kind !== "deck") {
            // Ramps arriving from opposite sides meet as a flat elevated
            // link (two bridges one cell apart); otherwise keep the higher.
            if (prev.dc === -info.dc && prev.dr === -info.dr)
                entry[net] = { kind: "link", center: BRIDGE_DECK_LIFT, slope: 0, dc: info.dc, dr: info.dr };
            else if (info.center > prev.center) entry[net] = info;
        } else entry[net] = info;
        out.set(key, entry);
    };
    const DIRS = [[0, -1], [0, 1], [1, 0], [-1, 0]];
    for (const [net, { deck, approach }] of Object.entries(BRIDGE_NETWORKS)) {
        for (const [key, cell] of cells) {
            if (!deck(cell)) continue;
            const [c, r] = key.split(":").map(Number);
            set(c, r, net, { kind: "deck", center: BRIDGE_DECK_LIFT, slope: 0, dc: 0, dr: 0 });
            // Span axis: deck neighbours win; a lone deck tile takes the
            // axis of an opposite approach pair. Approaches only ramp at
            // the span ends — a parallel road beside the span stays flat.
            const deckDirs = DIRS.filter(([dc, dr]) => deck(get(c + dc, r + dr)));
            const approachDirs = DIRS.filter(([dc, dr]) => approach(get(c + dc, r + dr)) && !deck(get(c + dc, r + dr)));
            const axisOf = (dirs) =>
                dirs.some(([dc]) => dc !== 0) && !dirs.some(([, dr]) => dr !== 0) ? "x"
                : dirs.some(([, dr]) => dr !== 0) && !dirs.some(([dc]) => dc !== 0) ? "z" : null;
            let axis = axisOf(deckDirs);
            if (!axis) {
                const ew = approachDirs.some(([dc]) => dc === 1) && approachDirs.some(([dc]) => dc === -1);
                const ns = approachDirs.some(([, dr]) => dr === 1) && approachDirs.some(([, dr]) => dr === -1);
                axis = ew && !ns ? "x" : ns && !ew ? "z" : null;
            }
            for (const [dc, dr] of approachDirs) {
                if (axis === "x" && dc === 0) continue;
                if (axis === "z" && dr === 0) continue;
                const toward = { dc: -dc, dr: -dr }; // from bank toward deck
                const bankC = c + dc, bankR = r + dr;
                const next = get(bankC + dc, bankR + dr);
                if (approach(next) && !deck(next)) {
                    // Two-cell ramp: half the lift per cell.
                    set(bankC, bankR, net, { kind: "ramp", center: BRIDGE_DECK_LIFT * 0.75, slope: BRIDGE_DECK_LIFT / 2, ...toward });
                    set(bankC + dc, bankR + dr, net, { kind: "ramp", center: BRIDGE_DECK_LIFT * 0.25, slope: BRIDGE_DECK_LIFT / 2, ...toward });
                } else {
                    set(bankC, bankR, net, { kind: "ramp", center: BRIDGE_DECK_LIFT / 2, slope: BRIDGE_DECK_LIFT, ...toward });
                }
            }
        }
    }
    return out;
}

// Which expensive refresh steps an edit actually needs. Pure and exported
// for logic tests. Holiday decor attaches only to buildings/cottage/lamps/
// round trees and its border follows the field bounds, so a road/tile/pond
// edit must NOT rebuild it (that full-field scan + hero sort was the
// December placement hitch). Crosswalks only go stale when a road (or the
// crosswalk itself / a roundabout over roads) changes. Vehicles only need
// re-anchoring when their own network's surface changes.
// vehicleNetworks: null = all networks (unknown edit), [] = none.
const SURFACE_VEHICLE_NETWORKS = {
    road: ["road"], parking: ["road"], roadbridge: ["road"],
    rail: ["rail"], railbridge: ["rail"],
    crossing: ["road", "rail"], roundabout: ["road"],
    monorail: ["monorail"], monorailbridge: ["monorail"],
    runway: ["runway"], ocean: ["water"],
};
export function gardenEditPlan({ code = null, surface = null, crosswalk = false,
    building = false, boundsChanged = false, unknown = false } = {}) {
    return {
        holiday: unknown || boundsChanged || building ||
            code === "cottage" || code === "lamppost" || code === "roundtree",
        crosswalk: unknown || crosswalk || surface === "road" || code === "roundabout",
        vehicleNetworks: unknown ? null : [...(SURFACE_VEHICLE_NETWORKS[surface] || [])],
    };
}

export function createGarden(canvas, opts = {}) {
    const words = opts.words || [];
    const dueIds = opts.dueIds || new Set();
    const pedestrianOutfits = new Map();
    const onClick = opts.onPlantClick || (() => {});
    const cb = {
        assignHomes: opts.onAssignHomes || (() => {}),
        itemMoved: opts.onItemMoved || (() => {}),
        itemRemoved: opts.onItemRemoved || (() => {}),
        plantMoved: opts.onPlantMoved || (() => {}),
        selectItem: opts.onSelectItem || (() => {}),
        invalidDrop: opts.onInvalidDrop || (() => {}),
        itemPlaced: opts.onItemPlaced || (() => {}),
        farmCropClick: opts.onFarmCropClick || (() => {}),
        farmPlant: opts.onFarmPlant || (() => {}),
        setCenterMode: opts.onSetCenterModeChange || (() => {}),
    };
    let isNight = !!opts.night;
    let holidayName = opts.holiday || null; // seasonal decor overlay (free)
    let borderPhaseMats = []; // 16 phase materials for border chase lights
    let borderHaloMats = []; // phase-synced halo materials (same phases)
    const holidaySunlight = opts.sunlight || 0;
    let isWarm = !!opts.warm;
    let arrange = false;
    let layoutLocked = false; // auto-arrange preview: orbit only, no edits
    let shopOpen = false; // page mirrors shop sheet via setShopOpen()

    // iPad Safari loses the WebGL context under GPU memory pressure
    // (getShaderInfoLog returns null -> Three.js throws). On touch devices
    // trade MSAA + pixel ratio for a much smaller drawing buffer; the chunky
    // flat-colour models stay readable. Pixel ratio drops further for very
    // large fields (see applyQuality in buildLayout).
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    const reducedMotion = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: !coarse, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, coarse ? 1.25 : 2));
    canvas.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        try { cancelAnimationFrame(raf); } catch {}
        const note = document.createElement("div");
        note.textContent = "Garden graphics paused — tap to reload";
        note.style.cssText =
            "position:absolute;inset:auto 1rem 1rem 1rem;padding:.7rem;background:#fff8;border-radius:.7rem;text-align:center;cursor:pointer;z-index:5";
        note.onclick = () => location.reload();
        canvas.parentElement?.appendChild(note);
    });
    // Soft toy-like shadows (concept art): one shadow-casting sun, PCF-soft.
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = coarse ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    // Static garden: re-render the shadow map only when something that casts
    // actually changes (layout edit, or a few times a second while vehicles /
    // walkers / squishies move) instead of doubling every frame's draw calls.
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);

    // Flat lighting (no gradients). Warmer if "Sunny Day"; dimmer at night.
    const ambientLight = new THREE.AmbientLight(0xfff4e0, 0.7);
    scene.add(ambientLight);
    const sunLight = new THREE.DirectionalLight(0xfff0d0, 1.3);
    sunLight.position.set(9, 15, 6);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(coarse ? 1024 : 2048, coarse ? 1024 : 2048);
    sunLight.shadow.camera.left = -22;
    sunLight.shadow.camera.right = 22;
    sunLight.shadow.camera.top = 22;
    sunLight.shadow.camera.bottom = -22;
    sunLight.shadow.camera.far = 45;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.radius = 4;
    scene.add(sunLight);
    // Lighting follows the sky/climate state from js/lib/sky.js: warm low
    // sun at dawn/dusk, bright noon, dim blue night (window glow on).
    // `light` carries interpolated values; night/warm kept for compat.
    function setTheme({ night = isNight, warm = isWarm, light = null } = {}) {
        isNight = !!night;
        isWarm = !!warm;
        if (light) {
            ambientLight.intensity = light.ambient;
            ambientLight.color.set(light.ambientColour);
            sunLight.color.set(light.sunColour);
            sunLight.intensity = light.sun;
        } else {
            ambientLight.intensity = isNight ? 0.55 : isWarm ? 0.85 : 0.7;
            sunLight.color.set(isNight ? 0xbfd4ff : isWarm ? 0xffe9b0 : 0xfff0d0);
            sunLight.intensity = isNight ? 0.45 : 1.3;
        }
        updateWalkerSleep();
        updateNightGlow();
    }

    // ── Materials & shared geometry ────────────────────────────────────────────
    const dirtMat = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 1, flatShading: true });
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x71ba44, roughness: 1, flatShading: true });
    const grassMatAlt = new THREE.MeshStandardMaterial({ color: 0x7cc24a, roughness: 1, flatShading: true });
    const waterMat = new THREE.MeshStandardMaterial({ color: 0x1fb6f2, roughness: 0.55, flatShading: true });
    const oceanMat = new THREE.MeshStandardMaterial({ color: 0x0f96e8, roughness: 0.5, flatShading: true });
    const beachMat = new THREE.MeshStandardMaterial({ color: 0xf9e2a4, roughness: 1, flatShading: true });
    const parkingMat = new THREE.MeshStandardMaterial({ color: 0xaab0b7, roughness: 1, flatShading: true });
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xf5e6c2, roughness: 1, flatShading: true });
    const roadMat = new THREE.MeshStandardMaterial({ color: 0xa9aeb5, roughness: 1, flatShading: true });
    const highwayMat = new THREE.MeshStandardMaterial({ color: 0x8d939b, roughness: 1, flatShading: true });
    const trailMat = new THREE.MeshStandardMaterial({ color: 0xecc98f, roughness: 1, flatShading: true });
    const sidewalkMat = new THREE.MeshStandardMaterial({ color: 0xf8ecd2, roughness: 1, flatShading: true });
    const sidewalkJointMat = new THREE.MeshStandardMaterial({ color: 0xe9d5ab, roughness: 1, flatShading: true });
    const runwayMat = new THREE.MeshStandardMaterial({ color: 0x9aa1a9, roughness: 1, flatShading: true });
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xffc93c, roughness: 1, flatShading: true });
    const tieMat = new THREE.MeshStandardMaterial({ color: 0x86552c, roughness: 1, flatShading: true });
    const railMat = new THREE.MeshStandardMaterial({ color: 0xf2f6fb, roughness: 0.25, metalness: 0.7, flatShading: true });
    const okMat = new THREE.MeshStandardMaterial({ color: 0x35c759, transparent: true, opacity: 0.45 });
    const badMat = new THREE.MeshStandardMaterial({ color: 0xff3b30, transparent: true, opacity: 0.45 });
    // BoxGeometry material order: +x,-x,+y(top),-y,+z,-z
    const blockGeo = new THREE.BoxGeometry(SP, 1, SP);
    const slabGeo = new THREE.BoxGeometry(SP, 0.1, SP);
    // Shared unit geometries for tile/decor detail (scaled per mesh, never
    // disposed — see userData.sharedGeometry checks in disposeGroup).
    const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const unitCylGeo = new THREE.CylinderGeometry(1, 1, 1, 14);
    const unitCylLowGeo = new THREE.CylinderGeometry(1, 1, 1, 10);
    const unitBallGeo = new THREE.SphereGeometry(1, 10, 7);
    const unitConeGeo = new THREE.ConeGeometry(1, 1, 12);
    const unitPlaneGeo = new THREE.PlaneGeometry(1, 1);
    function tbox(parent, w, h, d, x, y, z, mat) {
        const m = new THREE.Mesh(unitBoxGeo, mat);
        m.scale.set(w, h, d);
        m.position.set(x, y, z);
        m.userData.sharedGeometry = true;
        m.receiveShadow = true;
        parent.add(m);
        return m;
    }
    function tcyl(parent, r, h, x, y, z, mat) {
        const m = new THREE.Mesh(unitCylGeo, mat);
        m.scale.set(r, h, r);
        m.position.set(x, y, z);
        m.userData.sharedGeometry = true;
        m.receiveShadow = true;
        parent.add(m);
        return m;
    }
    function tball(parent, rx, ry, rz, x, y, z, mat, glow = false) {
        const m = new THREE.Mesh(unitBallGeo, mat);
        m.scale.set(rx, ry, rz);
        m.position.set(x, y, z);
        m.userData.sharedGeometry = true;
        m.receiveShadow = true;
        if (glow) m.userData.glow = true;
        parent.add(m);
        return m;
    }
    // Deterministic 0..1 hash for seeded tile detail (stable across rebuilds).
    const tileHash = (c, r, salt = 0) => {
        let h = (c * 374761393 + r * 668265263 + salt * 2246822519) | 0;
        h = Math.imul(h ^ (h >> 13), 1274126177);
        return ((h ^ (h >> 16)) >>> 0) / 4294967295;
    };

    // ── Voxel models (flat-colour boxes, no external assets) ────────────────────
    // Shared materials so rebuilds never dispose them (disposeGroup frees only the
    // per-box geometries). Models face +x and sit with their base on y = 0; the
    // caller positions the group on the block top. Windows tagged userData.glow
    // are swapped to a bright material at night (updateNightGlow).
    const flat = (c, extra) => new THREE.MeshStandardMaterial({ color: c, roughness: 1, flatShading: true, ...extra });
    const PAL = {
        carBody: flat(0xff7d8a),
        carRoof: flat(0xfff3df),
        carBlue: flat(0x7fc4e8),
        carBlueRoof: flat(0xfff3df),
        carGreen: flat(0x8fd694),
        carGreenRoof: flat(0xfff3df),
        boat: flat(0xf4f6f8),
        boatHull: flat(0x4a90d9),
        boatSail: flat(0xffd9e8, { side: THREE.DoubleSide }),
        busBody: flat(0x8ecdf0),
        busRoof: flat(0xfff3df),
        jetBody: flat(0xf4f6f8),
        jetStripe: flat(0x2f8fe8),
        tyre: flat(0x23282f),
        glass: flat(0x9fd8ff),
        headlight: flat(0xfff2a8),
        taillight: flat(0x8a1414),
        trainBody: flat(0x3fb8a6),
        trainRoof: flat(0xfff3df),
        trainTrim: flat(0xff8fab),
        trainCarBody: flat(0xfff3df),
        trainCarRoof: flat(0xf28bb4),
        trainCarTrim: flat(0x8ecdf0),
        monoBody: flat(0xfff3df),
        monoRoof: flat(0xf28bb4),
        monoTrim: flat(0x8ecdf0),
        bikeFrame: flat(0xff7d8a),
        bikeMetal: flat(0x444b52),
        ferryBody: flat(0xf5f4ef),
        ferryTrim: flat(0xf28bb4),
        buildingRed: flat(0xd9503f),
        buildingBlue: flat(0x2878b8),
        buildingGreen: flat(0x4d9b65),
        buildingYellow: flat(0xf3c746),
        buildingWhite: flat(0xf0eee5),
        buildingDark: flat(0x58636c),
        dock: flat(0xb58a5a),
        stack: flat(0x333a40),
        wall: flat(0xf3e6c4),
        roof: flat(0xc0432f),
        door: flat(0x6b4423),
        chimney: flat(0x8a5a2b),
        win: flat(0x9fd8ff),
        winGlow: flat(0xffd24a, { emissive: 0xffb300, emissiveIntensity: 0.9 }),
        stone: flat(0xc2c8d0),
        fwater: flat(0x18a8f0, { transparent: true, opacity: 0.92 }),
        pole: flat(0x3a3f45),
        lampRed: flat(0xff3b30, { emissive: 0xd42018, emissiveIntensity: 0.95 }),
        lampYellow: flat(0xffcc00, { emissive: 0xe0a800, emissiveIntensity: 0.95 }),
        lampGreen: flat(0x35c759, { emissive: 0x1ea64a, emissiveIntensity: 0.95 }),
        lampOff: flat(0x202428),
        // Plants — leaves, stems, blooms, trunks (6 growth stages map to mastery).
        // Foliage is teal-leaning + bloom dots are vivid so plants pop off the grass.
        soil: flat(0x6b4a2b),
        sprout: flat(0x9be15d),
        leaf: flat(0x2f9e6b),
        leafDk: flat(0x1f7f54),
        bloom: flat(0xff5fa2),
        bloomY: flat(0xffd24a),
        bloomR: flat(0xff4d4d),
        bloomP: flat(0xb06cff),
        bloomW: flat(0xfff0f5),
        bloomO: flat(0xff9a3d),
        berry: flat(0xff5252),
        trunk: flat(0x8a5a2b),
        gold: flat(0xffcf3f, { emissive: 0xc99a00, emissiveIntensity: 0.5 }),
        tulip: flat(0xff6fa5), tulipDk: flat(0xe84f8a), sunCenter: flat(0x8a5a2b),
        rose: flat(0xe83a5a), roseDk: flat(0xc22547), sakura: flat(0xffb7d5), sakuraDk: flat(0xff8fbf),
        pine: flat(0x1e7f6b), pineDk: flat(0x14665a), mushCap: flat(0xff5a5a), mushStem: flat(0xfff3e0),
        clover: flat(0x35c759), goldRing: flat(0xffd94a, { emissive: 0xd9a400, emissiveIntensity: 0.85 }),
        fencePost: flat(0xfff8ee),
        fenceRail: flat(0xfff8ee),
        fenceCap: flat(0xf28bb4),
        // Animals.
        cat: flat(0xffb25e),
        dog: flat(0xd9a066),
        rabbit: flat(0xeeeeee),
        chicken: flat(0xfafafa),
        pig: flat(0xffb7d5),
        cow: flat(0xf2efe9),
        cowSpot: flat(0x2a2a2a),
        beak: flat(0xf2a23b),
        deer: flat(0xd99a5b),
        deerChest: flat(0xe8c596),
        antler: flat(0xdfc48a),
        bear: flat(0xa9744f),
        comb: flat(0xe23b3b),
        snout: flat(0xe07a98),
        hoof: flat(0x3a2f28),
        dark: flat(0x2a2a2a),
        pink: flat(0xf6c0cc),
        // Critters.
        bee: flat(0xf2c020),
        beeDk: flat(0x2a2a2a),
        wing: flat(0xeaf6ff, { transparent: true, opacity: 0.58, side: THREE.DoubleSide, depthWrite: false }),
        wingVein: new THREE.LineBasicMaterial({ color: 0x82aeca, transparent: true, opacity: 0.42, depthWrite: false }),
        bfA: flat(0xff7fb0),
        bfB: flat(0x7fb6ff),
        bfEdge: flat(0x2f2250),
        bfSpot: flat(0xfff2a8),
        birdBody: flat(0x6fb0e8),
        birdWing: flat(0x4a86c8),
        birdWingFace: flat(0x4a86c8, { side: THREE.DoubleSide }),
        birdChest: flat(0xeaf6ff),
        birdTail: flat(0x2f5f8f),
        // Gnome.
        gHat: flat(0xff5a5a),
        gBody: flat(0x5b8def),
        gFace: flat(0xf2c8a0),
        gBeard: flat(0xf2f2f2),
        // Station + signs.
        stnPlat: flat(0xb8bec8),
        stnPost: flat(0x6b4423),
        stnRoof: flat(0xc0432f),
        stnBoard: flat(0x2f8f4e),
        signRed: flat(0xd11f1f),
        signWhite: flat(0xf5f5f5),
        signRedFace: flat(0xd11f1f, { side: THREE.DoubleSide }),
        signWhiteFace: flat(0xf5f5f5, { side: THREE.DoubleSide }),
        gateW: flat(0xf5f5f5),
        gateR: flat(0xd11f1f),
        runwayLine: flat(0xf5f5f5),
        runwayLight: flat(0x80d8ff, { emissive: 0x4fc3ff, emissiveIntensity: 0.9 }),
        terminal: flat(0xe9edf2),
        terminalRoof: flat(0x2f6f9f),
        terminalGlass: flat(0x8bd3ed),
        playRed: flat(0xf04444),
        playBlue: flat(0x3478e5),
        playYellow: flat(0xffcf3f),
        playGreen: flat(0x38b873),
        playOrange: flat(0xff8d3b),
        playPurple: flat(0xb467d9),
        playSand: flat(0xf5d27b),
        playWood: flat(0xc88745),
        coasterRail: flat(0xf7f7f2),
        coasterLightA: flat(0xff5a5a, { emissive: 0xd42018, emissiveIntensity: 0.4 }),
        coasterLightB: flat(0xffd94a, { emissive: 0xffb300, emissiveIntensity: 0.4 }),
        coasterLightC: flat(0x6fc3ff, { emissive: 0x2f8fe8, emissiveIntensity: 0.4 }),
        court: flat(0x287d63),
        courtLine: flat(0xf5f0dc),
        castleStone: flat(0xb6b4a8),
        // Phase 2 buildings — soft pastel concept palette.
        bldCream: flat(0xfff3df), bldPeach: flat(0xffd9bd), bldButter: flat(0xffe9a8),
        bldTerra: flat(0xe8835a), bldTerraDk: flat(0xc95f3d), bldPink: flat(0xf28bb4),
        bldTeal: flat(0x2fb3a6), bldBlue: flat(0x4a90d9), bldGreen: flat(0x3da653),
        bldCastle: flat(0xf3e3d3), bldCourt: flat(0xf2995c),
        bldRock: flat(0xa8b8a4), bldRockDk: flat(0x8a9a8c),
        // Decor extras (soft rounded, concept-image palette).
        dinoPink: flat(0xf78fb8),
        dinoBelly: flat(0xffe3ee),
        dinoSpike: flat(0xef6fa5),
        duckWhite: flat(0xfffaf0),
        duckBill: flat(0xff9f2e),
        lampPost: flat(0xf28bb4),
        benchWood: flat(0xb97a42),
        benchIron: flat(0x7d9b76),
        treeLeaf: flat(0x35a84b),
        treeLeafLt: flat(0x5cc75e),
        palmLeaf: flat(0x35b864),
        palmTrunk: flat(0xc9a06b),
        stoneWarm: flat(0xefdcb4),
        stoneWarmDk: flat(0xd9be8a),
        sockOrange: flat(0xff8a2a),
        sockWhite: flat(0xffffff),
        ringRed: flat(0xf04f4f),
        gullGrey: flat(0xc9d6e3),
        foam: flat(0xffffff),
        waveLt: flat(0xbdf0ff),
        gravel: flat(0xdccfb0),
        deckWood: flat(0xc98d4e),
        mountainRock: flat(0x697176),
        mountainRockAlt: flat(0x777e82),
        mountainRockDark: flat(0x535b60),
        mountainSnow: flat(0xe5edf0),
        cheek: flat(0xffa8c5), cream: flat(0xfff3df), eyeDark: flat(0x333a40),
        // Holiday decor (seasonal overlay, free).
        holRed: flat(0xe23b3b), holRedDk: flat(0xb91f2e), holGold: flat(0xffc93c, { emissive: 0xc98a00, emissiveIntensity: 0.45 }),
        holGreen: flat(0x1f8a4c), holGreenDk: flat(0x14663a), holOrange: flat(0xf28c28),
        holPink: flat(0xff8fb8), holWhite: flat(0xffffff), holPurple: flat(0x7a4fd0),
        holLightWarm: flat(0xffd94a, { emissive: 0xffb300, emissiveIntensity: 1.1 }),
        holLightRed: flat(0xff5a5a, { emissive: 0xd42018, emissiveIntensity: 1.0 }),
        holLightBlue: flat(0x6fc3ff, { emissive: 0x2f8fe8, emissiveIntensity: 1.0 }),
        holLightPink: flat(0xff9ec4, { emissive: 0xe84f8a, emissiveIntensity: 1.0 }),
        holLightGreen: flat(0x7fe08a, { emissive: 0x2fae4c, emissiveIntensity: 1.0 }),
        holLightPurple: flat(0xb78cff, { emissive: 0x7a3fd0, emissiveIntensity: 1.0 }),
        holLightOrange: flat(0xffb35c, { emissive: 0xe8760a, emissiveIntensity: 1.05 }),
        holLightWhite: flat(0xffffff, { emissive: 0xf2e8d8, emissiveIntensity: 0.85 }),
        tunnelDark: flat(0x1d2226),
    };
    // ── Phase 2 building helpers (shared geometry, main-volume shadows) ───────
    const rboxCache = new Map();
    function rboxGeo(w, h, d, r) {
        const key = `${w.toFixed(2)}:${h.toFixed(2)}:${d.toFixed(2)}:${r.toFixed(2)}`;
        if (!rboxCache.has(key)) {
            const rr = Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001);
            const s = new THREE.Shape();
            const hw = w / 2 - rr, hh = h / 2 - rr;
            s.moveTo(-hw, -h / 2);
            s.lineTo(hw, -h / 2);
            s.quadraticCurveTo(w / 2, -h / 2, w / 2, -hh);
            s.lineTo(w / 2, hh);
            s.quadraticCurveTo(w / 2, h / 2, hw, h / 2);
            s.lineTo(-hw, h / 2);
            s.quadraticCurveTo(-w / 2, h / 2, -w / 2, hh);
            s.lineTo(-w / 2, -hh);
            s.quadraticCurveTo(-w / 2, -h / 2, -hw, -h / 2);
            const geo = new THREE.ExtrudeGeometry(s, {
                depth: Math.max(0.01, d - rr * 2),
                bevelEnabled: true,
                bevelThickness: rr,
                bevelSize: rr * 0.9,
                bevelSegments: 2,
                curveSegments: 6,
            });
            geo.translate(0, 0, -(d - rr * 2) / 2);
            rboxCache.set(key, geo);
        }
        return rboxCache.get(key);
    }
    // Rounded box; casts shadow only when cast=true (main volumes).
    function rbox(g, w, h, d, x, y, z, mat, r = 0.07, cast = true, glow = false) {
        const m = new THREE.Mesh(rboxGeo(w, h, d, r), mat);
        m.position.set(x, y, z);
        m.userData.sharedGeometry = true;
        m.castShadow = cast;
        m.receiveShadow = true;
        if (glow) m.userData.glow = true;
        g.add(m);
        return m;
    }
    // Sharp thin detail (windows, lines, stripes) — shared unit box, no shadow.
    function bbox(g, w, h, d, x, y, z, mat, glow = false) {
        const m = tbox(g, w, h, d, x, y, z, mat);
        if (glow) m.userData.glow = true;
        return m;
    }
    function bcyl(g, r, h, x, y, z, mat, axis = "y", glow = false, cast = false) {
        const m = new THREE.Mesh(unitCylGeo, mat);
        m.scale.set(r, h, r);
        orientAxis(m, axis);
        m.position.set(x, y, z);
        m.userData.sharedGeometry = true;
        m.castShadow = cast;
        m.receiveShadow = true;
        if (glow) m.userData.glow = true;
        g.add(m);
        return m;
    }
    function bball(g, rx, ry, rz, x, y, z, mat, glow = false) {
        return tball(g, rx, ry, rz, x, y, z, mat, glow);
    }
    const bConeGeo = new THREE.ConeGeometry(1, 1, 16);
    function bcone(g, r, h, x, y, z, mat, _pyr = false, cast = true) {
        const m = new THREE.Mesh(bConeGeo, mat);
        m.scale.set(r, h, r);
        m.position.set(x, y, z);
        m.userData.sharedGeometry = true;
        m.castShadow = cast;
        m.receiveShadow = true;
        g.add(m);
        return m;
    }
    const bTorusGeo = new THREE.TorusGeometry(1, 0.06, 8, 28);
    function btorus(g, r, tube, x, y, z, mat) {
        const m = new THREE.Mesh(bTorusGeo, mat);
        m.scale.set(r, r, tube / 0.06);
        m.rotation.x = Math.PI / 2;
        m.position.set(x, y, z);
        m.userData.sharedGeometry = true;
        g.add(m);
        return m;
    }
    // Tube between two points (shared unit cylinder, no shadow).
    function tube(g, ax, ay, az, bx, by, bz, r, mat) {
        const a = new THREE.Vector3(ax, ay, az), b = new THREE.Vector3(bx, by, bz);
        const d = new THREE.Vector3().subVectors(b, a);
        const m = new THREE.Mesh(unitCylGeo, mat);
        m.scale.set(r, d.length(), r);
        m.position.copy(a).add(b).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
        m.userData.sharedGeometry = true;
        g.add(m);
        return m;
    }
    // Cute face on a +x front: two eyes + pink cheeks (+ optional smile bar).
    function cuteFace(g, x, y, spread, s = 1, smile = true) {
        for (const sz of [spread, -spread]) {
            bball(g, 0.028 * s, 0.034 * s, 0.028 * s, x, y, sz, PAL.eyeDark);
            bball(g, 0.02 * s, 0.026 * s, 0.04 * s, x - 0.01, y - 0.055 * s, sz * 1.55, PAL.cheek);
        }
        if (smile) bbox(g, 0.02, 0.018 * s, 0.07 * s, x, y - 0.06 * s, 0, PAL.eyeDark);
    }
    // Chunky framed window on the +z face; pane glows warm at night.
    function bwin(g, w, h, x, y, z, mat = PAL.win) {
        rbox(g, w + 0.07, h + 0.07, 0.05, x, y, z, PAL.sockWhite, 0.05, false);
        const pane = rbox(g, w, h, 0.06, x, y, z + 0.012, mat, 0.045, false, true);
        pane.userData.glowDay = mat;
        return pane;
    }
    // Arched door on the +z face with a knob.
    function bdoor(g, w, h, x, z, mat) {
        rbox(g, w, h, 0.08, x, h / 2, z, mat, Math.min(0.16, w / 2 - 0.01), false);
        bball(g, 0.035, 0.035, 0.035, x + w / 2 - 0.09, h / 2, z + 0.06, PAL.buildingYellow);
    }
    // Striped shop awning (3 slats) on the +z face.
    function bawning(g, w, x, y, z, matA, matB) {
        for (let i = 0; i < 3; i++) {
            const slat = bbox(g, w / 3 + 0.02, 0.05, 0.42, x - w / 3 + (i * w) / 3, y, z, i % 2 ? matB : matA);
            slat.rotation.x = 0.5;
        }
    }
    function vbox(group, w, h, d, x, y, z, mat, glow) {
        const m = new THREE.Mesh(unitBoxGeo, mat);
        m.scale.set(w, h, d);
        m.position.set(x, y, z);
        m.userData.sharedGeometry = true;
        if (glow) m.userData.glow = true;
        group.add(m);
        return m;
    }
    function vellipsoid(group, rx, ry, rz, x, y, z, mat, glow = false) {
        const m = new THREE.Mesh(unitBallGeo, mat);
        m.scale.set(rx, ry, rz);
        m.position.set(x, y, z);
        m.userData.sharedGeometry = true;
        if (glow) m.userData.glow = true;
        group.add(m);
        return m;
    }
    function orientAxis(mesh, axis) {
        if (axis === "x") mesh.rotation.z = Math.PI / 2;
        else if (axis === "z") mesh.rotation.x = Math.PI / 2;
    }
    function vcyl(group, radius, depth, x, y, z, mat, axis = "y", segments = 14, glow = false) {
        const m = new THREE.Mesh(segments <= 10 ? unitCylLowGeo : unitCylGeo, mat);
        m.scale.set(radius, depth, radius);
        orientAxis(m, axis);
        m.position.set(x, y, z);
        m.userData.sharedGeometry = true;
        if (glow) m.userData.glow = true;
        group.add(m);
        return m;
    }
    function vcone(group, radius, height, x, y, z, mat, axis = "y", segments = 14) {
        const m = new THREE.Mesh(unitConeGeo, mat);
        m.scale.set(radius, height, radius);
        orientAxis(m, axis);
        m.position.set(x, y, z);
        m.userData.sharedGeometry = true;
        group.add(m);
        return m;
    }
    const shapeGeoCache = new Map();
    function vshape(group, points, x, y, z, mat, { scale = 1, rotX = -Math.PI / 2, rotY = 0, rotZ = 0 } = {}) {
        const key = points.map((pt) => pt[0].toFixed(3) + "," + pt[1].toFixed(3)).join(";");
        let geo = shapeGeoCache.get(key);
        if (!geo) {
            const s = new THREE.Shape();
            points.forEach(([px, py], i) => {
                if (i === 0) s.moveTo(px, py);
                else s.lineTo(px, py);
            });
            s.closePath();
            geo = new THREE.ShapeGeometry(s);
            shapeGeoCache.set(key, geo);
        }
        if (mat.side !== THREE.DoubleSide) {
            mat.side = THREE.DoubleSide;
            mat.needsUpdate = true;
        }
        const m = new THREE.Mesh(geo, mat);
        m.userData.sharedGeometry = true;
        m.position.set(x, y, z);
        m.rotation.set(rotX, rotY, rotZ);
        m.scale.set(scale, scale, scale);
        group.add(m);
        return m;
    }
    // Thick rounded wing: a flattened ellipsoid (never a paper-thin membrane,
    // which read as a strange sliver edge-on). Pivot at the body side; the
    // wing extends along ±z, chord along x, slight sweep via rotY.
    // flap sign: rotation.x = base + flap*side*scale lifts both wings together
    // (base is negative*side = dihedral up).
    function wingPivot(side, x, y, z, base, flapScale = 1) {
        const pivot = new THREE.Group();
        pivot.position.set(x, y, z);
        pivot.userData.wing = side;
        pivot.userData.wingBase = base;
        pivot.userData.flapScale = flapScale;
        pivot.rotation.x = base;
        return pivot;
    }
    function thickWing(pivot, side, { chord = 0.16, span = 0.34, thick = 0.022, x = 0, sweep = 0.25, mat }) {
        const wing = bball(pivot, chord, thick, span, x, 0, side * span * 0.92, mat);
        wing.rotation.y = side * sweep;
        wing.castShadow = true;
        return wing;
    }
    function wingSpot(pivot, side, x, span, r, mat) {
        // Pattern dot sitting proud of the wing's top surface.
        return bball(pivot, r, 0.012, r, x, 0.02, side * span, mat);
    }
    function vwheel(group, radius, width, x, y, z, mat = PAL.tyre, hub = PAL.cream) {
        const wheel = bcyl(group, radius, width, x, y, z, mat, "z", false, false);
        const outward = Math.sign(z) || 1;
        bball(group, radius * 0.45, radius * 0.45, 0.02, x, y, z + outward * (width * 0.5 + 0.005), hub);
        return wheel;
    }
    const octagonCache = new Map();
    function octagonGeometry(radius) {
        if (octagonCache.has(radius)) return octagonCache.get(radius);
        const k = radius * 0.41421356;
        const s = new THREE.Shape();
        s.moveTo(-k, -radius);
        s.lineTo(k, -radius);
        s.lineTo(radius, -k);
        s.lineTo(radius, k);
        s.lineTo(k, radius);
        s.lineTo(-k, radius);
        s.lineTo(-radius, k);
        s.lineTo(-radius, -k);
        s.closePath();
        const geo = new THREE.ShapeGeometry(s);
        octagonCache.set(radius, geo);
        return geo;
    }
    function makeStopTextMaterial() {
        const cnv = document.createElement("canvas");
        cnv.width = 256;
        cnv.height = 96;
        const ctx = cnv.getContext("2d");
        ctx.clearRect(0, 0, cnv.width, cnv.height);
        ctx.fillStyle = "#fff";
        ctx.font = "900 58px Arial, Helvetica, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("STOP", cnv.width / 2, cnv.height / 2 + 3);
        const tex = new THREE.CanvasTexture(cnv);
        tex.colorSpace = THREE.SRGBColorSpace;
        return new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide });
    }
    const stopTextMat = makeStopTextMaterial();
    function carColor(id) {
        const text = String(id ?? "");
        const hash = [...text].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
        return ["red", "blue", "green"][hash % 3];
    }
    function buildCar(color = "red") {
        const g = new THREE.Group();
        const body = color === "blue" ? PAL.carBlue : color === "green" ? PAL.carGreen : PAL.carBody;
        rbox(g, 0.84, 0.24, 0.48, 0, 0.22, 0, body, 0.11); // chunky rounded body
        rbox(g, 0.46, 0.24, 0.44, -0.05, 0.42, 0, PAL.glass, 0.1, false); // cabin glass
        rbox(g, 0.5, 0.09, 0.48, -0.05, 0.56, 0, PAL.cream, 0.045); // cream roof
        bbox(g, 0.7, 0.05, 0.02, 0, 0.16, 0.245, PAL.cream); // side stripe
        bbox(g, 0.7, 0.05, 0.02, 0, 0.16, -0.245, PAL.cream);
        cuteFace(g, 0.43, 0.27, 0.13, 1.15); // eyes/cheeks/smile on the nose
        for (const sz of [0.17, -0.17]) bball(g, 0.035, 0.04, 0.04, 0.42, 0.17, sz, PAL.headlight, true);
        for (const sz of [0.16, -0.16]) bball(g, 0.03, 0.035, 0.035, -0.42, 0.24, sz, PAL.taillight);
        for (const sx of [0.26, -0.26]) for (const sz of [0.25, -0.25]) vwheel(g, 0.115, 0.09, sx, 0.11, sz);
        return g;
    }
    function buildBoat() {
        const g = new THREE.Group();
        rbox(g, 0.78, 0.2, 0.44, -0.04, 0.12, 0, PAL.boatHull, 0.09); // rounded hull
        const bow = bcone(g, 0.22, 0.3, 0.46, 0.12, 0, PAL.boatHull);
        bow.rotation.z = -Math.PI / 2; bow.scale.z = 0.22;
        rbox(g, 0.72, 0.06, 0.38, -0.04, 0.24, 0, PAL.cream, 0.03, false); // deck
        rbox(g, 0.3, 0.18, 0.3, -0.22, 0.35, 0, PAL.cream, 0.06); // cabin
        bbox(g, 0.2, 0.09, 0.02, -0.22, 0.38, 0.16, PAL.glass, true);
        bbox(g, 0.2, 0.09, 0.02, -0.22, 0.38, -0.16, PAL.glass, true);
        bcyl(g, 0.028, 0.62, 0.08, 0.55, 0, PAL.playWood, "y", false, true); // mast
        vshape(g, [[0, -0.24], [0.38, -0.2], [0, 0.26]], 0.1, 0.62, 0, PAL.boatSail, { rotX: 0 }); // vertical sail
        const flag = bbox(g, 0.16, 0.08, 0.015, 0.0, 0.88, 0, PAL.playRed); flag.rotation.z = 0.15;
        cuteFace(g, 0.4, 0.16, 0.11, 0.9, false);
        return g;
    }
    function buildFerry() {
        const g = new THREE.Group();
        rbox(g, 0.9, 0.22, 0.5, 0, 0.13, 0, PAL.ferryBody, 0.1); // hull
        bbox(g, 0.86, 0.07, 0.52, 0, 0.06, 0, PAL.ferryTrim); // pink waterline
        rbox(g, 0.62, 0.26, 0.42, -0.05, 0.37, 0, PAL.cream, 0.08); // cabin
        bbox(g, 0.5, 0.11, 0.02, -0.05, 0.41, 0.22, PAL.glass, true); // window bands
        bbox(g, 0.5, 0.11, 0.02, -0.05, 0.41, -0.22, PAL.glass, true);
        rbox(g, 0.68, 0.07, 0.48, -0.05, 0.53, 0, PAL.ferryTrim, 0.035); // roof
        bcyl(g, 0.07, 0.22, -0.3, 0.66, 0, PAL.ferryTrim, "y", false, true); // funnel
        bcyl(g, 0.075, 0.05, -0.3, 0.78, 0, PAL.cream);
        for (const sz of [0.27, -0.27]) { const ring = btorus(g, 0.07, 0.05, 0.18, 0.32, sz, PAL.ringRed); ring.rotation.x = 0; }
        cuteFace(g, 0.46, 0.2, 0.13, 1, false);
        return g;
    }
    function buildBike() {
        const g = new THREE.Group();
        const wheelGeo = bTorusGeo;
        for (const wx of [-0.34, 0.34]) {
            const tire = new THREE.Mesh(wheelGeo, PAL.tyre);
            tire.scale.set(0.16, 0.16, 0.55); tire.position.set(wx, 0.17, 0);
            tire.userData.sharedGeometry = true; tire.castShadow = true; g.add(tire);
            bball(g, 0.04, 0.04, 0.04, wx, 0.17, 0, PAL.cream);
        }
        tube(g, -0.34, 0.17, 0, -0.04, 0.26, 0, 0.026, PAL.bikeFrame);
        tube(g, -0.04, 0.26, 0, -0.2, 0.5, 0, 0.026, PAL.bikeFrame);
        tube(g, -0.2, 0.5, 0, 0.22, 0.49, 0, 0.026, PAL.bikeFrame);
        tube(g, 0.22, 0.49, 0, -0.04, 0.26, 0, 0.026, PAL.bikeFrame);
        tube(g, 0.22, 0.49, 0, 0.34, 0.17, 0, 0.022, PAL.bikeMetal);
        tube(g, -0.34, 0.17, 0, -0.2, 0.5, 0, 0.02, PAL.bikeMetal);
        rbox(g, 0.22, 0.06, 0.13, -0.21, 0.55, 0, PAL.playWood, 0.03, false); // saddle
        tube(g, 0.22, 0.49, 0, 0.27, 0.64, 0, 0.02, PAL.bikeMetal);
        bcyl(g, 0.022, 0.34, 0.27, 0.64, 0, PAL.bikeMetal, "z");
        rbox(g, 0.2, 0.16, 0.24, 0.42, 0.5, 0, PAL.playWood, 0.04, false); // front basket
        bball(g, 0.05, 0.05, 0.05, 0.42, 0.6, 0.06, PAL.bloom);
        bball(g, 0.045, 0.045, 0.045, 0.42, 0.6, -0.06, PAL.bloomY);
        rbox(g, 0.16, 0.26, 0.16, -0.05, 0.72, 0, PAL.playBlue, 0.06); // rider
        bball(g, 0.095, 0.1, 0.09, -0.04, 0.94, 0, PAL.gFace);
        bball(g, 0.1, 0.05, 0.095, -0.05, 1.0, 0, PAL.playRed); // cap
        for (const sz of [0.08, -0.08]) {
            tube(g, 0.0, 0.8, sz * 0.6, 0.25, 0.64, sz, 0.028, PAL.playBlue); // arms
            tube(g, -0.08, 0.62, sz * 0.6, sz > 0 ? 0.03 : -0.13, sz > 0 ? 0.3 : 0.36, sz, 0.034, PAL.dark); // legs
        }
        return g;
    }
    function buildMonorailTrain() {
        const g = new THREE.Group();
        rbox(g, 0.94, 0.34, 0.5, 0, 0.62, 0, PAL.monoBody, 0.14); // cream capsule body
        rbox(g, 0.9, 0.1, 0.52, 0, 0.82, 0, PAL.monoRoof, 0.05); // pink roof
        bbox(g, 0.72, 0.14, 0.02, -0.04, 0.68, 0.26, PAL.glass, true); // window bands
        bbox(g, 0.72, 0.14, 0.02, -0.04, 0.68, -0.26, PAL.glass, true);
        bbox(g, 0.8, 0.06, 0.02, 0, 0.5, 0.26, PAL.monoTrim);
        bbox(g, 0.8, 0.06, 0.02, 0, 0.5, -0.26, PAL.monoTrim);
        cuteFace(g, 0.48, 0.66, 0.12, 1.1);
        rbox(g, 0.4, 0.16, 0.24, 0, 0.36, 0, PAL.monoRoof, 0.05, false); // skirt over beam
        for (const sx of [-0.32, 0.32]) bcyl(g, 0.045, 0.14, sx, 0.46, 0, PAL.bikeMetal);
        return g;
    }
    function buildPedestrian(id) {
        const pick = (choices) => choices[Math.floor(Math.random() * choices.length)];
        let outfit = pedestrianOutfits.get(id);
        if (!outfit) {
            outfit = {
                shirt: pick([PAL.playRed, PAL.playBlue, PAL.playGreen, PAL.playOrange, PAL.playPurple, PAL.playYellow]),
                pants: pick([PAL.dark, PAL.stnPost, PAL.mountainRock, PAL.monoBody]),
                hair: pick([PAL.dark, PAL.stnPost, PAL.gold]),
                hat: Math.random() < 0.25 ? pick([PAL.playRed, PAL.playBlue, PAL.playGreen, PAL.playOrange]) : null,
            };
            if (id) pedestrianOutfits.set(id, outfit);
        }
        const g = new THREE.Group();
        const legs = [], arms = [];
        bball(g, 0.115, 0.125, 0.11, 0, 0.8, 0, PAL.gFace); // round head
        bball(g, 0.115, 0.055, 0.11, -0.01, 0.89, 0, outfit.hair);
        if (outfit.hat) {
            bcyl(g, 0.14, 0.035, 0, 0.91, 0, outfit.hat);
            bball(g, 0.09, 0.07, 0.09, 0, 0.95, 0, outfit.hat);
        }
        for (const sz of [0.05, -0.05]) bball(g, 0.016, 0.02, 0.016, 0.105, 0.82, sz, PAL.eyeDark);
        for (const sz of [0.085, -0.085]) bball(g, 0.015, 0.02, 0.03, 0.095, 0.76, sz, PAL.cheek);
        rbox(g, 0.2, 0.32, 0.17, 0, 0.52, 0, outfit.shirt, 0.07); // chubby body
        for (const z of [-0.14, 0.14]) {
            const arm = bcyl(g, 0.04, 0.24, 0, 0.51, z, outfit.shirt);
            arm.userData.walkArm = z > 0 ? 1 : -1;
            arms.push(arm);
            bball(g, 0.04, 0.04, 0.04, 0, 0.38, z, PAL.gFace);
        }
        for (const z of [-0.065, 0.065]) {
            const leg = bcyl(g, 0.045, 0.3, 0, 0.21, z, outfit.pants);
            leg.userData.walkLeg = z > 0 ? 1 : -1;
            legs.push(leg);
        }
        g.userData.walkLegs = legs;
        g.userData.walkArms = arms;
        return g;
    }
    function buildBus(doubleDeck = false) {
        const g = new THREE.Group();
        const bodyMat = doubleDeck ? PAL.ferryTrim : PAL.busBody;
        rbox(g, 0.94, 0.36, 0.48, 0, 0.3, 0, bodyMat, 0.12); // chunky body
        bbox(g, 0.68, 0.14, 0.02, -0.06, 0.4, 0.25, PAL.glass, true); // window bands
        bbox(g, 0.68, 0.14, 0.02, -0.06, 0.4, -0.25, PAL.glass, true);
        bbox(g, 0.8, 0.06, 0.02, 0, 0.2, 0.25, PAL.cream);
        bbox(g, 0.8, 0.06, 0.02, 0, 0.2, -0.25, PAL.cream);
        if (doubleDeck) {
            rbox(g, 0.9, 0.3, 0.46, 0, 0.63, 0, PAL.cream, 0.11);
            bbox(g, 0.66, 0.13, 0.02, -0.04, 0.68, 0.24, PAL.glass, true);
            bbox(g, 0.66, 0.13, 0.02, -0.04, 0.68, -0.24, PAL.glass, true);
            rbox(g, 0.94, 0.08, 0.5, 0, 0.82, 0, bodyMat, 0.04);
        } else {
            rbox(g, 0.9, 0.09, 0.5, 0, 0.52, 0, PAL.busRoof, 0.045);
        }
        cuteFace(g, 0.48, 0.38, 0.13, 1.1);
        for (const sz of [0.17, -0.17]) bball(g, 0.035, 0.04, 0.04, 0.47, 0.22, sz, PAL.headlight, true);
        for (const sx of [0.3, -0.3]) for (const sz of [0.25, -0.25]) vwheel(g, 0.115, 0.09, sx, 0.11, sz);
        return g;
    }
    function buildIceCreamTruck() {
        const g = new THREE.Group();
        // Boxy serving body (rear) + rounded cab (front, +x).
        rbox(g, 0.62, 0.52, 0.5, -0.16, 0.42, 0, PAL.cream, 0.09);
        rbox(g, 0.64, 0.12, 0.52, -0.16, 0.2, 0, PAL.ferryTrim, 0.05); // pink skirt
        rbox(g, 0.34, 0.36, 0.48, 0.31, 0.34, 0, PAL.ferryTrim, 0.11); // cab
        bbox(g, 0.02, 0.16, 0.36, 0.49, 0.42, 0, PAL.glass, true); // windshield
        bbox(g, 0.2, 0.14, 0.02, 0.31, 0.43, 0.25, PAL.glass, true); // cab windows
        bbox(g, 0.2, 0.14, 0.02, 0.31, 0.43, -0.25, PAL.glass, true);
        // Driver visible in the cab.
        bball(g, 0.075, 0.08, 0.075, 0.3, 0.46, 0.1, PAL.gFace);
        bball(g, 0.08, 0.04, 0.08, 0.29, 0.53, 0.1, PAL.cream); // cap
        bbox(g, 0.05, 0.02, 0.1, 0.36, 0.52, 0.1, PAL.ferryTrim); // cap brim
        // Serving window (+z side): dark opening, counter, menu board, awning.
        bbox(g, 0.42, 0.24, 0.02, -0.18, 0.5, 0.26, PAL.dark, true);
        bbox(g, 0.48, 0.04, 0.1, -0.18, 0.36, 0.29, PAL.playWood); // counter shelf
        for (let i = 0; i < 3; i++) // tiny cones on the counter
            bball(g, 0.035, 0.04, 0.035, -0.32 + i * 0.14, 0.43, 0.3, [PAL.bloom, PAL.bloomY, PAL.bloomP][i]);
        bbox(g, 0.16, 0.26, 0.02, 0.08, 0.48, 0.26, PAL.cream); // menu board
        for (let i = 0; i < 3; i++)
            bbox(g, 0.11, 0.025, 0.012, 0.08, 0.55 - i * 0.07, 0.275, [PAL.bloom, PAL.bloomY, PAL.monoTrim][i]);
        for (let i = 0; i < 5; i++) { // striped awning slats, tilted out
            const slat = bbox(g, 0.1, 0.02, 0.2, -0.38 + i * 0.1, 0.67, 0.32, i % 2 ? PAL.cream : PAL.ferryTrim);
            slat.rotation.x = 0.5;
        }
        // Plain window band on the far side + rear doors.
        bbox(g, 0.44, 0.16, 0.02, -0.18, 0.52, -0.26, PAL.glass, true);
        bbox(g, 0.02, 0.36, 0.36, -0.48, 0.44, 0, PAL.ferryTrim);
        // Giant cone on the roof: waffle cone point-down, scoop, cherry.
        const cone = bcone(g, 0.17, 0.34, -0.16, 0.86, 0, PAL.playWood);
        cone.rotation.x = Math.PI;
        bball(g, 0.19, 0.17, 0.19, -0.16, 1.1, 0, PAL.bloom);
        bball(g, 0.13, 0.11, 0.13, -0.16, 1.24, 0, PAL.bloomW);
        bball(g, 0.05, 0.05, 0.05, -0.16, 1.37, 0, PAL.berry, true); // cherry glows
        tube(g, -0.16, 1.4, 0, -0.1, 1.48, 0, 0.012, PAL.leafDk); // stem
        // Roof sign strip (glows at night) + face + lights + wheels.
        bbox(g, 0.5, 0.07, 0.02, -0.16, 0.72, 0.26, PAL.winGlow, true);
        cuteFace(g, 0.5, 0.3, 0.12, 1.05);
        for (const sz of [0.16, -0.16]) bball(g, 0.035, 0.04, 0.04, 0.49, 0.2, sz, PAL.headlight, true);
        for (const sz of [0.15, -0.15]) bball(g, 0.03, 0.035, 0.035, -0.49, 0.24, sz, PAL.taillight);
        for (const sx of [0.3, -0.32]) for (const sz of [0.26, -0.26]) vwheel(g, 0.12, 0.09, sx, 0.12, sz);
        return g;
    }

    function buildTrain() {
        const g = new THREE.Group();
        bcyl(g, 0.21, 0.66, 0.08, 0.34, 0, PAL.trainBody, "x", false, true); // boiler
        bball(g, 0.1, 0.21, 0.21, 0.42, 0.34, 0, PAL.cream); // round face plate
        cuteFace(g, 0.5, 0.4, 0.1, 1.05);
        rbox(g, 0.84, 0.09, 0.46, 0, 0.15, 0, PAL.trainTrim, 0.04, false); // running board
        rbox(g, 0.32, 0.38, 0.46, -0.28, 0.42, 0, PAL.trainBody, 0.08); // cab
        bbox(g, 0.2, 0.16, 0.02, -0.28, 0.5, 0.24, PAL.glass, true);
        bbox(g, 0.2, 0.16, 0.02, -0.28, 0.5, -0.24, PAL.glass, true);
        rbox(g, 0.4, 0.08, 0.54, -0.28, 0.65, 0, PAL.trainTrim, 0.04); // cab roof
        bcyl(g, 0.06, 0.24, 0.26, 0.62, 0, PAL.stack, "y", false, true); // smokestack
        bcyl(g, 0.095, 0.06, 0.26, 0.76, 0, PAL.trainTrim);
        bball(g, 0.09, 0.07, 0.09, 0.02, 0.56, 0, PAL.trainTrim); // steam dome
        bball(g, 0.055, 0.06, 0.055, 0.48, 0.58, 0, PAL.headlight, true); // lamp
        for (const sx of [-0.3, -0.02, 0.28])
            for (const sz of [0.25, -0.25]) vwheel(g, sx === -0.3 ? 0.11 : 0.085, 0.07, sx, sx === -0.3 ? 0.11 : 0.085, sz, PAL.trainTrim, PAL.cream);
        bbox(g, 0.12, 0.035, 0.08, -0.5, 0.16, 0, PAL.stack); // rear coupler
        return g;
    }
    function buildTrainCar() {
        const g = new THREE.Group();
        rbox(g, 0.86, 0.34, 0.48, 0, 0.32, 0, PAL.trainCarBody, 0.1); // cream coach
        bbox(g, 0.66, 0.14, 0.02, 0, 0.4, 0.25, PAL.glass, true);
        bbox(g, 0.66, 0.14, 0.02, 0, 0.4, -0.25, PAL.glass, true);
        bbox(g, 0.8, 0.07, 0.02, 0, 0.22, 0.25, PAL.trainCarTrim);
        bbox(g, 0.8, 0.07, 0.02, 0, 0.22, -0.25, PAL.trainCarTrim);
        rbox(g, 0.92, 0.1, 0.54, 0, 0.54, 0, PAL.trainCarRoof, 0.05); // pink roof
        for (const sx of [-0.28, 0.28]) for (const sz of [0.25, -0.25]) vwheel(g, 0.09, 0.07, sx, 0.09, sz, PAL.stack, PAL.cream);
        bbox(g, 0.1, 0.035, 0.08, 0.48, 0.16, 0, PAL.stack);
        bbox(g, 0.1, 0.035, 0.08, -0.48, 0.16, 0, PAL.stack);
        return g;
    }
    function airlineBrand(airline) {
        return (
            {
                "Air Canada": { icon: "✦", color: "#d71920" },
                Westjet: { icon: "W", color: "#087e8b" },
                Flair: { icon: "F", color: "#f26b38" },
                "China Eastern": { icon: "CE", color: "#1f5aa6" },
                "Air China": { icon: "凤", color: "#d71920" },
            }[airline] || { icon: "✦", color: "#d71920" }
        );
    }
    const decalMatCache = new Map();
    function buildAirlineDecal(airline, z) {
        if (decalMatCache.has(airline)) {
            const cached = new THREE.Mesh(unitPlaneGeo, decalMatCache.get(airline));
            cached.scale.set(0.22, 0.2, 1);
            cached.userData.sharedGeometry = true;
            cached.position.set(0.26, 0.31, z);
            if (z < 0) cached.rotation.y = Math.PI;
            return cached;
        }
        const brand = airlineBrand(airline);
        const canvas = document.createElement("canvas");
        canvas.width = 512;
        canvas.height = 384;
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = brand.color;
        ctx.font = "900 138px Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(brand.icon, canvas.width / 2, 112);
        ctx.fillStyle = "#25313b";
        ctx.font = "700 42px Arial, sans-serif";
        ctx.fillText(airline, canvas.width / 2, 290);
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide });
        decalMatCache.set(airline, material);
        const decal = new THREE.Mesh(unitPlaneGeo, material);
        decal.scale.set(0.22, 0.2, 1);
        decal.userData.sharedGeometry = true;
        decal.position.set(0.26, 0.31, z);
        if (z < 0) decal.rotation.y = Math.PI;
        return decal;
    }
    function buildPrivateJet(airline = "Air Canada", coating = "Gloss") {
        const g = new THREE.Group();
        const airlineColors = {
            "Air Canada": [0xf8fafc, 0xd71920],
            Westjet: [0xf8fafc, 0x087e8b],
            Flair: [0xfff8ee, 0xf26b38],
            "China Eastern": [0xf8fafc, 0x1f5aa6],
            "Air China": [0xf8fafc, 0xd71920],
        };
        const [bodyColor, stripeColor] = airlineColors[airline] || airlineColors["Air Canada"];
        // Smooth shading (not the voxel flat facets) so the round fuselage
        // reads as a clean airliner skin instead of a ribbed tube.
        let finish = { roughness: 0.45, flatShading: false };
        if (coating === "Metallic") finish = { metalness: 0.65, roughness: 0.28, flatShading: false };
        if (coating === "Matte") finish = { roughness: 1, flatShading: false };
        const bodyMat = flat(bodyColor, finish);
        const stripeMat = flat(stripeColor, finish);
        // Wings/stabilizers in soft blue-grey so they read against sky + fuselage.
        const wingMat = flat(0xc7d6e4, finish);
        // Fuselage: straight cabin tube + tapered nose + upswept tail cone.
        // Nose tip x=0.56, tail tip x=-0.56, centreline y=0.30, radius 0.145.
        bcyl(g, 0.145, 0.62, 0.02, 0.3, 0, bodyMat, "x", false, true); // cabin tube
        bball(g, 0.21, 0.145, 0.145, 0.35, 0.3, 0, bodyMat); // tapered nose
        const tailCone = bball(g, 0.25, 0.135, 0.13, -0.31, 0.32, 0, bodyMat); // upswept tail
        tailCone.rotation.z = -0.17;
        // Cockpit glazing: a dark cap just proud of the upper nose, wrapping
        // the front — flush visor band, no bubble.
        bball(g, 0.09, 0.075, 0.115, 0.39, 0.385, 0, PAL.buildingDark);
        for (const sgn of [1, -1]) {
            // Swept, tapered low wing with slight dihedral (rotX past -90°
            // lifts the tip). Shape py maps to -z, so py carries -sgn.
            const wing = vshape(
                g,
                [
                    [0.16, -0.05 * sgn],
                    [-0.1, -0.58 * sgn],
                    [-0.24, -0.58 * sgn],
                    [-0.2, -0.05 * sgn],
                ],
                0,
                0.24,
                0,
                wingMat,
                { rotX: -Math.PI / 2 - 0.1 * sgn },
            );
            wing.castShadow = true;
            // Small swept winglet finlet at the tip (airline colour).
            vshape(
                g,
                [
                    [-0.1, 0],
                    [-0.16, 0.11],
                    [-0.23, 0.11],
                    [-0.24, 0],
                ],
                0,
                0.29,
                0.575 * sgn,
                stripeMat,
                { rotX: 0 },
            );
            // Underwing engine: white nacelle, dark intake disc set in its
            // front face (white rim left around it), white pylon to the wing.
            bcyl(g, 0.062, 0.26, 0.02, 0.18, 0.34 * sgn, bodyMat, "x", false, true); // nacelle
            bcyl(g, 0.05, 0.02, 0.145, 0.18, 0.34 * sgn, PAL.eyeDark, "x"); // intake
            const pylon = bbox(g, 0.16, 0.055, 0.025, -0.01, 0.235, 0.34 * sgn, bodyMat);
            pylon.rotation.z = 0.08;
            // Airline cheatline stripe along the cabin.
            bbox(g, 0.62, 0.045, 0.018, -0.03, 0.27, 0.14 * sgn, stripeMat);
            // Round passenger windows proud of the cabin tube (no z-fight).
            for (let i = 0; i < 6; i++) {
                const win = bball(g, 0.026, 0.03, 0.014, 0.16 - i * 0.09, 0.36, 0.136 * sgn, PAL.buildingDark, true);
                win.userData.glowDay = PAL.buildingDark; // dark by day, lit at night
            }
        }
        // Swept tail fin in the airline colour, proportioned to the fuselage.
        const fin = vshape(
            g,
            [
                [-0.3, 0.38],
                [-0.44, 0.66],
                [-0.56, 0.66],
                [-0.58, 0.36],
            ],
            0,
            0,
            0,
            stripeMat,
            { rotX: 0 },
        );
        fin.castShadow = true;
        // Horizontal stabilizers: one swept planform across the tail cone.
        vshape(
            g,
            [
                [-0.4, -0.3],
                [-0.52, -0.3],
                [-0.56, 0],
                [-0.52, 0.3],
                [-0.4, 0.3],
                [-0.34, 0],
            ],
            0,
            0.38,
            0,
            wingMat,
        );
        // Airline decal on the forward fuselage sides, outside the skin
        // (radius 0.145) so the logo + name actually show.
        g.add(buildAirlineDecal(airline, 0.152));
        g.add(buildAirlineDecal(airline, -0.152));
        // Landing gear in its own group so tick() can retract it in flight.
        // Wheel bottoms sit on local y=0, as before.
        const gear = new THREE.Group();
        gear.name = "jetGear";
        bcyl(gear, 0.016, 0.14, 0.36, 0.09, 0, PAL.pole); // nose strut
        bcyl(gear, 0.045, 0.04, 0.36, 0.045, 0, PAL.tyre, "z"); // nose wheel
        for (const sz of [0.17, -0.17]) {
            bcyl(gear, 0.016, 0.22, -0.08, 0.14, sz, PAL.pole); // main strut
            bcyl(gear, 0.055, 0.045, -0.08, 0.055, sz, PAL.tyre, "z"); // main wheel
        }
        g.add(gear);
        g.userData.gear = gear;
        g.rotation.order = "YZX"; // yaw, then pitch (z), then roll/bank (x)
        g.scale.setScalar(1.5);
        return g;
    }

    // ── Farm crops + cargo plane ────────────────────────────────────────────
    // Crop definitions/stages/footprints come from farm.js; the scene only
    // renders them. Shared unit geometries (bbox/bball/bcyl/bcone) plus a
    // colour-keyed material cache keep every crop at <= ~24 meshes with no
    // per-crop geometry/material allocation. Stage indices are normalised
    // here: 0 seed, 1 sprout, 2 plant/tree, 3 fruiting, 4 ripe.
    const farmMatCache = new Map();
    function farmMat(color) {
        const key = String(color);
        if (!farmMatCache.has(key)) farmMatCache.set(key, flat(color));
        return farmMatCache.get(key);
    }
    function farmSeedCode(cropCode) {
        try { return seedCodeForCrop(cropCode) || `seed_${cropCode}`; }
        catch { return `seed_${cropCode}`; }
    }
    function farmCropCodeOf(code) {
        if (!code) return null;
        if (SHOP[code]?.cropCode) return SHOP[code].cropCode;
        try { return cropCodeFromSeedCode(code) || null; } catch { return null; }
    }
    function farmCropDef(cropOrCode) {
        if (cropOrCode && typeof cropOrCode === "object") {
            const code = cropOrCode.crop_code || cropOrCode.code || cropOrCode.id;
            return FARM_CROP_BY_CODE?.[code] || cropOrCode;
        }
        return FARM_CROP_BY_CODE?.[cropOrCode] || { code: cropOrCode };
    }
    function normalizeCropStage(stage) {
        const out = { index: 0, ripe: false, scaleCells: null };
        if (stage == null) return out;
        if (typeof stage === "object") {
            out.ripe = !!stage.ripe;
            if (Number.isFinite(stage.scaleCells)) out.scaleCells = stage.scaleCells;
            const inner = normalizeCropStage(stage.stage);
            out.index = inner.index;
            if (out.ripe || (Number.isFinite(stage.progress) && stage.progress >= 1)) out.index = 4;
            out.ripe = out.ripe || out.index >= 4;
            return out;
        }
        if (typeof stage === "number" && Number.isFinite(stage)) {
            out.index = Math.max(0, Math.min(4, Math.round(stage)));
            out.ripe = out.index >= 4;
            return out;
        }
        const name = String(stage).toLowerCase();
        out.index =
            /ripe|mature|ready|harvest/.test(name) ? 4
            : /fruit|flower|bud/.test(name) ? 3
            : /sprout|seedling|germin/.test(name) ? 1
            : /seed|sown|planted/.test(name) ? 0
            : 2; // growing / plant / young / vegetative / unknown label
        out.ripe = out.index >= 4;
        return out;
    }
    // Distinct form + fruit colour/shape per crop. farm.js definitions may
    // carry form/kind/type and colour fields; the code table below is the
    // fallback so every crop still reads differently in the garden.
    const FARM_VISUALS = {
        apple: ["tree", 0xe83a3a], orange: ["tree", 0xf28c28], lemon: ["tree", 0xf7d038],
        peach: ["tree", 0xffa07a], pear: ["tree", 0xb7d94e], cherry: ["tree", 0xc2183a],
        mango: ["tree", 0xffb03a], banana: ["tree", 0xf7d038], coconut: ["tree", 0x8a5a2b],
        plum: ["tree", 0x7a3fa0], avocado: ["tree", 0x4d9b4d], fig: ["tree", 0x6b3a7a],
        olive: ["tree", 0x7a9a3d], kiwi: ["vine", 0x8a6b3a], grape: ["vine", 0x7a3fa0],
        strawberry: ["bush", 0xe83a5a], blueberry: ["bush", 0x3a5fc2], raspberry: ["bush", 0xd92b6b],
        blackberry: ["bush", 0x3a2a4a], tomato: ["bush", 0xe83a3a], pepper: ["bush", 0xe85a2a],
        eggplant: ["bush", 0x6b2a8a], cucumber: ["vine", 0x3da653], pea: ["vine", 0x6fc24e],
        peas: ["vine", 0x6fc24e], bean: ["vine", 0x4d9b4d], beans: ["vine", 0x4d9b4d],
        pumpkin: ["ground", 0xf07d1e], watermelon: ["ground", 0x2f9e4d], melon: ["ground", 0xf2d38a],
        carrot: ["ground", 0xf07d1e], potato: ["ground", 0xc9a06b], onion: ["ground", 0xb06cc2],
        garlic: ["ground", 0xf5ecd7], pineapple: ["ground", 0xf2b83a], corn: ["stalk", 0xf7c93a],
        wheat: ["stalk", 0xe8c25a], rice: ["stalk", 0xe8d38a], sunflower: ["stalk", 0xffc93c],
        cabbage: ["leafy", 0x7cc24a], lettuce: ["leafy", 0x9be15d], broccoli: ["leafy", 0x2f8a4d],
        cauliflower: ["leafy", 0xf5f0dc], spinach: ["leafy", 0x2f9e6b], kale: ["leafy", 0x3a7a5a],
        coffee: ["bush", 0xc2183a], cocoa: ["tree", 0xf07d1e], mushroom: ["ground", 0xe85a5a],
    };
    const FARM_CLUSTER = new Set(["cherry", "grape", "blueberry", "raspberry", "blackberry", "banana", "coffee", "pea", "peas"]);
    const FARM_ELONGATED = new Set(["banana", "eggplant", "cucumber", "carrot", "corn", "wheat", "rice", "cocoa", "watermelon", "melon"]);
    function cropVisual(def) {
        const code = String(def?.code || def?.crop_code || def?.id || "").toLowerCase();
        const known = FARM_VISUALS[code];
        let form = String(def?.form || def?.kind || def?.type || def?.shape || def?.growthForm || "").toLowerCase();
        if (/tree|orchard/.test(form)) form = "tree";
        else if (/vine|climb/.test(form)) form = "vine";
        else if (/bush|shrub|berry/.test(form)) form = "bush";
        else if (/ground|root|melon|gourd/.test(form)) form = "ground";
        else if (/stalk|tall|grain/.test(form)) form = "stalk";
        else if (/leaf/.test(form)) form = "leafy";
        else form = known?.[0] || "bush";
        if (code === "corn" || code === "sunflower") form = "stalk";
        const hash = [...code].reduce((sum, ch) => sum + ch.charCodeAt(0) * 31, 7);
        const palette = [0xe83a5a, 0xf28c28, 0xf7c93a, 0x7a3fa0, 0x3a8fc2, 0xe85a8a];
        return {
            code,
            form,
            fruit: def?.fruitColor || def?.fruitColour || def?.color || def?.colour || known?.[1] || palette[hash % palette.length],
            leaf: def?.leafColor || def?.leafColour || 0x35a84b,
            leafDk: def?.leafDarkColor || 0x248a3d,
            emoji: def?.emoji || def?.icon || SHOP[farmSeedCode(code)]?.icon || "✨",
            cluster: FARM_CLUSTER.has(code) || /cluster|bunch/.test(String(def?.fruitShape || "")),
            elongated: FARM_ELONGATED.has(code) || /long|elongat|pod|oval|ear/.test(String(def?.fruitShape || "")),
        };
    }
    function buildFarmCrop(cropDef, stage) {
        const def = farmCropDef(cropDef);
        const vis = cropVisual(def);
        const st = normalizeCropStage(stage);
        const fpRaw = def?.footprint ?? SHOP[farmSeedCode(vis.code)]?.footprint ?? 1;
        const fp = Array.isArray(fpRaw) ? fpRaw : [fpRaw, fpRaw]; // farm.js: side length
        const [fw, fd] = [Math.max(1, fp[0] || 1), Math.max(1, fp[1] || 1)];
        const g = new THREE.Group();
        // Reserved soil patch over the whole final footprint (subtle), with
        // furrows; it shows from planting so the reserved cells read clearly.
        const soil = bbox(g, fw * 0.92, 0.07, fd * 0.92, 0, 0.035, 0, farmMat(0x9a6b43));
        soil.receiveShadow = true;
        const furrows = fw * fd > 1 ? 2 : 1;
        for (let i = 0; i < furrows; i++)
            bbox(g, fw * 0.8, 0.025, 0.09, 0, 0.075, (i - (furrows - 1) / 2) * fd * 0.34, farmMat(0x7d5433));
        const leafMat = farmMat(vis.leaf), leafDkMat = farmMat(vis.leafDk);
        const fruitMat = farmMat(vis.fruit);
        if (st.index === 0) {
            // Seed mound in the anchor cell, whatever the final footprint.
            bball(g, 0.3, 0.13, 0.3, 0, 0.08, 0, farmMat(0x7d5433));
            bball(g, 0.055, 0.04, 0.055, -0.08, 0.19, 0.05, PAL.cream);
            bball(g, 0.055, 0.04, 0.055, 0.09, 0.19, -0.04, PAL.cream);
            return g;
        }
        const inner = new THREE.Group();
        g.add(inner);
        // scaleCells (farm.js) is the plant's visual size in cells; without
        // it, grow toward the smaller footprint dimension by stage.
        const grown = Math.min(fw, fd) * [0.5, 0.62, 0.85, 0.95, 1][st.index];
        // Unit plant is ~0.9 cells wide / up to ~1.4 tall, so 0.62x
        // scaleCells keeps a ripe 4x4 tree grand without dwarfing the
        // cottage; the soil patch still shows the full reserved area.
        const s = Math.max(0.35, Math.min(2.5, (st.scaleCells || grown) * 0.62));
        inner.scale.setScalar(s);
        const fruitCount = st.index >= 4 ? 8 : st.index === 3 ? 4 : 0;
        const fruitSize = st.index >= 4 ? 1 : 0.62;
        const addFruit = (positions, r) => {
            positions.slice(0, fruitCount).forEach(([x, y, z]) => {
                if (vis.cluster) {
                    for (const [dx, dy, dz] of [[0, 0, 0], [r * 0.9, -r * 0.7, r * 0.4], [-r * 0.8, -r * 0.8, -r * 0.3]])
                        bball(inner, r * 0.72, r * 0.72, r * 0.72, x + dx, y + dy, z + dz, fruitMat);
                } else if (vis.elongated) {
                    const f = bball(inner, r * 0.62, r * 1.5, r * 0.62, x, y, z, fruitMat);
                    f.rotation.z = 0.35;
                } else bball(inner, r, r * 0.92, r, x, y, z, fruitMat);
            });
        };
        let topY = 0.75;
        if (st.index === 1) {
            bcyl(inner, 0.035, 0.3, 0, 0.2, 0, leafDkMat, "y", false, true);
            const l1 = bball(inner, 0.17, 0.05, 0.09, -0.13, 0.38, 0, leafMat); l1.rotation.z = 0.55;
            const l2 = bball(inner, 0.17, 0.05, 0.09, 0.13, 0.42, 0, leafDkMat); l2.rotation.z = -0.55;
            bball(inner, 0.07, 0.09, 0.07, 0, 0.42, 0, leafMat);
            topY = 0.55;
        } else if (vis.form === "tree") {
            bcyl(inner, 0.09, 0.58, 0, 0.32, 0, PAL.trunk, "y", false, true);
            tube(inner, 0, 0.5, 0, -0.24, 0.78, 0.08, 0.04, PAL.trunk);
            tube(inner, 0, 0.55, 0, 0.25, 0.82, -0.06, 0.04, PAL.trunk);
            bball(inner, 0.44, 0.4, 0.44, 0, 0.98, 0, leafMat);
            bball(inner, 0.31, 0.28, 0.31, -0.3, 0.82, 0.12, leafDkMat);
            bball(inner, 0.29, 0.27, 0.29, 0.31, 0.86, -0.1, leafMat);
            addFruit([[-0.32, 0.88, 0.3], [0.3, 0.95, 0.28], [0, 1.14, 0.34], [-0.44, 1.04, 0],
                [0.44, 1.06, -0.04], [-0.18, 0.76, -0.36], [0.24, 0.8, -0.34], [0.02, 0.9, 0.46]],
                0.085 * fruitSize);
            topY = 1.42;
        } else if (vis.form === "ground") {
            for (const [x, z, m] of [[-0.3, 0.18, leafMat], [0.3, 0.22, leafDkMat], [-0.24, -0.26, leafDkMat], [0.28, -0.24, leafMat]]) {
                const leaf = bball(inner, 0.26, 0.09, 0.2, x, 0.14, z, m);
                leaf.rotation.y = x * 2;
            }
            const big = st.index >= 4 ? 0.21 : 0.13;
            const spots = [[-0.26, 0.2, 0.24], [0.3, 0.18, -0.1], [0.02, 0.17, 0.4]];
            spots.slice(0, st.index >= 4 ? 3 : st.index === 3 ? 2 : 0).forEach(([x, y, z]) => {
                if (vis.elongated) bball(inner, big * 1.35, big * 0.85, big * 0.9, x, y, z, fruitMat);
                else bball(inner, big, big * 0.85, big, x, y, z, fruitMat);
                bcyl(inner, 0.03, 0.1, x, y + big * 0.85, z, leafDkMat);
            });
            topY = 0.55;
        } else if (vis.form === "stalk") {
            bcyl(inner, 0.04, 0.95, 0, 0.52, 0, leafDkMat, "y", false, true);
            for (const [x, y, rz] of [[-0.2, 0.42, 0.8], [0.2, 0.58, -0.8], [-0.18, 0.72, 0.7]]) {
                const leaf = bball(inner, 0.24, 0.045, 0.08, x, y, 0, leafMat);
                leaf.rotation.z = rz;
            }
            if (vis.code === "sunflower") {
                if (st.index >= 3) {
                    bcyl(inner, 0.17, 0.06, 0, 1.08, 0.05, farmMat(0x8a5a2b), "z");
                    for (let i = 0; i < 6; i++) {
                        const a = (i / 6) * Math.PI * 2;
                        bball(inner, 0.09, 0.05, 0.03, Math.cos(a) * 0.22, 1.08 + Math.sin(a) * 0.22, 0.03, fruitMat);
                    }
                } else bball(inner, 0.13, 0.13, 0.13, 0, 1.04, 0, leafMat);
            } else if (st.index >= 3) {
                // Corn cob / wheat head: elongated grains up the stalk top.
                const n = st.index >= 4 ? 5 : 3;
                for (let i = 0; i < n; i++)
                    bball(inner, 0.055, 0.13 * fruitSize + 0.04, 0.055,
                        (i % 2 ? 0.09 : -0.09) * (i > 0 ? 1 : 0), 0.82 + i * 0.13, 0.06, fruitMat);
            } else bball(inner, 0.11, 0.16, 0.11, 0, 1.02, 0, leafMat);
            topY = 1.35;
        } else if (vis.form === "leafy") {
            for (let i = 0; i < 5; i++) {
                const a = (i / 5) * Math.PI * 2;
                const leaf = bball(inner, 0.24, 0.1, 0.17, Math.cos(a) * 0.24, 0.16, Math.sin(a) * 0.24,
                    i % 2 ? leafDkMat : leafMat);
                leaf.rotation.y = -a;
            }
            bball(inner, 0.24, 0.2, 0.24, 0, st.index >= 3 ? 0.3 : 0.24, 0,
                st.index >= 3 ? fruitMat : leafMat);
            topY = 0.62;
        } else {
            // Bush / vine: leafy mound on short stems, fruit dotted over it.
            tube(inner, 0, 0.05, 0, -0.16, 0.34, 0.06, 0.032, leafDkMat);
            tube(inner, 0, 0.05, 0, 0.17, 0.36, -0.05, 0.032, leafDkMat);
            bball(inner, 0.38, 0.3, 0.38, 0, 0.48, 0, leafMat);
            bball(inner, 0.27, 0.22, 0.27, -0.28, 0.38, 0.14, leafDkMat);
            bball(inner, 0.26, 0.21, 0.26, 0.29, 0.4, -0.1, leafMat);
            bball(inner, 0.24, 0.2, 0.24, 0.02, 0.68, 0.08, leafDkMat);
            addFruit([[-0.3, 0.46, 0.3], [0.3, 0.5, 0.26], [0, 0.72, 0.3], [-0.42, 0.38, 0.02],
                [0.43, 0.42, -0.02], [-0.16, 0.34, -0.34], [0.2, 0.36, -0.32], [0.04, 0.52, 0.42]],
                0.075 * fruitSize);
            topY = 0.95;
        }
        if (st.ripe) {
            // Golden ring + bouncing emoji badge: "ready to harvest".
            btorus(g, 0.44 * s, 0.035, 0, 0.1, 0, PAL.goldRing);
            const badge = makeSprite(vis.emoji, 0.46);
            badge.position.set(0, topY * s + 0.38, 0);
            badge.userData.farmBadge = true;
            g.add(badge);
        }
        return g;
    }
    // Big distinct cargo plane (not a private jet): bulbous fuselage, high
    // wing, two big engines, rear cargo ramp with crates. Faces +x, gear
    // bottoms on local y=0; parked heading follows the runway axis.
    function buildCargoPlane() {
        const g = new THREE.Group();
        const bodyMat = farmMat(0xeef3f6), stripeMat = farmMat(0x0e8a7a);
        const wingMat = farmMat(0xb9c9d6), crateMat = farmMat(0xf28c28);
        bcyl(g, 0.21, 0.95, 0, 0.4, 0, bodyMat, "x", false, true); // fuselage
        bball(g, 0.3, 0.21, 0.21, 0.5, 0.4, 0, bodyMat); // blunt nose
        const tail = bball(g, 0.3, 0.18, 0.19, -0.52, 0.48, 0, bodyMat); // upswept rear
        tail.rotation.z = -0.28;
        bball(g, 0.11, 0.08, 0.14, 0.56, 0.52, 0, PAL.buildingDark); // cockpit
        for (const sgn of [1, -1]) {
            bbox(g, 0.9, 0.08, 0.02, -0.02, 0.36, 0.205 * sgn, stripeMat); // cheatline
            bcyl(g, 0.09, 0.34, 0.08, 0.42, 0.42 * sgn, bodyMat, "x", false, true); // engine
            bcyl(g, 0.072, 0.02, 0.26, 0.42, 0.42 * sgn, PAL.eyeDark, "x"); // intake
            const winglet = bbox(g, 0.2, 0.16, 0.03, -0.08, 0.66, 0.8 * sgn, stripeMat);
            winglet.rotation.x = 0.25 * sgn;
        }
        bbox(g, 0.46, 0.055, 1.62, -0.02, 0.6, 0, wingMat); // high wing
        const fin = bbox(g, 0.36, 0.46, 0.05, -0.56, 0.78, 0, stripeMat);
        fin.rotation.z = 0.3;
        bbox(g, 0.3, 0.045, 0.78, -0.6, 0.62, 0, wingMat); // stabilizer
        const ramp = bbox(g, 0.42, 0.04, 0.3, -0.78, 0.22, 0, wingMat); // rear ramp
        ramp.rotation.z = 0.5;
        bbox(g, 0.24, 0.24, 0.24, -0.62, 0.34, 0, crateMat); // crate in the hold
        bbox(g, 0.17, 0.17, 0.17, -0.6, 0.55, 0.02, farmMat(0x3a8fc2));
        bcyl(g, 0.02, 0.2, 0.48, 0.1, 0, PAL.pole);
        bcyl(g, 0.065, 0.05, 0.48, 0.065, 0, PAL.tyre, "z");
        for (const sz of [0.16, -0.16]) {
            bcyl(g, 0.025, 0.24, -0.08, 0.12, sz, PAL.pole);
            bcyl(g, 0.085, 0.06, -0.08, 0.085, sz, PAL.tyre, "z");
        }
        g.rotation.order = "YZX";
        g.scale.setScalar(1.35);
        return g;
    }
    // Harbour Air seaplane: blue fuselage on two floats, high wing, and a
    // HARBOUR AIR sign on both sides. Faces +x, floats rest on local y=0.
    // It only appears when the garden has a straight run of 10+ ocean
    // blocks (see syncSeaplane / findOceanRun in fishing.js).
    function harbourAirSignTexture() {
        const cv = document.createElement("canvas");
        cv.width = 512; cv.height = 96;
        const ctx = cv.getContext("2d");
        ctx.fillStyle = "#0b6fb8";
        ctx.fillRect(0, 0, cv.width, cv.height);
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 56px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("HARBOUR AIR", 256, 52, 480);
        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
    }
    function buildSeaplane() {
        const g = new THREE.Group();
        const blue = farmMat(0x0b6fb8), blueDk = farmMat(0x085a94), white = farmMat(0xf4f8fb);
        bcyl(g, 0.19, 0.92, 0, 0.52, 0, blue, "x", false, true); // fuselage
        bball(g, 0.28, 0.19, 0.19, 0.48, 0.52, 0, blue); // nose
        bball(g, 0.1, 0.07, 0.13, 0.54, 0.62, 0, PAL.buildingDark); // cockpit
        bbox(g, 0.44, 0.05, 1.5, -0.02, 0.74, 0, white); // high wing
        const fin = bbox(g, 0.32, 0.4, 0.05, -0.52, 0.86, 0, blueDk);
        fin.rotation.z = 0.28;
        bbox(g, 0.28, 0.04, 0.7, -0.56, 0.72, 0, white); // stabilizer
        bcyl(g, 0.085, 0.3, 0.1, 0.55, 0, PAL.eyeDark, "x"); // propeller hub
        for (const sgn of [1, -1]) {
            // Twin floats on struts — it lands on water, not wheels.
            bcyl(g, 0.07, 0.85, 0, 0.07, 0.24 * sgn, blueDk, "x", false, true);
            bbox(g, 0.05, 0.3, 0.05, 0.18, 0.3, 0.24 * sgn, PAL.pole);
            bbox(g, 0.05, 0.3, 0.05, -0.22, 0.3, 0.24 * sgn, PAL.pole);
            // HARBOUR AIR sign along the fuselage side.
            const sign = new THREE.Mesh(unitPlaneGeo, new THREE.MeshStandardMaterial({ map: harbourAirSignTexture(), roughness: 1 }));
            sign.scale.set(0.72, 0.135, 1);
            sign.position.set(-0.02, 0.56, 0.196 * sgn);
            if (sgn < 0) sign.rotation.y = Math.PI;
            sign.userData.sharedGeometry = true;
            g.add(sign);
        }
        g.rotation.order = "YZX";
        g.scale.setScalar(1.3);
        return g;
    }
    // ── Phase 2 buildings: chunky soft pastel (concept-art style) ─────────────
    // Same footprints/front (+z) as before; geometry + palette only. Shared
    // geometries/materials only: rounded boxes are cached by size, everything
    // else scales a unit geometry. castShadow only on main volumes (walls,
    // roofs, towers) — windows/small parts never cast (iPad draw-call budget).
    function buildHouse() {
        // 2x2 two-floor cottage: walls span most of the footprint, a trim
        // band marks the floor divide, upper floor slightly inset with a
        // small balcony over the front door.
        const g = new THREE.Group();
        rbox(g, 1.72, 0.1, 1.72, 0, 0.05, 0, PAL.stoneWarm, 0.04, false); // foundation
        rbox(g, 1.52, 0.82, 1.36, 0, 0.51, 0, PAL.bldCream, 0.12); // ground floor
        rbox(g, 1.6, 0.1, 1.44, 0, 0.95, 0, PAL.bldTerra, 0.04, false); // floor band
        rbox(g, 1.46, 0.78, 1.3, 0, 1.39, 0, PAL.bldCream, 0.12); // upper floor
        for (const sx of [-1, 1]) {
            const slab = rbox(g, 1.06, 0.14, 1.62, sx * 0.44, 2.0, 0, PAL.bldTerra, 0.06); // gable roof
            slab.rotation.z = -sx * 0.6;
            const gable = bbox(g, 0.82, 0.82, 0.08, 0, 1.82, sx * 0.64, PAL.bldCream);
            gable.rotation.z = Math.PI / 4;
        }
        bcyl(g, 0.08, 1.62, 0, 2.3, 0, PAL.bldTerraDk, "z"); // ridge roll
        rbox(g, 0.24, 0.52, 0.24, 0.48, 2.18, -0.28, PAL.bldPink, 0.05); // chimney
        rbox(g, 0.32, 0.1, 0.32, 0.48, 2.46, -0.28, PAL.bldTerraDk, 0.04); // chimney cap
        bdoor(g, 0.34, 0.68, 0, 0.69, PAL.bldTeal);
        bwin(g, 0.3, 0.3, -0.48, 0.56, 0.69); // ground-floor windows
        bwin(g, 0.3, 0.3, 0.48, 0.56, 0.69);
        bwin(g, 0.28, 0.32, -0.48, 1.42, 0.66); // upper-floor windows
        bwin(g, 0.28, 0.32, 0.48, 1.42, 0.66);
        rbox(g, 0.3, 0.56, 0.07, 0, 1.3, 0.66, PAL.bldTeal, 0.1, false); // balcony door
        bball(g, 0.03, 0.03, 0.03, 0.09, 1.3, 0.71, PAL.buildingYellow); // knob
        // Balcony over the front door, inside the 2x2 footprint.
        rbox(g, 0.78, 0.07, 0.3, 0, 1.02, 0.8, PAL.stoneWarm, 0.03, false); // slab
        bbox(g, 0.78, 0.05, 0.05, 0, 1.28, 0.93, PAL.bldTerraDk); // front rail
        for (const sx of [-1, 1]) {
            bbox(g, 0.05, 0.05, 0.3, sx * 0.37, 1.28, 0.8, PAL.bldTerraDk); // side rails
            for (const px of [-0.37, -0.19, 0, 0.19, 0.37])
                bbox(g, 0.035, 0.24, 0.035, px, 1.16, 0.93, PAL.sockWhite); // balusters
        }
        bbox(g, 0.24, 0.24, 0.05, 0, 1.98, 0.69, PAL.win, true); // attic window
        for (const sx of [-1, 1]) {
            bbox(g, 0.05, 0.3, 0.3, sx * 0.77, 0.56, -0.32, PAL.win, true); // side windows, ground
            bbox(g, 0.05, 0.3, 0.3, sx * 0.77, 0.56, 0.32, PAL.win, true);
            bbox(g, 0.05, 0.3, 0.3, sx * 0.74, 1.42, -0.3, PAL.win, true); // side windows, upper
            bbox(g, 0.05, 0.3, 0.3, sx * 0.74, 1.42, 0.3, PAL.win, true);
        }
        bbox(g, 1.3, 0.12, 0.14, 0, 0.34, 0.72, PAL.leaf); // flowerbox
        for (const [x, mat] of [[-0.52, PAL.bloom], [-0.26, PAL.bloomY], [0.26, PAL.bloomY], [0.52, PAL.bloom]])
            bball(g, 0.075, 0.075, 0.065, x, 0.45, 0.74, mat);
        for (const [x, mat] of [[-0.28, PAL.bloomY], [0.28, PAL.bloom]])
            bball(g, 0.065, 0.065, 0.06, x, 1.1, 0.9, mat); // balcony flowers
        rbox(g, 0.62, 0.09, 0.3, 0, 0.045, 0.84, PAL.stoneWarm, 0.04, false); // step
        return g;
    }
    function buildFountain() {
        const g = new THREE.Group();
        bcyl(g, 0.45, 0.17, 0, 0.085, 0, PAL.stoneWarm, "y", false, true); // basin
        bcyl(g, 0.37, 0.05, 0, 0.18, 0, PAL.fwater); // pool
        bcyl(g, 0.09, 0.4, 0, 0.37, 0, PAL.stoneWarm, "y", false, true); // pillar
        bcyl(g, 0.24, 0.09, 0, 0.6, 0, PAL.stoneWarmDk); // upper basin
        bcyl(g, 0.18, 0.04, 0, 0.66, 0, PAL.fwater);
        bcone(g, 0.045, 0.36, 0, 0.86, 0, PAL.fwater, false, false); // jet
        bball(g, 0.055, 0.055, 0.055, 0, 1.06, 0, PAL.bldPink);
        for (const [x, z] of [[0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]])
            bball(g, 0.028, 0.05, 0.028, x, 0.8, z, PAL.fwater); // falling drops
        for (const [x, z] of [[0.31, 0.31], [-0.31, 0.31], [0.31, -0.31], [-0.31, -0.31]])
            bball(g, 0.06, 0.045, 0.06, x, 0.2, z, PAL.bldPink); // rim ornaments
        return g;
    }
    function buildControlTower() {
        const g = new THREE.Group();
        rbox(g, 0.5, 0.16, 0.5, 0, 0.08, 0, PAL.stoneWarm, 0.06); // base pad
        bcyl(g, 0.16, 1.15, 0, 0.72, 0, PAL.bldCream, "y", false, true); // shaft
        bcyl(g, 0.185, 0.09, 0, 0.42, 0, PAL.bldPink); // bands
        bcyl(g, 0.185, 0.09, 0, 1.02, 0, PAL.bldPink);
        rbox(g, 0.68, 0.3, 0.68, 0, 1.42, 0, PAL.bldCream, 0.09); // cabin
        bbox(g, 0.6, 0.18, 0.05, 0, 1.45, 0.35, PAL.win, true); // glass band
        bbox(g, 0.6, 0.18, 0.05, 0, 1.45, -0.35, PAL.win, true);
        bbox(g, 0.05, 0.18, 0.6, 0.35, 1.45, 0, PAL.win, true);
        bbox(g, 0.05, 0.18, 0.6, -0.35, 1.45, 0, PAL.win, true);
        bcyl(g, 0.44, 0.11, 0, 1.63, 0, PAL.bldTeal, "y", false, true); // roof disc
        bcyl(g, 0.03, 0.26, 0, 1.8, 0, PAL.pole);
        bball(g, 0.085, 0.06, 0.085, 0, 1.96, 0, PAL.runwayLight, true); // beacon
        return g;
    }
    function buildAirportTerminal(hasGate = false) {
        const g = new THREE.Group();
        rbox(g, 0.84, 0.42, 0.62, 0, 0.21, 0, PAL.bldCream, 0.09); // walls
        const roof = bball(g, 0.5, 0.17, 0.38, 0, 0.44, 0, PAL.bldBlue); // curved roof
        roof.castShadow = true;
        bbox(g, 0.68, 0.2, 0.05, 0, 0.28, 0.32, PAL.terminalGlass, true); // glass front
        bbox(g, 0.13, 0.28, 0.06, -0.28, 0.16, 0.33, PAL.bldTeal); // doors
        bbox(g, 0.13, 0.28, 0.06, 0.28, 0.16, 0.33, PAL.bldTeal);
        rbox(g, 0.44, 0.13, 0.06, 0, 0.52, 0.34, PAL.bldPink, 0.05, false); // sign
        bball(g, 0.05, 0.05, 0.03, 0, 0.52, 0.39, PAL.sockWhite);
        if (hasGate) {
            bbox(g, 0.38, 0.08, 0.12, 0, 0.14, -0.42, PAL.stnPlat);
            bbox(g, 0.06, 0.24, 0.06, -0.14, 0.28, -0.42, PAL.stnPost);
            bbox(g, 0.06, 0.24, 0.06, 0.14, 0.28, -0.42, PAL.stnPost);
            bbox(g, 0.38, 0.06, 0.04, 0, 0.43, -0.46, PAL.gateR);
        }
        return g;
    }
    function buildBuilding(code, customLabel = "", mountainEntrances = []) {
        const g = new THREE.Group();
        if (code === "basketballcourt") {
            rbox(g, 2.88, 0.09, 5.88, 0, 0.045, 0, PAL.bldCourt, 0.04); // orange court
            bbox(g, 2.72, 0.03, 0.06, 0, 0.1, 0, PAL.courtLine);
            for (const z of [-2.8, 2.8, -1.92, 1.92]) bbox(g, 2.72, 0.03, 0.06, 0, 0.1, z, PAL.courtLine);
            for (const x of [-1.36, 1.36]) bbox(g, 0.06, 0.03, 5.62, x, 0.1, 0, PAL.courtLine);
            btorus(g, 0.55, 0.035, 0, 0.1, 0, PAL.courtLine);
            for (const z of [-2.58, 2.58]) {
                bcyl(g, 0.055, 0.9, 0, 0.5, z, PAL.bldBlue, "y", false, true); // post
                rbox(g, 0.7, 0.48, 0.07, 0, 0.95, z, PAL.sockWhite, 0.05, false); // backboard
                bbox(g, 0.34, 0.26, 0.03, 0, 0.92, z + (z < 0 ? 0.05 : -0.05), PAL.bldTerra); // target square
                btorus(g, 0.17, 0.032, 0, 0.72, z + (z < 0 ? 0.2 : -0.2), PAL.bldTerraDk); // hoop
            }
            bball(g, 0.14, 0.14, 0.14, 0.55, 0.14, 0.7, PAL.bldTerra); // ball
        } else if (code === "cityhall") {
            rbox(g, 1.84, 0.84, 1.84, 0, 0.42, 0, PAL.bldCream, 0.1); // walls
            rbox(g, 1.98, 0.14, 1.98, 0, 0.9, 0, PAL.bldBlue, 0.06); // roof slab
            const dome = bball(g, 0.52, 0.42, 0.52, 0, 1.12, -0.1, PAL.bldBlue); // dome
            dome.castShadow = true;
            bball(g, 0.09, 0.09, 0.09, 0, 1.58, -0.1, PAL.buildingYellow); // finial
            const ped = bbox(g, 0.85, 0.85, 0.1, 0, 0.92, 0.88, PAL.bldCream); // pediment
            ped.rotation.z = Math.PI / 4;
            bcyl(g, 0.17, 0.06, 0, 1.02, 0.95, PAL.sockWhite, "z"); // clock
            bbox(g, 0.035, 0.13, 0.03, 0, 1.06, 0.99, PAL.dark);
            bbox(g, 0.11, 0.035, 0.03, 0.04, 1.02, 0.99, PAL.dark);
            for (const x of [-0.68, -0.34, 0.34, 0.68])
                bcyl(g, 0.06, 0.72, x, 0.42, 0.88, PAL.sockWhite, "y", false, true); // columns
            bdoor(g, 0.3, 0.56, 0, 0.94, PAL.bldTerraDk);
            bbox(g, 0.26, 0.34, 0.05, -0.62, 0.52, 0.93, PAL.win, true);
            bbox(g, 0.26, 0.34, 0.05, 0.62, 0.52, 0.93, PAL.win, true);
        } else if (code === "apartmentbuilding") {
            rbox(g, 4.25, 3.45, 4.25, 0, 1.73, 0, PAL.bldCream, 0.14); // tower
            for (const y of [0.95, 1.65, 2.35, 3.05])
                rbox(g, 4.38, 0.13, 4.38, 0, y, 0, PAL.bldPink, 0.05, false); // floor bands
            rbox(g, 4.45, 0.18, 4.45, 0, 3.52, 0, PAL.bldTeal, 0.07); // roof slab
            for (const [x, z] of [[-1.5, -1.2], [0.2, -1.6], [1.6, -0.6]])
                bball(g, 0.42, 0.34, 0.42, x, 3.85, z, PAL.treeLeaf); // roof garden
            for (const y of [0.62, 1.32, 2.02, 2.72]) {
                for (const x of [-1.4, 0, 1.4]) {
                    rbox(g, 0.52, 0.42, 0.07, x, y, 2.14, PAL.win, 0.06, false, true);
                    rbox(g, 0.52, 0.42, 0.07, x, y, -2.14, PAL.win, 0.06, false, true);
                    rbox(g, 0.07, 0.42, 0.52, 2.14, y, x, PAL.win, 0.06, false, true);
                    rbox(g, 0.07, 0.42, 0.52, -2.14, y, x, PAL.win, 0.06, false, true);
                    rbox(g, 0.62, 0.08, 0.38, x, y - 0.28, 2.34, PAL.bldPink, 0.03, false); // balconies
                }
            }
            bdoor(g, 0.72, 0.78, 0, 2.16, PAL.bldTeal);
            bawning(g, 1.3, 0, 0.95, 2.3, PAL.bldPink, PAL.sockWhite);
        } else if (code === "mountain") {
            // Stepped soft slabs (was 121 voxel boxes) — base still fills the
            // full 8×8 footprint so tunnel roads/rails stay hidden.
            rbox(g, 7.9, 1.5, 7.9, 0, 0.75, 0, PAL.bldRock, 0.35);
            rbox(g, 6.1, 1.15, 6.1, 0, 2.05, 0, PAL.bldRockDk, 0.32);
            rbox(g, 4.3, 1.05, 4.3, 0, 3.1, 0, PAL.bldRock, 0.3);
            rbox(g, 2.6, 0.95, 2.6, 0, 4.05, 0, PAL.mountainSnow, 0.28);
            const cap = bball(g, 0.95, 0.42, 0.95, 0, 4.55, 0, PAL.mountainSnow);
            cap.castShadow = true;
            for (const [x, y, z, r] of [[-3.2, 1.55, 2.6, 0.55], [3.3, 1.5, -2.2, 0.65], [-2.4, 2.65, -2.3, 0.5],
                [2.5, 2.6, 2.4, 0.45], [-1.6, 3.65, 1.7, 0.4], [3.4, 1.45, 3.2, 0.5]])
                bball(g, r, r * 0.7, r, x, y, z, PAL.bldRockDk); // rock bumps
            for (const [x, y, z] of [[-3.3, 1.5, -1.4], [2.9, 1.5, 0.8], [-2.2, 2.62, 2.5], [1.9, 3.62, -1.8], [-3.4, 1.5, 3.4]])
                bcone(g, 0.42, 1.05, x, y + 0.52, z, PAL.pine, false, false); // pines
            bbox(g, 0.58, 2.6, 0.1, 2.75, 1.65, 3.7, PAL.fwater); // waterfall (south face)
            bball(g, 0.5, 0.16, 0.4, 2.75, 0.18, 3.8, PAL.fwater); // splash pool
            for (const entrance of mountainEntrances) {
                const { x, z, side, surface } = entrance;
                const northSouth = side === "north" || side === "south";
                const face = side === "north" ? -3.98 : side === "south" ? 3.98 : side === "west" ? -3.98 : 3.98;
                const px = side === "west" || side === "east" ? face : x;
                const pz = northSouth ? face : z;
                const opening = northSouth ? [0.82, 0.82, 0.1] : [0.1, 0.82, 0.82];
                rbox(g, ...opening, px, 0.44, pz, PAL.tunnelDark, 0.18, false); // arched portal
                if (northSouth) {
                    for (const dx of [-0.5, 0.5]) bbox(g, 0.17, 1.05, 0.2, x + dx, 0.52, pz, PAL.stoneWarmDk);
                    bbox(g, 1.18, 0.18, 0.2, x, 1.02, pz, PAL.stoneWarm);
                    if (surface === "road") bbox(g, 0.1, 0.04, 0.12, x, 0.22, pz + (side === "north" ? 0.05 : -0.05), PAL.buildingYellow);
                    else for (const dx of [-0.14, 0.14]) bbox(g, 0.035, 0.05, 0.12, x + dx, 0.22, pz, railMat);
                } else {
                    for (const dz of [-0.5, 0.5]) bbox(g, 0.2, 1.05, 0.17, px, 0.52, z + dz, PAL.stoneWarmDk);
                    bbox(g, 0.2, 0.18, 1.18, px, 1.02, z, PAL.stoneWarm);
                    if (surface === "road") bbox(g, 0.12, 0.04, 0.1, px + (side === "west" ? 0.05 : -0.05), 0.22, z, PAL.buildingYellow);
                    else for (const dz of [-0.14, 0.14]) bbox(g, 0.12, 0.05, 0.035, px, 0.22, z + dz, railMat);
                }
            }
        } else if (code === "church") {
            rbox(g, 1.72, 1.12, 1.72, 0, 0.56, 0, PAL.bldCream, 0.1); // nave
            for (const sx of [-1, 1]) {
                const slab = rbox(g, 1.05, 0.13, 1.9, sx * 0.44, 1.32, 0, PAL.bldPink, 0.05);
                slab.rotation.z = -sx * 0.6;
            }
            bcyl(g, 0.07, 1.9, 0, 1.62, 0, PAL.dinoSpike, "z"); // ridge
            rbox(g, 0.5, 1.5, 0.5, 0, 1.55, -0.42, PAL.bldCream, 0.08); // tower
            bcone(g, 0.44, 0.78, 0, 2.68, -0.42, PAL.bldPink); // spire
            bbox(g, 0.07, 0.4, 0.07, 0, 3.28, -0.42, PAL.buildingYellow); // cross
            bbox(g, 0.28, 0.07, 0.07, 0, 3.32, -0.42, PAL.buildingYellow);
            bdoor(g, 0.42, 0.72, 0, 0.88, PAL.bldTerraDk);
            bwin(g, 0.26, 0.52, -0.58, 0.72, 0.88, PAL.bloomP);
            bwin(g, 0.26, 0.52, 0.58, 0.72, 0.88, PAL.terminalGlass);
            bball(g, 0.16, 0.16, 0.06, 0, 1.08, 0.88, PAL.bloomY, true); // rose window
        } else if (code === "museum") {
            rbox(g, 5.55, 0.85, 4.55, 0, 0.43, 0, PAL.bldCream, 0.12); // walls
            rbox(g, 5.75, 0.16, 4.75, 0, 0.93, 0, PAL.bldTeal, 0.07); // roof slab
            const dome = bball(g, 0.85, 0.55, 0.85, 0, 1.18, -0.6, PAL.bldBlue);
            dome.castShadow = true;
            bball(g, 0.13, 0.13, 0.13, 0, 1.8, -0.6, PAL.buildingYellow);
            bbox(g, 5.3, 0.2, 0.24, 0, 1.02, 2.2, PAL.stoneWarm); // entablature
            for (const x of [-2.15, -1.3, -0.45, 0.45, 1.3, 2.15])
                bcyl(g, 0.09, 0.9, x, 0.45, 2.18, PAL.sockWhite, "y", false, true); // columns
            bdoor(g, 0.85, 0.68, 0, 2.3, PAL.bldTerraDk);
            for (const x of [-1.72, -0.87, 0.87, 1.72])
                bbox(g, 0.44, 0.36, 0.06, x, 0.58, 2.3, PAL.win, true); // windows
            rbox(g, 2.2, 0.12, 0.5, 0, 0.06, 2.45, PAL.stoneWarm, 0.04, false); // steps
            bbox(g, 0.3, 0.55, 0.05, -2.45, 0.62, 2.32, PAL.bldPink); // banners
            bbox(g, 0.3, 0.55, 0.05, 2.45, 0.62, 2.32, PAL.bldTeal);
        } else if (code === "store") {
            rbox(g, 0.9, 0.92, 1.82, 0, 0.46, 0, PAL.bldPeach, 0.1); // walls
            rbox(g, 1.0, 0.15, 1.94, 0, 0.99, 0, PAL.bldTeal, 0.06); // roof slab
            rbox(g, 0.94, 0.3, 0.14, 0, 1.22, 0.86, PAL.bldPink, 0.08, false); // sign
            bball(g, 0.11, 0.12, 0.06, 0, 1.22, 0.95, PAL.berry); // strawberry icon
            bball(g, 0.07, 0.05, 0.04, 0, 1.35, 0.95, PAL.leaf);
            bawning(g, 0.86, 0, 0.74, 0.98, PAL.bldPink, PAL.sockWhite);
            bbox(g, 0.66, 0.42, 0.06, -0.08, 0.42, 0.93, PAL.win, true); // shopfront glass
            bbox(g, 0.2, 0.52, 0.07, 0.32, 0.28, 0.94, PAL.bldTeal); // door
        } else if (code === "library") {
            rbox(g, 4.45, 1.25, 4.45, 0, 0.63, 0, PAL.bldCream, 0.14); // walls
            rbox(g, 4.62, 0.16, 4.62, 0, 1.33, 0, PAL.bldBlue, 0.07); // roof slab
            const dome = bball(g, 0.95, 0.6, 0.95, 0, 1.58, -0.5, PAL.bldBlue);
            dome.castShadow = true;
            for (const x of [-1.65, -0.85, 0.85, 1.65])
                bcyl(g, 0.09, 1.12, x, 0.58, 2.12, PAL.sockWhite, "y", false, true); // columns
            bdoor(g, 0.72, 0.78, 0, 2.26, PAL.bldTerraDk);
            for (const x of [-1.25, 1.25]) bwin(g, 0.5, 0.55, x, 0.72, 2.26);
            for (const [x, mat] of [[-0.42, PAL.bldPink], [0, PAL.bldTeal], [0.42, PAL.buildingYellow]])
                rbox(g, 0.34, 0.52, 0.12, x, 1.68, 2.05, mat, 0.04, false); // book sign
            rbox(g, 2.0, 0.12, 0.5, 0, 0.06, 2.45, PAL.stoneWarm, 0.04, false); // steps
            bbox(g, 0.06, 0.5, 0.6, 2.26, 0.72, 0, PAL.win, true); // side windows
            bbox(g, 0.06, 0.5, 0.6, -2.26, 0.72, 0, PAL.win, true);
        } else if (code === "parkade") {
            for (const x of [-2.05, 0, 2.05]) for (const z of [-2.05, 2.05])
                bcyl(g, 0.13, 2.2, x, 1.1, z, PAL.bldPink, "y", false, true); // columns
            for (const y of [0.45, 1.12, 1.79]) {
                rbox(g, 4.65, 0.14, 4.65, 0, y, 0, PAL.bldCream, 0.06); // decks
                bbox(g, 4.65, 0.16, 0.09, 0, y + 0.22, 2.3, PAL.bldTeal); // railings
                bbox(g, 0.09, 0.16, 4.65, 2.3, y + 0.22, 0, PAL.bldTeal);
            }
            rbox(g, 4.8, 0.16, 4.8, 0, 2.28, 0, PAL.bldBlue, 0.07); // roof
            const ramp = bbox(g, 1.5, 0.1, 3.6, -1.2, 0.72, 0, PAL.stoneWarm);
            ramp.rotation.x = 0.32;
            for (const [x, y, z, mat] of [[-1.5, 0.66, 1.5, PAL.carBody], [0.6, 0.66, 1.5, PAL.carBlue],
                [1.6, 1.33, -1.2, PAL.carGreen], [-0.8, 1.33, 1.5, PAL.bldPink], [0.9, 2.0, 1.4, PAL.buildingYellow]]) {
                rbox(g, 0.72, 0.24, 0.4, x, y, z, mat, 0.09, false); // parked cars
                rbox(g, 0.4, 0.2, 0.36, x, y + 0.2, z, PAL.win, 0.08, false);
            }
            bcyl(g, 0.05, 0.7, 2.05, 2.68, 2.05, PAL.pole); // P sign
            rbox(g, 0.52, 0.52, 0.1, 2.05, 3.2, 2.05, PAL.bldBlue, 0.12, false);
            bbox(g, 0.2, 0.34, 0.04, 2.05, 3.2, 2.12, PAL.sockWhite);
        } else if (code === "streetlabel") {
            bcyl(g, 0.14, 0.1, 0, 0.05, 0, PAL.bldGreen, "y", false, true); // base
            bcyl(g, 0.05, 0.92, 0, 0.5, 0, PAL.bldGreen, "y", false, true); // post
            rbox(g, 0.98, 0.4, 0.1, 0, 0.94, 0, PAL.bldGreen, 0.09, false); // sign board
            bball(g, 0.07, 0.07, 0.07, 0, 1.2, 0, PAL.bldPink); // finial
            const sign = new THREE.Mesh(
                unitPlaneGeo,
                new THREE.MeshBasicMaterial({ map: streetLabelTexture(customLabel), side: THREE.DoubleSide }),
            );
            sign.scale.set(0.9, 0.24, 1);
            sign.position.set(0, 0.94, 0.085);
            sign.userData.labelMaterial = true;
            sign.userData.sharedGeometry = true;
            g.add(sign);
            const reverseSign = new THREE.Mesh(
                unitPlaneGeo,
                new THREE.MeshBasicMaterial({ map: streetLabelTexture(customLabel), side: THREE.DoubleSide }),
            );
            reverseSign.scale.set(0.9, 0.24, 1);
            reverseSign.position.set(0, 0.94, -0.085);
            reverseSign.rotation.y = Math.PI;
            reverseSign.userData.labelMaterial = true;
            reverseSign.userData.sharedGeometry = true;
            g.add(reverseSign);
        } else if (code === "castle") {
            rbox(g, 4.5, 1.45, 4.5, 0, 0.73, 0, PAL.bldCastle, 0.16); // walls
            rbox(g, 1.7, 1.1, 1.7, 0, 1.95, -0.6, PAL.bldCastle, 0.14); // keep
            bcone(g, 1.35, 1.15, 0, 3.05, -0.6, PAL.bldBlue); // keep roof
            for (const [i, [x, z]] of [[-2, -2], [2, -2], [-2, 2], [2, 2]].entries()) {
                bcyl(g, 0.62, 2.2, x, 1.1, z, PAL.bldCastle, "y", false, true); // towers
                bcone(g, 0.82, 1.15, x, 2.78, z, i % 2 ? PAL.bldBlue : PAL.bldPink); // cone roofs
                bbox(g, 0.34, 0.2, 0.04, x + 0.18, 3.5, z, i % 2 ? PAL.bldPink : PAL.bldBlue); // flags
            }
            for (const x of [-1.35, -0.68, 0, 0.68, 1.35])
                bbox(g, 0.34, 0.34, 0.3, x, 1.62, 2.12, PAL.bldCastle); // battlements
            bdoor(g, 1.15, 1.05, 0, 2.28, PAL.door); // gate
            for (const x of [-1.45, 1.45]) bbox(g, 0.3, 0.44, 0.06, x, 0.95, 2.27, PAL.win, true);
            bbox(g, 0.34, 0.44, 0.06, 0, 2.05, 0.28, PAL.win, true); // keep window
        } else if (code === "gasstation") {
            rbox(g, 1.78, 0.52, 1.08, -0.18, 0.26, -0.34, PAL.bldCream, 0.09); // shop
            rbox(g, 1.88, 0.13, 1.18, -0.18, 0.58, -0.34, PAL.bldPink, 0.05); // shop roof
            bbox(g, 0.62, 0.26, 0.05, 0.38, 0.32, 0.21, PAL.win, true); // glass
            bbox(g, 0.26, 0.42, 0.06, -0.62, 0.22, 0.21, PAL.bldTeal); // door
            rbox(g, 1.92, 0.14, 0.85, 0, 1.0, 0.62, PAL.sockWhite, 0.06); // canopy
            bbox(g, 1.92, 0.1, 0.08, 0, 0.94, 1.04, PAL.bldPink); // canopy stripe
            for (const x of [-0.8, 0.8]) bcyl(g, 0.06, 0.95, x, 0.48, 0.95, PAL.bldPink, "y", false, true);
            for (const x of [-0.52, 0.02, 0.56]) {
                rbox(g, 0.2, 0.52, 0.2, x, 0.26, 0.72, PAL.bldTerra, 0.05, false); // pumps
                bbox(g, 0.14, 0.2, 0.04, x, 0.38, 0.83, PAL.bldTeal, true); // pump screens
            }
            bcyl(g, 0.045, 1.35, 0.92, 0.68, -0.85, PAL.pole); // price sign
            rbox(g, 0.44, 0.44, 0.09, 0.92, 1.55, -0.85, PAL.bldTeal, 0.1, false);
            bball(g, 0.1, 0.13, 0.04, 0.92, 1.55, -0.79, PAL.sockWhite); // droplet
        } else if (code === "restaurant") {
            rbox(g, 2.45, 0.8, 1.65, 0, 0.4, -0.25, PAL.bldButter, 0.11); // walls
            rbox(g, 2.58, 0.14, 1.8, 0, 0.87, -0.25, PAL.bldTerra, 0.06); // roof slab
            rbox(g, 1.15, 0.34, 0.12, 0, 1.12, 0.55, PAL.sockWhite, 0.08, false); // sign
            bball(g, 0.17, 0.15, 0.08, -0.14, 1.14, 0.63, PAL.sockWhite); // chef hat
            bball(g, 0.13, 0.12, 0.08, 0.16, 1.1, 0.63, PAL.bldTerra);
            bawning(g, 2.1, 0, 0.68, 0.72, PAL.bldTerra, PAL.sockWhite);
            bbox(g, 1.15, 0.4, 0.06, 0.35, 0.42, 0.59, PAL.win, true); // glass front
            bbox(g, 0.28, 0.56, 0.07, -0.88, 0.29, 0.6, PAL.bldTerraDk); // door
            for (const x of [-0.55, 0.55]) {
                bcyl(g, 0.24, 0.05, x, 0.42, 1.15, PAL.sockWhite); // patio tables
                bcyl(g, 0.04, 0.42, x, 0.21, 1.15, PAL.pole);
                bcone(g, 0.36, 0.2, x, 0.78, 1.15, x < 0 ? PAL.bldPink : PAL.bldTeal, false, false); // umbrellas
            }
        } else if (code === "supermarket") {
            rbox(g, 4.35, 1.2, 3.55, 0, 0.6, 0, PAL.bldCream, 0.13); // walls
            rbox(g, 4.52, 0.16, 3.72, 0, 1.27, 0, PAL.bldTeal, 0.07); // roof slab
            rbox(g, 2.5, 0.42, 0.14, 0, 1.58, 1.72, PAL.bldTeal, 0.1, false); // sign
            bball(g, 0.16, 0.17, 0.07, -0.95, 1.58, 1.82, PAL.berry); // strawberry icon
            bball(g, 0.1, 0.07, 0.05, -0.95, 1.76, 1.82, PAL.leaf);
            bbox(g, 3.5, 0.52, 0.06, 0, 0.55, 1.8, PAL.win, true); // glass front
            for (const x of [-1.17, 0, 1.17]) bbox(g, 0.09, 0.56, 0.08, x, 0.55, 1.82, PAL.bldTeal); // mullions
            bbox(g, 0.5, 0.62, 0.08, -0.3, 0.33, 1.84, PAL.bldTeal); // doors
            bbox(g, 0.5, 0.62, 0.08, 0.3, 0.33, 1.84, PAL.bldTeal);
            bawning(g, 3.7, 0, 0.98, 1.95, PAL.bldPink, PAL.sockWhite);
            rbox(g, 1.1, 0.3, 0.8, -1.3, 1.5, -0.8, PAL.stone, 0.08, false); // roof unit
        } else if (code === "school") {
            rbox(g, 3.55, 1.35, 2.1, 0, 0.68, -0.85, PAL.bldCream, 0.12); // walls
            for (const sx of [-1, 1]) {
                const slab = rbox(g, 3.85, 0.14, 1.35, 0, 1.58, -0.85 + sx * 0.52, PAL.bldTerra, 0.06);
                slab.rotation.x = sx * 0.55; // gable roof (ridge along x)
            }
            rbox(g, 0.66, 1.05, 0.66, 0, 1.85, -0.85, PAL.bldCream, 0.09); // clock tower
            bcone(g, 0.58, 0.66, 0, 2.7, -0.85, PAL.bldTerra);
            bcyl(g, 0.19, 0.06, 0, 2.02, -0.5, PAL.sockWhite, "z"); // clock
            bbox(g, 0.04, 0.14, 0.03, 0, 2.06, -0.46, PAL.dark);
            bdoor(g, 0.62, 0.8, 0, 0.22, PAL.bldTeal);
            for (const x of [-1.35, -0.72, 0.72, 1.35])
                rbox(g, 0.42, 0.48, 0.07, x, 0.88, 0.22, PAL.win, 0.07, false, true); // windows
            bcyl(g, 0.035, 1.5, 1.95, 0.75, 0.6, PAL.pole); // flag pole
            bbox(g, 0.44, 0.28, 0.04, 2.18, 1.34, 0.6, PAL.bldPink); // flag
            rbox(g, 1.6, 0.14, 1.05, -0.9, 0.07, 1.45, PAL.playWood, 0.05, false); // sandbox
            bbox(g, 1.4, 0.06, 0.85, -0.9, 0.16, 1.45, PAL.playSand);
            const slide = bbox(g, 0.42, 0.07, 1.15, 0.75, 0.42, 1.5, PAL.playOrange);
            slide.rotation.x = 0.62;
            bbox(g, 0.42, 0.72, 0.08, 0.75, 0.36, 1.02, PAL.playBlue); // slide ladder
            bcyl(g, 0.04, 0.95, 1.75, 0.85, 1.45, PAL.playRed, "x"); // swing bar
            for (const x of [1.5, 2.0]) bbox(g, 0.3, 0.06, 0.24, x, 0.38, 1.45, PAL.playGreen); // swing seats
        } else if (code === "ferryterminal") {
            rbox(g, 4.4, 0.14, 3.9, 0, 0.07, -0.15, PAL.deckWood, 0.05); // dock deck
            rbox(g, 3.2, 0.66, 1.55, 0, 0.46, -1.05, PAL.bldCream, 0.11); // terminal
            const roof = bball(g, 1.75, 0.34, 0.92, 0, 0.82, -1.05, PAL.bldBlue); // curved roof
            roof.castShadow = true;
            bbox(g, 2.3, 0.3, 0.06, 0, 0.52, -0.26, PAL.win, true); // glass front
            bbox(g, 0.4, 0.52, 0.07, -0.45, 0.34, -0.25, PAL.bldTeal); // doors
            bbox(g, 0.4, 0.52, 0.07, 0.45, 0.34, -0.25, PAL.bldTeal);
            rbox(g, 0.85, 0.3, 0.1, 0, 0.98, -0.28, PAL.bldPink, 0.08, false); // sign
            bball(g, 0.09, 0.11, 0.05, 0, 0.98, -0.21, PAL.sockWhite);
            for (const x of [-1.25, 0, 1.25]) {
                rbox(g, 0.42, 0.12, 2.4, x, 0.12, 1.45, PAL.deckWood, 0.04, false); // piers
                for (const z of [0.6, 2.35]) bcyl(g, 0.075, 0.55, x, -0.15, z, PAL.dock);
                bbox(g, 0.36, 0.12, 0.2, x, 0.24, 2.5, PAL.buildingYellow); // pier ends
                bball(g, 0.09, 0.09, 0.09, x, 0.3, 0.55, PAL.bldPink); // bollards
            }
        }
        return g;
    }
    function buildPond() {
        const g = new THREE.Group();
        for (const [x, z, r] of [[0.12, -0.1, 0.17], [-0.18, 0.15, 0.14], [0.24, 0.2, 0.11]])
            bcyl(g, r, 0.03, x, 0.03, z, PAL.leaf); // lily pads
        bball(g, 0.075, 0.09, 0.075, 0.12, 0.1, -0.1, PAL.bloom); // lotus
        bball(g, 0.06, 0.07, 0.06, -0.18, 0.09, 0.15, PAL.bloomY);
        for (const [x, z] of [[0.32, 0.05], [-0.32, -0.12], [0.02, 0.34]])
            bball(g, 0.09, 0.05, 0.07, x, 0.03, z, PAL.stoneWarm); // rim stones
        for (const x of [-0.34, -0.27]) {
            bcyl(g, 0.018, 0.42, x, 0.21, -0.3, PAL.leafDk); // reeds
            bball(g, 0.035, 0.09, 0.035, x, 0.46, -0.3, PAL.trunk); // cattails
        }
        return g;
    }
    // Big roller coaster, 4x3 footprint (x -2..2, z -1.5..1.5 local).
    // Closed CatmullRom circuit: station straight (front, +z) → chain lift
    // hill (east) → crest → steep drop → valley → vertical loop (back) →
    // banked turn (west) → station. Rails are two offset TubeGeometries +
    // spine; ties/supports/lights are InstancedMeshes, so the whole ride is
    // ~55 draw calls. Train speed is energy-based in tick(): slow on the
    // lift, fast in the valley/loop, easing into the station.
    function buildRollerCoaster() {
        const g = new THREE.Group();
        const pts = [
            [-1.55, 0.38, 1.02], [-0.7, 0.38, 1.02], [0.25, 0.42, 1.0], // station + lift foot
            [0.95, 1.05, 0.82], [1.5, 1.78, 0.5], [1.72, 1.92, -0.05], // lift hill + crest
            [1.45, 1.35, -0.62], [0.95, 0.5, -0.95], [0.35, 0.36, -1.02], // drop + valley
            [-0.18, 0.42, -1.0], // loop entry (bottom)
            [-0.52, 0.62, -1.0], [-0.78, 1.02, -1.0], [-0.72, 1.42, -1.0], // loop up/west/top
            [-0.38, 1.58, -1.0], [-0.08, 1.28, -1.0], [-0.14, 0.82, -1.0], // loop over/down
            [-0.42, 0.44, -0.98], // loop exit (bottom, heading west)
            [-1.05, 0.42, -0.88], [-1.62, 0.58, -0.42], [-1.78, 0.5, 0.25], // banked west turn
            [-1.72, 0.4, 0.78],
        ].map((p) => new THREE.Vector3(...p));
        const curve = new THREE.CatmullRomCurve3(pts, true, "catmullrom", 0.08);
        const length = curve.getLength();
        // Parallel-transport frames so the train rolls correctly in the loop.
        const N = 260, frames = [];
        let normal = new THREE.Vector3(0, 1, 0);
        for (let i = 0; i < N; i++) {
            const u = i / N;
            const pos = curve.getPointAt(u);
            const tan = curve.getTangentAt(u).normalize();
            normal = normal.clone().sub(tan.clone().multiplyScalar(normal.dot(tan)));
            if (normal.lengthSq() < 1e-6) normal = new THREE.Vector3(0, 0, 1).cross(tan);
            normal.normalize();
            // Bank into horizontal turns (not in the loop, where normal is up-ish).
            const ahead = curve.getTangentAt((u + 0.012) % 1);
            const turn = tan.x * ahead.z - tan.z * ahead.x;
            const bank = THREE.MathUtils.clamp(-turn * 2.2, -0.45, 0.45) * Math.max(0, normal.y);
            const side = new THREE.Vector3().crossVectors(tan, normal).normalize();
            const up = normal.clone().multiplyScalar(Math.cos(bank)).add(side.clone().multiplyScalar(Math.sin(bank))).normalize();
            const sideB = new THREE.Vector3().crossVectors(tan, up).normalize();
            frames.push({ pos, tan, up, side: sideB });
            normal = up.clone();
        }
        const frameAt = (u) => frames[((Math.floor(u * N) % N) + N) % N];
        // Rails: two tubes offset by the frame side vector; spine below centre.
        const railCurve = (off, down) => new THREE.CatmullRomCurve3(
            frames.filter((_, i) => i % 4 === 0).map((f) =>
                f.pos.clone().add(f.side.clone().multiplyScalar(off)).add(f.up.clone().multiplyScalar(-down))),
            true, "catmullrom", 0.08);
        for (const off of [-0.11, 0.11]) {
            const rail = new THREE.Mesh(new THREE.TubeGeometry(railCurve(off, 0), 220, 0.028, 6, true), PAL.coasterRail);
            rail.castShadow = true;
            g.add(rail);
        }
        const spine = new THREE.Mesh(new THREE.TubeGeometry(railCurve(0, 0.09), 220, 0.045, 6, true), PAL.playRed);
        g.add(spine);
        // Ties + supports + chase lights, instanced.
        const dummy = new THREE.Object3D();
        const tieCount = 110;
        const ties = new THREE.InstancedMesh(unitBoxGeo, PAL.benchIron, tieCount);
        for (let i = 0; i < tieCount; i++) {
            const f = frameAt(i / tieCount);
            dummy.position.copy(f.pos).add(f.up.clone().multiplyScalar(-0.045));
            dummy.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.tan, f.up, f.side));
            dummy.scale.set(0.07, 0.035, 0.34);
            dummy.updateMatrix();
            ties.setMatrixAt(i, dummy.matrix);
        }
        ties.instanceMatrix.needsUpdate = true;
        ties.userData.sharedGeometry = true;
        g.add(ties);
        const supPts = frames.filter((f, i) => i % 9 === 0 && f.pos.y > 0.55 && f.up.y > 0.35);
        const supports = new THREE.InstancedMesh(unitCylGeo, PAL.playBlue, Math.max(1, supPts.length * 2));
        let si = 0;
        for (const f of supPts) {
            for (const s of [-0.16, 0.16]) {
                const top = f.pos.clone().add(f.side.clone().multiplyScalar(s)).add(new THREE.Vector3(0, -0.08, 0));
                dummy.position.set(top.x + s * 0.35, top.y / 2, top.z);
                dummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0),
                    top.clone().sub(dummy.position).normalize());
                dummy.scale.set(0.045, dummy.position.distanceTo(top), 0.045);
                dummy.updateMatrix();
                supports.setMatrixAt(si++, dummy.matrix);
            }
        }
        supports.count = si;
        supports.instanceMatrix.needsUpdate = true;
        supports.userData.sharedGeometry = true;
        supports.castShadow = true;
        g.add(supports);
        // Night chase lights along the track: 3 phase groups, shared mats.
        const lightMats = [PAL.coasterLightA, PAL.coasterLightB, PAL.coasterLightC];
        for (let phase = 0; phase < 3; phase++) {
            const bulbs = frames.filter((_, i) => i % 6 === phase * 2);
            const inst = new THREE.InstancedMesh(unitBallGeo, lightMats[phase], bulbs.length);
            bulbs.forEach((f, i) => {
                dummy.position.copy(f.pos).add(f.up.clone().multiplyScalar(0.07));
                dummy.quaternion.identity();
                dummy.scale.setScalar(0.045);
                dummy.updateMatrix();
                inst.setMatrixAt(i, dummy.matrix);
            });
            inst.instanceMatrix.needsUpdate = true;
            inst.userData.sharedGeometry = true;
            g.add(inst);
        }
        // Lift chain: dark strip up the hill + motor house at the foot.
        tube(g, 0.3, 0.36, 1.0, 1.52, 1.72, 0.52, 0.035, PAL.dark);
        rbox(g, 0.42, 0.34, 0.42, 0.42, 0.17, 1.28, PAL.bldTeal, 0.06);
        bcone(g, 0.34, 0.22, 0.42, 0.45, 1.28, PAL.bldPink, false, true);
        // Station platform, canopy, queue rails, sign.
        rbox(g, 2.3, 0.16, 0.62, -0.85, 0.16, 1.32, PAL.stnPlat, 0.05);
        bbox(g, 2.3, 0.03, 0.08, -0.85, 0.26, 1.08, PAL.playYellow);
        for (const x of [-1.85, -0.85, 0.15]) bcyl(g, 0.04, 0.85, x, 0.66, 1.52, PAL.sockWhite, "y", false, true);
        const canopy = rbox(g, 2.5, 0.09, 0.85, -0.85, 1.14, 1.3, PAL.playRed, 0.05);
        canopy.rotation.x = 0.1;
        for (let i = 0; i < 5; i++) bbox(g, 0.42, 0.04, 0.8, -1.85 + i * 0.5, 1.19, 1.3, i % 2 ? PAL.sockWhite : PAL.playYellow).rotation.x = 0.1;
        rbox(g, 0.9, 0.26, 0.06, -0.85, 1.42, 1.42, PAL.playPurple, 0.08, false); // sign board
        for (let i = 0; i < 5; i++)
            bball(g, 0.045, 0.045, 0.045, -1.18 + i * 0.17, 1.42, 1.47, lightMats[i % 3]);
        for (const z of [1.58]) tube(g, -1.95, 0.55, z, 0.25, 0.55, z, 0.02, PAL.benchIron);
        // Entrance arch + height sign at the west end.
        for (const z of [0.72, 1.32]) bcyl(g, 0.05, 1.05, -1.92, 0.52, z, PAL.playPurple, "y", false, true);
        rbox(g, 0.1, 0.18, 0.85, -1.92, 1.08, 1.02, PAL.playYellow, 0.05);
        // Train: 3 cars with riders, positioned by tick() along the frames.
        const carMats = [PAL.playRed, PAL.playYellow, PAL.playBlue];
        const riderMats = [PAL.playGreen, PAL.playOrange, PAL.playPurple, PAL.bldPink];
        const cars = carMats.map((mat, ci) => {
            const car = new THREE.Group();
            rbox(car, 0.52, 0.16, 0.34, 0, 0.1, 0, mat, 0.06);
            rbox(car, 0.46, 0.14, 0.3, -0.02, 0.22, 0, PAL.cream, 0.05, false);
            bbox(car, 0.1, 0.12, 0.3, 0.24, 0.2, 0, mat); // nose
            for (const [rx, rz] of [[0.1, -0.08], [0.1, 0.08], [-0.14, -0.08], [-0.14, 0.08]]) {
                bball(car, 0.055, 0.06, 0.055, rx, 0.36, rz, PAL.gFace);
                bball(car, 0.06, 0.035, 0.06, rx, 0.42, rz, riderMats[(ci + (rz > 0 ? 1 : 0)) % 4]);
                tube(car, rx, 0.3, rz, rx + 0.12, 0.46, rz * 1.6, 0.016, PAL.gFace); // hands up!
            }
            for (const wx of [-0.18, 0.18]) for (const wz of [-0.11, 0.11])
                bcyl(car, 0.045, 0.04, wx, -0.01, wz, PAL.dark, "z");
            g.add(car);
            return car;
        });
        g.userData.coaster = { frames, length, cars, s: 0.02, speed: 0.6 };
        return g;
    }

    function buildAttraction(code) {
        const g = new THREE.Group();
        const post = (x, z, h = 0.58, mat = PAL.playBlue) => bcyl(g, 0.04, h, x, h / 2, z, mat, "y", false, true);
        if (code === "slide") {
            rbox(g, 0.34, 0.07, 0.4, -0.26, 0.62, 0, PAL.playYellow, 0.03); // platform
            for (const [x, z] of [[-0.4, -0.16], [-0.4, 0.16], [-0.12, -0.16], [-0.12, 0.16]]) post(x, z, 0.62, PAL.playBlue);
            for (let i = 0; i < 2; i++) bbox(g, 0.2, 0.04, 0.3, -0.46, 0.2 + i * 0.2, 0, PAL.playGreen); // ladder steps
            const chute = rbox(g, 0.78, 0.06, 0.3, 0.14, 0.34, 0, PAL.playOrange, 0.03);
            chute.rotation.z = -0.62;
            for (const sz of [0.16, -0.16]) tube(g, -0.18, 0.72, sz, 0.48, 0.16, sz, 0.025, PAL.playRed); // rails
            bball(g, 0.07, 0.07, 0.07, -0.26, 0.76, 0, PAL.playRed); // topper ball
        } else if (code === "swings") {
            for (const sx of [-0.38, 0.38]) for (const sz of [0.18, -0.18])
                tube(g, sx, 0, sz, sx * 0.82, 0.74, 0, 0.032, PAL.playRed); // A-frame legs
            bcyl(g, 0.035, 0.86, 0, 0.74, 0, PAL.playYellow, "x", false, true); // top bar
            for (const x of [-0.19, 0.19]) {
                const pivot = new THREE.Group();
                pivot.position.set(x, 0.74, 0);
                pivot.userData.swingChain = x; // tick() swings the whole seat
                tube(pivot, 0, 0, 0, 0, -0.42, 0, 0.016, PAL.bikeMetal);
                rbox(pivot, 0.2, 0.05, 0.24, 0, -0.45, 0, x < 0 ? PAL.playGreen : PAL.playPurple, 0.02, false);
                g.add(pivot);
            }
        } else if (code === "seesaw") {
            bcone(g, 0.2, 0.34, 0, 0.17, 0, PAL.playBlue, false, true); // fulcrum
            bball(g, 0.07, 0.07, 0.07, 0, 0.36, 0, PAL.playYellow);
            const beam = new THREE.Group();
            beam.position.set(0, 0.42, 0);
            beam.userData.seesawBeam = true; // tick() rocks beam + seats together
            rbox(beam, 0.88, 0.07, 0.14, 0, 0, 0, PAL.playRed, 0.03);
            for (const x of [-0.36, 0.36]) {
                rbox(beam, 0.16, 0.06, 0.22, x, 0.06, 0, PAL.playYellow, 0.025, false);
                tube(beam, x * 0.82, 0.03, 0, x * 0.82, 0.2, 0, 0.018, PAL.playBlue); // handle
            }
            g.add(beam);
        } else if (code === "sandbox") {
            rbox(g, 0.88, 0.14, 0.72, 0, 0.07, 0, PAL.playWood, 0.05); // wooden frame
            rbox(g, 0.72, 0.08, 0.56, 0, 0.13, 0, PAL.playSand, 0.04, false);
            for (const [x, z] of [[-0.38, -0.3], [0.38, -0.3], [-0.38, 0.3], [0.38, 0.3]])
                bball(g, 0.075, 0.075, 0.075, x, 0.16, z, PAL.playRed);
            bball(g, 0.14, 0.07, 0.14, -0.12, 0.18, 0.05, PAL.playSand); // sand mound
            bcone(g, 0.09, 0.14, 0.18, 0.22, -0.08, PAL.playBlue, false, false); // bucket
            tube(g, 0.05, 0.18, 0.16, 0.22, 0.24, 0.22, 0.016, PAL.playGreen); // spade
        } else if (code === "climbingframe") {
            for (const [x, z] of [[-0.34, -0.26], [0.34, -0.26], [-0.34, 0.26], [0.34, 0.26]])
                tube(g, x, 0, z, x * 0.35, 0.66, z * 0.35, 0.032, PAL.playGreen); // dome legs
            const ring = btorus(g, 0.3, 0.05, 0, 0.34, 0, PAL.playYellow); ring.scale.z = 0.85;
            tube(g, -0.3, 0.34, 0, 0, 0.68, 0, 0.026, PAL.playRed);
            tube(g, 0.3, 0.34, 0, 0, 0.68, 0, 0.026, PAL.playBlue);
            bball(g, 0.07, 0.07, 0.07, 0, 0.7, 0, PAL.playOrange);
        } else if (code === "merrygoRound") {
            bcyl(g, 0.42, 0.09, 0, 0.05, 0, PAL.playBlue, "y", false, true); // round base
            bcyl(g, 0.05, 0.66, 0, 0.4, 0, PAL.playRed, "y", false, true);
            bcone(g, 0.52, 0.24, 0, 0.84, 0, PAL.ferryTrim, false, true); // pink canopy
            bball(g, 0.07, 0.07, 0.07, 0, 1.0, 0, PAL.playYellow);
            const horseMats = [PAL.cream, PAL.playPurple, PAL.playOrange, PAL.playGreen];
            [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]].forEach(([x, z], i) => {
                bcyl(g, 0.016, 0.5, x, 0.42, z, PAL.playYellow);
                const horse = bball(g, 0.13, 0.09, 0.07, x, 0.36, z, horseMats[i]); // chubby horse
                horse.rotation.y = Math.atan2(x, z);
            });
            g.userData.carousel = true;
        } else if (code === "pendulumride") {
            g.scale.setScalar(0.72);
            for (const sx of [-0.4, 0.4]) for (const sz of [0.16, -0.16])
                tube(g, sx, 0, sz, sx * 0.8, 1.08, 0, 0.04, PAL.playBlue);
            bcyl(g, 0.045, 0.8, 0, 1.08, 0, PAL.playYellow, "x", false, true);
            const arm = new THREE.Group();
            arm.position.set(0, 1.05, 0);
            arm.userData.pendulumArm = true;
            tube(arm, 0, 0, 0, 0, -0.68, 0, 0.04, PAL.playRed);
            rbox(arm, 0.44, 0.16, 0.3, 0, -0.78, 0, PAL.playGreen, 0.06); // gondola
            bball(arm, 0.09, 0.09, 0.09, 0, 0.08, 0, PAL.playPurple); // counterweight
            g.add(arm);
        } else if (code === "rollercoaster") {
            return buildRollerCoaster(); // 4x3, animated in tick()
        }
        return g;
    }
    const isAttraction = (code) => ATTRACTION_CODES.has(code);
    // ── Decor extras: soft rounded placeable props (concept-image style) ──────
    // Base sits on y = 0 (caller puts the group on the block top, TOP), front
    // faces +z, rotation comes from the item. Shared unit geometries only.
    function buildDecor(code) {
        const g = new THREE.Group();
        if (code === "pinkdino") {
            // BIG cute dinosaur filling its 1×1 tile (concept art).
            tball(g, 0.37, 0.43, 0.32, 0, 0.45, -0.03, PAL.dinoPink); // round body
            tball(g, 0.25, 0.33, 0.13, 0, 0.4, 0.21, PAL.dinoBelly); // belly
            tball(g, 0.27, 0.25, 0.25, 0, 0.99, 0.07, PAL.dinoPink); // head
            tball(g, 0.17, 0.12, 0.13, 0, 0.9, 0.28, PAL.dinoBelly); // snout
            for (const sx of [-1, 1]) {
                tball(g, 0.04, 0.055, 0.03, sx * 0.12, 1.06, 0.28, PAL.dark); // eyes
                tball(g, 0.015, 0.02, 0.012, sx * 0.12 + 0.015, 1.085, 0.305, PAL.sockWhite); // sparkle
                tball(g, 0.06, 0.04, 0.025, sx * 0.21, 0.94, 0.24, PAL.dinoSpike); // cheeks
                tball(g, 0.02, 0.015, 0.015, sx * 0.06, 0.95, 0.4, PAL.dinoSpike); // nostrils
                const arm = tball(g, 0.09, 0.2, 0.09, sx * 0.38, 0.56, 0.12, PAL.dinoPink);
                arm.rotation.z = sx * 0.35;
                tball(g, 0.14, 0.11, 0.2, sx * 0.21, 0.08, 0.15, PAL.dinoPink); // feet
                for (const tx of [-0.06, 0, 0.06])
                    tball(g, 0.04, 0.035, 0.045, sx * 0.21 + tx, 0.05, 0.34, PAL.dinoBelly); // toes
            }
            const tail = tball(g, 0.16, 0.16, 0.38, 0, 0.26, -0.42, PAL.dinoPink);
            tail.rotation.x = 0.5;
            for (const [y, z, r] of [[1.22, -0.03, 0.075], [1.0, -0.2, 0.09], [0.74, -0.33, 0.085], [0.48, -0.48, 0.07]]) {
                const spike = new THREE.Mesh(new THREE.ConeGeometry(r, r * 2.6, 10), PAL.dinoSpike);
                spike.position.set(0, y, z);
                spike.rotation.x = -0.35;
                spike.castShadow = true;
                g.add(spike);
            }
        } else if (code === "duck") {
            tball(g, 0.31, 0.23, 0.38, 0, 0.21, -0.03, PAL.duckWhite); // body
            const tail = tball(g, 0.15, 0.11, 0.2, 0, 0.34, -0.38, PAL.duckWhite);
            tail.rotation.x = -0.6;
            for (const sx of [-1, 1]) {
                const wing = tball(g, 0.07, 0.15, 0.26, sx * 0.29, 0.26, -0.06, PAL.stoneWarm);
                wing.rotation.z = sx * 0.25;
                tball(g, 0.035, 0.05, 0.028, sx * 0.13, 0.62, 0.31, PAL.dark); // eyes
                tball(g, 0.055, 0.04, 0.025, sx * 0.19, 0.53, 0.29, PAL.pink); // cheeks
            }
            tball(g, 0.21, 0.2, 0.21, 0, 0.58, 0.2, PAL.duckWhite); // head
            tball(g, 0.12, 0.06, 0.14, 0, 0.51, 0.42, PAL.duckBill); // bill
            tball(g, 0.07, 0.1, 0.07, 0, 0.8, 0.15, PAL.duckWhite); // crest tuft
        } else if (code === "lamppost") {
            tcyl(g, 0.15, 0.1, 0, 0.05, 0, PAL.lampPost); // base
            tcyl(g, 0.05, 1.05, 0, 0.6, 0, PAL.lampPost); // tall pink post
            tcyl(g, 0.085, 0.07, 0, 1.12, 0, PAL.lampPost); // collar
            const globe = tball(g, 0.16, 0.18, 0.16, 0, 1.34, 0, PAL.sockWhite, true); // white globe, glows at night
            globe.userData.glowDay = PAL.sockWhite;
            const cap = new THREE.Mesh(new THREE.ConeGeometry(0.21, 0.15, 14), PAL.lampPost);
            cap.position.set(0, 1.55, 0);
            cap.castShadow = true;
            g.add(cap);
            tball(g, 0.05, 0.05, 0.05, 0, 1.66, 0, PAL.lampPost); // finial
        } else if (code === "bench") {
            for (const sx of [-0.4, 0.4]) {
                tbox(g, 0.1, 0.36, 0.1, sx, 0.18, 0.2, PAL.benchIron); // front legs
                tbox(g, 0.1, 0.78, 0.1, sx, 0.39, -0.22, PAL.benchIron); // back posts
                tbox(g, 0.1, 0.08, 0.56, sx, 0.56, -0.01, PAL.benchWood); // armrests
            }
            for (const oz of [-0.15, 0.02, 0.19]) tbox(g, 0.98, 0.07, 0.14, 0, 0.39, oz, PAL.benchWood); // seat slats
            for (const oy of [0.64, 0.82]) {
                const slat = tbox(g, 0.98, 0.14, 0.06, 0, oy, -0.25, PAL.benchWood); // back slats
                slat.rotation.x = -0.12;
            }
        } else if (code === "roundtree") {
            // Big lollipop canopy on a visible trunk.
            tcyl(g, 0.13, 0.58, 0, 0.29, 0, PAL.trunk);
            tcyl(g, 0.19, 0.1, 0, 0.05, 0, PAL.trunk); // root flare
            tball(g, 0.47, 0.44, 0.47, 0, 1.0, 0, PAL.treeLeaf);
            tball(g, 0.32, 0.29, 0.32, -0.28, 0.76, 0.13, PAL.treeLeafLt);
            tball(g, 0.3, 0.27, 0.3, 0.29, 0.8, -0.1, PAL.treeLeafLt);
            tball(g, 0.27, 0.24, 0.27, 0.06, 1.3, 0.1, PAL.treeLeafLt);
            for (const [x, y, z] of [[-0.33, 1.0, 0.32], [0.36, 1.1, 0.24], [0.02, 0.76, 0.42], [-0.42, 0.7, -0.06], [0.2, 1.34, 0.3], [-0.14, 1.28, -0.3]])
                tball(g, 0.055, 0.055, 0.055, x, y, z, PAL.bloom); // blossom dots
        } else if (code === "palmtree") {
            for (let i = 0; i < 5; i++)
                tcyl(g, 0.1 - i * 0.01, 0.28, i * i * 0.016, 0.14 + i * 0.25, 0, PAL.palmTrunk); // leaning trunk
            const topX = 0.26, topY = 1.32;
            for (let i = 0; i < 8; i++) {
                const a = (i / 8) * Math.PI * 2;
                const frond = tball(g, 0.62, 0.05, 0.13, topX + Math.cos(a) * 0.44, topY + 0.06, Math.sin(a) * 0.44, PAL.palmLeaf);
                frond.rotation.y = -a;
                frond.rotation.z = Math.cos(a) * -0.45;
                frond.rotation.x = Math.sin(a) * 0.45;
            }
            for (const [ox, oz] of [[-0.09, 0.07], [0.1, -0.05], [0, 0.13]])
                tball(g, 0.08, 0.08, 0.08, topX + ox, topY - 0.12, oz, PAL.trunk); // coconuts
        } else if (code === "footbridge") {
            // 2×1 arched stone bridge, deck raised BRIDGE_DECK_LIFT so boats
            // sail underneath; deck spans x, walkers cross along x, and the
            // trail/sidewalk banks ramp up to it (bridgeElevation "walk").
            for (let i = 0; i < 7; i++) {
                const t = i / 6, x = -0.84 + t * 1.68;
                const y = 0.12 + BRIDGE_DECK_LIFT + Math.sin(t * Math.PI) * 0.2;
                const seg = tbox(g, 0.32, 0.13, 0.86, x, y, 0, i % 2 ? PAL.stoneWarm : PAL.stoneWarmDk);
                seg.castShadow = true;
                seg.rotation.z = Math.cos(t * Math.PI) * 0.3;
                for (const sz of [-0.4, 0.4]) {
                    const skirt = tbox(g, 0.32, 0.22, 0.08, x, y - 0.14, sz, PAL.stoneWarmDk); // arch side
                    skirt.rotation.z = seg.rotation.z;
                    const rail = tbox(g, 0.32, 0.1, 0.1, x, y + 0.34, sz, PAL.stoneWarm);
                    rail.rotation.z = seg.rotation.z;
                    tcyl(g, 0.055, 0.34, x, y + 0.17, sz, PAL.stoneWarmDk); // balusters
                }
            }
            for (const sx of [-0.92, 0.92]) {
                // Tall abutment piers at the banks — the channel between
                // them stays clear for boats.
                const pierH = BRIDGE_DECK_LIFT + 0.3;
                const pier = tbox(g, 0.3, pierH, 0.95, sx, pierH / 2 - 0.12, 0, PAL.stoneWarmDk);
                pier.castShadow = true;
                tbox(g, 0.4, 0.14, 1.02, sx, 0.02, 0, PAL.stoneWarm); // pier foot
                tball(g, 0.09, 0.09, 0.09, sx, BRIDGE_DECK_LIFT + 0.52, -0.4, PAL.stoneWarm); // finial balls
                tball(g, 0.09, 0.09, 0.09, sx, BRIDGE_DECK_LIFT + 0.52, 0.4, PAL.stoneWarm);
            }
        } else if (code === "windsock") {
            tcyl(g, 0.14, 0.09, 0, 0.045, 0, PAL.pole);
            tcyl(g, 0.04, 1.25, 0, 0.66, 0, PAL.signWhite);
            tball(g, 0.065, 0.065, 0.065, 0, 1.32, 0, PAL.sockOrange);
            const sock = new THREE.Group();
            sock.name = "windsockSock";
            sock.position.set(0, 1.24, 0);
            // Support arm from pole to the mouth ring.
            tube(sock, 0, 0.02, 0, 0.14, 0.02, 0, 0.022, PAL.pole);
            const ring = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.028, 10, 22), PAL.pole);
            ring.rotation.y = Math.PI / 2;
            ring.position.x = 0.16;
            ring.castShadow = true;
            ring.userData.sharedGeometry = true;
            sock.add(ring);
            // Continuous tapered cone: each segment starts where the last
            // ended, radii matching at the joins (no gaps / reversed taper).
            // CylinderGeometry(rTop, rBottom) rotated z=+90° puts rTop at -x,
            // so rTop is the mouth-side (larger) radius.
            let x = 0.16;
            let r = 0.15;
            const sockMats = [PAL.sockOrange, PAL.sockWhite, PAL.sockOrange, PAL.sockWhite, PAL.sockOrange];
            for (let i = 0; i < 5; i++) {
                const len = 0.19;
                const rNext = r * 0.86;
                const seg = new THREE.Mesh(new THREE.CylinderGeometry(r, rNext, len + 0.012, 16), sockMats[i]);
                seg.rotation.z = Math.PI / 2;
                seg.position.x = x + len / 2;
                seg.castShadow = true;
                sock.add(seg);
                x += len;
                r = rNext;
            }
            const tip = tball(sock, 0.05, r, r, x + 0.01, 0, 0, PAL.sockOrange);
            tip.castShadow = true;
            g.add(sock);
            g.userData.sock = sock;
        } else if (code === "lifering") {
            tcyl(g, 0.13, 0.09, 0, 0.045, 0, PAL.deckWood);
            tcyl(g, 0.05, 0.82, 0, 0.45, 0, PAL.deckWood);
            const ring = new THREE.Group();
            ring.position.set(0, 0.68, 0.09);
            const torus = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.09, 12, 24), PAL.sockWhite);
            torus.castShadow = true;
            ring.add(torus);
            for (let i = 0; i < 4; i++) {
                const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
                const patch = tball(ring, 0.1, 0.1, 0.095, Math.cos(a) * 0.26, Math.sin(a) * 0.26, 0, PAL.ringRed);
                patch.rotation.z = a;
            }
            g.add(ring);
        } else if (code === "seagull") {
            // Perched gull facing +z (like buildings), folded grey wings.
            tcyl(g, 0.13, 0.44, 0, 0.22, 0, PAL.deckWood); // perch post
            tcyl(g, 0.19, 0.07, 0, 0.47, 0, PAL.deckWood); // perch cap
            const body = tball(g, 0.21, 0.19, 0.3, 0, 0.68, -0.02, PAL.duckWhite);
            body.castShadow = true;
            tball(g, 0.16, 0.13, 0.2, 0, 0.6, 0.08, PAL.duckWhite); // chest
            for (const sx of [-1, 1]) {
                const wing = tball(g, 0.07, 0.14, 0.26, sx * 0.2, 0.72, -0.08, PAL.gullGrey);
                wing.rotation.z = sx * 0.18;
                wing.rotation.x = 0.12;
                tball(g, 0.05, 0.07, 0.12, sx * 0.22, 0.66, -0.28, PAL.birdTail); // dark wingtips
                tball(g, 0.032, 0.04, 0.028, sx * 0.095, 0.98, 0.27, PAL.dark); // eyes
                tball(g, 0.012, 0.014, 0.01, sx * 0.105, 0.998, 0.292, PAL.cream); // highlights
                tball(g, 0.02, 0.024, 0.04, sx * 0.14, 0.89, 0.22, PAL.cheek);
                tcyl(g, 0.022, 0.13, sx * 0.08, 0.52, 0.05, PAL.duckBill); // legs
                tball(g, 0.07, 0.022, 0.1, sx * 0.08, 0.5, 0.1, PAL.duckBill); // webbed feet
            }
            const tail = tball(g, 0.14, 0.05, 0.2, 0, 0.74, -0.36, PAL.gullGrey);
            tail.rotation.x = -0.3;
            const head = new THREE.Group();
            head.name = "gullHead";
            head.position.set(0, 0.94, 0.15);
            tball(head, 0.155, 0.15, 0.155, 0, 0, 0, PAL.duckWhite);
            const beak = new THREE.Mesh(new THREE.ConeGeometry(0.052, 0.22, 12), PAL.duckBill);
            beak.rotation.x = Math.PI / 2;
            beak.position.set(0, -0.03, 0.22);
            beak.castShadow = true;
            head.add(beak);
            tball(head, 0.03, 0.035, 0.03, 0, -0.075, 0.3, PAL.ringRed); // red beak spot
            g.add(head);
            g.userData.head = head;
        }
        g.traverse((o) => {
            if (o.isMesh) {
                o.castShadow = true;
                o.receiveShadow = true;
            }
        });
        return g;
    }

    function buildStructure(code) {
        if (code === "cottage") return buildHouse();
        if (code === "pond") return buildPond();
        if (code === "controltower") return buildControlTower();
        if (code === "airportterminal") return buildAirportTerminal();
        return buildFountain();
    }

    // Plants — 6 growth stages mapped to mastery (review_level 0–5), 6 species
    // chosen deterministically per word so the garden is a varied flower field.
    // All meshes use shared unit geometries/materials (iPad Safari safety):
    // a plant is <=13 meshes and allocates no unique geometry.
    const unitTorusGeo = new THREE.TorusGeometry(1, 0.07, 6, 20);
    const leafGeo = (() => {
        const sh = new THREE.Shape();
        sh.moveTo(0, 0.5); sh.quadraticCurveTo(0.42, 0.1, 0, -0.5); sh.quadraticCurveTo(-0.42, 0.1, 0, 0.5);
        return new THREE.ShapeGeometry(sh);
    })();
    const SPECIES = [
        { name: "tulip", main: PAL.tulip, dark: PAL.tulipDk, leaf: PAL.leaf },
        { name: "sunflower", main: PAL.bloomY, dark: PAL.bloomO, leaf: PAL.leaf },
        { name: "rose", main: PAL.rose, dark: PAL.roseDk, leaf: PAL.leafDk },
        { name: "cherry", main: PAL.sakura, dark: PAL.sakuraDk, leaf: PAL.leaf },
        { name: "pine", main: PAL.pine, dark: PAL.pineDk, leaf: PAL.pine },
        { name: "mushroom", main: PAL.mushCap, dark: PAL.roseDk, leaf: PAL.clover },
    ];
    const plantSpecies = (seed) => {
        const str = String(seed ?? "");
        let h = 2166136261;
        for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
        return SPECIES[(h >>> 0) % SPECIES.length];
    };
    function pcone(g, r, h, x, y, z, mat) {
        const m = new THREE.Mesh(unitConeGeo, mat);
        m.scale.set(r, h, r); m.position.set(x, y, z);
        m.userData.sharedGeometry = true; g.add(m); return m;
    }
    function pleaf(g, w, d, x, y, z, mat, rotY = 0, rotZ = 0) {
        const m = new THREE.Mesh(leafGeo, mat);
        m.scale.set(w, d, 1); m.position.set(x, y, z);
        m.rotation.set(-Math.PI / 2 + rotZ, rotY, 0);
        m.userData.sharedGeometry = true; g.add(m); return m;
    }
    function buildPlant(level, seed) {
        const g = new THREE.Group();
        const lv = Math.max(0, Math.min(5, level | 0));
        const sp = plantSpecies(seed);
        const gold = lv === 5;
        const main = gold ? PAL.gold : sp.main, dark = gold ? PAL.bloomO : sp.dark;
        const leaf = gold ? PAL.gold : sp.leaf;
        const bud = (x, y, z, s, mat = main) => tball(g, s, s * 1.15, s, x, y, z, mat);
        const flower = (x, y, z, s, petalMat = main, centerMat = PAL.bloomY) => {
            tball(g, s * 0.42, s * 0.3, s * 0.42, x, y, z, centerMat);
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * Math.PI * 2;
                const p = tball(g, s * 0.42, s * 0.16, s * 0.3, x + Math.cos(a) * s * 0.62, y - s * 0.05, z + Math.sin(a) * s * 0.62, petalMat);
                p.rotation.y = -a;
            }
        };
        if (lv === 0) {
            tball(g, 0.27, 0.08, 0.25, 0, 0.06, 0, PAL.soil);
            tcyl(g, 0.035, 0.22, 0, 0.2, 0, PAL.sprout);
            pleaf(g, 0.2, 0.26, 0.1, 0.3, 0, leaf, 0, 0.5);
            pleaf(g, 0.17, 0.22, -0.09, 0.27, 0.02, sp.leaf, 2.6, 0.5);
            bud(0, 0.38, 0, 0.075);
        } else if (lv === 1) {
            tcyl(g, 0.04, 0.36, 0, 0.18, 0, PAL.sprout);
            pleaf(g, 0.26, 0.34, 0.13, 0.26, 0, leaf, 0, 0.55);
            pleaf(g, 0.23, 0.3, -0.12, 0.22, 0.03, sp.leaf, 2.8, 0.55);
            pleaf(g, 0.19, 0.26, 0.02, 0.34, -0.1, leaf, 1.4, 0.4);
            bud(0, 0.46, 0, 0.11);
            bud(0.15, 0.34, 0.08, 0.07, dark);
        } else if (sp.name === "pine" && lv >= 2) {
            tcyl(g, 0.07, 0.3 + lv * 0.06, 0, 0.18, 0, PAL.trunk);
            const tiers = lv === 2 ? 2 : 3, base = 0.34 + lv * 0.05;
            for (let k = 0; k < tiers; k++)
                pcone(g, 0.34 - k * 0.08, 0.42, 0, base + k * 0.24, 0, k % 2 ? dark : main);
            bud(0, base + tiers * 0.24 + 0.08, 0, 0.07, gold ? PAL.bloomR : PAL.bloomY);
            if (lv >= 4) { bud(0.2, base + 0.05, 0.12, 0.055, PAL.berry); bud(-0.19, base + 0.22, -0.1, 0.055, PAL.berry); }
        } else if (sp.name === "mushroom" && lv >= 2) {
            const s = 0.75 + lv * 0.14;
            tcyl(g, 0.11 * s, 0.34 * s, 0, 0.17 * s, 0, PAL.mushStem);
            tball(g, 0.3 * s, 0.19 * s, 0.3 * s, 0, 0.4 * s, 0, main);
            tball(g, 0.07, 0.035, 0.07, 0.13 * s, 0.53 * s, 0.08, PAL.bloomW);
            tball(g, 0.055, 0.03, 0.055, -0.15 * s, 0.5 * s, -0.06, PAL.bloomW);
            tball(g, 0.05, 0.028, 0.05, 0.02, 0.58 * s, -0.14 * s, PAL.bloomW);
            for (const [dx, dz] of [[0.3, 0.18], [-0.3, 0.14], [0.05, -0.32]])
                tball(g, 0.09, 0.045, 0.09, dx, 0.07, dz, gold ? PAL.gold : PAL.clover);
            if (lv >= 4) { tcyl(g, 0.06, 0.2, 0.34, 0.1, -0.2, PAL.mushStem); tball(g, 0.16, 0.1, 0.16, 0.34, 0.24, -0.2, dark); }
        } else if ((sp.name === "cherry" || sp.name === "rose") && lv >= 3) {
            tcyl(g, 0.075, 0.52, 0, 0.26, 0, PAL.trunk);
            const cy = 0.66 + (lv - 3) * 0.1, cr = 0.34 + (lv - 3) * 0.045;
            tball(g, cr, cr * 0.72, cr, 0, cy, 0, sp.name === "cherry" ? main : leaf);
            tball(g, cr * 0.72, cr * 0.52, cr * 0.72, 0.16, cy + 0.18, 0.05, sp.name === "cherry" ? dark : sp.leaf);
            tball(g, cr * 0.6, cr * 0.45, cr * 0.6, -0.2, cy + 0.1, -0.08, sp.name === "cherry" ? main : leaf);
            const spots = [[0.24, cy + 0.08, 0.16], [-0.22, cy + 0.16, 0.12], [0.05, cy + 0.3, -0.1], [-0.08, cy - 0.02, 0.26]];
            spots.slice(0, lv === 3 ? 3 : 4).forEach((p) => bud(p[0], p[1], p[2], 0.085, sp.name === "cherry" ? PAL.bloomW : main));
        } else if (lv === 2) {
            tcyl(g, 0.045, 0.3, 0, 0.15, 0, PAL.trunk);
            tball(g, 0.27, 0.2, 0.26, 0, 0.4, 0, leaf);
            tball(g, 0.19, 0.13, 0.18, 0.1, 0.56, 0.04, sp.leaf);
            bud(0.18, 0.5, 0.14, 0.09); bud(-0.17, 0.46, -0.1, 0.085, dark); bud(0.02, 0.66, 0.08, 0.095);
        } else {
            // Tulip / sunflower signature bloom, taller + more blooms as it grows.
            const tall = sp.name === "sunflower" ? 0.72 : 0.58, h = tall + (lv - 3) * 0.12;
            tcyl(g, 0.04, h, 0, h / 2, 0, PAL.sprout);
            pleaf(g, 0.3, 0.4, 0.16, 0.3, 0, leaf, 0, 0.6);
            pleaf(g, 0.26, 0.34, -0.14, 0.24, 0.04, sp.leaf, 2.9, 0.6);
            if (sp.name === "sunflower") flower(0, h + 0.08, 0, 0.3 + (lv - 3) * 0.04, main, gold ? PAL.bloomO : PAL.sunCenter);
            else { bud(0, h + 0.1, 0, 0.17 + (lv - 3) * 0.025); pcone(g, 0.13, 0.18, 0, h + 0.24, 0, dark).rotation.x = Math.PI; }
            if (lv >= 4) {
                tcyl(g, 0.03, 0.34, 0.24, 0.3, 0.1, PAL.sprout).rotation.z = -0.5;
                bud(0.38, 0.52, 0.12, sp.name === "sunflower" ? 0.14 : 0.12, dark);
            }
        }
        if (gold) {
            const ring = new THREE.Mesh(unitTorusGeo, PAL.goldRing);
            ring.scale.set(0.42, 0.42, 0.42); ring.rotation.x = Math.PI / 2; ring.position.y = 0.05;
            ring.userData.sharedGeometry = true; g.add(ring);
        }
        // Plants receive but never cast: thousands of tiny casters doubled
        // the shadow pass for shadows nobody can see at garden zoom.
        g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
        const wrap = new THREE.Group();
        g.scale.setScalar(1.32);
        wrap.add(g);
        return wrap;
    }

    // Ground animals — smooth low-poly bodies, all facing +x (like vehicles).
    function buildAnimal(kind, id) {
        if (kind === "pedestrian") return buildPedestrian(id);
        const g = new THREE.Group();
        const C = { cat: PAL.cat, dog: PAL.dog, rabbit: PAL.rabbit, chicken: PAL.chicken,
            pig: PAL.pig, cow: PAL.cow, deer: PAL.deer, bear: PAL.bear }[kind] || PAL.cat;
        const legs = [];
        const leg = (x, z, h = 0.16, mat = C) => {
            const l = bcyl(g, 0.042, h, x, h * 0.5, z, mat);
            l.userData.walkLeg = z > 0 ? 1 : -1;
            legs.push(l);
            bball(g, 0.055, 0.028, 0.045, x + 0.02, 0.02, z, kind === "cow" || kind === "deer" ? PAL.hoof : PAL.dark);
            return l;
        };
        const eye = (x, y, z) => bball(g, 0.022, 0.026, 0.022, x, y, z, PAL.eyeDark);
        const cheeks = (x, y, spread) => { for (const sz of [spread, -spread]) bball(g, 0.018, 0.026, 0.04, x, y, sz, PAL.cheek); };
        if (kind === "chicken") {
            bball(g, 0.19, 0.17, 0.15, -0.02, 0.26, 0, C); // round body
            bball(g, 0.105, 0.11, 0.095, 0.14, 0.44, 0, C); // big head
            const beak = bcone(g, 0.05, 0.11, 0.26, 0.43, 0, PAL.beak, false, false); beak.rotation.z = -Math.PI / 2;
            eye(0.2, 0.49, 0.055); eye(0.2, 0.49, -0.055); cheeks(0.19, 0.41, 0.085);
            for (const dx of [-0.04, 0.02]) bball(g, 0.035, 0.05, 0.03, 0.12 + dx, 0.56, 0, PAL.comb);
            bball(g, 0.035, 0.045, 0.035, 0.2, 0.35, 0, PAL.comb); // wattle
            for (const sz of [0.14, -0.14]) {
                const wing = bball(g, 0.11, 0.09, 0.035, -0.04, 0.3, sz, PAL.cream);
                wing.userData.walkLeg = sz > 0 ? 1 : -1;
                legs.push(wing);
            }
            const tail = bcone(g, 0.09, 0.2, -0.2, 0.38, 0, PAL.cream, false, false); tail.rotation.z = 0.7;
            for (const sz of [0.06, -0.06]) {
                const l = bcyl(g, 0.016, 0.12, 0.02, 0.06, sz, PAL.beak);
                l.userData.walkLeg = sz > 0 ? 1 : -1;
                legs.push(l);
                bball(g, 0.05, 0.014, 0.02, 0.06, 0.01, sz, PAL.beak);
            }
            g.userData.walkLegs = legs;
            return g;
        }
        const bw = kind === "bear" ? 0.62 : kind === "deer" ? 0.54 : kind === "cow" ? 0.5 : kind === "pig" ? 0.46 : 0.42;
        const bh = kind === "bear" ? 0.3 : 0.24;
        const bodyY = kind === "bear" ? 0.27 : 0.25;
        const body = bball(g, bw * 0.52, bh * 0.68, 0.17, -0.02, bodyY, 0, C); body.castShadow = true;
        const headX = bw / 2 - 0.01, headY = 0.38 + (bh - 0.24);
        const head = bball(g, kind === "bear" ? 0.16 : 0.14, kind === "bear" ? 0.14 : 0.125, 0.13, headX, headY, 0, C);
        head.castShadow = true;
        if (kind === "rabbit") {
            for (const sz of [0.065, -0.065]) {
                const e = bball(g, 0.035, 0.15, 0.025, headX - 0.03, headY + 0.22, sz, C); e.rotation.z = -0.12;
                bball(g, 0.016, 0.1, 0.012, headX - 0.015, headY + 0.22, sz, PAL.pink);
            }
            bball(g, 0.045, 0.035, 0.045, headX + 0.12, headY - 0.05, 0, PAL.pink); // nose
        } else if (kind === "cat") {
            for (const sz of [0.08, -0.08]) {
                bcone(g, 0.055, 0.11, headX - 0.02, headY + 0.14, sz, C, false, false);
                bball(g, 0.016, 0.032, 0.014, headX, headY + 0.13, sz, PAL.pink);
            }
            bball(g, 0.04, 0.03, 0.04, headX + 0.13, headY - 0.05, 0, PAL.pink);
            bcyl(g, 0.016, 0.24, headX - 0.08, headY - 0.1, 0, PAL.playRed, "z"); // collar
            bball(g, 0.03, 0.03, 0.03, headX + 0.03, headY - 0.14, 0, PAL.gold); // bell
        } else if (kind === "dog") {
            for (const sz of [0.12, -0.12]) { const e = bball(g, 0.045, 0.1, 0.035, headX - 0.04, headY + 0.02, sz, PAL.dark); e.rotation.x = sz > 0 ? 0.3 : -0.3; }
            bball(g, 0.07, 0.05, 0.06, headX + 0.12, headY - 0.06, 0, PAL.cream); // muzzle
            bball(g, 0.035, 0.03, 0.035, headX + 0.18, headY - 0.03, 0, PAL.dark); // nose
            bcyl(g, 0.016, 0.24, headX - 0.08, headY - 0.1, 0, PAL.playRed, "z");
        } else if (kind === "cow") {
            for (const sz of [0.1, -0.1]) bball(g, 0.04, 0.07, 0.03, headX, headY + 0.1, sz, PAL.cowSpot);
            for (const sz of [0.09, -0.09]) { const horn = bcone(g, 0.028, 0.11, headX + 0.05, headY + 0.13, sz, PAL.antler, false, false); horn.rotation.z = -0.6; }
            bball(g, 0.075, 0.065, 0.1, headX + 0.11, headY - 0.07, 0, PAL.pink); // muzzle
            bball(g, 0.09, 0.06, 0.09, -0.05, 0.13, 0, PAL.pink); // udder
            bball(g, 0.09, 0.03, 0.07, -0.08, bodyY + 0.12, 0.08, PAL.cowSpot);
            bball(g, 0.07, 0.03, 0.06, 0.1, bodyY + 0.1, -0.09, PAL.cowSpot);
        } else if (kind === "pig") {
            bball(g, 0.055, 0.055, 0.08, headX + 0.13, headY - 0.05, 0, PAL.snout); // snout
            for (const sz of [0.08, -0.08]) bcone(g, 0.045, 0.08, headX - 0.04, headY + 0.13, sz, C, false, false);
        } else if (kind === "deer") {
            for (const sz of [0.09, -0.09]) {
                bball(g, 0.04, 0.08, 0.03, headX - 0.03, headY + 0.1, sz, C);
                tube(g, headX + 0.01, headY + 0.12, sz, headX + 0.05, headY + 0.34, sz, 0.016, PAL.antler);
                tube(g, headX + 0.03, headY + 0.24, sz, headX + 0.13, headY + 0.3, sz, 0.013, PAL.antler);
            }
            bball(g, 0.06, 0.05, 0.07, headX + 0.12, headY - 0.06, 0, PAL.deerChest);
            bball(g, 0.035, 0.03, 0.035, headX + 0.17, headY - 0.03, 0, PAL.dark);
            for (const sx of [-0.14, 0.04]) bball(g, 0.04, 0.025, 0.03, sx, bodyY + 0.13, 0.1, PAL.deerChest);
        } else if (kind === "bear") {
            for (const sz of [0.09, -0.09]) {
                bball(g, 0.06, 0.06, 0.04, headX - 0.03, headY + 0.13, sz, C);
                bball(g, 0.03, 0.03, 0.02, headX - 0.01, headY + 0.13, sz, PAL.pink);
            }
            bball(g, 0.085, 0.065, 0.085, headX + 0.13, headY - 0.06, 0, PAL.deerChest); // muzzle
            bball(g, 0.04, 0.035, 0.04, headX + 0.2, headY - 0.02, 0, PAL.dark);
            bball(g, 0.18, 0.1, 0.12, 0.03, bodyY - 0.03, 0, PAL.deerChest); // belly
        }
        eye(headX + 0.11, headY + 0.04, 0.075);
        eye(headX + 0.11, headY + 0.04, -0.075);
        cheeks(headX + 0.09, headY - 0.06, 0.11);
        for (const sx of [bw / 2 - 0.07, -(bw / 2 - 0.07)])
            for (const sz of [0.09, -0.09]) leg(sx, sz, kind === "bear" ? 0.18 : 0.155, kind === "cow" ? PAL.hoof : C);
        if (kind === "pig") { const t = btorus(g, 0.045, 0.04, -bw / 2 - 0.05, 0.36, 0, PAL.pink); t.rotation.y = Math.PI / 2; }
        else if (kind === "rabbit") bball(g, 0.07, 0.07, 0.07, -bw / 2 - 0.04, 0.32, 0, PAL.cream);
        else if (kind === "deer") bball(g, 0.04, 0.05, 0.09, -bw / 2 - 0.04, 0.38, 0, PAL.deerChest);
        else if (kind === "bear") bball(g, 0.06, 0.05, 0.07, -bw / 2 - 0.03, 0.34, 0, C);
        else {
            const tail = tube(g, -bw / 2, 0.32, 0, -bw / 2 - 0.14, kind === "cat" ? 0.52 : 0.42, 0, 0.028, kind === "cow" ? PAL.cowSpot : C);
            if (kind === "cow") bball(g, 0.04, 0.06, 0.04, -bw / 2 - 0.15, 0.38, 0, PAL.cowSpot);
        }
        g.userData.walkLegs = legs;
        return g;
    }
    // Sky critters — cute chunky bodies facing +x (travel direction), thick
    // rounded wings on flap pivots (userData.wing ±1, tick() flaps them).
    function buildCritter(kind) {
        const g = new THREE.Group();
        if (kind === "bee") {
            // Round yellow abdomen with two black bands, smaller dark head.
            const body = bball(g, 0.17, 0.13, 0.125, -0.04, 0, 0, PAL.bee); body.castShadow = true;
            for (const dx of [-0.13, -0.03]) bball(g, 0.045, 0.132, 0.127, dx, 0, 0, PAL.beeDk); // bands
            bball(g, 0.09, 0.085, 0.085, 0.13, 0.01, 0, PAL.beeDk); // head
            const sting = bcone(g, 0.035, 0.09, -0.23, 0, 0, PAL.beeDk, false, false);
            sting.rotation.z = Math.PI / 2;
            for (const sz of [0.04, -0.04]) {
                bball(g, 0.026, 0.032, 0.026, 0.2, 0.035, sz, PAL.cream); // eye whites
                bball(g, 0.014, 0.018, 0.014, 0.222, 0.035, sz, PAL.eyeDark); // pupils
                tube(g, 0.17, 0.08, sz * 0.6, 0.25, 0.17, sz * 1.7, 0.011, PAL.beeDk); // antennae
                bball(g, 0.022, 0.022, 0.022, 0.25, 0.17, sz * 1.7, PAL.bee);
                bball(g, 0.016, 0.02, 0.032, 0.18, -0.03, sz * 1.9, PAL.cheek);
            }
            bbox(g, 0.02, 0.016, 0.05, 0.215, -0.035, 0, PAL.cream); // smile
            for (const side of [1, -1]) {
                const front = wingPivot(side, 0.03, 0.1, side * 0.05, -side * 0.4, 0.85);
                thickWing(front, side, { chord: 0.11, span: 0.17, thick: 0.014, sweep: 0.35, mat: PAL.wing });
                g.add(front);
                const hind = wingPivot(side, -0.06, 0.09, side * 0.045, -side * 0.3, 0.7);
                thickWing(hind, side, { chord: 0.085, span: 0.13, thick: 0.012, x: -0.02, sweep: 0.5, mat: PAL.wing });
                g.add(hind);
            }
            g.scale.setScalar(1.15);
            return g;
        }
        if (kind === "bird") {
            const body = bball(g, 0.19, 0.125, 0.115, -0.03, 0, 0, PAL.birdBody); body.castShadow = true;
            bball(g, 0.13, 0.07, 0.09, 0.02, -0.055, 0, PAL.birdChest); // cream belly
            bball(g, 0.1, 0.095, 0.09, 0.15, 0.06, 0, PAL.birdBody); // head
            const beak = bcone(g, 0.042, 0.11, 0.27, 0.045, 0, PAL.beak, false, false);
            beak.rotation.z = -Math.PI / 2;
            for (const sz of [0.052, -0.052]) {
                bball(g, 0.022, 0.027, 0.022, 0.21, 0.09, sz, PAL.eyeDark);
                bball(g, 0.008, 0.01, 0.008, 0.228, 0.102, sz * 1.08, PAL.cream);
                bball(g, 0.016, 0.02, 0.032, 0.19, 0.025, sz * 1.55, PAL.cheek);
            }
            const crest = bball(g, 0.035, 0.07, 0.028, 0.11, 0.17, 0, PAL.birdWing);
            crest.rotation.z = -0.35;
            for (const side of [1, -1]) {
                const wing = wingPivot(side, -0.02, 0.045, side * 0.08, -side * 0.22, 0.95);
                thickWing(wing, side, { chord: 0.13, span: 0.21, thick: 0.026, sweep: 0.38, mat: PAL.birdWing });
                // Feather stripes near the tip.
                wingSpot(wing, side, -0.07, 0.3, 0.045, PAL.birdTail);
                wingSpot(wing, side, -0.11, 0.38, 0.035, PAL.birdChest);
                g.add(wing);
            }
            // Fanned tail: three flattened feathers.
            for (const sz of [-0.07, 0, 0.07]) {
                const tail = bball(g, 0.11, 0.018, 0.045, -0.24, 0.035, sz, PAL.birdTail);
                tail.rotation.y = -sz * 2.2;
                tail.rotation.z = 0.18;
            }
            g.scale.setScalar(1.2);
            return g;
        }
        // Butterfly: horizontal body along +x, same colours both sides
        // (pink forewings, blue hindwings), thick patterned wings.
        const body = bball(g, 0.16, 0.055, 0.05, -0.03, 0, 0, PAL.beeDk); body.castShadow = true;
        bball(g, 0.06, 0.058, 0.055, 0.13, 0.015, 0, PAL.beeDk); // head
        for (const sz of [0.032, -0.032]) {
            bball(g, 0.018, 0.022, 0.018, 0.18, 0.035, sz, PAL.cream);
            tube(g, 0.16, 0.06, sz * 0.6, 0.26, 0.17, sz * 2.1, 0.01, PAL.beeDk); // antennae
            bball(g, 0.024, 0.024, 0.024, 0.26, 0.17, sz * 2.1, PAL.bfA);
            bball(g, 0.014, 0.017, 0.028, 0.16, -0.015, sz * 1.8, PAL.cheek);
        }
        for (const side of [1, -1]) {
            const wing = wingPivot(side, 0.02, 0.035, side * 0.035, -side * 0.5, 1.1);
            thickWing(wing, side, { chord: 0.15, span: 0.2, thick: 0.02, x: 0.05, sweep: -0.18, mat: PAL.bfA });
            thickWing(wing, side, { chord: 0.13, span: 0.17, thick: 0.02, x: -0.13, sweep: 0.3, mat: PAL.bfB });
            wingSpot(wing, side, 0.09, 0.3, 0.04, PAL.bfSpot);
            wingSpot(wing, side, -0.02, 0.38, 0.028, PAL.bfEdge);
            wingSpot(wing, side, -0.17, 0.27, 0.034, PAL.bfSpot);
            g.add(wing);
        }
        g.scale.setScalar(1.25);
        return g;
    }
    function buildGnome() {
        const g = new THREE.Group();
        const robe = bcone(g, 0.2, 0.42, 0, 0.21, 0, PAL.gBody, false, true); // round robe
        const belt = btorus(g, 0.145, 0.045, 0, 0.24, 0, PAL.dark);
        for (const sz of [0.09, -0.09]) bball(g, 0.07, 0.035, 0.055, 0.1, 0.03, sz, PAL.dark); // boots
        for (const sz of [0.17, -0.17]) bball(g, 0.05, 0.09, 0.05, 0.02, 0.3, sz, PAL.gBody); // arms
        bball(g, 0.15, 0.12, 0.13, 0.03, 0.36, 0, PAL.gBeard); // big beard
        bball(g, 0.12, 0.1, 0.105, 0.02, 0.46, 0, PAL.gFace); // face
        bball(g, 0.045, 0.04, 0.04, 0.13, 0.44, 0, PAL.snout); // nose
        for (const sz of [0.055, -0.055]) {
            bball(g, 0.017, 0.021, 0.017, 0.105, 0.49, sz, PAL.eyeDark);
            bball(g, 0.015, 0.02, 0.032, 0.1, 0.42, sz * 1.6, PAL.cheek);
        }
        bcyl(g, 0.16, 0.05, 0, 0.55, 0, PAL.gHat); // hat brim
        const hat = bcone(g, 0.14, 0.42, -0.02, 0.76, 0, PAL.gHat, false, true);
        hat.rotation.z = 0.12;
        bball(g, 0.045, 0.045, 0.045, -0.08, 0.96, 0, PAL.cream); // hat tip pom
        return g;
    }
    // ── Seasonal holiday decor (free overlay, auto by date — see sky.js) ─────
    // Deterministic placement on empty grass + building fronts; no layout/DB
    // change, shared geometry/materials, mesh-capped for iPad.
    const HOL_LIGHTS = [PAL.holLightWarm, PAL.holLightRed, PAL.holLightBlue, PAL.holLightPink, PAL.holLightGreen];
    const HOL_LIGHTS_HALLOWEEN = [PAL.holLightOrange, PAL.holLightPurple, PAL.holLightWarm, PAL.holLightOrange];
    // Blink style per holiday (see tick): christmas chase, halloween
    // candle flicker, lunar warm pulse, valentine heartbeat, canada
    // red/white sparkle, spring shimmer.
    const holBlinkKind = () =>
        holidayName === "christmas" ? "chase"
        : holidayName === "halloween" ? "flicker"
        : holidayName === "lunar" ? "lantern"
        : holidayName === "valentine" ? "heartbeat"
        : holidayName === "canada" ? "sparkle"
        : "shimmer";
    const holAnim = (obj, kind, phase = 0, extra = {}) =>
        holidayAnim.push({ obj, kind, phase, baseY: obj.position?.y ?? 0, ...extra });
    function holLightString(g, x0, y0, z0, x1, y1, z1, n = 7, sag = 0.16) {
        let prev = null;
        for (let i = 0; i < n; i++) {
            const t = n === 1 ? 0.5 : i / (n - 1);
            const x = x0 + (x1 - x0) * t;
            const y = y0 + (y1 - y0) * t - Math.sin(t * Math.PI) * sag;
            const z = z0 + (z1 - z0) * t;
            // wire tube omitted: invisible at garden zoom, saves a mesh per segment
            const palette = holidayName === "halloween" ? HOL_LIGHTS_HALLOWEEN : HOL_LIGHTS;
            const bulb = bball(g, 0.045, 0.055, 0.045, x, y - 0.05, z, palette[i % palette.length]);
            holAnim(bulb, holBlinkKind(), i * 0.9 + x);
            prev = [x, y, z];
        }
    }
    function holGift(g, x, z, mat, s = 1) {
        rbox(g, 0.3 * s, 0.24 * s, 0.3 * s, x, 0.12 * s, z, mat, 0.04);
        bbox(g, 0.32 * s, 0.05 * s, 0.08 * s, x, 0.26 * s, z, PAL.holGold);
        bbox(g, 0.08 * s, 0.05 * s, 0.32 * s, x, 0.26 * s, z, PAL.holGold);
        bball(g, 0.06 * s, 0.04 * s, 0.06 * s, x, 0.31 * s, z, PAL.holGold);
    }
    function holChristmasTree(g, big = true, detail = 1) {
        const s = big ? 1 : 0.55;
        bcyl(g, 0.09 * s, 0.3 * s, 0, 0.15 * s, 0, PAL.trunk);
        const tiers = detail > 1
            ? [[0.62, 0.62, 0.45], [0.55, 0.58, 0.78], [0.46, 0.52, 1.08], [0.36, 0.46, 1.34], [0.25, 0.42, 1.56]]
            : [[0.52, 0.75, 0.62], [0.42, 0.65, 1.05], [0.3, 0.55, 1.45]];
        for (const [r, h, y] of tiers) {
            const cone = bcone(g, r * s, h * s, 0, y * s, 0, PAL.holGreen, false, big);
            cone.castShadow = big;
            // Snow dusting on each tier rim.
            bball(g, r * 0.72 * s, 0.05 * s, r * 0.72 * s, 0, (y - h / 2 + 0.1) * s, 0, PAL.holWhite);
        }
        // Spiral string lights + baubles.
        const lightCount = big ? Math.min(30, 14 * detail) : 8;
        for (let i = 0; i < lightCount; i++) {
            const t = i / lightCount;
            const a = t * Math.PI * 5;
            const r = (0.5 - t * 0.26) * s;
            const bulb = bball(g, 0.045 * s, 0.055 * s, 0.045 * s, Math.cos(a) * r, (0.35 + t * 1.45) * s, Math.sin(a) * r, HOL_LIGHTS[i % HOL_LIGHTS.length]);
            holAnim(bulb, "chase", i * 0.55); // spiral chase up the tree
        }
        for (let i = 0; i < (big ? Math.min(12, 5 * detail) : 3); i++) {
            const a = i * 2.4;
            const r = (0.44 - (i % 3) * 0.09) * s;
            bball(g, 0.055 * s, 0.055 * s, 0.055 * s, Math.cos(a) * r, (0.55 + (i % 4) * 0.32) * s, Math.sin(a) * r,
                [PAL.holRed, PAL.holGold, PAL.bldPink, PAL.bldBlue][i % 4]);
        }
        const star = bball(g, 0.14 * s, 0.17 * s, 0.06 * s, 0, 1.9 * s, 0, PAL.holLightWarm);
        holAnim(star, "star", 0);
        if (big && detail > 1) {
            const snow = new THREE.Group();
            snow.position.set(-0.78, 0, 0.42);
            snow.scale.setScalar(0.85);
            holSnowman(snow);
            g.add(snow);
        }
        if (big) {
            holGift(g, 0.42, 0.3, PAL.holRed);
            holGift(g, -0.4, 0.34, PAL.bldTeal, 0.85);
            holGift(g, 0.1, 0.52, PAL.bldPink, 0.75);
        }
    }
    function holSnowman(g) {
        bball(g, 0.3, 0.26, 0.3, 0, 0.24, 0, PAL.holWhite).castShadow = true;
        bball(g, 0.21, 0.2, 0.21, 0, 0.62, 0, PAL.holWhite);
        bball(g, 0.15, 0.15, 0.15, 0, 0.94, 0, PAL.holWhite);
        const nose = bcone(g, 0.035, 0.18, 0, 0.93, 0.2, PAL.holOrange, false, false);
        nose.rotation.x = Math.PI / 2;
        for (const sx of [-1, 1]) {
            bball(g, 0.025, 0.03, 0.025, sx * 0.06, 1.0, 0.13, PAL.eyeDark);
            tube(g, sx * 0.18, 0.68, 0, sx * 0.42, 0.88, 0, 0.022, PAL.trunk); // stick arms
            bball(g, 0.03, 0.03, 0.03, sx * 0.05, 0.66, 0.19, PAL.eyeDark); // buttons
        }
        bcyl(g, 0.17, 0.05, 0, 1.08, 0, PAL.eyeDark); // hat brim
        bcyl(g, 0.12, 0.18, 0, 1.19, 0, PAL.eyeDark);
        const scarf = btorus(g, 0.16, 0.055, 0, 0.8, 0, PAL.holRed);
        scarf.rotation.x = Math.PI / 2;
        bbox(g, 0.1, 0.26, 0.04, 0.14, 0.62, 0.16, PAL.holRed);
    }
    function holWreath(g, x, y, z, mat = PAL.holGreen) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.065, 10, 22), mat);
        ring.position.set(x, y, z);
        ring.userData.sharedGeometry = true;
        g.add(ring);
        for (let i = 0; i < 4; i++) {
            const a = (i / 4) * Math.PI * 2;
            const bulb = bball(g, 0.035, 0.035, 0.035, x + Math.cos(a) * 0.16, y + Math.sin(a) * 0.16, z + 0.05, HOL_LIGHTS[i % HOL_LIGHTS.length]);
            holAnim(bulb, "chase", i * 1.05);
        }
        bball(g, 0.07, 0.05, 0.04, x, y - 0.19, z + 0.04, PAL.holRed); // bow
    }
    function holPumpkin(g, s = 1) {
        const body = bball(g, 0.3 * s, 0.24 * s, 0.28 * s, 0, 0.23 * s, 0, PAL.holOrange);
        body.castShadow = true;
        for (const a of [-0.7, 0, 0.7]) {
            const ridge = bball(g, 0.29 * s, 0.23 * s, 0.1 * s, Math.sin(a) * 0.16 * s, 0.23 * s, Math.cos(a) * 0.1 * s, PAL.holOrange);
            ridge.rotation.y = a;
        }
        const stem = bcyl(g, 0.045 * s, 0.16 * s, 0, 0.5 * s, 0, PAL.holGreenDk);
        stem.rotation.z = 0.25;
        // Cute carved face (dark triangles + grin), front +z.
        for (const sx of [-1, 1]) {
            const eye = bcone(g, 0.055 * s, 0.09 * s, sx * 0.11 * s, 0.3 * s, 0.26 * s, PAL.eyeDark, false, false);
            eye.rotation.x = Math.PI / 2;
        }
        bbox(g, 0.22 * s, 0.045 * s, 0.03 * s, 0, 0.16 * s, 0.27 * s, PAL.eyeDark);
        bbox(g, 0.05 * s, 0.07 * s, 0.03 * s, -0.07 * s, 0.13 * s, 0.27 * s, PAL.eyeDark);
        bbox(g, 0.05 * s, 0.07 * s, 0.03 * s, 0.07 * s, 0.13 * s, 0.27 * s, PAL.eyeDark);
        const glow = bball(g, 0.05 * s, 0.04 * s, 0.02 * s, 0, 0.22 * s, 0.28 * s, PAL.holLightWarm);
        holAnim(glow, "flicker", s * 3); // candle inside the pumpkin
    }
    function holGhost(g) {
        const body = bcone(g, 0.24, 0.62, 0, 0.55, 0, PAL.holWhite, false, false);
        body.castShadow = true;
        bball(g, 0.22, 0.2, 0.2, 0, 0.86, 0, PAL.holWhite);
        for (let i = 0; i < 5; i++) {
            const a = (i / 5) * Math.PI * 2;
            bball(g, 0.09, 0.08, 0.09, Math.cos(a) * 0.17, 0.26, Math.sin(a) * 0.17, PAL.holWhite); // wavy hem
        }
        for (const sx of [-1, 1]) {
            bball(g, 0.035, 0.05, 0.03, sx * 0.08, 0.9, 0.18, PAL.eyeDark);
            bball(g, 0.03, 0.035, 0.05, sx * 0.15, 0.82, 0.15, PAL.cheek);
            const arm = bball(g, 0.16, 0.06, 0.07, sx * 0.28, 0.72, 0.02, PAL.holWhite);
            arm.rotation.z = sx * -0.5;
        }
        bball(g, 0.045, 0.06, 0.03, 0, 0.79, 0.19, PAL.eyeDark); // ooh mouth
        // Per-ghost translucent material so it can fade in/out (few ghosts,
        // disposed with the holiday layer via userData.holMaterial).
        const ghostMat = PAL.holWhite.clone();
        ghostMat.transparent = true;
        ghostMat.opacity = 0.88;
        g.traverse((o) => {
            if (o.isMesh && o.material === PAL.holWhite) {
                o.material = ghostMat;
                o.userData.holMaterial = true;
            }
        });
        holAnim(g, "ghost", Math.random() * 6, { mat: ghostMat });
    }
    function holBat(g) {
        bball(g, 0.11, 0.1, 0.09, 0, 0, 0, PAL.holPurple);
        for (const sx of [-1, 1]) {
            const ear = bcone(g, 0.04, 0.12, sx * 0.07, 0.13, 0, PAL.holPurple, false, false);
            ear.rotation.z = sx * -0.3;
            holAnim(bball(g, 0.025, 0.03, 0.025, sx * 0.05, 0.03, 0.085, PAL.holLightOrange), "flicker", sx);
            const wing = bball(g, 0.2, 0.03, 0.13, sx * 0.26, 0.04, -0.02, PAL.holPurple);
            wing.rotation.z = sx * 0.35;
            const tip = bball(g, 0.13, 0.025, 0.09, sx * 0.44, 0.12, -0.05, PAL.holPurple);
            tip.rotation.z = sx * 0.6;
        }
        holAnim(g, "bob", Math.random() * 6);
    }
    function holLantern(g, x, y, z, s = 1) {
        const body = bball(g, 0.17 * s, 0.15 * s, 0.17 * s, x, y, z, PAL.holRed);
        body.castShadow = true;
        for (const dy of [-0.08, 0, 0.08]) {
            const rib = btorus(g, 0.165 * s, 0.016 * s, x, y + dy * s, z, PAL.holRedDk);
            rib.rotation.x = Math.PI / 2;
        }
        bcyl(g, 0.08 * s, 0.05 * s, x, y + 0.16 * s, z, PAL.holGold);
        bcyl(g, 0.08 * s, 0.05 * s, x, y - 0.16 * s, z, PAL.holGold);
        tube(g, x, y - 0.18 * s, z, x, y - 0.34 * s, z, 0.014 * s, PAL.holGold); // tassel
        bball(g, 0.045 * s, 0.07 * s, 0.045 * s, x, y - 0.4 * s, z, PAL.holGold);
        const glow = bball(g, 0.07 * s, 0.06 * s, 0.07 * s, x, y, z, PAL.holLightWarm);
        holAnim(glow, "lantern", x * 2 + z);
    }
    function holLanternString(g, x0, y0, z0, x1, y1, z1, n = 3) {
        let prev = [x0, y0, z0];
        for (let i = 0; i < n; i++) {
            const t = (i + 0.5) / n;
            const x = x0 + (x1 - x0) * t;
            const y = y0 + (y1 - y0) * t - Math.sin(t * Math.PI) * 0.18;
            const z = z0 + (z1 - z0) * t;
            tube(g, prev[0], prev[1], prev[2], x, y + 0.2, z, 0.012, PAL.holRedDk);
            holLantern(g, x, y, z, 0.9);
            prev = [x, y + 0.2, z];
        }
        tube(g, prev[0], prev[1], prev[2], x1, y1, z1, 0.012, PAL.holRedDk);
    }
    function holHeart(g, x, y, z, s = 1, mat = PAL.holPink) {
        const heart = new THREE.Group();
        heart.position.set(x, y, z);
        for (const sx of [-1, 1]) bball(heart, 0.11 * s, 0.11 * s, 0.07 * s, sx * 0.09 * s, 0.08 * s, 0, mat);
        const tip = bcone(heart, 0.16 * s, 0.26 * s, 0, -0.08 * s, 0, mat, false, false);
        tip.rotation.x = Math.PI;
        tip.scale.z = 0.45;
        g.add(heart);
        if (holidayName === "valentine") holAnim(heart, "heartbeat", x * 1.7 + z);
        return heart;
    }
    function holBunting(g, x0, y0, z0, x1, y1, z1, mats, n = 7) {
        let prev = [x0, y0, z0];
        for (let i = 0; i < n; i++) {
            const t = (i + 0.5) / n;
            const x = x0 + (x1 - x0) * t;
            const y = y0 + (y1 - y0) * t - Math.sin(t * Math.PI) * 0.16;
            const z = z0 + (z1 - z0) * t;
            tube(g, prev[0], prev[1], prev[2], x, y, z, 0.01, PAL.cream);
            const flag = bcone(g, 0.09, 0.18, x, y - 0.1, z, mats[i % mats.length], false, false);
            flag.rotation.x = Math.PI;
            flag.scale.z = 0.25;
            holAnim(flag, holBlinkKind(), i * 0.8);
            prev = [x, y, z];
        }
        tube(g, prev[0], prev[1], prev[2], x1, y1, z1, 0.01, PAL.cream);
    }
    function holMapleLeaf(g, x, y, z, s = 1) {
        // Stylized maple leaf: star-ish flat shape, red.
        const pts = [[0, 0.22], [0.05, 0.1], [0.16, 0.16], [0.12, 0.04], [0.22, 0.02], [0.12, -0.04],
            [0.16, -0.14], [0.05, -0.08], [0.03, -0.2], [-0.03, -0.2], [-0.05, -0.08], [-0.16, -0.14],
            [-0.12, -0.04], [-0.22, 0.02], [-0.12, 0.04], [-0.16, 0.16], [-0.05, 0.1]];
        const leaf = vshape(g, pts, x, y, z, PAL.holRed, { scale: s, rotX: 0 });
        leaf.material = PAL.holRed;
        if (holidayName === "canada") holAnim(leaf, "sparkle", x + z);
        return leaf;
    }
    function holCanadaFlag(g) {
        bcyl(g, 0.035, 1.7, 0, 0.85, 0, PAL.signWhite);
        bball(g, 0.06, 0.06, 0.06, 0, 1.74, 0, PAL.holGold);
        const flag = new THREE.Group();
        flag.position.set(0, 1.45, 0);
        bbox(flag, 0.72, 0.42, 0.02, 0.38, 0, 0, PAL.holWhite);
        bbox(flag, 0.16, 0.42, 0.025, 0.1, 0, 0, PAL.holRed);
        bbox(flag, 0.16, 0.42, 0.025, 0.66, 0, 0, PAL.holRed);
        holMapleLeaf(flag, 0.38, 0, 0.03, 0.85);
        g.add(flag);
        holAnim(flag, "spin", 0);
    }
    function holEgg(g, x, z, mat, s = 1) {
        const egg = bball(g, 0.16 * s, 0.21 * s, 0.16 * s, x, 0.19 * s, z, mat);
        egg.castShadow = true;
        const band = btorus(g, 0.155 * s, 0.03 * s, x, 0.2 * s, z, PAL.holWhite);
        band.rotation.x = Math.PI / 2;
        bball(g, 0.04 * s, 0.04 * s, 0.04 * s, x + 0.08 * s, 0.3 * s, z + 0.12 * s, PAL.holWhite);
        bball(g, 0.035 * s, 0.035 * s, 0.035 * s, x - 0.09 * s, 0.12 * s, z + 0.11 * s, PAL.holWhite);
        if (holidayName === "spring")
            holAnim(bball(g, 0.045 * s, 0.045 * s, 0.03 * s, x, 0.34 * s, z + 0.1 * s, PAL.holLightPink), "shimmer", x * 2 + z);
    }
    function holBlossomTree(g) {
        bcyl(g, 0.07, 0.7, 0, 0.35, 0, PAL.trunk);
        tube(g, 0, 0.65, 0, 0.3, 1.0, 0.1, 0.04, PAL.trunk);
        tube(g, 0, 0.65, 0, -0.28, 0.95, -0.08, 0.04, PAL.trunk);
        for (const [x, y, z, r] of [[0, 1.15, 0, 0.42], [0.34, 1.02, 0.12, 0.3], [-0.32, 1.0, -0.1, 0.3], [0.05, 1.38, -0.05, 0.32]])
            bball(g, r, r * 0.82, r, x, y, z, PAL.sakura).castShadow = true;
        for (let i = 0; i < 10; i++) {
            const a = i * 2.3;
            const dot = bball(g, 0.07, 0.06, 0.07, Math.cos(a) * 0.38, 1.05 + (i % 3) * 0.16, Math.sin(a) * 0.38,
                i % 3 === 0 ? PAL.holLightPink : PAL.sakuraDk);
            if (i % 3 === 0) holAnim(dot, "shimmer", i * 1.1); // petal shimmer
        }
    }
    // One ground decor piece for the active holiday.
    function holGroundDecor(name, variant) {
        const g = new THREE.Group();
        if (name === "christmas") {
            if (variant === 0) holSnowman(g);
            else if (variant === 1) holChristmasTree(g, false);
            else { holGift(g, -0.14, 0, PAL.holRed, 1.15); holGift(g, 0.2, 0.12, PAL.bldTeal, 0.85); }
        } else if (name === "halloween") {
            if (variant === 0) holGhost(g);
            else if (variant === 1) { holPumpkin(g, 1); const p2 = new THREE.Group(); p2.position.set(0.42, 0, 0.18); holPumpkin(p2, 0.62); g.add(p2); }
            else holPumpkin(g, 0.85);
            if (variant === 2) { const bat = new THREE.Group(); bat.position.set(0, 1.15, 0); holBat(bat); g.add(bat); }
        } else if (name === "lunar") {
            if (variant === 0) {
                bcyl(g, 0.035, 1.5, 0, 0.75, 0, PAL.holRedDk);
                holLantern(g, 0, 1.35, 0, 1.25);
            } else if (variant === 1) {
                // Gold ingots.
                for (const [x, z, s] of [[0, 0, 1], [0.28, 0.12, 0.8], [-0.26, 0.14, 0.7]]) {
                    bball(g, 0.2 * s, 0.11 * s, 0.15 * s, x, 0.1 * s, z, PAL.holGold);
                    bball(g, 0.1 * s, 0.08 * s, 0.09 * s, x, 0.2 * s, z, PAL.holGold);
                    holAnim(bball(g, 0.035, 0.035, 0.035, x + 0.08, 0.3 * s, z + 0.06, PAL.holLightWarm), "sparkle", x * 3 + z);
                }
            } else {
                // Firecracker string on a pole.
                bcyl(g, 0.03, 1.3, 0, 0.65, 0, PAL.trunk);
                for (let i = 0; i < 6; i++)
                    bcyl(g, 0.055, 0.13, (i % 2 ? 0.07 : -0.07), 1.18 - i * 0.15, 0, i % 2 ? PAL.holRed : PAL.holGold);
                holAnim(bball(g, 0.05, 0.05, 0.05, 0, 1.32, 0, PAL.holLightOrange), "sparkle", 1.7);
            }
        } else if (name === "canada") {
            if (variant === 0) holCanadaFlag(g);
            else if (variant === 1) {
                for (const [x, z, mat] of [[-0.16, 0, PAL.holRed], [0.16, 0.05, PAL.holWhite], [0, -0.14, PAL.holRed]]) {
                    tube(g, 0, 0.35, 0, x, 0.85, z, 0.008, PAL.cream);
                    holAnim(bball(g, 0.15, 0.18, 0.15, x, 1.02, z, mat), "sparkle", x * 4 + z);
                }
                bcyl(g, 0.09, 0.3, 0, 0.15, 0, PAL.holRed);
            } else {
                holMapleLeaf(g, 0, 0.55, 0, 1.6);
                bcyl(g, 0.03, 0.5, 0, 0.25, 0, PAL.trunk);
            }
        } else if (name === "valentine") {
            if (variant === 0) {
                holHeart(g, 0, 0.62, 0, 1.7, PAL.holRed);
                bcyl(g, 0.03, 0.45, 0, 0.22, 0, PAL.holGreenDk);
            } else if (variant === 1) {
                bball(g, 0.34, 0.26, 0.34, 0, 0.3, 0, PAL.holGreen);
                for (let i = 0; i < 8; i++) {
                    const a = i * 2.2;
                    const rose = bball(g, 0.075, 0.075, 0.075, Math.cos(a) * 0.3, 0.38 + (i % 3) * 0.12, Math.sin(a) * 0.3,
                        i % 2 ? PAL.holRed : PAL.holLightPink);
                    if (i % 2 === 0) holAnim(rose, "heartbeat", i * 0.7);
                }
            } else {
                holHeart(g, -0.18, 0.42, 0, 1.0, PAL.holPink);
                holHeart(g, 0.2, 0.55, 0.05, 1.25, PAL.holRed);
            }
        } else if (name === "spring") {
            if (variant === 0) holBlossomTree(g);
            else if (variant === 1) {
                holEgg(g, -0.18, 0, PAL.bldPink, 1);
                holEgg(g, 0.2, 0.1, PAL.bldBlue, 0.85);
                holEgg(g, 0.02, -0.22, PAL.holGold, 0.75);
            } else {
                // Bunny.
                bball(g, 0.2, 0.18, 0.24, 0, 0.2, -0.02, PAL.holWhite);
                bball(g, 0.15, 0.15, 0.15, 0, 0.46, 0.12, PAL.holWhite);
                for (const sx of [-1, 1]) {
                    const ear = bball(g, 0.055, 0.2, 0.04, sx * 0.08, 0.78, 0.1, PAL.holWhite);
                    ear.rotation.z = sx * -0.15;
                    bball(g, 0.03, 0.13, 0.02, sx * 0.08, 0.78, 0.14, PAL.holPink);
                    bball(g, 0.028, 0.034, 0.028, sx * 0.07, 0.5, 0.25, PAL.eyeDark);
                    bball(g, 0.03, 0.035, 0.05, sx * 0.12, 0.42, 0.22, PAL.cheek);
                }
                bball(g, 0.035, 0.03, 0.03, 0, 0.44, 0.27, PAL.holPink);
                bball(g, 0.09, 0.09, 0.09, 0, 0.28, -0.28, PAL.holWhite); // tail
            }
        }
        return g;
    }
    // Front-of-building attachment for the active holiday.
    function holBuildingDecor(name, g, x, z, rot, front = fz, scale = 1, lift = 0) {
        const holder = new THREE.Group();
        holder.position.set(x, TOP + lift, z);
        holder.rotation.y = rot;
        holder.scale.setScalar(scale);
        const fz = front / scale; // facade offset in holder-local units
        if (name === "christmas") {
            holWreath(holder, 0, 0.78, fz);
            holLightString(holder, -0.5, 1.12, fz, 0.5, 1.12, fz, 7, 0.14);
        } else if (name === "halloween") {
            holLightString(holder, -0.5, 1.1, fz, 0.5, 1.1, fz, 7, 0.18);
            const p = new THREE.Group();
            p.position.set(0.42, -lift / scale, fz + 0.03); // ground prop stays grounded
            holPumpkin(p, 0.7);
            holder.add(p);
        } else if (name === "lunar") {
            holLanternString(holder, -0.62, 1.25, fz + 0.03, 0.62, 1.25, fz + 0.03, 3);
        } else if (name === "canada") {
            holBunting(holder, -fz + 0.03, 1.12, fz, fz + 0.03, 1.12, fz, [PAL.holRed, PAL.holWhite], 7);
            holMapleLeaf(holder, 0, 0.72, fz + 0.02, 0.9);
        } else if (name === "valentine") {
            holBunting(holder, -fz + 0.03, 1.12, fz, fz + 0.03, 1.12, fz, [PAL.holPink, PAL.holRed, PAL.holWhite], 7);
            holHeart(holder, 0, 0.7, fz + 0.02, 0.9, PAL.holRed);
        } else if (name === "spring") {
            holBunting(holder, -fz + 0.03, 1.12, fz, fz + 0.03, 1.12, fz, [PAL.holPink, PAL.holGold, PAL.bldBlue, PAL.holWhite], 7);
            const eggHolder = new THREE.Group();
            eggHolder.position.y = -lift / scale; // ground prop stays grounded
            holEgg(eggHolder, 0.42, fz + 0.03, PAL.bldPink, 0.8);
            holder.add(eggHolder);
        }
        g.add(holder);
    }

    // ── Holiday border chasing lights ─────────────────────────────────────
    // Perimeter string around the land edge: instanced bulbs in 16 phase
    // groups (one material each) so a smooth chase wave + colour wave +
    // twinkle runs around the border with ~16 draw calls for bulbs
    // regardless of field size. Only material colours/opacity update per
    // frame (no matrix/instance uploads), so it is perf-safe on iPad.
    // Shape and
    // palette swap per holiday; visual overlay only, never blocks cells.
    function borderBulbGeometry(name) {
        if (name === "valentine") {
            const sh = new THREE.Shape();
            sh.moveTo(0, -0.16);
            sh.bezierCurveTo(-0.22, 0.02, -0.16, 0.2, -0.07, 0.2);
            sh.bezierCurveTo(-0.02, 0.2, 0, 0.14, 0, 0.1);
            sh.bezierCurveTo(0, 0.14, 0.02, 0.2, 0.07, 0.2);
            sh.bezierCurveTo(0.16, 0.2, 0.22, 0.02, 0, -0.16);
            return new THREE.ExtrudeGeometry(sh, { depth: 0.07, bevelEnabled: false });
        }
        if (name === "canada") {
            const pts = [[0,0.24],[0.05,0.11],[0.17,0.17],[0.13,0.04],[0.24,0.02],[0.13,-0.04],[0.17,-0.15],[0.05,-0.09],[0.03,-0.22],[-0.03,-0.22],[-0.05,-0.09],[-0.17,-0.15],[-0.13,-0.04],[-0.24,0.02],[-0.13,0.04],[-0.17,0.17],[-0.05,0.11]];
            const sh = new THREE.Shape();
            pts.forEach(([x,y],i)=> i ? sh.lineTo(x,y) : sh.moveTo(x,y));
            sh.closePath();
            return new THREE.ExtrudeGeometry(sh, { depth: 0.05, bevelEnabled: false });
        }
        const geo = new THREE.SphereGeometry(0.13, 12, 10);
        if (name === "lunar") geo.scale(1.15, 0.92, 1.15);       // lantern
        else if (name === "halloween") geo.scale(1.18, 0.9, 1.1); // pumpkin
        else if (name === "spring") geo.scale(0.92, 1.22, 0.92);  // egg
        else geo.scale(0.9, 1.12, 0.9);                            // bulb
        return geo;
    }
    const BORDER_PALETTES = {
        christmas: [0xff5a5a, 0xffd94a, 0x6fc3ff, 0xff9ec4, 0x7fe08a],
        halloween: [0xff9a3c, 0xb78cff, 0xffc46b, 0xff7a2f],
        lunar: [0xe8322a, 0xffc93c, 0xd42018, 0xffd94a],
        valentine: [0xff6b9d, 0xe8324a, 0xffb3c9, 0xff8fab],
        canada: [0xe8322a, 0xffffff, 0xd42018, 0xffffff],
        spring: [0xffb3c9, 0xffe29a, 0xa8d8ff, 0xc3f0ca, 0xffffff],
    };
    function buildBorderLights(name, tier) {
        borderPhaseMats = [];
        borderHaloMats = [];
        const x0 = worldX(B.minC - PAD) - 0.5, x1 = worldX(B.maxC + PAD) + 0.5;
        const z0 = worldZ(B.minR - PAD) - 0.5, z1 = worldZ(B.maxR + PAD) + 0.5;
        const w = x1 - x0, d = z1 - z0;
        const perim = 2 * (w + d);
        // Per-side layout (not one global perimeter walk): each side is
        // split into ~6-cell post spans that land exactly on the corners,
        // so the wire never cuts a corner and posts always anchor spans.
        // Bulbs sit at half-step offsets inside each span, giving even
        // spacing across posts too. Target ~1.25 cells between bulbs,
        // capped so huge fields stay bounded.
        let spacing = tier >= 3 ? 1.1 : 1.25;
        while (perim / spacing > 240) spacing += 0.1;
        const postH = 1.05 + tier * 0.09;
        const bulbScale = 1.08 + tier * 0.1;
        const sag = 0.15;
        const wireYAt = (t) => TOP + postH - Math.sin(t * Math.PI) * sag;
        const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
        const sideRy = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
        const bulbs = [], postList = [], wirePts = [];
        let bulbI = 0;
        for (let side = 0; side < 4; side++) {
            const [ax, az] = corners[side];
            const [bx, bz] = corners[(side + 1) % 4];
            const len = Math.hypot(bx - ax, bz - az);
            const segs = Math.max(1, Math.round(len / 6));
            const span = len / segs;
            const perSeg = Math.max(3, Math.round(span / spacing));
            for (let segI = 0; segI < segs; segI++) {
                const t0 = segI / segs, t1 = (segI + 1) / segs;
                const sx = ax + (bx - ax) * t0, sz = az + (bz - az) * t0;
                const ex = ax + (bx - ax) * t1, ez = az + (bz - az) * t1;
                postList.push({ x: sx, z: sz, ry: sideRy[side], corner: segI === 0 });
                // Wire samples include the exact span start (corner/post);
                // the span end is the next span's start, so the loop is
                // continuous with sharp, anchored corners.
                const samples = Math.max(8, Math.round(span * 2));
                for (let j = 0; j < samples; j++) {
                    const t = j / samples;
                    wirePts.push(new THREE.Vector3(
                        sx + (ex - sx) * t, wireYAt(t), sz + (ez - sz) * t));
                }
                for (let j = 0; j < perSeg; j++) {
                    const t = (j + 0.5) / perSeg;
                    const wireY = wireYAt(t);
                    bulbs.push({
                        x: sx + (ex - sx) * t, z: sz + (ez - sz) * t,
                        y: wireY - 0.05 - 0.15 * bulbScale, wireY,
                        ry: sideRy[side], phase: bulbI % 16, i: bulbI++,
                    });
                }
            }
        }
        wirePts.push(wirePts[0].clone()); // close loop at first corner
        const actualSpacing = perim / Math.max(1, bulbs.length);
        const group = new THREE.Group();
        // Wire: solid instanced cylinders between sample points (a 1px
        // Line read as broken/sparse), one draw call, exact corners.
        const wireGeo = new THREE.CylinderGeometry(0.016, 0.016, 1, 5);
        const wireMat = new THREE.MeshBasicMaterial({ color: 0x3a3f4a });
        const wire = new THREE.InstancedMesh(wireGeo, wireMat, wirePts.length - 1);
        const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
        const v = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
        const up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), mid = new THREE.Vector3();
        for (let i = 0; i < wirePts.length - 1; i++) {
            dir.subVectors(wirePts[i + 1], wirePts[i]);
            const segLen = dir.length();
            q.setFromUnitVectors(up, dir.normalize());
            mid.addVectors(wirePts[i], wirePts[i + 1]).multiplyScalar(0.5);
            m4.compose(mid, q, sc.set(1, segLen, 1));
            wire.setMatrixAt(i, m4);
        }
        wire.userData.noMerge = true;
        wire.userData.labelMaterial = true; // dispose wire material on rebuild
        wire.frustumCulled = false; // spans whole perimeter
        group.add(wire);
        // Posts at every span boundary, corners included (thicker).
        const postGeo = new THREE.CylinderGeometry(0.04, 0.055, postH, 8);
        const postMat = name === "lunar" ? PAL.holRedDk : name === "halloween" ? PAL.holPurple
            : name === "christmas" ? PAL.holGreenDk : PAL.trunk;
        const posts = new THREE.InstancedMesh(postGeo, postMat, postList.length);
        postList.forEach((b, i) => {
            const thick = b.corner ? 1.5 : 1;
            m4.compose(v.set(b.x, TOP + postH / 2, b.z), q.identity(), sc.set(thick, 1, thick));
            posts.setMatrixAt(i, m4);
        });
        posts.userData.noMerge = true;
        posts.frustumCulled = false;
        group.add(posts);
        const topGeo = name === "christmas" ? new THREE.OctahedronGeometry(0.13)
            : name === "lunar" ? new THREE.CylinderGeometry(0.11, 0.11, 0.06, 10)
            : new THREE.SphereGeometry(0.085, 10, 8);
        const tops = new THREE.InstancedMesh(topGeo, PAL.holGold, postList.length);
        postList.forEach((b, i) => {
            const s2 = b.corner ? 1.4 : 1;
            e.set(0, b.ry, 0); q.setFromEuler(e);
            m4.compose(v.set(b.x, TOP + postH + 0.04, b.z), q, sc.set(s2, s2, s2));
            tops.setMatrixAt(i, m4);
        });
        tops.userData.noMerge = true;
        tops.frustumCulled = false;
        group.add(tops);
        // Sockets: short stem from wire down to each bulb top, so bulbs
        // visibly hang on the wire instead of floating near it.
        const socketGeo = new THREE.CylinderGeometry(0.035, 0.045, 0.14, 8);
        const sockets = new THREE.InstancedMesh(socketGeo, PAL.trunk, bulbs.length);
        bulbs.forEach((b, i) => {
            m4.compose(v.set(b.x, b.wireY - 0.05, b.z), q.identity(),
                sc.set(bulbScale, 1, bulbScale));
            sockets.setMatrixAt(i, m4);
        });
        sockets.userData.noMerge = true;
        sockets.frustumCulled = false;
        group.add(sockets);
        // Bulbs: 16 phase InstancedMeshes, per-instance palette colours.
        const palette = (BORDER_PALETTES[name] || BORDER_PALETTES.christmas)
            .map((c) => new THREE.Color(c));
        const bulbGeo = borderBulbGeometry(name);
        for (let phase = 0; phase < 16; phase++) {
            const mine = bulbs.filter((b) => b.phase === phase);
            if (!mine.length) continue;
            const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
            mat.userData.borderPhase = phase;
            borderPhaseMats.push(mat);
            const im = new THREE.InstancedMesh(bulbGeo, mat, mine.length);
            mine.forEach((b, i) => {
                e.set(0, b.ry, 0); q.setFromEuler(e);
                m4.compose(v.set(b.x, b.y, b.z), q, sc.set(bulbScale, bulbScale, bulbScale));
                im.setMatrixAt(i, m4);
                im.setColorAt(i, palette[b.i % palette.length]);
            });
            if (im.instanceColor) im.instanceColor.needsUpdate = true;
            im.userData.noMerge = true;
            im.userData.labelMaterial = true; // dispose phase material on rebuild
            im.castShadow = false;
            im.frustumCulled = false;
            group.add(im);
        }
        // Stems/caps/tassels for pumpkin & lantern silhouettes.
        if (name === "halloween" || name === "lunar") {
            const capGeo = name === "lunar"
                ? new THREE.CylinderGeometry(0.07, 0.07, 0.2, 8)
                : new THREE.CylinderGeometry(0.03, 0.045, 0.14, 8);
            const caps = new THREE.InstancedMesh(capGeo,
                name === "lunar" ? PAL.holGold : PAL.holGreenDk, bulbs.length);
            bulbs.forEach((b, i) => {
                const dy = name === "lunar" ? -0.22 : 0.16;
                m4.compose(v.set(b.x, b.y + dy * bulbScale, b.z), q.identity(),
                    sc.set(bulbScale, bulbScale, bulbScale));
                caps.setMatrixAt(i, m4);
            });
            caps.userData.noMerge = true;
            caps.frustumCulled = false;
            group.add(caps);
        }
        // Soft halo: additive instanced meshes split by the same 16
        // phases, so the glow chases around with the bulbs (opacity per
        // phase material, no per-instance updates).
        const haloGeo = new THREE.SphereGeometry(0.24, 10, 8);
        for (let phase = 0; phase < 16; phase++) {
            const mine = bulbs.filter((b) => b.phase === phase);
            if (!mine.length) continue;
            const hmat = new THREE.MeshBasicMaterial({
                color: 0xffe9b0, transparent: true, opacity: 0.08,
                depthWrite: false, blending: THREE.AdditiveBlending,
            });
            hmat.userData.borderPhase = phase;
            borderHaloMats.push(hmat);
            const halo = new THREE.InstancedMesh(haloGeo, hmat, mine.length);
            mine.forEach((b, i) => {
                m4.compose(v.set(b.x, b.y, b.z), q.identity(), sc.set(bulbScale, bulbScale, bulbScale));
                halo.setMatrixAt(i, m4);
            });
            halo.userData.noMerge = true;
            halo.userData.labelMaterial = true;
            halo.frustumCulled = false;
            group.add(halo);
        }
        holidayLayer.add(group);
        return { bulbs: bulbs.length, posts: postList.length, spacing: actualSpacing };
    }
    function buildHoliday() {
        disposeGroup(holidayLayer);
        holidayLayer = new THREE.Group();
        scene.add(holidayLayer);
        holidayAnim = [];
        borderPhaseMats = [];
        borderHaloMats = [];
        if (!holidayName) return;
        const name = holidayName;
        // Award scaling: decor grows with the garden (plants / Sunlight).
        // Lv1 base set … Lv5 spread clusters + quadrant heroes. Mesh cap:
        // ground pieces + attachments are budgeted so the whole holiday
        // layer stays < ~300 meshes (shared geo/materials, no shadows).
        const plants = words.length;
        const tier = plants >= 2500 || holidaySunlight >= 50000 ? 5
            : plants >= 1500 || holidaySunlight >= 20000 ? 4
            : plants >= 700 || holidaySunlight >= 5000 ? 3
            : plants >= 200 || holidaySunlight >= 1000 ? 2 : 1;
        const BUDGET = [null,
            { ground: 12, attach: 8, heroes: 1, scale: 1.0, spacing: 3 },
            { ground: 14, attach: 9, heroes: 1, scale: 1.15, spacing: 3 },
            { ground: 16, attach: 10, heroes: 2, scale: 1.3, spacing: 4 },
            { ground: 18, attach: 11, heroes: 3, scale: 1.5, spacing: 4 },
            { ground: 20, attach: 12, heroes: 4, scale: 1.7, spacing: 5 },
        ][tier];
        // Empty grass spots, deterministic hash order, spaced apart and
        // distributed across quadrants so decor is visible wherever the
        // camera is on a huge field.
        const centre = { c: (B.minC + B.maxC) / 2, r: (B.minR + B.maxR) / 2 };
        const quadrants = [[], [], [], []];
        for (let r = B.minR - PAD; r <= B.maxR + PAD; r++)
            for (let c = B.minC - PAD; c <= B.maxC + PAD; c++) {
                const cell = currentCells.get(cellKey(c, r));
                if (cell?.occupant) continue;
                if (cell?.surface && cell.surface !== "grass") continue;
                const q = (c >= centre.c ? 1 : 0) + (r >= centre.r ? 2 : 0);
                quadrants[q].push({ c, r, h: tileHash(c, r, 777) });
            }
        quadrants.forEach((list) => list.sort((a, b) => a.h - b.h));
        const spots = [];
        for (let i = 0; spots.length < quadrants.reduce((n, l) => n + l.length, 0); i++) {
            let added = false;
            for (const list of quadrants)
                if (list[i]) { spots.push(list[i]); added = true; }
            if (!added) break;
        }
        const picked = [];
        for (const spot of spots) {
            if (picked.length >= BUDGET.ground + BUDGET.heroes + 8) break;
            if (picked.some((q) => Math.abs(q.c - spot.c) + Math.abs(q.r - spot.r) < BUDGET.spacing)) continue;
            picked.push(spot);
        }
        // Hero pieces scale with tier AND field size: at Lv5 on a 55x55
        // field the main hero is ~9 cells tall (tree/star/beacon readable
        // zoomed out at night), secondary heroes ~half that. Placement
        // prefers the largest empty-grass clearance near each target so
        // the hero is not buried in dense plants.
        const fieldSize = Math.max(B.maxC - B.minC, B.maxR - B.minR, 8);
        const heroBaseScale = [0, 1.0, 1.5, 2.2, 3.2, 4.6][tier] *
            Math.max(0.7, Math.min(1.15, fieldSize / 55));
        const emptySet = new Set();
        for (const list of quadrants) for (const spot of list) emptySet.add(cellKey(spot.c, spot.r));
        const clearanceCache = new Map();
        const clearance = (spot) => {
            const cacheKey = cellKey(spot.c, spot.r);
            if (clearanceCache.has(cacheKey)) return clearanceCache.get(cacheKey);
            let result = 6;
            for (let rad = 1; rad <= 6; rad++) {
                for (let dc = -rad; dc <= rad; dc++)
                    for (let dr = -rad; dr <= rad; dr++) {
                        if (Math.max(Math.abs(dc), Math.abs(dr)) !== rad) continue;
                        if (!emptySet.has(cellKey(spot.c + dc, spot.r + dr))) { result = rad - 1; rad = 7; break; }
                    }
            }
            clearanceCache.set(cacheKey, result);
            return result;
        };
        const makeHero = (hi) => {
            const hero = new THREE.Group();
            const detail = hi === 0 && tier >= 4 ? 2 : 1;
            if (name === "christmas") holChristmasTree(hero, true, detail);
            else if (name === "canada") holCanadaFlag(hero);
            else if (name === "spring") holBlossomTree(hero);
            else if (name === "halloween") {
                holPumpkin(hero, 1.5);
                const p2 = new THREE.Group(); p2.position.set(0.55, 0, 0.25); holPumpkin(p2, 0.95); hero.add(p2);
                const gh = new THREE.Group(); gh.position.set(-0.55, 0, 0.2); holGhost(gh); hero.add(gh);
            } else if (name === "lunar") {
                for (const sx of [-1, 1]) bcyl(hero, 0.045, 1.9, sx * 0.85, 0.95, 0, PAL.holRedDk);
                holLanternString(hero, -0.85, 1.9, 0, 0.85, 1.9, 0, 5);
            } else {
                holHeart(hero, 0, 1.05, 0, 2.6, PAL.holRed);
                bcyl(hero, 0.04, 0.8, 0, 0.4, 0, PAL.holGreenDk);
            }
            if (hi === 0 && tier >= 3) {
                // Glow beacon: soft light column + ground ring, visible
                // zoomed out at night. Transparent, no shadow, 2 meshes.
                const beaconMat = new THREE.MeshBasicMaterial({
                    color: 0xffd94a, transparent: true, opacity: 0.13,
                    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
                });
                const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.55, 2.3, 18, 1, true), beaconMat);
                beacon.position.y = 1.15;
                beacon.userData.holMaterial = true;
                hero.add(beacon);
                holAnim(beacon, "star", 0);
                const ring = btorus(hero, 0.72, 0.035, 0, 0.04, 0, PAL.holLightWarm);
                ring.rotation.x = Math.PI / 2;
                holAnim(ring, "shimmer", 0);
            }
            hero.scale.setScalar(heroBaseScale * (hi === 0 ? 1 : 0.55));
            return hero;
        };
        const heroTargets = [centre,
            { c: B.minC + (B.maxC - B.minC) * 0.25, r: B.minR + (B.maxR - B.minR) * 0.25 },
            { c: B.minC + (B.maxC - B.minC) * 0.75, r: B.minR + (B.maxR - B.minR) * 0.75 },
            { c: B.minC + (B.maxC - B.minC) * 0.75, r: B.minR + (B.maxR - B.minR) * 0.25 },
        ];
        const heroSpotsUsed = [];
        for (let hi = 0; hi < BUDGET.heroes; hi++) {
            const target = heroTargets[hi];
            // Candidates: all empty grass, scored by clearance first,
            // then closeness to target; keep heroes apart.
            const candidates = [];
            for (const list of quadrants) for (const spot of list) candidates.push(spot);
            candidates.sort((a, b) => {
                const score = (spot) => clearance(spot) * 10
                    - Math.hypot(spot.c - target.c, spot.r - target.r) * 0.35
                    - heroSpotsUsed.reduce((pen, u) =>
                        pen + Math.max(0, 14 - Math.hypot(spot.c - u.c, spot.r - u.r)), 0);
                return score(b) - score(a);
            });
            const heroSpot = candidates[0];
            if (!heroSpot) break;
            heroSpotsUsed.push(heroSpot);
            const hero = makeHero(hi);
            hero.position.set(worldX(heroSpot.c), TOP, worldZ(heroSpot.r));
            holidayLayer.add(hero);
            const pi = picked.findIndex(q => q.c === heroSpot.c && q.r === heroSpot.r);
            if (pi !== -1) picked.splice(pi, 1);
        }
        picked.slice(0, BUDGET.ground).forEach((spot, i) => {
            const decor = holGroundDecor(name, i % 3);
            decor.position.set(worldX(spot.c), TOP, worldZ(spot.r));
            decor.rotation.y = tileHash(spot.c, spot.r, 778) * Math.PI * 2;
            decor.scale.setScalar(BUDGET.scale * (0.9 + tileHash(spot.c, spot.r, 779) * 0.25));
            holidayLayer.add(decor);
        });
        // Building fronts + lamp/tree garlands (tier-capped, spread out:
        // deterministic stride so attachments cover the whole field).
        const attachable = placedItems.filter((it) => it.col != null &&
            ((isBuilding(it.code) && !["mountain", "streetlabel", "basketballcourt"].includes(it.code)) ||
             it.code === "cottage" || it.code === "lamppost" || it.code === "roundtree"));
        attachable.sort((a, b) => tileHash(a.col, a.row, 780) - tileHash(b.col, b.row, 780));
        let attached = 0;
        for (const it of attachable) {
            if (attached >= BUDGET.attach) break;
            const rot = Number(it.rotation || 0) * (Math.PI / 2);
            if (isBuilding(it.code) || it.code === "cottage") {
                // Wreath/lights sit on the (possibly rotated) front facade:
                // footprint centre + half the rotated depth.
                const [fw, fd] = footprintSize(it.code, it.rotation || 0);
                const cx = worldX(it.col) - (fw % 2 === 0 ? SP / 2 : 0);
                const cz = worldZ(it.row) - (fd % 2 === 0 ? SP / 2 : 0);
                const isCottage = it.code === "cottage";
                holBuildingDecor(name, holidayLayer, cx, cz, rot,
                    isCottage ? 0.72 : fd / 2 + 0.03,
                    isCottage ? 1.45 : Math.min(2.2, Math.max(1, fw / 2)),
                    isCottage ? 0.38 : 0); // two-floor facade: decor rides higher
                attached++;
            } else {
                const holder = new THREE.Group();
                holder.position.set(worldX(it.col), TOP, worldZ(it.row));
                if (name === "lunar") holLantern(holder, 0, 1.05, 0.18, 0.95);
                else if (name === "christmas" || name === "halloween")
                    holLightString(holder, -0.3, 1.15, 0.1, 0.3, 1.15, 0.1, 5, 0.12);
                else if (name === "valentine") holHeart(holder, 0, 1.0, 0.18, 0.8, PAL.holPink);
                else if (name === "canada") holMapleLeaf(holder, 0, 1.05, 0.16, 0.9);
                else holEgg(holder, 0.15, 0.25, PAL.bldPink, 0.8);
                holidayLayer.add(holder);
                attached++;
            }
        }
        const border = buildBorderLights(name, tier);
        // Merge every static holiday mesh by material into one geometry:
        // hundreds of tiny decor meshes become ~a dozen draw calls.
        // Animated bulbs/hearts/ghosts stay individual for blink phases.
        {
            holidayLayer.updateMatrixWorld(true);
            const animated = new Set(holidayAnim.map((a) => a.obj));
            const byMaterial = new Map();
            const statics = [];
            holidayLayer.traverse((o) => {
                if (!o.isMesh || o.isInstancedMesh || o.userData?.noMerge || animated.has(o) || o.material?.transparent) return;
                statics.push(o);
                if (!byMaterial.has(o.material)) byMaterial.set(o.material, []);
                byMaterial.get(o.material).push(o);
            });
            for (const [material, meshes] of byMaterial) {
                if (meshes.length < 2) continue;
                let vTotal = 0, iTotal = 0;
                const parts = meshes.map((m) => {
                    const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
                    geo.applyMatrix4(m.matrixWorld);
                    vTotal += geo.attributes.position.count;
                    return geo;
                });
                const pos = new Float32Array(vTotal * 3);
                const nor = new Float32Array(vTotal * 3);
                const uv = new Float32Array(vTotal * 2);
                let vo = 0;
                for (const geo of parts) {
                    pos.set(geo.attributes.position.array, vo * 3);
                    if (geo.attributes.normal) nor.set(geo.attributes.normal.array, vo * 3);
                    if (geo.attributes.uv) uv.set(geo.attributes.uv.array, vo * 2);
                    vo += geo.attributes.position.count;
                    geo.dispose();
                }
                const merged = new THREE.BufferGeometry();
                merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
                merged.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
                merged.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
                merged.computeBoundingSphere();
                const mesh = new THREE.Mesh(merged, material);
                mesh.frustumCulled = false; // merged across whole field; few draws
                mesh.castShadow = false;
                mesh.receiveShadow = false;
                holidayLayer.add(mesh);
                meshes.forEach((m) => m.parent?.remove(m));
            }
        }
        // Perf accounting (test hook + docs cap).
        let meshes = 0;
        holidayLayer.traverse((o) => { if (o.isMesh) { meshes++; o.castShadow = false; } });
        window.__gardenHoliday = { tier, meshes, ground: Math.min(picked.length, BUDGET.ground), attached, heroes: BUDGET.heroes, heroScale: heroBaseScale, fieldSize, border };
        renderer.shadowMap.needsUpdate = true;
    }
    function setHoliday(name) {
        if (name === holidayName) return;
        holidayName = name || null;
        buildHoliday();
    }
    // Elevated monorail station (1x1 placement kept for compatibility).
    // Local +z faces the adjacent track (stationFacing). Beam centre is at
    // local y=0.72, train floor ~0.45, so the platform top sits at y=0.50 —
    // level with the train doors. Platform/escalator overhang the tile
    // slightly (front edge z=0.62 toward the train, escalator foot x=-0.82);
    // reserved cells stay 1x1, documented in docs/garden.md.
    function buildMonorailStation() {
        const g = new THREE.Group();
        const PLAT = 0.5; // platform top, aligned with monorail train floor
        // Ground plaza + pillars.
        rbox(g, 1.06, 0.08, 1.06, 0, 0.04, 0.02, PAL.stoneWarm, 0.04);
        for (const [x, z] of [[-0.42, 0.42], [0.42, 0.42], [-0.42, -0.34], [0.42, -0.34]]) {
            bcyl(g, 0.07, PLAT, x, PLAT / 2, z, PAL.sockWhite, "y", false, true);
            bcyl(g, 0.11, 0.07, x, 0.1, z, PAL.bldTeal);
            bcyl(g, 0.1, 0.06, x, PLAT - 0.04, z, PAL.bldTeal);
        }
        // Elevated platform slab, front edge reaching toward the train.
        rbox(g, 1.18, 0.09, 1.08, 0, PLAT - 0.045, 0.08, PAL.stnPlat, 0.04);
        bbox(g, 1.18, 0.025, 0.09, 0, PLAT + 0.012, 0.55, PAL.playYellow); // tactile warning strip
        bbox(g, 1.18, 0.02, 0.04, 0, PLAT + 0.01, 0.44, PAL.sockWhite);
        // Platform screen gates: glass panels with door gaps at x=±0.28.
        for (const [x, w] of [[-0.5, 0.18], [0, 0.34], [0.5, 0.18]]) {
            const glass = bbox(g, w, 0.3, 0.03, x, PLAT + 0.17, 0.58, PAL.glass, true);
            glass.userData.glowDay = PAL.glass;
            bbox(g, w, 0.045, 0.05, x, PLAT + 0.34, 0.58, PAL.bldTeal);
        }
        for (const x of [-0.59, -0.41, -0.17, 0.17, 0.41, 0.59])
            bcyl(g, 0.022, 0.36, x, PLAT + 0.18, 0.58, PAL.benchIron);
        // Back railing.
        tube(g, -0.56, PLAT + 0.34, -0.44, 0.56, PLAT + 0.34, -0.44, 0.022, PAL.benchIron);
        for (const x of [-0.56, -0.28, 0, 0.28, 0.56])
            bcyl(g, 0.018, 0.34, x, PLAT + 0.17, -0.44, PAL.benchIron);
        // Canopy roof on back columns, curved-look double slab + ridge.
        for (const x of [-0.5, 0.5]) bcyl(g, 0.04, 0.78, x, PLAT + 0.39, -0.38, PAL.sockWhite, "y", false, true);
        const roof = rbox(g, 1.3, 0.09, 1.14, 0, PLAT + 0.82, 0.04, PAL.bldTeal, 0.05);
        roof.rotation.x = 0.07;
        bcyl(g, 0.055, 1.3, 0, PLAT + 0.9, -0.3, PAL.bldTeal, "x");
        bbox(g, 1.3, 0.05, 0.05, 0, PLAT + 0.76, 0.6, PAL.monoTrim); // pink fascia
        // Hanging sign + clock, facing the train/platform.
        rbox(g, 0.62, 0.2, 0.05, 0, PLAT + 0.58, 0.34, PAL.bldTeal, 0.06, false);
        bbox(g, 0.2, 0.07, 0.03, -0.16, PLAT + 0.58, 0.38, PAL.sockWhite);
        bbox(g, 0.2, 0.07, 0.03, 0.16, PLAT + 0.58, 0.38, PAL.sockWhite);
        bbox(g, 0.14, 0.13, 0.04, 0, PLAT + 0.58, 0.38, PAL.monoTrim);
        for (const x of [-0.24, 0.24]) tube(g, x, PLAT + 0.68, 0.34, x, PLAT + 0.8, 0.34, 0.014, PAL.benchIron);
        const clock = bcyl(g, 0.09, 0.04, 0.48, PLAT + 0.58, 0.34, PAL.sockWhite, "z");
        clock.userData.glow = true; clock.userData.glowDay = PAL.sockWhite;
        tube(g, 0.48, PLAT + 0.58, 0.37, 0.48, PLAT + 0.64, 0.37, 0.01, PAL.dark);
        tube(g, 0.48, PLAT + 0.58, 0.37, 0.53, PLAT + 0.58, 0.37, 0.01, PAL.dark);
        // Bench, lamp (night glow), planter on the platform.
        bbox(g, 0.52, 0.06, 0.16, 0.18, PLAT + 0.16, -0.24, PAL.benchWood);
        bbox(g, 0.52, 0.14, 0.04, 0.18, PLAT + 0.3, -0.33, PAL.benchWood);
        for (const x of [-0.02, 0.38]) bbox(g, 0.06, 0.16, 0.14, x, PLAT + 0.08, -0.24, PAL.benchIron);
        bcyl(g, 0.025, 0.52, -0.52, PLAT + 0.26, 0.3, PAL.lampPost);
        const globe = bball(g, 0.07, 0.08, 0.07, -0.52, PLAT + 0.58, 0.3, PAL.sockWhite, true);
        globe.userData.glowDay = PAL.sockWhite;
        bbox(g, 0.3, 0.13, 0.15, 0.42, PLAT + 0.07, -0.36, PAL.leaf);
        bball(g, 0.045, 0.045, 0.045, 0.34, PLAT + 0.16, -0.36, PAL.bloom);
        bball(g, 0.045, 0.045, 0.045, 0.5, PLAT + 0.16, -0.36, PAL.bloomY);
        // Escalator: back lane, rising west→east from ground to platform.
        // Animated steps are ticked via userData.escalator (attractionModels).
        const esc = { x0: -0.82, y0: 0.07, x1: -0.08, y1: PLAT + 0.02, z: -0.26, steps: [] };
        const slope = Math.atan2(esc.y1 - esc.y0, esc.x1 - esc.x0);
        const escLen = Math.hypot(esc.x1 - esc.x0, esc.y1 - esc.y0);
        const truss = rbox(g, escLen, 0.1, 0.34, (esc.x0 + esc.x1) / 2, (esc.y0 + esc.y1) / 2 - 0.09, esc.z, PAL.benchIron, 0.04);
        truss.rotation.z = slope;
        for (const dz of [-0.19, 0.19]) {
            const bal = rbox(g, escLen, 0.16, 0.035, (esc.x0 + esc.x1) / 2, (esc.y0 + esc.y1) / 2 + 0.12, esc.z + dz, PAL.glass, 0.03, false);
            bal.rotation.z = slope;
            bal.userData.glow = true; bal.userData.glowDay = PAL.glass;
            tube(g, esc.x0 - 0.04, esc.y0 + 0.24, esc.z + dz, esc.x1 + 0.04, esc.y1 + 0.24, esc.z + dz, 0.025, PAL.dark); // handrail
        }
        for (let i = 0; i < 9; i++) {
            const step = new THREE.Group();
            step.position.z = esc.z;
            bbox(step, 0.11, 0.035, 0.3, 0, 0, 0, i % 2 ? PAL.stnPlat : PAL.sockWhite);
            bbox(step, 0.11, 0.012, 0.3, 0, 0.024, 0, PAL.playYellow); // step nosing
            g.add(step);
            esc.steps.push(step);
        }
        rbox(g, 0.24, 0.06, 0.4, esc.x0 - 0.08, 0.05, esc.z, PAL.stnPlat, 0.03); // entry plate
        bball(g, 0.05, 0.05, 0.05, esc.x0 - 0.08, 0.16, esc.z + 0.24, PAL.playGreen, true).userData.glowDay = PAL.playGreen;
        g.userData.escalator = esc;
        // Stairs beside the escalator (front lane, same rise).
        for (let i = 0; i < 5; i++)
            bbox(g, 0.16, 0.05, 0.3, -0.72 + i * 0.15, 0.08 + i * 0.1, 0.18, PAL.stoneWarm);
        tube(g, -0.8, 0.32, 0.36, -0.02, 0.82, 0.36, 0.02, PAL.benchIron);
        // Glass elevator shaft at the east end, ground → platform.
        const shaft = rbox(g, 0.3, PLAT + 0.42, 0.3, 0.44, (PLAT + 0.42) / 2, 0.18, PAL.glass, 0.04, false);
        shaft.userData.glow = true; shaft.userData.glowDay = PAL.glass;
        rbox(g, 0.36, 0.07, 0.36, 0.44, PLAT + 0.46, 0.18, PAL.bldTeal, 0.04);
        bbox(g, 0.16, 0.34, 0.03, 0.44, 0.2, 0.34, PAL.benchIron); // lift door
        bbox(g, 0.16, 0.3, 0.03, 0.44, PLAT + 0.18, 0.34, PAL.monoTrim);
        bball(g, 0.04, 0.04, 0.04, 0.44, PLAT + 0.55, 0.18, PAL.playYellow, true).userData.glowDay = PAL.playYellow;
        return g;
    }

    function buildStation(monorail = false) {
        if (monorail) return buildMonorailStation();
        const g = new THREE.Group();
        const roofMat = monorail ? PAL.bldTeal : PAL.bldPink;
        rbox(g, 0.94, 0.1, 0.52, 0, 0.05, 0, PAL.stoneWarm, 0.04); // platform
        for (const sx of [-0.38, 0.38])
            bcyl(g, 0.04, 0.42, sx, 0.3, -0.16, PAL.sockWhite, "y", false, true); // posts
        rbox(g, 1.0, 0.1, 0.44, 0, 0.56, -0.08, roofMat, 0.05); // canopy roof
        bcyl(g, 0.05, 1.0, 0, 0.62, -0.08, roofMat, "x"); // ridge roll
        rbox(g, 0.56, 0.2, 0.05, 0, 0.38, -0.24, monorail ? PAL.bldTeal : PAL.bldGreen, 0.06, false); // name board
        bbox(g, 0.2, 0.06, 0.03, -0.14, 0.38, -0.28, PAL.sockWhite);
        bbox(g, 0.2, 0.06, 0.03, 0.14, 0.38, -0.28, PAL.sockWhite);
        bbox(g, 0.16, 0.13, 0.04, 0, 0.38, 0.02, monorail ? PAL.monoTrim : PAL.buildingYellow); // badge
        bbox(g, 0.7, 0.07, 0.16, -0.05, 0.26, 0.14, PAL.benchWood); // bench seat
        bbox(g, 0.08, 0.16, 0.14, -0.32, 0.16, 0.14, PAL.benchIron);
        bbox(g, 0.08, 0.16, 0.14, 0.22, 0.16, 0.14, PAL.benchIron);
        bcyl(g, 0.03, 0.5, 0.42, 0.35, 0.16, PAL.lampPost); // lamp
        const globe = bball(g, 0.075, 0.085, 0.075, 0.42, 0.66, 0.16, PAL.sockWhite, true);
        globe.userData.glowDay = PAL.sockWhite;
        bbox(g, 0.34, 0.14, 0.16, -0.28, 0.17, -0.14, PAL.leaf); // planter
        bball(g, 0.05, 0.05, 0.05, -0.38, 0.27, -0.14, PAL.bloom);
        bball(g, 0.05, 0.05, 0.05, -0.18, 0.27, -0.14, PAL.bloomY);
        return g;
    }

    function signalHead(group, x, y, z, faceZ) {
        rbox(group, faceZ ? 0.16 : 0.11, 0.44, faceZ ? 0.11 : 0.16, x, y, z, PAL.monoRoof, 0.05, false);
        const dx = faceZ ? 0 : 0.07, dz = faceZ ? 0.07 : 0;
        return {
            r: bball(group, 0.055, 0.055, 0.04, x + dx, y + 0.14, z + dz, PAL.lampOff),
            y: bball(group, 0.055, 0.055, 0.04, x + dx, y, z + dz, PAL.lampOff),
            g: bball(group, 0.055, 0.055, 0.04, x + dx, y - 0.14, z + dz, PAL.lampOff),
        };
    }
    const faceRotation = (dir) => Math.atan2(dir.dc, dir.dr); // local +z faces dir
    const rightSide = (dir) => ({ dc: -dir.dr, dr: dir.dc }); // right side for traffic driving toward the junction
    const opposite = (dir) => ({ dc: -dir.dc, dr: -dir.dr });
    const roadCornerOffset = (a, b) => ({ dc: a.dc * 0.5 + b.dc * 0.5, dr: a.dr * 0.5 + b.dr * 0.5 });
    function bboxDir(group, len, h, thick, dir, x, y, z, mat) {
        const alongX = dir.dc !== 0;
        return bbox(group, alongX ? len : thick, h, alongX ? thick : len, x, y, z, mat);
    }
        // Canada-style signal: one pole/head per road approach. The four heads share
    // a two-axis cycle (N/S together, E/W together), like a simple real junction.
    function buildTrafficLight(arms) {
        const g = new THREE.Group();
        const headsNS = [],
            headsEW = [];
        for (const arm of arms) {
            const dir = { dc: arm.dc, dr: arm.dr };
            const travel = opposite(dir);
            const driverRight = rightSide(travel);
            const farSide = opposite(dir);
            const driverLeft = opposite(driverRight);
            const corner = roadCornerOffset(farSide, driverRight);
            const armLen = 0.3;
            const pole = new THREE.Group();
            bcyl(pole, 0.045, 0.78, 0, 0.39, 0, PAL.lampPost, "y", false, true);
            bball(pole, 0.07, 0.05, 0.07, 0, 0.03, 0, PAL.lampPost);
            bboxDir(
                pole,
                armLen,
                0.055,
                0.055,
                driverLeft,
                driverLeft.dc * armLen * 0.5,
                0.8,
                driverLeft.dr * armLen * 0.5,
                PAL.benchIron,
            );
            const headGroup = new THREE.Group();
            const head = signalHead(headGroup, 0, 0, 0, true);
            headGroup.position.set(driverLeft.dc * armLen, 0.7, driverLeft.dr * armLen);
            headGroup.rotation.y = faceRotation(dir);
            pole.add(headGroup);
            pole.position.set(corner.dc, 0, corner.dr);
            g.add(pole);
            (dir.dr !== 0 ? headsNS : headsEW).push(head);
        }
        return { group: g, headsNS, headsEW };
    }
    function setTrafficLight(lt, states) {
        for (const h of lt.headsNS || []) setHead(h, states.ns);
        for (const h of lt.headsEW || []) setHead(h, states.ew);
        if (lt.headV) {
            setHead(lt.headV, states.ns);
            setHead(lt.headH, states.ew);
        }
    }

    function buildStopSign(faceDir = { dc: 0, dr: 1 }) {
        const g = new THREE.Group();
        bcyl(g, 0.035, 0.56, 0, 0.28, 0, PAL.lampPost, "y", false, false);
        bball(g, 0.06, 0.04, 0.06, 0, 0.03, 0, PAL.lampPost);
        const border = new THREE.Mesh(octagonGeometry(0.2), PAL.signWhiteFace);
        border.userData.sharedGeometry = true;
        border.position.set(0, 0.62, 0.026);
        g.add(border);
        const face = new THREE.Mesh(octagonGeometry(0.17), PAL.signRedFace);
        face.userData.sharedGeometry = true;
        face.position.set(0, 0.62, 0.032);
        g.add(face);
        const letters = new THREE.Mesh(unitPlaneGeo, stopTextMat);
        letters.scale.set(0.27, 0.1, 1);
        letters.userData.sharedGeometry = true;
        letters.position.set(0, 0.62, 0.038);
        g.add(letters);
        g.rotation.y = Math.atan2(faceDir.dc, faceDir.dr);
        return g;
    }
    function addStopSigns(c, r, arms) {
        for (const arm of arms) {
            const dir = { dc: arm.c - c, dr: arm.r - r };
            const right = rightSide(opposite(dir));
            const corner = roadCornerOffset(dir, right);
            const sign = buildStopSign(dir);
            sign.position.set(worldX(c) + corner.dc, TOP, worldZ(r) + corner.dr);
            ground.add(sign);
        }
    }
    function setHead(head, state) {
        head.r.material = state === "red" ? PAL.lampRed : PAL.lampOff;
        head.y.material = state === "yellow" ? PAL.lampYellow : PAL.lampOff;
        head.g.material = state === "green" ? PAL.lampGreen : PAL.lampOff;
    }

    // Level-crossing signal: one warning face per road approach, placed on the
    // right side for right-hand traffic and facing incoming cars/buses. Gates
    // independently pivot from that roadside position across the road.
    function buildCrossingSignal(arms) {
        const g = new THREE.Group();
        const gates = [], lamps = [];
        for (const arm of arms) {
            const dir = { dc: arm.c, dr: arm.r };
            const driverRight = rightSide(opposite(dir));
            const corner = roadCornerOffset(dir, driverRight);
            const pole = new THREE.Group();
            bcyl(pole, 0.055, 0.92, 0, 0.46, 0, PAL.lampPost, "y", false, true); // pink post
            rbox(pole, 0.24, 0.28, 0.24, 0, 0.42, 0, PAL.cream, 0.06); // gate housing
            const face = new THREE.Group();
            const buck1 = rbox(face, 0.52, 0.13, 0.05, 0, 0.88, 0, PAL.signWhite, 0.05, false); // crossbuck
            const buck2 = rbox(face, 0.13, 0.52, 0.05, 0, 0.88, 0, PAL.signWhite, 0.05, false);
            rbox(face, 0.34, 0.2, 0.07, 0, 0.6, 0, PAL.dark, 0.05, false); // lamp board
            lamps.push(bball(face, 0.07, 0.07, 0.045, -0.1, 0.6, 0.05, PAL.lampOff));
            lamps.push(bball(face, 0.07, 0.07, 0.045, 0.1, 0.6, 0.05, PAL.lampOff));
            face.rotation.y = faceRotation(dir);
            pole.add(face);
            const gatePivot = new THREE.Group();
            gatePivot.position.set(0, 0.46, 0);
            gatePivot.rotation.y = faceRotation(driverRight);
            const gate = new THREE.Group();
            rbox(gate, 0.11, 0.16, 0.98, 0, 0, -0.49, PAL.gateW, 0.05); // chunky boom (-z)
            for (const oz of [-0.2, -0.52, -0.84]) rbox(gate, 0.13, 0.18, 0.2, 0, 0, oz, PAL.gateR, 0.05, false);
            rbox(gate, 0.16, 0.22, 0.2, 0, 0, 0.15, PAL.lampPost, 0.06, false); // counterweight
            gate.userData.openX = Math.PI / 2;
            gate.userData.closedX = 0;
            gate.rotation.x = gate.userData.openX;
            gatePivot.add(gate);
            pole.add(gatePivot);
            pole.position.set(corner.dc, 0, corner.dr);
            g.add(pole);
            gates.push(gate);
        }
        return { group: g, lamps, gates };
    }
    // Full-props traverse only on theme change / full rebuild; a single-item
    // edit passes just the rebuilt group(s) (traversing every prop mesh on
    // every placement was pure waste — other groups' glow state is current).
    function updateNightGlow(root = props) {
        root.traverse((o) => {
            if (o.userData?.glow) o.material = isNight ? PAL.winGlow : o.userData.glowDay || PAL.win;
        });
    }

    // ── The model: authoritative, stored layout ────────────────────────────────
    // placedItems holds every positioned ground item: road/rail/runway (surface),
    // car/bus/train/jet (vehicle), AND structures. All remember
    // col/grid_row in garden_items, so nothing jumps around between visits.
    const plantsModel = new Map(); // wordId → { col, row, level, due }
    let placedItems = (opts.placed || []).map((p) => ({ ...p })); // { id, code, col, row, rotation }
    // Farm crops are NOT placed items: they never enter placedItems, the
    // layout snapshot, or undo. They reserve their final footprint as
    // occupant "farm" in computeCells from planting until harvest.
    let farmCrops = (opts.farmCrops || []).filter(Boolean).map((c) => ({ ...c }));
    const isCargoPlane = (code) => code === "cargoplane" || !!SHOP[code]?.cargoPlane;
    const isFarmSeed = (code) => !!SHOP[code]?.farmSeed || !!farmCropCodeOf(code);
    const farmCropCode = (crop) =>
        crop?.crop_code || farmCropCodeOf(crop?.code) || crop?.code || null;
    const farmCropRow = (crop) => crop?.grid_row ?? crop?.row;
    const farmCropLive = (crop) =>
        !!crop && !crop.harvested_at && crop.col != null && farmCropRow(crop) != null;
    function farmCellsFor(cropCode, col, row) {
        try {
            const cells = farmFootprintCells(cropCode, col, row);
            if (cells?.length) return cells;
        } catch { /* fall through to the shop footprint */ }
        return footprintCells(farmSeedCode(cropCode), col, row);
    }
    const farmCellsForCrop = (crop) => farmCellsFor(farmCropCode(crop), crop.col, farmCropRow(crop));
    function farmStageFor(crop) {
        try {
            return cropStage(farmCropCode(crop), crop.planted_at, Date.now()) || { stage: "seed" };
        } catch { return { stage: "seed" }; }
    }
    const isStructure = (code) => STRUCTURE_CODES.includes(code);
    const isBuilding = (code) => BUILDING_CODES.has(code);
    const isSquishy = (code) => !!SHOP[code]?.squishy;
    const isDecor = (code) => !!SHOP[code]?.decor;
    const isAnimal = (code) => !!SHOP[code]?.animal;
    const isStation = (code) => !!(SHOP[code]?.station || SHOP[code]?.monorailStation);
    const isMonorailStation = (code) => !!SHOP[code]?.monorailStation;
    const isTower = (code) => !!SHOP[code]?.tower;
    const isTerminal = (code) => !!SHOP[code]?.terminal;
    const isRoundabout = (code) => code === "roundabout";
    const structureSurface = (code) => (code === "pond" ? "water" : code === "fountain" ? "stone" : "grass");
    function footprintSize(code, rotation = 0) {
        const [width, depth] = SHOP[code]?.footprint || [1, 1];
        const turns = (((rotation || 0) % 4) + 4) % 4;
        return turns % 2 === 0 ? [width, depth] : [depth, width];
    }
    function footprintCells(code, col, row, rotation = 0) {
        const [width, depth] = SHOP[code]?.footprint || [1, 1];
        const turns = (((rotation || 0) % 4) + 4) % 4;
        const [rotWidth, rotDepth] = footprintSize(code, rotation);
        const startCol = col - Math.floor(rotWidth / 2);
        const startRow = row - Math.floor(rotDepth / 2);
        const out = [];
        for (let dc = 0; dc < width; dc++) {
            for (let dr = 0; dr < depth; dr++) {
                let c = dc,
                    r = dr;
                let curW = width,
                    curD = depth;
                for (let step = 0; step < turns; step++) {
                    [c, r] = [curD - 1 - r, c];
                    [curW, curD] = [curD, curW];
                }
                out.push({ col: startCol + c, row: startRow + r });
            }
        }
        return out;
    }
    function mountainTunnelEntrances(it, cells) {
        const footprint = footprintCells("mountain", it.col, it.row, it.rotation || 0);
        const minCol = Math.min(...footprint.map((spot) => spot.col));
        const maxCol = Math.max(...footprint.map((spot) => spot.col));
        const minRow = Math.min(...footprint.map((spot) => spot.row));
        const maxRow = Math.max(...footprint.map((spot) => spot.row));
        const turn = (((it.rotation || 0) % 4) + 4) % 4;
        const toLocal = (x, z) => {
            if (turn === 1) return { x: z, z: -x };
            if (turn === 2) return { x: -x, z: -z };
            if (turn === 3) return { x: -z, z: x };
            return { x, z };
        };
        const entrances = [];
        for (const spot of footprint) {
            const surface = cells.get(cellKey(spot.col, spot.row))?.surface;
            if (surface !== "road" && surface !== "rail") continue;
            const edges = [
                { side: "north", dc: 0, dr: -1, atEdge: spot.row === minRow },
                { side: "south", dc: 0, dr: 1, atEdge: spot.row === maxRow },
                { side: "west", dc: -1, dr: 0, atEdge: spot.col === minCol },
                { side: "east", dc: 1, dr: 0, atEdge: spot.col === maxCol },
            ];
            for (const edge of edges) {
                if (!edge.atEdge || !carriesCell(cells.get(cellKey(spot.col + edge.dc, spot.row + edge.dr)), surface))
                    continue;
                const pos = toLocal(spot.col - it.col + 0.5, spot.row - it.row + 0.5);
                const facing = toLocal(edge.dc, edge.dr);
                const side =
                    Math.abs(facing.x) > Math.abs(facing.z)
                        ? facing.x < 0
                            ? "west"
                            : "east"
                        : facing.z < 0
                          ? "north"
                          : "south";
                entrances.push({ x: pos.x, z: pos.z, side, surface });
            }
        }
        return entrances;
    }
    function hasFerryBerths(cells, col, row, rotation = 0) {
        const footprint = footprintCells("ferryterminal", col, row, rotation);
        const minCol = Math.min(...footprint.map((spot) => spot.col));
        const maxCol = Math.max(...footprint.map((spot) => spot.col));
        const minRow = Math.min(...footprint.map((spot) => spot.row));
        const maxRow = Math.max(...footprint.map((spot) => spot.row));
        const sides = [
            { side: "north", cells: Array.from({ length: 3 }, (_, i) => [minCol + i + 1, minRow - 1]) },
            { side: "south", cells: Array.from({ length: 3 }, (_, i) => [minCol + i + 1, maxRow + 1]) },
            { side: "west", cells: Array.from({ length: 3 }, (_, i) => [minCol - 1, minRow + i + 1]) },
            { side: "east", cells: Array.from({ length: 3 }, (_, i) => [maxCol + 1, minRow + i + 1]) },
        ];
        return (
            sides.find((entry) => entry.cells.every(([c, r]) => cells.get(cellKey(c, r))?.surface === "ocean"))?.side ||
            null
        );
    }

    const plantPos = opts.plantPos || new Map();
    words.forEach((w) => {
        const p = plantPos.get(w.id);
        plantsModel.set(w.id, {
            col: p ? p.col : null,
            row: p ? p.row : null,
            level: w.review_level ?? 0,
            due: dueIds.has(w.id),
            seed: `${w.id}:${w.word || ""}`,
        });
    });

    // Occupancy ignoring one entity (the one being moved), for validation/render.
    function computeCells(skipRef = null) {
        const cells = new Map();
        const set = (c, r, patch) => {
            const k = cellKey(c, r);
            const existing = cells.get(k);
            if (existing) Object.assign(existing, patch);
            else cells.set(k, { ...patch });
        };
        for (const it of placedItems) {
            if (it === skipRef || it.id === skipRef) continue;
            if (it.col == null || it.row == null) continue;
            const info = SHOP[it.code];
            if (info?.crosswalk) {
                set(it.col, it.row, { crosswalk: true });
            } else if (isRoundabout(it.code)) {
                for (let dc = -1; dc <= 1; dc++)
                    for (let dr = -1; dr <= 1; dr++)
                        set(it.col + dc, it.row + dr, {
                            surface: "roundabout",
                            code: it.code,
                            roundaboutCenter: dc === 0 && dr === 0,
                        });
            } else if (info?.surface && MONORAIL_SURFACES.has(info.surface)) {
                const existing = cells.get(cellKey(it.col, it.row));
                const groundSurface = existing?.surface && !MONORAIL_SURFACES.has(existing.surface);
                set(it.col, it.row, {
                    surface: groundSurface ? existing.surface : info.surface,
                    code: groundSurface ? existing.code : it.code,
                    monorailSurface: info.surface,
                    monorailCode: it.code,
                    monorailItemId: it.id,
                });
            } else if (info?.surface && BRIDGE_SURFACES.has(info.surface)) {
                const existing = cells.get(cellKey(it.col, it.row));
                const onWater = ["ocean", "water", "beach"].includes(existing?.surface);
                set(it.col, it.row, {
                    // On water the ocean stays the ground surface and the
                    // bridge is an overlay deck; on grass (legacy) the
                    // bridge itself is the surface.
                    ...(onWater ? {} : { surface: info.surface, code: it.code }),
                    bridgeSurface: info.surface,
                    bridgeCode: it.code,
                    bridgeItemId: it.id,
                });
            } else if (info?.surface) {
                const existing = cells.get(cellKey(it.col, it.row));
                const monorailSurface =
                    existing?.monorailSurface || (MONORAIL_SURFACES.has(existing?.surface) ? existing.surface : null);
                set(it.col, it.row, {
                    surface: info.surface,
                    code: it.code,
                    ...(monorailSurface ? { monorailSurface } : {}),
                });
            } else if (isBuilding(it.code) || isSquishy(it.code) || isDecor(it.code) || it.code === "rollercoaster") {
                for (const spot of footprintCells(it.code, it.col, it.row, it.rotation || 0))
                    set(spot.col, spot.row, {
                        occupant: isSquishy(it.code) ? "squishy" : "structure",
                        code: it.code,
                        ref: it.id,
                        // Footbridge deck overlays ocean/trail/sidewalk; the
                        // ground surface underneath is preserved (set merges).
                        ...(it.code === "footbridge"
                            ? { bridgeSurface: "footbridge", bridgeCode: it.code, bridgeItemId: it.id }
                            : {}),
                    });
            } else if (it.code === "rollercoaster") {
                // 4x3 footprint reserves its cells, but a coaster placed before
                // the footprint existed is grandfathered: cells already holding
                // a plant/item/surface keep their occupant (no eviction), the
                // ride still renders and runs over them.
                for (const spot of footprintCells(it.code, it.col, it.row, it.rotation || 0)) {
                    const existing = cells.get(cellKey(spot.col, spot.row));
                    if (!existing?.occupant && !HARD.includes(existing?.surface))
                        set(spot.col, spot.row, { occupant: "structure", code: it.code, ref: it.id });
                }
                set(it.col, it.row, { occupant: "structure", code: it.code, ref: it.id });
            } else if (it.code === "cottage") {
                // 2x2 footprint. A cottage placed when it was 1x1 keeps its
                // anchor and grows over the neighbouring cells, but never
                // evicts what is already there (plant/item/surface wins,
                // same grandfather rule as the roller coaster); moving it
                // later requires four clear grass blocks.
                for (const spot of footprintCells(it.code, it.col, it.row, it.rotation || 0)) {
                    const existing = cells.get(cellKey(spot.col, spot.row));
                    const isAnchor = spot.col === it.col && spot.row === it.row;
                    if (isAnchor || (!existing?.occupant && !HARD.includes(existing?.surface)
                        && !existing?.bridgeSurface && !existing?.crosswalk))
                        set(spot.col, spot.row, { occupant: "structure", code: it.code, ref: it.id });
                }
            } else if (isStructure(it.code) || isAttraction(it.code))
                set(it.col, it.row, { surface: structureSurface(it.code), occupant: "structure", code: it.code });
            else if (isStation(it.code) || isTower(it.code) || isTerminal(it.code))
                set(it.col, it.row, { occupant: "structure", code: it.code });
            else if (isAnimal(it.code)) set(it.col, it.row, { occupant: "animal", code: it.code, ref: it.id });
        }
        for (const it of placedItems) {
            if (it === skipRef || it.id === skipRef) continue;
            if (it.col == null || it.row == null) continue;
            const info = SHOP[it.code];
            if (info?.vehicle && !isCargoPlane(it.code))
                set(it.col, it.row, { occupant: "vehicle", code: it.code, ref: it.id });
        }
        for (const [wid, p] of plantsModel) {
            if (wid === skipRef) continue;
            if (p.col == null || p.row == null) continue;
            set(p.col, p.row, { occupant: "plant", ref: wid });
        }
        // Cargo plane: parked occupant on its runway cell (blocks other
        // placement, selectable/movable in Arrange, never routed).
        for (const it of placedItems) {
            if (it === skipRef || it.id === skipRef) continue;
            if (it.col == null || it.row == null || !isCargoPlane(it.code)) continue;
            set(it.col, it.row, { occupant: "cargo", code: it.code, ref: it.id });
        }
        // Farm crops reserve the whole final footprint from day one.
        for (const crop of farmCrops) {
            if (!farmCropLive(crop)) continue;
            for (const spot of farmCellsForCrop(crop))
                set(spot.col, spot.row, { occupant: "farm", code: farmCropCode(crop), ref: crop.id });
        }
        return cells;
    }
    // One shared cells map for every crosswalk (was computeCells() per
    // crosswalk — O(crosswalks x items+plants) on every edit). The map
    // includes each crosswalk's own flag, so `claimed` distinguishes "my
    // flag on a valid road" from a duplicate on the same cell. Moves update
    // the shared map in place so later crosswalks see the new layout.
    function reconcileCrosswalkPlacements(cells = computeCells()) {
        const claimed = new Set();
        for (const it of placedItems) {
            if (it.code !== "crosswalk" || it.col == null || it.row == null) continue;
            const key = cellKey(it.col, it.row);
            const current = cells.get(key);
            if (current?.surface === "road" && !claimed.has(key)) {
                claimed.add(key);
                continue;
            }
            const alternatives = [...cells.entries()]
                .filter(([candidateKey, cell]) => cell.surface === "road" && !cell.crosswalk && !claimed.has(candidateKey))
                .map(([candidateKey]) => {
                    const [col, row] = candidateKey.split(":").map(Number);
                    return { col, row, distance: Math.abs(col - it.col) + Math.abs(row - it.row) };
                })
                .sort((a, b) => a.distance - b.distance);
            if (!alternatives.length) continue;
            const oldKey = key;
            it.col = alternatives[0].col;
            it.row = alternatives[0].row;
            claimed.add(cellKey(it.col, it.row));
            // Keep the shared map truthful: clear the old flag unless
            // another crosswalk still sits there, flag the new cell.
            if (!placedItems.some((p) => p !== it && p.code === "crosswalk" &&
                cellKey(p.col, p.row) === oldKey)) {
                const old = cells.get(oldKey);
                if (old) delete old.crosswalk;
            }
            const dest = cells.get(cellKey(it.col, it.row));
            if (dest) dest.crosswalk = true;
            cb.itemMoved(it.id, it.col, it.row, it.rotation || 0);
        }
    }

    // Find the free cell nearest a preferred origin (expanding-ring scan).
    const HARD = [
        "road",
        "trail",
        "sidewalk",
        "rail",
        "monorail",
        "monorailbridge",
        "crossing",
        "fence",
        "runway",
        "roundabout",
        "water",
        "ocean",
        "beach",
        "parking",
        "roadbridge",
        "railbridge",
        "stone",
    ];
    function nearestFreeCell(prefC, prefR, cells) {
        if (!cells.get(cellKey(prefC, prefR))?.occupant && !HARD.includes(cells.get(cellKey(prefC, prefR))?.surface)) {
            return { col: prefC, row: prefR };
        }
        for (let rad = 1; rad < 200; rad++) {
            for (let dc = -rad; dc <= rad; dc++) {
                for (let dr = -rad; dr <= rad; dr++) {
                    if (Math.max(Math.abs(dc), Math.abs(dr)) !== rad) continue;
                    const c = prefC + dc,
                        r = prefR + dr;
                    const cell = cells.get(cellKey(c, r));
                    if (!cell) return { col: c, row: r };
                    if (!cell.occupant && !HARD.includes(cell.surface)) return { col: c, row: r };
                }
            }
        }
        return { col: prefC, row: prefR };
    }

    // Blocked check against a shared map: the animal's own occupant entry
    // (ref === its id) does not block itself; anything else on the home
    // cell, or a hard surface under it, does.
    function animalHomeBlocked(it, cells) {
        if (!isAnimal(it.code) || it.col == null || it.row == null) return false;
        const cell = cells.get(cellKey(it.col, it.row));
        if (!cell) return false;
        const occupant = cell.occupant && !(cell.occupant === "animal" && cell.ref === it.id);
        // A pedestrian home the learner placed on a Trail/Sidewalk is
        // valid (validPlacement allows it) — never re-home it off.
        const hard = HARD.includes(cell.surface) &&
            !(it.code === "pedestrian" && WALKWAY_SURFACES.has(cell.surface));
        return !!(occupant || hard);
    }

    // One shared cells map for every animal (was computeCells() per animal,
    // twice for a blocked one). Rehoming updates the map in place so the
    // next animal sees the freed/claimed cells. Returns the moved animals.
    function rehomeBlockedAnimals(cells = computeCells()) {
        const moved = [];
        for (const it of placedItems) {
            if (!animalHomeBlocked(it, cells)) continue;
            const oldKey = cellKey(it.col, it.row);
            const spot = nearestFreeCell(it.col, it.row, cells);
            it.col = spot.col;
            it.row = spot.row;
            it.rotation = it.rotation || 0;
            const old = cells.get(oldKey);
            if (old?.occupant === "animal" && old.ref === it.id) {
                delete old.occupant;
                delete old.code;
                delete old.ref;
            }
            const destKey = cellKey(it.col, it.row);
            cells.set(destKey, { ...cells.get(destKey), occupant: "animal", code: it.code, ref: it.id });
            moved.push(it);
            cb.itemMoved(it.id, it.col, it.row, it.rotation || 0, { paint: it.paint || null });
        }
        return moved;
    }

    // Assign homes to words with no stored position; persist the new ones.
    function assignPlantHomes() {
        const need = [...plantsModel.entries()].filter(([, p]) => p.col == null);
        if (!need.length) return;
        const cells = computeCells();
        const newHomes = [];
        for (const [wid, p] of need) {
            const spot = nearestFreeCell(0, 0, cells);
            p.col = spot.col;
            p.row = spot.row;
            cells.set(cellKey(spot.col, spot.row), { occupant: "plant", ref: wid });
            newHomes.push({ wordId: wid, col: spot.col, row: spot.row });
        }
        cb.assignHomes(newHomes);
    }

    // Pond/fountain/cottage, animals and pedestrians are learner-placed
    // tray items: unplaced rows never reach the scene (page keeps them in
    // the tray), placed rows keep their saved home. No auto-assignment.
    assignPlantHomes();
    rehomeBlockedAnimals();

    // ── Field bounds (content bounding box + PAD rings) ─────────────────────────
    let B = { minC: 0, maxC: 0, minR: 0, maxR: 0 };
    let cols = 1,
        rows = 1,
        centerC = 0,
        centerR = 0,
        plotR = 3;
    function computeBounds(keepCenter = false) {
        const all = [];
        for (const [, p] of plantsModel) if (p.col != null) all.push([p.col, p.row]);
        for (const it of placedItems) {
            if (it.col == null) continue;
            if (isBuilding(it.code) || isSquishy(it.code) || isDecor(it.code) || it.code === "cottage") {
                for (const spot of footprintCells(it.code, it.col, it.row, it.rotation || 0))
                    all.push([spot.col, spot.row]);
            } else all.push([it.col, it.row]);
        }
        for (const crop of farmCrops)
            if (farmCropLive(crop))
                for (const spot of farmCellsForCrop(crop)) all.push([spot.col, spot.row]);
        if (!all.length) {
            B = { minC: 0, maxC: 0, minR: 0, maxR: 0 };
        } else {
            B = {
                minC: Math.min(...all.map((a) => a[0])),
                maxC: Math.max(...all.map((a) => a[0])),
                minR: Math.min(...all.map((a) => a[1])),
                maxR: Math.max(...all.map((a) => a[1])),
            };
        }
        // keepCenter: edits that grow the field by a ring must not shift the
        // world origin (that would move every plant/item and force a full
        // rebuild). The camera clamp + shadow extent follow B regardless.
        if (!keepCenter) {
            centerC = (B.minC + B.maxC) / 2;
            centerR = (B.minR + B.maxR) / 2;
        }
        cols = B.maxC + PAD - (B.minC - PAD) + 1;
        rows = B.maxR + PAD - (B.minR - PAD) + 1;
        plotR = Math.max(cols, rows) * SP * 0.6 + 1;
    }
    const worldX = (col) => (col - centerC) * SP;
    const worldZ = (row) => (row - centerR) * SP;

    // ── Sprite/texture helpers ──────────────────────────────────────────────────
    const texCache = new Map();
    const labelTextureCache = new Map();
    function streetLabelTexture(value) {
        const label =
            String(value || "YOUR STREET")
                .trim()
                .slice(0, 24)
                .toUpperCase() || "YOUR STREET";
        if (labelTextureCache.has(label)) return labelTextureCache.get(label);
        const canvas = document.createElement("canvas");
        canvas.width = 512;
        canvas.height = 128;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#287a45";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 54px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, 256, 64, 480);
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        labelTextureCache.set(label, texture);
        return texture;
    }
    function emojiTexture(emoji, dim = false) {
        const key = emoji + (dim ? ":dim" : "");
        if (texCache.has(key)) return texCache.get(key);
        const cv = document.createElement("canvas");
        cv.width = cv.height = 128;
        const ctx = cv.getContext("2d");
        ctx.font = "96px serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        if (dim) ctx.globalAlpha = 0.5;
        ctx.fillText(emoji, 64, 72);
        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace;
        texCache.set(key, tex);
        return tex;
    }
    function makeSprite(emoji, scale, dim = false) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: emojiTexture(emoji, dim), transparent: true }));
        s.scale.set(scale, scale, 1);
        return s;
    }

    // ── Dynamic layer: blocks, tracks, plants, vehicles (rebuilt on edits) ──────
    let ground = new THREE.Group(); // blocks + road/rail meshes
    let props = new THREE.Group(); // plant + vehicle sprites
    scene.add(ground);
    scene.add(props);
    let holidayLayer = new THREE.Group(); // seasonal decor, rebuilt with layout
    scene.add(holidayLayer);
    let farmLayer = new THREE.Group(); // farm crops (own layer: not placed items)
    scene.add(farmLayer);
    const farmGroups = new Map(); // crop id -> group in farmLayer
    let farmBadges = []; // ripe badge sprites { sprite, baseY, phase }
    let farmStageSig = ""; // stage signature, for the slow growth re-check
    let cargoFlight = null; // sale animation state (see flyCargoPlane)
    let seaplane = null; // { group, run, key } — Harbour Air, ocean-run only
    let holidayAnim = []; // { obj, phase, kind: "bob"|"spin"|"twinkle", baseY }
    let plantSprites = []; // plant: { group, baseY, phase, wordId, due, pop?, dropEntry? } | drop: { sprite, baseY, phase, drop:true }
    let vehicleSprites = []; // { group, id, code, phase } — 3D voxel models
    let attractionModels = []; // { group, code, phase } — animated playset landmarks
    let squishyModels = []; // { group, inner, id, code, big, phase, state, parts } — rebuilt each layout
    // Squishy animation state persists across layout rebuilds (keyed by item
    // id) so breathing phase, sleep and spring motion don't reset on edits.
    const squishyState = new Map();
    let gardenTime = 0; // seconds, advanced in tick() (clock is created later)
    function squishyStateFor(id, code) {
        let st = squishyState.get(id);
        if (!st) {
            const now = gardenTime;
            st = {
                squash: 0,
                vel: 0,
                phase: Math.random() * Math.PI * 2,
                lastTouch: now,
                asleep: false,
                held: false,
                purrAt: 0,
                meowAt: now + 14 + Math.random() * 22, // first idle meow
                blinkAt: now + 2 + Math.random() * 3,
                earAt: now + 3 + Math.random() * 5,
                tailAt: now + 2 + Math.random() * 4,
                stretchAt: now + 16 + Math.random() * 20,
                stretchT: -1,
                nibbleAt: now + 5 + Math.random() * 7,
                nibbleT: -1,
                zzzAt: 0,
            };
            squishyState.set(id, st);
        }
        return st;
    }
    // Capped particle pool (hearts/sparkles on tap, Zzz while the cat sleeps).
    // Sprites live in the scene (not props) so layout rebuilds don't kill them;
    // objects are reused — no per-frame allocation.
    const PARTICLE_CAP = 60;
    const particles = [];
    function spawnParticles(x, y, z, emojis, count, spread = 0.55, rise = 0.85, size = 1) {
        for (let i = 0; i < count; i++) {
            let pt = particles.find((q) => q.life <= 0);
            if (!pt) {
                if (particles.length >= PARTICLE_CAP) return;
                pt = { sprite: makeSprite(emojis[0], 0.42), life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0 };
                pt.sprite.visible = false;
                scene.add(pt.sprite);
                particles.push(pt);
            }
            pt.sprite.material.map = emojiTexture(emojis[i % emojis.length]);
            pt.sprite.material.needsUpdate = true;
            pt.maxLife = pt.life = 0.9 + Math.random() * 0.5;
            pt.sprite.position.set(
                x + (Math.random() - 0.5) * spread,
                y + Math.random() * 0.25,
                z + (Math.random() - 0.5) * spread,
            );
            pt.vx = (Math.random() - 0.5) * 0.45;
            pt.vy = rise * (0.8 + Math.random() * 0.45);
            pt.vz = (Math.random() - 0.5) * 0.45;
            const sc = (0.34 + Math.random() * 0.22) * size;
            pt.sprite.scale.set(sc, sc, 1);
            pt.sprite.material.opacity = 1;
            pt.sprite.visible = true;
        }
    }
    function updateParticles(dt) {
        for (const pt of particles) {
            if (pt.life <= 0) continue;
            pt.life -= dt;
            if (pt.life <= 0) {
                pt.sprite.visible = false;
                continue;
            }
            pt.sprite.position.x += pt.vx * dt;
            pt.sprite.position.y += pt.vy * dt;
            pt.sprite.position.z += pt.vz * dt;
            pt.sprite.material.opacity = Math.min(1, pt.life / (pt.maxLife * 0.45));
        }
    }
    let plantTops = []; // creature landing spots
    let cottageSpot = null;
    let trafficLights = []; // { headV, headH } — 3-lamp heads, refreshed each build
    let lightCells = new Set(); // cellKeys of 4-way light-controlled road junctions
    let stopCells = new Set(); // cellKeys of 3-arm stop-sign junctions
    let crossingSignals = []; // { l1, l2, gate, key } at level-crossing cells
    let runwayLights = []; // blinking blue runway edge lights
    let stationRailCells = new Set(); // rail cells next to a station (trains dwell here)
    let stationRoadCells = new Set(); // road cells next to a station (buses dwell here)
    let stationMonorailCells = new Set(); // monorail cells next to a monorail station
    // Vehicles drive the connected track network. State persists across rebuilds
    // (keyed by item id) so editing elsewhere doesn't reset them. ein/eout are the
    // cell-step directions {dc,dr} entering/leaving the current cell; p is 0..1
    // progress across it; hx/hz is the last heading (for facing while parked).
    let currentCells = new Map(); // latest occupancy map (for neighbour lookups)
    let bridgeElev = new Map(); // bridgeElevation(currentCells), refreshed in buildGround
    const vehicleState = new Map(); // id → { c, r, ein, eout, p, sound, hx, hz, dwell, stopAt }
    const VSPEED = 1.25; // cells per second
    const LANE = 0.16; // keep-right lateral offset (cars only)
    const stopLineP = (code) => (code === "bus" || code === "doubledeckerbus" || code === "icecreamtruck" ? 0.52 : 0.6); // keep vehicle noses behind junctions
    // Canada-style signal cycle per axis: green → yellow → all-red, then the other.
    const SIG_G = 6,
        SIG_Y = 2,
        SIG_R = 1,
        SIG_CYCLE = 2 * (SIG_G + SIG_Y + SIG_R);
    let lastSig = ""; // last applied {ns,ew} state (skip redundant swaps)
    function axisStates(t) {
        const p = ((t % SIG_CYCLE) + SIG_CYCLE) % SIG_CYCLE;
        if (p < SIG_G) return { ns: "green", ew: "red" };
        if (p < SIG_G + SIG_Y) return { ns: "yellow", ew: "red" };
        if (p < SIG_G + SIG_Y + SIG_R) return { ns: "red", ew: "red" };
        const q = p - (SIG_G + SIG_Y + SIG_R);
        if (q < SIG_G) return { ns: "red", ew: "green" };
        if (q < SIG_G + SIG_Y) return { ns: "red", ew: "yellow" };
        return { ns: "red", ew: "red" };
    }
    const canGo = (states, d) => (d.dr !== 0 ? states.ns : states.ew) === "green";
    const dirKey = (d) => `${d.dc},${d.dr}`;
    const vehicleSurface = (code) => SHOP[code]?.vehicle || null; // 'road' | 'rail' | 'runway' | 'water'
    const vehicleRideY = (code) =>
        code === "monorailtrain"
            ? TOP + 0.42
            : code === "train" || code === "traincar"
              ? TOP + 0.27
              : code === "privatejet"
                ? TOP + 0.14
                : TOP + 0.115;
    // A car drives road OR crossing; a train drives rail OR crossing (the Level
    // Crossing tile belongs to both networks — Decision #10 stays one-surface).
    // Runways are separate airport surfaces and only jets use them.
    // Raised-bridge height for a vehicle at world (px, pz) in cell (c, r):
    // deck lift on bridges, ramp lift on bank approaches, 0 elsewhere.
    // pitch is the deck gradient along the heading (nose-up positive).
    function vehicleBridgeLift(code, c, r, px, pz, hx = 1, hz = 0) {
        const net = vehicleSurface(code);
        const info = bridgeElev.get(cellKey(c, r))?.[net];
        if (!info) return { lift: 0, pitch: 0 };
        return {
            lift: bridgeLiftAt(info, px - worldX(c), pz - worldZ(r)),
            pitch: Math.atan((info.slope || 0) * (hx * info.dc + hz * info.dr)),
        };
    }
    const carriesCell = cellCarries; // pure helper above, bridge overlays included
    function trackNeighbours(c, r, vehSurf) {
        const here = currentCells.get(cellKey(c, r));
        if (here?.roundaboutCenter) return [];
        const out = [];
        for (const [dc, dr] of [
            [0, -1],
            [0, 1],
            [1, 0],
            [-1, 0],
        ]) {
            const next = currentCells.get(cellKey(c + dc, r + dr));
            if (carriesCell(next, vehSurf) && !next?.roundaboutCenter) out.push({ c: c + dc, r: r + dr });
        }
        return out;
    }
    function sameRailNetwork(a, b) {
        if (!a || !b) return false;
        const start = cellKey(a.c, a.r);
        const goal = cellKey(b.c, b.r);
        if (start === goal) return true;
        if (!carriesCell(currentCells.get(start), "rail") || !carriesCell(currentCells.get(goal), "rail"))
            return false;
        const seen = new Set([start]);
        const q = [a];
        for (let i = 0; i < q.length; i++) {
            const cur = q[i];
            for (const n of trackNeighbours(cur.c, cur.r, "rail")) {
                const k = cellKey(n.c, n.r);
                if (seen.has(k)) continue;
                if (k === goal) return true;
                seen.add(k);
                q.push(n);
            }
        }
        return false;
    }
    const runwayAt = (cells, c, r) => cells.get(cellKey(c, r))?.surface === "runway";
    function runwaySpan(c, r, cells, axis) {
        if (!runwayAt(cells, c, r)) return { len: 0, index: 0, startC: c, startR: r, endC: c, endR: r, axis };
        const dc = axis === "x" ? 1 : 0,
            dr = axis === "z" ? 1 : 0;
        let startC = c,
            startR = r,
            endC = c,
            endR = r;
        while (runwayAt(cells, startC - dc, startR - dr)) {
            startC -= dc;
            startR -= dr;
        }
        while (runwayAt(cells, endC + dc, endR + dr)) {
            endC += dc;
            endR += dr;
        }
        const len = Math.max(Math.abs(endC - startC), Math.abs(endR - startR)) + 1;
        const index = Math.max(Math.abs(c - startC), Math.abs(r - startR));
        return { axis, len, index, startC, startR, endC, endR, key: `${axis}:${startC}:${startR}:${endC}:${endR}` };
    }
    function runwayInfo(c, r, cells = currentCells) {
        const x = runwaySpan(c, r, cells, "x");
        const z = runwaySpan(c, r, cells, "z");
        const best = x.len >= z.len ? x : z;
        return { ...best, active: best.len >= 10 };
    }
    function runwayTakeoffAnchor(seg, nearC, nearR) {
        const dStart = Math.abs(seg.startC - nearC) + Math.abs(seg.startR - nearR);
        const dEnd = Math.abs(seg.endC - nearC) + Math.abs(seg.endR - nearR);
        return dStart <= dEnd ? { c: seg.startC, r: seg.startR, dir: 1 } : { c: seg.endC, r: seg.endR, dir: -1 };
    }
    function nearestValidRunway(c, r, cells = currentCells) {
        let best = null;
        for (const [key, cell] of cells) {
            if (cell.surface !== "runway") continue;
            const [cc, rr] = key.split(":").map(Number);
            const seg = runwayInfo(cc, rr, cells);
            if (!seg.active) continue;
            const anchor = runwayTakeoffAnchor(seg, c, r);
            const dist = Math.abs(anchor.c - c) + Math.abs(anchor.r - r);
            if (!best || dist < best.dist) best = { ...anchor, seg, dist };
        }
        return best;
    }
    function validRunwaySegments(cells = currentCells) {
        const out = [];
        const seen = new Set();
        for (const [key, cell] of cells) {
            if (cell.surface !== "runway") continue;
            const [c, r] = key.split(":").map(Number);
            const seg = runwayInfo(c, r, cells);
            if (!seg.active || seen.has(seg.key)) continue;
            seen.add(seg.key);
            out.push(seg);
        }
        return out;
    }
    function nearestRunwayCell(c, r, cells = currentCells) {
        let best = null;
        for (const [key, cell] of cells) {
            if (cell.surface !== "runway") continue;
            const [cc, rr] = key.split(":").map(Number);
            const distance = Math.abs(cc - c) + Math.abs(rr - r);
            if (!best || distance < best.distance) best = { c: cc, r: rr, distance };
        }
        return best;
    }
    function runwayEndpoint(seg, dir = 1) {
        const fromStart = dir >= 0;
        const sc = fromStart ? seg.startC : seg.endC;
        const sr = fromStart ? seg.startR : seg.endR;
        const ec = fromStart ? seg.endC : seg.startC;
        const er = fromStart ? seg.endR : seg.startR;
        const sx = worldX(sc),
            sz = worldZ(sr),
            ex = worldX(ec),
            ez = worldZ(er);
        const d = Math.hypot(ex - sx, ez - sz) || 1;
        return { seg, dir, sc, sr, ec, er, sx, sz, ex, ez, fx: (ex - sx) / d, fz: (ez - sz) / d, len: d };
    }
    const runwayLandingEndKey = (seg, dir) => `${seg.key}:${dir >= 0 ? "end" : "start"}`;
    function chooseJetRoute(fromC, fromR) {
        const segs = validRunwaySegments(currentCells);
        const dep = nearestValidRunway(fromC, fromR, currentCells);
        if (!dep || !segs.length) return null;
        const takeoffStartKey = runwayLandingEndKey(dep.seg, -dep.dir);
        const landingOptions = segs.flatMap((seg) => [
            { seg, dir: 1 },
            { seg, dir: -1 },
        ]);
        const preferred =
            landingOptions.length > 2
                ? landingOptions.filter((opt) => runwayLandingEndKey(opt.seg, opt.dir) !== takeoffStartKey)
                : landingOptions;
        const options = preferred.length ? preferred : landingOptions;
        const picked = options[Math.floor(Math.random() * options.length)];
        const arrSeg = picked.seg;
        const arrDir = picked.dir;
        const takeoff = runwayEndpoint(dep.seg, dep.dir);
        const landing = runwayEndpoint(arrSeg, arrDir);
        const span = Math.hypot(landing.sx - takeoff.ex, landing.sz - takeoff.ez);
        const approach = Math.max(2.2, Math.min(5.5, landing.len * 0.45));
        const reach = Math.max(10, plotR * 1.9, span * 0.75 + 8);
        const side = Math.random() < 0.5 ? 1 : -1;
        const takeSide = { x: -takeoff.fz * side, z: takeoff.fx * side };
        const landSide = { x: -landing.fz * side, z: landing.fx * side };
        const cruiseY = TOP + 5.4 + Math.min(3.0, reach * 0.11);
        const liftY = TOP + 2.5;
        const approachY = TOP + 2.0;
        const p0 = { x: takeoff.ex, y: liftY, z: takeoff.ez };
        const p3 = { x: landing.sx - landing.fx * approach, y: approachY, z: landing.sz - landing.fz * approach };
        return {
            key: `${takeoff.seg.key}:${takeoff.dir}->${landing.seg.key}:${landing.dir}:${Math.random().toString(36).slice(2)}`,
            takeoff,
            landing,
            approach,
            p0,
            p1: {
                x: p0.x + takeoff.fx * reach + takeSide.x * reach * 0.78,
                y: cruiseY,
                z: p0.z + takeoff.fz * reach + takeSide.z * reach * 0.78,
            },
            p2: {
                x: p3.x - landing.fx * reach + landSide.x * reach * 0.78,
                y: cruiseY,
                z: p3.z - landing.fz * reach + landSide.z * reach * 0.78,
            },
            p3,
        };
    }
    function jetRouteStillValid(route) {
        if (!route) return false;
        const keys = new Set(validRunwaySegments(currentCells).map((seg) => seg.key));
        return keys.has(route.takeoff.seg.key) && keys.has(route.landing.seg.key);
    }
    const smooth01 = (x) => {
        const t = Math.max(0, Math.min(1, x));
        return t * t * (3 - 2 * t);
    };
    function cubicPoint(a, b, c, d, t) {
        const u = 1 - t;
        return {
            x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x,
            y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y,
            z: u * u * u * a.z + 3 * u * u * t * b.z + 3 * u * t * t * c.z + t * t * t * d.z,
        };
    }
    function cubicTangent(a, b, c, d, t) {
        const u = 1 - t;
        return {
            x: 3 * u * u * (b.x - a.x) + 6 * u * t * (c.x - b.x) + 3 * t * t * (d.x - c.x),
            y: 3 * u * u * (b.y - a.y) + 6 * u * t * (c.y - b.y) + 3 * t * t * (d.y - c.y),
            z: 3 * u * u * (b.z - a.z) + 6 * u * t * (c.z - b.z) + 3 * t * t * (d.z - c.z),
        };
    }
    // Anchor/repair a vehicle's motion state onto valid track (re-route on edits).
    function reconcileVehicle(it) {
        const surf = vehicleSurface(it.code);
        const onTrack = (c, r) => carriesCell(currentCells.get(cellKey(c, r)), surf);
        const st = vehicleState.get(it.id);
        if (it.code === "privatejet") {
            const current = st && runwayInfo(st.c, st.r, currentCells);
            if (current?.active) return;
            const home = { c: st?.c ?? it.col, r: st?.r ?? it.row };
            const anchor = nearestValidRunway(home.c, home.r, currentCells);
            if (anchor) {
                vehicleState.set(it.id, {
                    c: anchor.c,
                    r: anchor.r,
                    ein: { dc: 0, dr: 0 },
                    eout: { dc: 0, dr: 0 },
                    p: 0.5,
                    sound: Math.random() * 4,
                    hx: anchor.seg.axis === "x" ? anchor.dir : 0,
                    hz: anchor.seg.axis === "z" ? anchor.dir : 0,
                    jet: null, // tick will initialize via chooseJetRoute on first frame
                });
                return;
            }
        }
        if (st && onTrack(st.c, st.r)) return;
        let anchor = { c: it.col, r: it.row };
        if (!onTrack(anchor.c, anchor.r)) {
            // nearest track cell of the right type (small expanding scan)
            outer: for (let rad = 0; rad < 60; rad++) {
                for (let dc = -rad; dc <= rad; dc++)
                    for (let dr = -rad; dr <= rad; dr++) {
                        if (Math.max(Math.abs(dc), Math.abs(dr)) !== rad) continue;
                        if (onTrack(it.col + dc, it.row + dr)) {
                            anchor = { c: it.col + dc, r: it.row + dr };
                            break outer;
                        }
                    }
            }
        }
        vehicleState.set(it.id, {
            c: anchor.c,
            r: anchor.r,
            ein: { dc: 0, dr: 0 },
            eout: { dc: 0, dr: 0 }, // parked until it finds a neighbour
            p: 0.5,
            sound: Math.random() * 4,
            hx: 1,
            hz: 0,
        });
    }

    function adjacentTrack(c, r, surface, cells) {
        const m = (s, cell) => carriesCell(cell || { surface: s }, surface) && !cell?.roundaboutCenter;
        return {
            n: m(cells.get(cellKey(c, r - 1))?.surface, cells.get(cellKey(c, r - 1))),
            s: m(cells.get(cellKey(c, r + 1))?.surface, cells.get(cellKey(c, r + 1))),
            e: m(cells.get(cellKey(c + 1, r))?.surface, cells.get(cellKey(c + 1, r))),
            w: m(cells.get(cellKey(c - 1, r))?.surface, cells.get(cellKey(c - 1, r))),
        };
    }
    function adjacentTransit(c, r, cells) {
        return {
            rail: [
                [0, -1],
                [0, 1],
                [1, 0],
                [-1, 0],
            ]
                .map(([dc, dr]) => ({ dc, dr, cell: cells.get(cellKey(c + dc, r + dr)) }))
                .filter((n) => ["rail", "crossing"].includes(n.cell?.surface)),
            monorail: [
                [0, -1],
                [0, 1],
                [1, 0],
                [-1, 0],
            ]
                .map(([dc, dr]) => ({ dc, dr, cell: cells.get(cellKey(c + dc, r + dr)) }))
                .filter((n) => carriesCell(n.cell, "monorail")),
            road: [
                [0, -1],
                [0, 1],
                [1, 0],
                [-1, 0],
            ]
                .map(([dc, dr]) => ({ dc, dr, cell: cells.get(cellKey(c + dc, r + dr)) }))
                .filter((n) => ["road", "crossing"].includes(n.cell?.surface)),
        };
    }
    function stationFacing(c, r, cells, code) {
        const adj = adjacentTransit(c, r, cells);
        const n = isMonorailStation(code) ? adj.monorail[0] : adj.rail[0] || adj.road[0];
        return n ? Math.atan2(n.dc, n.dr) : 0;
    }
    function adjacentFence(c, r, cells) {
        const m = (s) => s === "fence";
        return {
            n: m(cells.get(cellKey(c, r - 1))?.surface),
            s: m(cells.get(cellKey(c, r + 1))?.surface),
            e: m(cells.get(cellKey(c + 1, r))?.surface),
            w: m(cells.get(cellKey(c - 1, r))?.surface),
        };
    }

    // ── Connecting tiles (Phase 1 soft-style upgrade) ─────────────────────────
    // GEOMETRY ONLY: surfaces, adjacency and routing are unchanged. Every slab
    // still spans the full cell (SP) and markings use per-tile offsets that
    // line up across seams, so straight/corner/T/cross/end joins stay flush.
    function adjacentSurface(c, r, surface, cells) {
        return {
            n: cells.get(cellKey(c, r - 1))?.surface === surface,
            s: cells.get(cellKey(c, r + 1))?.surface === surface,
            e: cells.get(cellKey(c + 1, r))?.surface === surface,
            w: cells.get(cellKey(c - 1, r))?.surface === surface,
        };
    }
    const DIRV = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };

    function addRoadTile(x, z, adj, { curbs = true, highway = false, markings = true } = {}) {
        const slab = new THREE.Mesh(slabGeo, highway ? highwayMat : roadMat);
        slab.position.set(x, TOP + 0.06, z);
        slab.receiveShadow = true;
        ground.add(slab);
        const ns = adj.n || adj.s,
            ew = adj.e || adj.w,
            iso = !ns && !ew;
        const markY = TOP + 0.12;
        // Bold dashed centre line: one fat dash per arm, repeating every tile
        // so dashes stay evenly spaced and flush across seams.
        const dash = (alongZ, off) =>
            tbox(ground, alongZ ? 0.12 : 0.34, 0.035, alongZ ? 0.34 : 0.12,
                x + (alongZ ? 0 : off), markY, z + (alongZ ? off : 0), lineMat);
        const arms = !markings ? [] : iso ? ["n", "s"] : ["n", "s", "e", "w"].filter((d) => adj[d]);
        if (arms.length >= 3) tbox(ground, 0.24, 0.035, 0.24, x, markY, z, lineMat); // junction centre
        for (const dir of arms) {
            const alongZ = dir === "n" || dir === "s";
            const sign = dir === "n" || dir === "w" ? -1 : 1;
            dash(alongZ, sign * 0.27);
        }
        // White edge lines just inside the kerbs (concept-art road border).
        if (markings && (ns || iso))
            for (const ox of [-0.4, 0.4])
                tbox(ground, highway ? 0.08 : 0.055, 0.03, SP, x + ox, markY, z, PAL.sockWhite);
        if (markings && ew)
            for (const oz of [-0.4, 0.4])
                tbox(ground, SP, 0.03, highway ? 0.08 : 0.055, x, markY, z + oz, PAL.sockWhite);
        if (!curbs) return;
        // Chunky cream kerbs on unconnected edges, rounded corner caps where
        // two kerbed edges meet (junction corners read soft, not square).
        for (const dir of ["n", "s", "e", "w"]) {
            if (adj[dir]) continue;
            const [dc, dr] = DIRV[dir];
            const alongZ = dc !== 0;
            tbox(ground, alongZ ? 0.11 : SP, 0.1, alongZ ? SP : 0.11,
                x + dc * 0.43, TOP + 0.13, z + dr * 0.43, stoneMat);
        }
        for (const [dx, dz, a, b] of [[-1, -1, "w", "n"], [1, -1, "e", "n"], [-1, 1, "w", "s"], [1, 1, "e", "s"]])
            if (!adj[a] && !adj[b]) tcyl(ground, 0.085, 0.11, x + dx * 0.43, TOP + 0.135, z + dz * 0.43, stoneMat);
    }
    function addTrailTile(x, z, adj, c = 0, r = 0) {
        // Sandy path: wide centre pad + arms to connected neighbours, chunky
        // stepping stones and pebble edges seeded per cell.
        const W = 0.74;
        tbox(ground, W, 0.1, W, x, TOP + 0.06, z, trailMat);
        for (const dir of ["n", "s", "e", "w"]) {
            if (!adj[dir]) continue;
            const [dc, dr] = DIRV[dir];
            tbox(ground, dc ? 0.5 : W, 0.1, dr ? 0.5 : W, x + dc * 0.25, TOP + 0.06, z + dr * 0.25, trailMat);
        }
        const ns = adj.n || adj.s, ew = adj.e || adj.w;
        for (let i = 0; i < 3; i++) {
            const t = -0.3 + i * 0.3 + (tileHash(c, r, i) - 0.5) * 0.08;
            const side = (tileHash(c, r, i + 7) - 0.5) * 0.26;
            const sx = ew && !ns ? x + t : x + side;
            const sz = ew && !ns ? z + side : z + t;
            tball(ground, 0.14, 0.045, 0.11, sx, TOP + 0.11, sz, PAL.stoneWarm);
        }
        for (const [ox, oz] of [[-0.4, -0.4], [0.4, -0.34], [-0.36, 0.4], [0.42, 0.38]])
            if (tileHash(c + Math.round(ox * 10), r + Math.round(oz * 10), 3) > 0.4)
                tball(ground, 0.065, 0.045, 0.06, x + ox, TOP + 0.05, z + oz, PAL.gravel);
    }
    function addSidewalkTile(x, z, adj, roadAdj) {
        const slab = new THREE.Mesh(slabGeo, sidewalkMat);
        slab.position.set(x, TOP + 0.07, z);
        slab.receiveShadow = true;
        ground.add(slab);
        // Bold paver joints on a half-tile grid — lines continue across seams.
        for (const off of [-0.25, 0, 0.25]) {
            tbox(ground, 0.028, 0.02, SP, x + off, TOP + 0.122, z, sidewalkJointMat);
            tbox(ground, SP, 0.02, 0.028, x, TOP + 0.122, z + off, sidewalkJointMat);
        }
        // Chunky rounded kerb where the sidewalk meets a road.
        for (const dir of ["n", "s", "e", "w"]) {
            if (!roadAdj[dir]) continue;
            const [dc, dr] = DIRV[dir];
            tbox(ground, dc ? 0.12 : SP, 0.12, dc ? SP : 0.12,
                x + dc * 0.425, TOP + 0.14, z + dr * 0.425, PAL.stoneWarmDk);
        }
    }
    function addCrosswalkTile(x, z, roadAdj) {
        // Wide bold zebra bars (concept art), rounded ends.
        const roadRunsNorthSouth = roadAdj.n || roadAdj.s;
        for (const offset of [-0.36, -0.18, 0, 0.18, 0.36]) {
            const w = roadRunsNorthSouth ? 0.13 : 0.92;
            const d = roadRunsNorthSouth ? 0.92 : 0.13;
            const ox = roadRunsNorthSouth ? offset : 0;
            const oz = roadRunsNorthSouth ? 0 : offset;
            tbox(ground, w, 0.04, d, x + ox, TOP + 0.13, z + oz, PAL.sockWhite);
            const ex = roadRunsNorthSouth ? 0 : 0.46, ez = roadRunsNorthSouth ? 0.46 : 0;
            tball(ground, 0.065, 0.025, 0.065, x + ox - ex, TOP + 0.13, z + oz - ez, PAL.sockWhite);
            tball(ground, 0.065, 0.025, 0.065, x + ox + ex, TOP + 0.13, z + oz + ez, PAL.sockWhite);
        }
    }
    function addRoundaboutTile(x, z, cell, adj) {
        if (cell.roundaboutCenter) {
            // Big fountain centrepiece on a flower-ringed grass island.
            tcyl(ground, 0.52, 0.09, x, TOP + 0.1, z, PAL.stoneWarmDk); // kerb ring
            const island = new THREE.Mesh(unitCylGeo, grassMat);
            island.scale.set(0.5, 0.18, 0.5);
            island.userData.sharedGeometry = true;
            island.position.set(x, TOP + 0.16, z);
            island.castShadow = true;
            island.receiveShadow = true;
            ground.add(island);
            tcyl(ground, 0.37, 0.1, x, TOP + 0.28, z, PAL.stoneWarm); // basin rim
            tcyl(ground, 0.32, 0.07, x, TOP + 0.31, z, PAL.fwater); // water
            tcyl(ground, 0.06, 0.3, x, TOP + 0.46, z, PAL.stoneWarmDk);
            tcyl(ground, 0.17, 0.07, x, TOP + 0.62, z, PAL.stoneWarm); // upper basin
            tball(ground, 0.13, 0.1, 0.13, x, TOP + 0.74, z, PAL.fwater); // spray crown
            for (let i = 0; i < 6; i++) {
                const a = (i / 6) * Math.PI * 2;
                tball(ground, 0.04, 0.07, 0.04, x + Math.cos(a) * 0.16, TOP + 0.64, z + Math.sin(a) * 0.16, PAL.fwater);
            }
            for (let i = 0; i < 12; i++) {
                const a = (i / 12) * Math.PI * 2;
                tball(ground, 0.06, 0.055, 0.06, x + Math.cos(a) * 0.43, TOP + 0.27, z + Math.sin(a) * 0.43,
                    [PAL.bloom, PAL.bloomY, PAL.bloomW][i % 3]);
            }
            return;
        }
        addRoadTile(x, z, adj, { markings: false }); // plain ring, no dash grid
    }
    function addRailTile(x, z, adj, skipTies = false) {
        const dirs = ["n", "s", "e", "w"].filter((d) => adj[d]);
        const corner = dirs.length === 2 && (adj.n || adj.s) && (adj.e || adj.w);
        const ns = adj.n || adj.s,
            ew = adj.e || adj.w,
            iso = !ns && !ew;
        if (corner) {
            addCurvedRailTile(x, z, dirs, skipTies);
            return;
        }
        if (!skipTies) {
            // Raised gravel bed with a lighter crown, chunky wooden sleepers.
            tbox(ground, 0.94, 0.12, 0.94, x, TOP + 0.06, z, PAL.gravel);
            for (const dir of dirs) {
                const [dc, dr] = DIRV[dir];
                tbox(ground, dc ? 0.5 : 0.94, 0.12, dr ? 0.5 : 0.94,
                    x + dc * 0.25, TOP + 0.06, z + dr * 0.25, PAL.gravel);
            }
            const tieY = TOP + 0.17;
            if (ns || iso)
                for (const oz of [-0.4, -0.2, 0, 0.2, 0.4])
                    tbox(ground, 0.84, 0.09, 0.17, x, tieY, z + oz, tieMat);
            if (ew)
                for (const ox of [-0.4, -0.2, 0, 0.2, 0.4])
                    tbox(ground, 0.17, 0.09, 0.84, x + ox, tieY, z, tieMat);
        }
        const railY = TOP + 0.25;
        const addPair = (along) => {
            for (const off of [-0.23, 0.23]) {
                tbox(ground, along === "z" ? 0.09 : SP, 0.08, along === "z" ? SP : 0.09,
                    along === "z" ? x + off : x, railY, along === "z" ? z : z + off, railMat);
            }
        };
        if (ns || iso) addPair("z");
        if (ew) addPair("x");
    }
    function addMonorailTile(x, z, adj, bridge = false, itemId = null, elev = null) {
        const trackGroup = new THREE.Group();
        trackGroup.userData.itemId = itemId;
        trackGroup.userData.noInstance = true; // tappable as an item
        const ns = adj.n || adj.s,
            ew = adj.e || adj.w,
            iso = !ns && !ew;
        const beamMat = bridge ? PAL.stoneWarm : PAL.sockWhite;
        const centerLift = elev?.center || 0;
        const tilt = Math.atan(elev?.slope || 0);
        const addBeam = (along) => {
            // Thick cream beam with a fat pink guide stripe on top and sides.
            // Bridge decks ride BRIDGE_DECK_LIFT higher and bank beams tilt
            // up the ramp so the beam is continuous into the deck.
            const slopeAlong = along === "x" ? (elev?.dc ? elev.slope : 0) : (elev?.dr ? elev.slope : 0);
            const len = SP * Math.hypot(1, slopeAlong);
            const parts = [
                tbox(trackGroup, along === "x" ? len : 0.38, 0.24, along === "z" ? len : 0.38, x, TOP + 0.72 + centerLift, z, beamMat),
                tbox(trackGroup, along === "x" ? len : 0.12, 0.08, along === "z" ? len : 0.12, x, TOP + 0.87 + centerLift, z, PAL.lampPost),
            ];
            for (const side of [-0.2, 0.2])
                parts.push(tbox(trackGroup, along === "x" ? len : 0.04, 0.09, along === "z" ? len : 0.04,
                    x + (along === "z" ? side : 0), TOP + 0.72 + centerLift, z + (along === "x" ? side : 0), PAL.lampPost));
            for (const part of parts) {
                if (along === "x" && elev?.dc) part.rotation.z = tilt * elev.dc;
                if (along === "z" && elev?.dr) part.rotation.x = -tilt * elev.dr;
            }
        };
        if (ns || iso) addBeam("z");
        if (ew) addBeam("x");
        // Big round pillars with pink caps and chunky bases. On a raised
        // bridge/ramp (elev) they move to the four deck corners, like the
        // road/rail piers: centreline pillars at ±0.38 sat in the boat
        // channel under the span. Ordinary track keeps centreline pillars.
        const pillar = (px, pz, dx, dz, r = 0.115) => {
            // Pillars stay vertical and grow with the deck/ramp height at
            // their own offset, so a raised bridge stands on tall piers.
            const lift = bridgeLiftAt(elev, dx, dz);
            tcyl(trackGroup, r, 0.62 + lift, px, TOP + (0.62 + lift) / 2, pz, PAL.stoneWarm);
            tcyl(trackGroup, r + 0.055, 0.09, px, TOP + 0.63 + lift, pz, PAL.lampPost);
            tcyl(trackGroup, r + 0.065, 0.09, px, TOP + 0.045, pz, PAL.stoneWarmDk);
        };
        if (elev) {
            for (const [ox, oz] of bridgePierPositions()) {
                pillar(x + ox, z + oz, ox, oz, BRIDGE_PIER_RADIUS);
                // Cross-arm from the corner pillar top in to the beam
                // underside (the beam is only 0.38 wide, corners sit
                // outside its footprint).
                const lift = bridgeLiftAt(elev, ox, oz);
                const arm = tbox(trackGroup, 0.62, 0.09, 0.09,
                    x + ox * 0.66, TOP + 0.58 + lift, z + oz * 0.66, PAL.stoneWarm);
                arm.rotation.y = Math.atan2(-oz, ox);
            }
        } else {
            for (const offset of [-0.38, 0.38]) {
                if (ns || iso) pillar(x, z + offset, 0, offset);
                if (ew) pillar(x + offset, z, offset, 0);
            }
        }
        trackGroup.traverse((o) => {
            if (o.isMesh) o.castShadow = true;
        });
        ground.add(trackGroup);
    }
    function addCurvedRailTile(x, z, dirs, skipTies = false) {
        const railY = TOP + 0.25;
        const gauge = 0.23;
        const vertical = dirs.includes("n") ? "n" : "s";
        const horizontal = dirs.includes("e") ? "e" : "w";
        const sx = horizontal === "e" ? 1 : -1;
        const sz = vertical === "s" ? 1 : -1;
        const corner = { x: sx * 0.5, z: sz * 0.5 };
        const a0 = sx > 0 ? Math.PI : 0;
        const a1 = sz > 0 ? -Math.PI / 2 : Math.PI / 2;
        let da = a1 - a0;
        if (da > Math.PI) da -= Math.PI * 2;
        if (da < -Math.PI) da += Math.PI * 2;
        const arcPoint = (radius, t, y = railY) => {
            const a = a0 + da * t;
            return new THREE.Vector3(x + corner.x + Math.cos(a) * radius, y, z + corner.z + Math.sin(a) * radius);
        };
        if (!skipTies) {
            // Raised gravel bed segments + chunky sleepers following the curve.
            for (const t of [0.04, 0.2, 0.36, 0.5, 0.64, 0.8, 0.96]) {
                const a = a0 + da * t;
                const p = arcPoint(0.5, t, TOP + 0.06);
                const bed = tbox(ground, 0.94, 0.12, 0.32, p.x, p.y, p.z, PAL.gravel);
                bed.rotation.y = Math.atan2(-Math.sin(a), Math.cos(a));
            }
            for (const t of [0.08, 0.27, 0.48, 0.69, 0.88]) {
                const a = a0 + da * t;
                const p = arcPoint(0.5, t, TOP + 0.17);
                const tie = tbox(ground, 0.84, 0.09, 0.17, p.x, p.y, p.z, tieMat);
                tie.rotation.y = Math.atan2(-Math.sin(a), Math.cos(a));
            }
        }
        const addRailCurve = (radius) => {
            const curve = new THREE.CatmullRomCurve3(Array.from({ length: 13 }, (_, i) => arcPoint(radius, i / 12)));
            const rail = new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.045, 8, false), railMat);
            rail.castShadow = true;
            ground.add(rail);
        };
        addRailCurve(0.5 - gauge);
        addRailCurve(0.5 + gauge);
    }
    function addRunwayTile(x, z, adj, info) {
        const slab = new THREE.Mesh(slabGeo, runwayMat);
        slab.position.set(x, TOP + 0.065, z);
        slab.receiveShadow = true;
        ground.add(slab);
        const ns = adj.n || adj.s,
            ew = adj.e || adj.w,
            iso = !ns && !ew;
        const cross = ns && ew;
        const axis = info.active ? info.axis : ns && !ew ? "z" : "x";
        const markY = TOP + 0.125;
        const addMark = (w, d, ox, oz) => tbox(ground, w, 0.035, d, x + ox, markY, z + oz, PAL.sockWhite);
        // Bold edge lines along the active axis (both axes at a crossing tile).
        if (axis === "x" || cross) for (const oz of [-0.43, 0.43]) addMark(SP, 0.065, 0, oz);
        if (axis === "z" || cross) for (const ox of [-0.43, 0.43]) addMark(0.065, SP, ox, 0);
        if (cross) {
            // No centre cross — just fat centre dashes on each axis.
            addMark(0.44, 0.11, 0, 0);
        } else if (info.active) {
            const atEnd = info.index === 0 || info.index === info.len - 1;
            if (atEnd) {
                // Threshold: wide longitudinal bars at each runway end
                // (concept art), no centre dash on the end tile.
                for (const off of [-0.27, -0.09, 0.09, 0.27])
                    if (axis === "x") addMark(0.78, 0.1, 0, off);
                    else addMark(0.1, 0.78, off, 0);
            } else if (axis === "x") addMark(0.44, 0.11, 0, 0);
            else addMark(0.11, 0.44, 0, 0);
        } else {
            if (ns || iso) addMark(0.1, 0.5, 0, 0);
            if (ew) addMark(0.5, 0.1, 0, 0);
        }
        const addLight = (ox, oz, phase) => {
            tcyl(ground, 0.035, 0.06, x + ox, TOP + 0.135, z + oz, PAL.pole);
            const lamp = tball(ground, 0.045, 0.04, 0.045, x + ox, TOP + 0.19, z + oz, PAL.sockWhite);
            lamp.userData.noInstance = true; // material blinks at night
            runwayLights.push({ lamp, phase });
        };
        if (info.active) {
            if (axis === "x") {
                addLight(0, -0.42, info.index * 0.35);
                addLight(0, 0.42, info.index * 0.35 + 0.8);
            } else {
                addLight(-0.42, 0, info.index * 0.35);
                addLight(0.42, 0, info.index * 0.35 + 0.8);
            }
        }
    }
    function addFenceTile(x, z, adj) {
        // Tall chunky white pickets with pink-capped posts toward connected
        // neighbours; an isolated tile shows a short cross.
        const iso = !adj.n && !adj.s && !adj.e && !adj.w;
        const dirs = iso ? ["e", "w"] : ["n", "s", "e", "w"].filter((d) => adj[d]);
        tcyl(ground, 0.08, 0.74, x, TOP + 0.37, z, PAL.fencePost);
        tball(ground, 0.1, 0.085, 0.1, x, TOP + 0.78, z, PAL.fenceCap);
        for (const dir of dirs) {
            const [dc, dr] = DIRV[dir];
            const alongZ = dr !== 0;
            for (const oy of [0.28, 0.56])
                tbox(ground, alongZ ? 0.06 : 0.52, 0.1, alongZ ? 0.52 : 0.06,
                    x + dc * 0.26, TOP + oy, z + dr * 0.26, PAL.fenceRail);
            for (const t of [0.13, 0.28, 0.43]) {
                const px = x + dc * t, pz = z + dr * t;
                tbox(ground, alongZ ? 0.14 : 0.065, 0.66, alongZ ? 0.065 : 0.14, px, TOP + 0.33, pz, PAL.fencePost);
                const cap = new THREE.Mesh(unitConeGeo, PAL.fencePost);
                cap.scale.set(0.09, 0.14, 0.09);
                cap.userData.sharedGeometry = true;
                cap.position.set(px, TOP + 0.72, pz);
                cap.rotation.y = Math.PI / 4;
                cap.castShadow = true;
                ground.add(cap);
            }
        }
    }
    function addOceanTile(x, z, c, r, shoreAdj) {
        // Big wave caps seeded per cell + fat foam scallops toward the beach.
        for (let i = 0; i < 3; i++) {
            const ox = (tileHash(c, r, i + 11) - 0.5) * 0.62;
            const oz = (tileHash(c, r, i + 23) - 0.5) * 0.62;
            const wave = tball(ground, 0.26, 0.045, 0.09, x + ox, TOP + 0.02, z + oz, PAL.waveLt);
            wave.rotation.y = tileHash(c, r, i + 31) * Math.PI;
        }
        for (const dir of ["n", "s", "e", "w"]) {
            if (!shoreAdj[dir]) continue;
            const [dc, dr] = DIRV[dir];
            tbox(ground, dc ? 0.15 : SP, 0.04, dr ? 0.15 : SP,
                x + dc * 0.425, TOP + 0.025, z + dr * 0.425, PAL.foam);
            for (const t of [-0.32, 0, 0.32])
                tball(ground, 0.13, 0.045, 0.13,
                    x + dc * 0.4 + (dr ? t : 0), TOP + 0.035, z + dr * 0.4 + (dc ? t : 0), PAL.foam);
        }
    }
    function addBeachTile(x, z, c, r, oceanAdj) {
        tbox(ground, SP, 0.09, SP, x, TOP + 0.045, z, beachMat); // soft sand cushion
        for (const dir of ["n", "s", "e", "w"]) {
            if (!oceanAdj[dir]) continue;
            const [dc, dr] = DIRV[dir];
            tbox(ground, dc ? 0.18 : SP, 0.045, dr ? 0.18 : SP,
                x + dc * 0.41, TOP + 0.09, z + dr * 0.41, PAL.foam);
            for (const t of [-0.3, 0, 0.3])
                tball(ground, 0.1, 0.035, 0.1,
                    x + dc * 0.36 + (dr ? t : 0), TOP + 0.095, z + dr * 0.36 + (dc ? t : 0), PAL.foam);
        }
        // Seeded shells and a starfish.
        for (let i = 0; i < 2; i++) {
            if (tileHash(c, r, i + 41) < 0.3) continue;
            const ox = (tileHash(c, r, i + 43) - 0.5) * 0.65;
            const oz = (tileHash(c, r, i + 47) - 0.5) * 0.65;
            tball(ground, 0.065, 0.035, 0.055, x + ox, TOP + 0.1, z + oz,
                i === 0 ? PAL.bloom : PAL.sockWhite);
        }
        if (tileHash(c, r, 53) > 0.65) {
            const ox = (tileHash(c, r, 59) - 0.5) * 0.5, oz = (tileHash(c, r, 61) - 0.5) * 0.5;
            for (let i = 0; i < 5; i++) {
                const a = (i / 5) * Math.PI * 2;
                tball(ground, 0.045, 0.03, 0.045, x + ox + Math.cos(a) * 0.07, TOP + 0.1, z + oz + Math.sin(a) * 0.07,
                    PAL.sockOrange);
            }
            tball(ground, 0.06, 0.045, 0.06, x + ox, TOP + 0.105, z + oz, PAL.sockOrange);
        }
    }
    function addParkingTile(x, z, adj = {}) {
        const slab = new THREE.Mesh(slabGeo, parkingMat);
        slab.position.set(x, TOP + 0.06, z);
        slab.receiveShadow = true;
        ground.add(slab);
        // Two clear bays per tile; lines repeat so rows of tiles align.
        for (const ox of [-0.48, 0, 0.48])
            tbox(ground, 0.065, 0.035, 0.86, x + ox, TOP + 0.12, z, PAL.sockWhite);
        tbox(ground, SP, 0.035, 0.065, x, TOP + 0.12, z - 0.43, PAL.sockWhite);
        tbox(ground, SP, 0.035, 0.065, x, TOP + 0.12, z + 0.43, PAL.sockWhite);
        for (const ox of [-0.24, 0.24])
            tbox(ground, 0.36, 0.1, 0.11, x + ox, TOP + 0.15, z - 0.33, PAL.stoneWarmDk); // wheel stops
        // Cream kerbs on edges that don't join another parking tile.
        for (const dir of ["n", "s", "e", "w"]) {
            if (adj[dir]) continue;
            const [dc, dr] = DIRV[dir];
            tbox(ground, dc ? 0.1 : SP, 0.1, dc ? SP : 0.1,
                x + dc * 0.44, TOP + 0.125, z + dr * 0.44, stoneMat);
        }
    }
    function addBridgeTile(x, z, adj, kind, lift = BRIDGE_DECK_LIFT, axis = null) {
        // Raised deck structure: chunky side beams and rails at deck height
        // (lift above the bank road/rail), standing on four CORNER piers.
        // Side piers clipped boats crossing under the span, and a pier
        // placed by a misread span axis clipped vehicles on the bank ramp;
        // corners clear the boat channel and the vehicle lane on every
        // axis, junction decks included. The road/rail deck surface itself
        // is rendered separately in the elevated group.
        // axis: "x" | "z" | "both" from the elevation neighbours (the span
        // direction); falls back to network adjacency for a lone deck.
        const ns = adj.n || adj.s, ew = adj.e || adj.w;
        const axes = axis === "both" ? ["z", "x"]
            : axis ? [axis]
            : [ns || !ew ? "z" : "x"];
        for (const ax of axes) {
            const alongZ = ax === "z";
            for (const t of [-0.33, 0, 0.33]) {
                const plank = tbox(ground, alongZ ? 0.92 : 0.24, 0.07, alongZ ? 0.24 : 0.92,
                    x + (alongZ ? 0 : t), TOP + lift + 0.08, z + (alongZ ? t : 0), PAL.deckWood);
                plank.castShadow = true;
            }
            for (const side of [-0.46, 0.46]) {
                const ox = alongZ ? side : 0, oz = alongZ ? 0 : side;
                const beam = tbox(ground, alongZ ? 0.13 : SP, 0.22, alongZ ? SP : 0.13, x + ox, TOP + lift + 0.03, z + oz, PAL.stoneWarm);
                beam.castShadow = true;
                tbox(ground, alongZ ? 0.08 : SP, 0.08, alongZ ? SP : 0.08, x + ox, TOP + lift + 0.42, z + oz, PAL.sockWhite);
                tbox(ground, alongZ ? 0.05 : SP, 0.05, alongZ ? SP : 0.05, x + ox, TOP + lift + 0.27, z + oz, PAL.sockWhite);
                for (const t of [-0.38, 0, 0.38])
                    tcyl(ground, 0.045, 0.34, x + ox + (alongZ ? 0 : t), TOP + lift + 0.26, z + oz + (alongZ ? t : 0), PAL.sockWhite);
            }
        }
        // Corner piers: deck underside down into the water, cap + foot.
        const pierH = lift + 0.76;
        for (const [ox, oz] of bridgePierPositions()) {
            const pier = tcyl(ground, BRIDGE_PIER_RADIUS, pierH, x + ox, TOP + lift - 0.04 - pierH / 2, z + oz, PAL.stoneWarmDk);
            pier.castShadow = true;
            tcyl(ground, 0.13, 0.1, x + ox, TOP + lift - 0.06, z + oz, PAL.stoneWarm);
            tcyl(ground, 0.12, 0.1, x + ox, TOP - 0.72, z + oz, PAL.stoneWarm);
        }
    }
    function addCrossingDeck(x, z, roadAdj, railAdj) {
        // Timber panels between/around the rails so the road reads as one
        // surface; signals/gates are added separately in buildLayout.
        const railAlongZ = railAdj.n || railAdj.s;
        for (const off of [-0.37, 0, 0.37])
            tbox(ground, railAlongZ ? 0.17 : SP, 0.06, railAlongZ ? SP : 0.17,
                x + (railAlongZ ? off : 0), TOP + 0.13, z + (railAlongZ ? 0 : off), PAL.deckWood);
    }
    function buildVehicleModel(it) {
        if (it.code === "monorailtrain") return buildMonorailTrain();
        if (it.code === "train") return buildTrain();
        if (it.code === "traincar") return buildTrainCar();
        if (it.code === "bus") return buildBus();
        if (it.code === "doubledeckerbus") return buildBus(true);
        if (it.code === "icecreamtruck") return buildIceCreamTruck();
        if (it.code === "privatejet") return buildPrivateJet(it.airline, it.coating);
        if (it.code === "ferry") return buildFerry();
        if (it.code === "boat") return buildBoat();
        if (it.code === "bike") return buildBike();
        return buildCar(it.paint || carColor(it.id));
    }

    // ── Layered build ─────────────────────────────────────────────────────────
    // The garden is built in three layers so editing one item never rebuilds
    // the world (the old full rebuild recreated ~24k meshes / 39k draw calls
    // on every place/move and lost the WebGL context on iPad):
    //   ground     — blocks, cushions, grass decor, connecting tiles, traffic.
    //                Static meshes are collapsed into InstancedMesh buckets
    //                keyed by geometry+material (a handful of draw calls).
    //   plantLayer — word plants instanced the same way, sway/bob in the
    //                vertex shader; taps pick plants by cell lookup (entityAt).
    //   props      — placed items as individual groups (buildings, squishies,
    //                vehicles…), so one item can be rebuilt/moved alone.
    // Full buildLayout() runs on load and when the field bounds change (the
    // world origin shifts). Place/move/remove/rotate go through
    // refreshAfterEdit(), which rebuilds only the ground layer (network
    // neighbours, decor suppression, traffic) plus the one edited item —
    // plants, the bulk of the garden, are untouched.
    let plantLayer = null;
    const itemGroups = new Map(); // item id -> group in props
    const plantEntries = new Map(); // wordId -> plant entry
    const swayUniform = { value: 0 };
    const plantMatCache = new Map();
    function plantMaterial(mat) {
        let m = plantMatCache.get(mat.uuid);
        if (m) return m;
        m = mat.clone();
        m.onBeforeCompile = (shader) => {
            shader.uniforms.uSwayTime = swayUniform;
            shader.vertexShader =
                "attribute vec3 aSway;\nuniform float uSwayTime;\n" +
                shader.vertexShader.replace(
                    "#include <project_vertex>",
                    `vec4 mvPosition = vec4( transformed, 1.0 );
                    #ifdef USE_INSTANCING
                        mvPosition = instanceMatrix * mvPosition;
                    #endif
                    float swayH = clamp( mvPosition.y - 0.5, 0.0, 1.8 );
                    mvPosition.x += sin( uSwayTime * 1.1 + aSway.x ) * 0.04 * aSway.y * swayH;
                    mvPosition.z += cos( uSwayTime * 0.9 + aSway.x ) * 0.027 * aSway.y * swayH;
                    mvPosition.y += sin( uSwayTime * 1.6 + aSway.x ) * aSway.z;
                    mvPosition = modelViewMatrix * mvPosition;
                    gl_Position = projectionMatrix * mvPosition;`,
                );
        };
        m.customProgramCacheKey = () => "plantSway";
        plantMatCache.set(mat.uuid, m);
        return m;
    }
    const _m4 = new THREE.Matrix4();
    const _q = new THREE.Quaternion();
    const _e = new THREE.Euler();
    const _v = new THREE.Vector3();
    const _s = new THREE.Vector3();
    function composeMatrix(x, y, z, sx = 1, sy = 1, sz = 1, rotY = 0) {
        if (!rotY) return [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, x, y, z, 1];
        _e.set(0, rotY, 0);
        _q.setFromEuler(_e);
        return new THREE.Matrix4().compose(_v.set(x, y, z), _q, _s.set(sx, sy, sz)).elements;
    }
    // Turn bucketed matrices into InstancedMeshes under `parent`.
    // buckets: Map key -> { geo, mat, cast, receive, matrices, sway? }
    function emitBuckets(parent, buckets, sway = false) {
        const meshes = new Map();
        for (const [key, b] of buckets) {
            if (!b.count) continue;
            let geo = b.geo;
            let mat = b.mat;
            if (sway) {
                geo = b.geo.clone(); // owned: carries the per-instance aSway attribute
                geo.setAttribute("aSway", new THREE.InstancedBufferAttribute(new Float32Array(b.sway), 3));
                mat = plantMaterial(b.mat);
            }
            const im = new THREE.InstancedMesh(geo, mat, b.count);
            im.instanceMatrix.array.set(b.matrices);
            im.instanceMatrix.needsUpdate = true;
            im.castShadow = !!b.cast;
            im.receiveShadow = b.receive !== false;
            im.frustumCulled = false; // instances span the whole field
            if (!sway) im.userData.sharedGeometry = true; // bucket geos are shared/cached
            parent.add(im);
            meshes.set(key, im);
        }
        return meshes;
    }
    function pushBucket(b, elements) {
        b.matrices.push(...elements);
        b.count++;
    }
    function bucketFor(buckets, geo, mat, cast = false, receive = true) {
        const key = geo.uuid + "|" + mat.uuid + "|" + (cast ? 1 : 0) + (receive ? 1 : 0);
        let b = buckets.get(key);
        if (!b) {
            b = { geo, mat, cast, receive, matrices: [], sway: [], count: 0 };
            buckets.set(key, b);
        }
        return [key, b];
    }
    // Collapse every static mesh under root into instanced buckets. Animated
    // or material-swapping subtrees opt out with userData.noInstance; glow
    // windows (material swapped at night) and transparent/label meshes stay.
    function instanceStatic(root) {
        root.updateMatrixWorld(true);
        const buckets = new Map();
        const remove = [];
        const walk = (o, skip) => {
            skip = skip || !!o.userData?.noInstance;
            if (
                o.isMesh &&
                !o.isInstancedMesh &&
                !skip &&
                !Array.isArray(o.material) &&
                !o.material?.transparent &&
                !o.userData?.glow &&
                !o.userData?.labelMaterial
            ) {
                const [, b] = bucketFor(buckets, o.geometry, o.material, o.castShadow, o.receiveShadow);
                b.matrices.push(...o.matrixWorld.elements);
                b.count++;
                remove.push(o);
            }
            for (const child of [...o.children]) walk(child, skip);
        };
        walk(root, false);
        for (const o of remove) o.removeFromParent();
        emitBuckets(root, buckets);
    }
    function applyQuality() {
        // Pixel ratio by field size on touch; shadow camera fitted to field.
        if (coarse) {
            const pr = cols * rows > 2500 ? 1.0 : 1.25;
            if (renderer.getPixelRatio() !== Math.min(window.devicePixelRatio, pr)) {
                renderer.setPixelRatio(Math.min(window.devicePixelRatio, pr));
                syncViewport();
            }
        }
        const extent = Math.max(cols, rows) * 0.72 + 4;
        const cam = sunLight.shadow.camera;
        cam.left = -extent;
        cam.right = extent;
        cam.top = extent;
        cam.bottom = -extent;
        cam.far = extent * 2.4;
        cam.updateProjectionMatrix();
        sunLight.position.set(extent * 0.45, extent * 0.75, extent * 0.3);
        renderer.shadowMap.needsUpdate = true;
    }

    // Per-cell tile templates: a connecting tile's geometry depends only on
    // its surface + neighbour mask (plus seed for trail/ocean/beach), so each
    // distinct tile is built once and then instanced by translation. Ground
    // rebuilds (surface edits) become bucket pushes, not mesh construction.
    const tileTemplates = new Map();
    // Which ground network (if any) renders elevated in this cell: bridge
    // decks and their bank ramps. The trail/sidewalk under a footbridge
    // deck stays at ground level — only its bank approaches ramp.
    function elevatedGround(cell, c, r) {
        const elev = bridgeElev.get(cellKey(c, r));
        if (!elev || !cell) return null;
        if (elev.road && (cell.surface === "road" || cell.surface === "roadbridge" || cell.bridgeSurface === "roadbridge"))
            return { net: "road", info: elev.road };
        if (elev.rail && (cell.surface === "rail" || cell.surface === "railbridge" || cell.bridgeSurface === "railbridge"))
            return { net: "rail", info: elev.rail };
        if (elev.walk && elev.walk.kind !== "deck" && (cell.surface === "trail" || cell.surface === "sidewalk"))
            return { net: "walk", info: elev.walk };
        return null;
    }
    function renderCellTiles(x, z, cell, c, r, cells) {
        // Elevated deck/ramp tiles render separately (addElevatedGroundTile)
        // so they can tilt/lift; the ground template keeps only what stays
        // at ground level (ocean under a bridge, beach, …).
        const elevated = elevatedGround(cell, c, r);
        if (!elevated && cell?.surface === "road")
            addRoadTile(x, z, adjacentTrack(c, r, "road", cells), { highway: cell.code === "highway" });
        if (!elevated && cell?.surface === "trail") addTrailTile(x, z, adjacentTrack(c, r, "trail", cells), c, r);
        if (!elevated && cell?.surface === "sidewalk")
            addSidewalkTile(x, z, adjacentTrack(c, r, "sidewalk", cells), adjacentTrack(c, r, "road", cells));
        // Plain rail at ground level; bridge decks/ramps render elevated
        // via addElevatedGroundTile instead (this line was dropped in the
        // raised-bridge rewrite, leaving plain rail as bare grass plates).
        if (!elevated && cell?.surface === "rail") addRailTile(x, z, adjacentTrack(c, r, "rail", cells));
        if (cell?.surface === "roundabout") addRoundaboutTile(x, z, cell, adjacentTrack(c, r, "road", cells));
        if (cell?.surface === "fence") addFenceTile(x, z, adjacentFence(c, r, cells));
        if (cell?.surface === "crossing") {
            addRoadTile(x, z, adjacentTrack(c, r, "road", cells), { curbs: false });
            addCrossingDeck(x, z, adjacentTrack(c, r, "road", cells), adjacentTrack(c, r, "rail", cells));
            addRailTile(x, z, adjacentTrack(c, r, "rail", cells), true);
        }
        if (cell?.surface === "parking") addParkingTile(x, z, adjacentSurface(c, r, "parking", cells));
        if (cell?.surface === "ocean")
            addOceanTile(x, z, c, r, {
                n: cells.get(cellKey(c, r - 1))?.surface === "beach",
                s: cells.get(cellKey(c, r + 1))?.surface === "beach",
                e: cells.get(cellKey(c + 1, r))?.surface === "beach",
                w: cells.get(cellKey(c - 1, r))?.surface === "beach",
            });
        if (cell?.surface === "beach") addBeachTile(x, z, c, r, adjacentSurface(c, r, "ocean", cells));
        if (!elevated && cell?.crosswalk && cell.surface === "road")
            addCrosswalkTile(x, z, adjacentTrack(c, r, "road", cells));
    }
    // Bridge deck / bank ramp tile: the ordinary road/rail/trail tile in a
    // group lifted to the deck height and tilted up the ramp, plus side
    // support skirts (ramps/links) or the piered bridge structure (decks).
    // Few cells, so direct meshes with shadows — not instanced templates.
    function addElevatedGroundTile(x, z, cell, c, r, cells) {
        const elevated = elevatedGround(cell, c, r);
        if (!elevated) return;
        const { net, info } = elevated;
        const outer = new THREE.Group();
        outer.position.set(x, TOP + info.center, z);
        const tilt = Math.atan(info.slope || 0);
        if (info.dc) outer.rotation.z = tilt * info.dc;
        if (info.dr) outer.rotation.x = -tilt * info.dr;
        const inner = new THREE.Group();
        inner.position.y = -TOP;
        // Stretch along the slope axis so the tilted tile still projects
        // a full cell onto the ground — without this the ramp fell short
        // of the deck (and of the flat bank road) by up to 0.16 cells,
        // the visible gap at the bridge mouth.
        if (info.dc) inner.scale.x = rampStretch(info.slope);
        if (info.dr) inner.scale.z = rampStretch(info.slope);
        outer.add(inner);
        const saved = ground;
        ground = inner;
        if (net === "road") {
            addRoadTile(0, 0, adjacentTrack(c, r, "road", cells), { curbs: info.kind === "ramp", highway: cell.code === "highway" });
            if (cell.crosswalk) addCrosswalkTile(0, 0, adjacentTrack(c, r, "road", cells));
        } else if (net === "rail") {
            addRailTile(0, 0, adjacentTrack(c, r, "rail", cells), info.kind === "deck");
        } else if (cell.surface === "trail") {
            addTrailTile(0, 0, adjacentTrack(c, r, "trail", cells), c, r);
        } else {
            addSidewalkTile(0, 0, adjacentTrack(c, r, "sidewalk", cells), adjacentTrack(c, r, "road", cells));
        }
        ground = saved;
        outer.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        ground.add(outer);
        if (info.kind === "deck") {
            // Span axis from elevation neighbours (deck/ramp/link cells of
            // this network), so a parallel side road cannot flip the deck
            // structure across the vehicle lane.
            const elevAt = (dc, dr) => bridgeElev.get(cellKey(c + dc, r + dr))?.[net];
            const spanX = !!(elevAt(1, 0) || elevAt(-1, 0));
            const spanZ = !!(elevAt(0, 1) || elevAt(0, -1));
            const axis = spanX && spanZ ? "both" : spanX ? "x" : spanZ ? "z" : null;
            addBridgeTile(x, z, adjacentTrack(c, r, net, cells), net, BRIDGE_DECK_LIFT, axis);
        } else {
            // Seam aprons: even stretched, the ramp slab's top corner
            // insets from the seam by slabThickness/2·sin(tilt), leaving
            // a wedge gap against the deck / flat bank tile. A flat plate
            // at each seam height, reaching 0.02 over the seam and 0.2
            // back over the ramp, fills the wedge flush.
            if (info.slope) {
                const surfTop = net === "rail" || cell.surface === "sidewalk" ? 0.12 : 0.11;
                const apronMat = net === "road" ? (cell.code === "highway" ? highwayMat : roadMat)
                    : net === "rail" ? PAL.gravel
                    : cell.surface === "sidewalk" ? sidewalkMat : trailMat;
                for (const s of [1, -1]) {
                    const edgeLift = info.center + s * info.slope / 2;
                    const inset = 0.5 - 0.09; // plate centre from cell centre
                    const apron = tbox(ground,
                        info.dc ? 0.22 : 0.96, 0.05, info.dr ? 0.22 : 0.96,
                        x + info.dc * s * inset,
                        TOP + edgeLift + surfTop - 0.025,
                        z + info.dr * s * inset,
                        apronMat);
                    apron.castShadow = true;
                    apron.receiveShadow = true;
                }
            }
            // Support skirts under both edges of the ramp/link, tilted with
            // the deck and reaching below ground so no gap shows.
            const alongX = info.dc !== 0 || (info.kind === "link" && adjacentTrack(c, r, net === "walk" ? "trail" : net, cells).e);
            const len = Math.hypot(1, info.slope || 0) + 0.04;
            const h = info.center + 0.85;
            for (const side of [-0.43, 0.43]) {
                const skirt = tbox(ground,
                    alongX ? len : 0.1, h, alongX ? 0.1 : len,
                    x + (alongX ? 0 : side), TOP + info.center / 2 - 0.32, z + (alongX ? side : 0),
                    PAL.stoneWarmDk);
                skirt.castShadow = true;
                if (info.dc) skirt.rotation.z = tilt * info.dc;
                if (info.dr) skirt.rotation.x = -tilt * info.dr;
            }
        }
    }
    function cellTileTemplate(cell, c, r, cells) {
        const mask = (a) => (a.n ? 8 : 0) | (a.s ? 4 : 0) | (a.e ? 2 : 0) | (a.w ? 1 : 0);
        const surf = cell.surface;
        const elev = elevatedGround(cell, c, r);
        let key = surf + "|" + (cell.code || "") + "|" + (cell.crosswalk ? 1 : 0) + "|" + (cell.roundaboutCenter ? 1 : 0)
            + "|" + (cell.bridgeSurface || "")
            + (elev ? `|elev:${elev.net}:${elev.info.kind}:${elev.info.center}:${elev.info.slope}:${elev.info.dc},${elev.info.dr}` : "");
        if (["road", "roadbridge", "crossing", "roundabout"].includes(surf) || cell.bridgeSurface === "roadbridge")
            key += "|r" + mask(adjacentTrack(c, r, "road", cells));
        if (["rail", "railbridge", "crossing"].includes(surf) || cell.bridgeSurface === "railbridge")
            key += "|t" + mask(adjacentTrack(c, r, "rail", cells));
        if (surf === "trail") key += "|p" + mask(adjacentTrack(c, r, "trail", cells)) + "|" + c + "," + r;
        if (surf === "sidewalk")
            key += "|s" + mask(adjacentTrack(c, r, "sidewalk", cells)) + "r" + mask(adjacentTrack(c, r, "road", cells));
        if (surf === "fence") key += "|f" + mask(adjacentFence(c, r, cells));
        if (surf === "parking") key += "|k" + mask(adjacentSurface(c, r, "parking", cells));
        if (surf === "ocean" || surf === "beach")
            key += "|o" + mask(adjacentSurface(c, r, surf === "ocean" ? "beach" : "ocean", cells)) + "|" + c + "," + r;
        let tpl = tileTemplates.get(key);
        if (tpl) return tpl;
        const saved = ground;
        ground = new THREE.Group();
        renderCellTiles(0, 0, cell, c, r, cells);
        ground.updateMatrixWorld(true);
        tpl = [];
        ground.traverse((o) => {
            if (o.isMesh && !Array.isArray(o.material) && !o.material?.transparent)
                tpl.push({
                    geo: o.geometry,
                    mat: o.material,
                    cast: o.castShadow,
                    receive: o.receiveShadow,
                    elements: [...o.matrixWorld.elements],
                });
        });
        ground = saved;
        tileTemplates.set(key, tpl);
        return tpl;
    }
    // Grass cushion geometry/materials and per-cell grass decoration are
    // deterministic, so cache their templates across ground rebuilds: a
    // surface edit then re-pushes bucket matrices instead of rebuilding
    // hundreds of tiny decor groups (and leaking their geometries, which
    // instanced buckets never dispose). Decor template parts are stored in
    // cell-local space and translated on push, like cellTileTemplate.
    let cushionTemplates = null; // [{geo, mat}] by checker parity
    const grassDecorTemplates = new Map(); // "c:r" -> [{geo, mat, elements}] | null
    function grassDecorTemplate(c, r) {
        const key = cellKey(c, r);
        if (grassDecorTemplates.has(key)) return grassDecorTemplates.get(key);
        if (grassDecorTemplates.size > 8000) grassDecorTemplates.clear();
        const decor = buildGrassDecoration(THREE, c, r);
        let tpl = null;
        if (decor) {
            decor.updateMatrixWorld(true);
            tpl = [];
            decor.traverse((o) => {
                if (o.isMesh) tpl.push({ geo: o.geometry, mat: o.material, elements: [...o.matrixWorld.elements] });
            });
        }
        grassDecorTemplates.set(key, tpl);
        return tpl;
    }
    function buildGround() {
        disposeGroup(ground);
        ground = new THREE.Group();
        scene.add(ground);
        runwayLights = [];
        const cells = currentCells;
        bridgeElev = bridgeElevation(cells);
        const buckets = new Map();
        const decorDensity = cols * rows > 1600 ? 0.5 : 1; // cap decor on huge fields
        const dirtB = bucketFor(buckets, blockGeo, dirtMat)[1];
        const waterB = bucketFor(buckets, blockGeo, waterMat)[1];
        const oceanB = bucketFor(buckets, blockGeo, oceanMat)[1];
        const plateBs = new Map();
        const plateFor = (mat) => {
            if (!plateBs.has(mat)) plateBs.set(mat, bucketFor(buckets, unitBoxGeo, mat)[1]);
            return plateBs.get(mat);
        };
        if (!cushionTemplates)
            cushionTemplates = [0, 1].map((parity) => {
                const m = buildGrassCushion(THREE, parity, 0);
                return { geo: m.geometry, mat: m.material };
            });
        const cushionBs = cushionTemplates.map((t) => bucketFor(buckets, t.geo, t.mat, false, true)[1]);
        for (let r = B.minR - PAD; r <= B.maxR + PAD; r++) {
            for (let c = B.minC - PAD; c <= B.maxC + PAD; c++) {
                const cell = cells.get(cellKey(c, r));
                const x = worldX(c),
                    z = worldZ(r);
                // Block: instanced dirt box + instanced top plate (was a
                // 6-material box = up to 6 draw calls per cell).
                if (cell?.surface === "water" || cell?.surface === "ocean") {
                    pushBucket(cell.surface === "water" ? waterB : oceanB, composeMatrix(x, 0, z));
                } else {
                    const top =
                        cell?.surface === "beach"
                            ? beachMat
                            : cell?.surface === "parking"
                              ? parkingMat
                              : cell?.surface === "stone"
                                ? stoneMat
                                : (r + c) & 1
                                  ? grassMat
                                  : grassMatAlt;
                    pushBucket(dirtB, composeMatrix(x, -0.01, z, 1, 0.98, 1));
                    pushBucket(plateFor(top), composeMatrix(x, TOP - 0.01, z, SP, 0.02, SP));
                }
                if (!cell?.surface || cell.surface === "grass") {
                    pushBucket(cushionBs[(c + r) & 1], composeMatrix(x, TOP, z));
                    if (!cell?.occupant && tileHash(c, r, 99) < decorDensity) {
                        const tpl = grassDecorTemplate(c, r);
                        if (tpl)
                            for (const part of tpl) {
                                const [, db] = bucketFor(buckets, part.geo, part.mat, false, true);
                                const el = part.elements;
                                db.matrices.push(
                                    el[0], el[1], el[2], el[3], el[4], el[5], el[6], el[7],
                                    el[8], el[9], el[10], el[11], el[12] + x, el[13] + TOP, el[14] + z, el[15],
                                );
                                db.count++;
                            }
                    }
                }
                const monorailSurface =
                    cell?.monorailSurface || (MONORAIL_SURFACES.has(cell?.surface) ? cell.surface : null);
                if (monorailSurface)
                    addMonorailTile(
                        x,
                        z,
                        adjacentTrack(c, r, "monorail", cells),
                        monorailSurface === "monorailbridge",
                        cell.monorailItemId,
                        bridgeElev.get(cellKey(c, r))?.monorail || null,
                    );
                if (cell?.surface === "runway") {
                    addRunwayTile(x, z, adjacentTrack(c, r, "runway", cells), runwayInfo(c, r, cells));
                } else if (cell?.surface && cell.surface !== "grass" && cell.surface !== "water") {
                    addElevatedGroundTile(x, z, cell, c, r, cells);
                    for (const part of cellTileTemplate(cell, c, r, cells)) {
                        const [, b] = bucketFor(buckets, part.geo, part.mat, part.cast, part.receive);
                        const el = part.elements;
                        b.matrices.push(
                            el[0], el[1], el[2], el[3], el[4], el[5], el[6], el[7],
                            el[8], el[9], el[10], el[11], el[12] + x, el[13], el[14] + z, el[15],
                        );
                        b.count++;
                    }
                }
            }
        }
        emitBuckets(ground, buckets);
        // Traffic control (animated lamps/gates — excluded from instancing).
        trafficLights = [];
        lightCells = new Set();
        stopCells = new Set();
        crossingSignals = [];
        stationRailCells = new Set();
        stationRoadCells = new Set();
        stationMonorailCells = new Set();
        for (const [key, cell] of currentCells) {
            const [c, r] = key.split(":").map(Number);
            if (cell.surface === "road") {
                const arms = trackNeighbours(c, r, "road");
                if (arms.length >= 4) {
                    lightCells.add(key);
                    const lt = buildTrafficLight(arms.map((a) => ({ dc: a.c - c, dr: a.r - r })));
                    lt.group.position.set(worldX(c), TOP, worldZ(r));
                    lt.group.userData.noInstance = true;
                    ground.add(lt.group);
                    trafficLights.push(lt);
                } else if (arms.length === 3) {
                    stopCells.add(key);
                    addStopSigns(c, r, arms);
                }
            } else if (cell.surface === "crossing") {
                const cs = buildCrossingSignal(trackNeighbours(c, r, "road").map((a) => ({ c: a.c - c, r: a.r - r })));
                cs.group.position.set(worldX(c), TOP, worldZ(r));
                cs.group.userData.noInstance = true;
                ground.add(cs.group);
                crossingSignals.push({ ...cs, key, c, r });
            } else if (isStation(cell.code)) {
                for (const [dc, dr] of [
                    [0, -1],
                    [0, 1],
                    [1, 0],
                    [-1, 0],
                ]) {
                    const nk = cellKey(c + dc, r + dr);
                    const s = currentCells.get(nk)?.surface;
                    if (carriesCell(currentCells.get(nk), "rail")) stationRailCells.add(nk);
                    if (isMonorailStation(cell.code) && carriesCell(currentCells.get(nk), "monorail"))
                        stationMonorailCells.add(nk);
                    if (carriesCell(currentCells.get(nk), "road")) stationRoadCells.add(nk);
                }
            }
        }
        instanceStatic(ground);
        lastSig = ""; // force a lamp refresh next tick
        renderer.shadowMap.needsUpdate = true;
    }

    const plantTemplates = new Map(); // "level:species" -> [{geo,mat,matrix}]
    function plantTemplate(lvl, seed) {
        const key = lvl + ":" + plantSpecies(seed).name;
        let tpl = plantTemplates.get(key);
        if (tpl) return tpl;
        const g = buildPlant(lvl, seed);
        g.updateMatrixWorld(true);
        tpl = [];
        g.traverse((o) => {
            if (o.isMesh) tpl.push({ geo: o.geometry, mat: o.material, matrix: o.matrixWorld.clone() });
        });
        plantTemplates.set(key, tpl);
        return tpl;
    }
    let plantBuildToken = 0;
    // Chunked on first load for large gardens: ground + items render first,
    // plants accumulate in rAF slices (buckets emit once at the end) with a
    // small loading note, instead of blocking first frame on ~2,400 plants.
    function buildPlants(chunked = false) {
        const token = ++plantBuildToken;
        if (plantLayer) disposeGroup(plantLayer);
        plantLayer = new THREE.Group();
        scene.add(plantLayer);
        plantSprites = [];
        plantTops = [];
        plantEntries.clear();
        const buckets = new Map();
        const entries = [...plantsModel.entries()].filter(([, p]) => p.col != null);
        let note = null;
        if (chunked && entries.length > 800) {
            note = document.createElement("div");
            note.textContent = "🌱 Growing plants…";
            note.style.cssText =
                "position:absolute;left:1rem;bottom:1rem;padding:.5rem .8rem;background:#fff8;border-radius:.7rem;z-index:5;font-size:.9rem";
            canvas.parentElement?.appendChild(note);
        }
        let i = 0;
        const finish = () => {
            const meshes = emitBuckets(plantLayer, buckets, true);
            for (const entry of plantEntries.values())
                for (const part of entry.parts) part.mesh = meshes.get(part.key);
            note?.remove();
            renderer.shadowMap.needsUpdate = true;
        };
        const buildSlice = () => {
            if (token !== plantBuildToken) {
                note?.remove();
                return;
            }
            const end = chunked && entries.length > 800 ? Math.min(entries.length, i + 500) : entries.length;
            for (; i < end; i++) {
                const [wid, p] = entries[i];
                const x = worldX(p.col),
                    z = worldZ(p.row);
                const lvl = Math.min(p.level, 5);
                const phase = p.col * 0.7 + p.row * 1.3;
                const entry = {
                    wordId: wid,
                    x,
                    z,
                    baseY: TOP,
                    phase,
                    due: p.due,
                    level: lvl,
                    sparkleAt: 3 + (i % 11),
                    pop: 0,
                    parts: [],
                };
                _e.set(0, 0, p.due ? 0.24 : 0);
                _q.setFromEuler(_e);
                const plantM = new THREE.Matrix4().compose(_v.set(x, TOP, z), _q, _s.set(1, 1, 1));
                for (const part of plantTemplate(lvl, p.seed)) {
                    const [key, b] = bucketFor(buckets, part.geo, part.mat, false, true);
                    _m4.multiplyMatrices(plantM, part.matrix);
                    entry.parts.push({ key, index: b.count, matrix: [..._m4.elements] });
                    b.matrices.push(..._m4.elements);
                    b.count++;
                    b.sway.push(phase, 1, p.due ? 0.07 : 0.04);
                }
                plantEntries.set(wid, entry);
                plantSprites.push(entry);
                plantTops.push({ x, z, top: TOP + 0.55 + lvl * 0.12, wordId: wid, flower: lvl >= 2 });
                if (p.due) {
                    const drop = makeSprite("💧", 0.45);
                    drop.position.set(x, TOP + 0.8 + lvl * 0.12, z);
                    plantLayer.add(drop);
                    const dropEntry = { sprite: drop, baseY: drop.position.y, phase: i, drop: true };
                    plantSprites.push(dropEntry);
                    entry.dropEntry = dropEntry;
                }
            }
            if (i < entries.length) requestAnimationFrame(buildSlice);
            else finish();
        };
        buildSlice();
    }
    // Squash-pop one plant by rescaling its instance matrices about its base.
    function setPlantPop(entry, k) {
        const sx = 1 + k * 0.22,
            sy = 1 + k * 0.42;
        _m4.makeTranslation(entry.x, TOP, entry.z)
            .multiply(new THREE.Matrix4().makeScale(sx, sy, sx))
            .multiply(new THREE.Matrix4().makeTranslation(-entry.x, -TOP, -entry.z));
        for (const part of entry.parts) {
            if (!part.mesh) continue;
            part.mesh.setMatrixAt(
                part.index,
                new THREE.Matrix4().multiplyMatrices(_m4, new THREE.Matrix4().fromArray(part.matrix)),
            );
            part.mesh.instanceMatrix.needsUpdate = true;
        }
    }
    function movePlantInstances(entry, nx, nz, topByWordId = null) {
        const dx = nx - entry.x,
            dz = nz - entry.z;
        for (const part of entry.parts) {
            part.matrix[12] += dx;
            part.matrix[14] += dz;
            if (part.mesh) {
                part.mesh.instanceMatrix.array.set(part.matrix, part.index * 16);
                part.mesh.instanceMatrix.needsUpdate = true;
            }
        }
        entry.x = nx;
        entry.z = nz;
        if (entry.group) entry.group.position.set(nx, TOP, nz);
        if (entry.dropEntry) entry.dropEntry.sprite.position.x = nx, entry.dropEntry.sprite.position.z = nz;
        const top = topByWordId ? topByWordId.get(entry.wordId)
            : plantTops.find((t) => t.wordId === entry.wordId);
        if (top) (top.x = nx), (top.z = nz);
    }

    function addItemGroup(it, g) {
        g.traverse((o) => {
            if (o.isMesh && !o.material?.transparent) {
                o.castShadow = true;
                o.receiveShadow = true;
            }
        });
        g.userData = { ...g.userData, itemId: it.id };
        props.add(g);
        itemGroups.set(it.id, g);
        return g;
    }
    function buildOneItem(it) {
        const info = SHOP[it.code];
        if (isCargoPlane(it.code)) {
            // Parked on its runway cell, heading along the runway axis
            // (stored rotation is a manual offset from that heading).
            const g = buildCargoPlane();
            const axis = runwayInfo(it.col, it.row, currentCells).axis;
            g.position.set(worldX(it.col), TOP + 0.14, worldZ(it.row));
            g.rotation.y = (axis === "z" ? -Math.PI / 2 : 0) + Number(it.rotation || 0) * (Math.PI / 2);
            addItemGroup(it, g);
            return g;
        }
        if (info?.vehicle) {
            reconcileVehicle(it);
            const g = buildVehicleModel(it);
            const st = vehicleState.get(it.id);
            const homeLift = vehicleBridgeLift(it.code, st?.c ?? it.col, st?.r ?? it.row, worldX(st?.c ?? it.col), worldZ(st?.r ?? it.row));
            g.position.set(worldX(st?.c ?? it.col), vehicleRideY(it.code) + homeLift.lift, worldZ(st?.r ?? it.row));
            addItemGroup(it, g);
            vehicleSprites.push({ group: g, id: it.id, code: it.code, phase: Math.random() * 6 });
            return g;
        }
        if (
            !(
                isStructure(it.code) ||
                isBuilding(it.code) ||
                isDecor(it.code) ||
                isAttraction(it.code) ||
                isStation(it.code) ||
                isTower(it.code) ||
                isTerminal(it.code) ||
                isSquishy(it.code)
            )
        )
            return null;
        const x = worldX(it.col),
            z = worldZ(it.row);
        const rot = Number(it.rotation || 0) * (Math.PI / 2);
        if (isSquishy(it.code)) {
            const inner = buildSquishy(THREE, it.code, it.paint || null);
            if (!inner) return null;
            if (it.code === "squish_toast") inner.rotation.y = 0.5;
            if (it.code === "squish_cake") inner.rotation.y = -0.35;
            const group = new THREE.Group();
            group.add(inner);
            const [footWidth, footDepth] = footprintSize(it.code, it.rotation || 0);
            group.position.set(
                x - (footWidth % 2 === 0 ? SP / 2 : 0),
                TOP,
                z - (footDepth % 2 === 0 ? SP / 2 : 0),
            );
            group.rotation.y = rot;
            addItemGroup(it, group);
            group.userData.squishy = it.code;
            const fp = SHOP[it.code].footprint || [1, 1];
            const parts = {};
            inner.traverse((o) => {
                if (["earL", "earR", "eyes", "mouth", "tail", "bamboo", "glitter", "bunLid"].includes(o.name)) parts[o.name] = o;
            });
            if (parts.eyes) parts.eyesBaseY = parts.eyes.scale.y;
            if (parts.mouth) parts.mouthBaseY = parts.mouth.scale.y;
            if (parts.bamboo) parts.bambooBaseZ = parts.bamboo.rotation.z;
            if (parts.earL) parts.earLBaseZ = parts.earL.rotation.z;
            if (parts.earR) parts.earRBaseZ = parts.earR.rotation.z;
            squishyModels.push({
                group,
                inner,
                id: it.id,
                code: it.code,
                big: fp[0] * fp[1] >= 4,
                state: squishyStateFor(it.id, it.code),
                parts,
            });
            return group;
        }
        const runway = isTerminal(it.code) ? nearestRunwayCell(it.col, it.row, currentCells) : null;
        const g = isDecor(it.code)
            ? buildDecor(it.code)
            : isBuilding(it.code)
              ? buildBuilding(
                    it.code,
                    it.custom_label,
                    it.code === "mountain" ? mountainTunnelEntrances(it, currentCells) : [],
                )
              : isAttraction(it.code)
                ? buildAttraction(it.code)
                : isStation(it.code)
                  ? buildStation(isMonorailStation(it.code))
                  : isTerminal(it.code)
                    ? buildAirportTerminal(!!runway)
                    : isTower(it.code)
                      ? buildControlTower()
                      : buildStructure(it.code);
        const [footWidth, footDepth] = footprintSize(it.code, it.rotation || 0);
        g.position.set(x - (footWidth % 2 === 0 ? SP / 2 : 0), TOP, z - (footDepth % 2 === 0 ? SP / 2 : 0));
        // Orientation: every building/structure/attraction/decor turns with
        // its stored rotation. Stations, the ferry terminal and the airport
        // terminal auto-face their transit/ocean/runway neighbour and the
        // stored rotation is a manual offset from that facing (0 = auto).
        if (isBuilding(it.code) || isDecor(it.code) || isStructure(it.code) ||
            isAttraction(it.code) || isTower(it.code))
            g.rotation.y = it.code === "mountain" ? -rot : rot;
        if (isStation(it.code)) g.rotation.y = rot + stationFacing(it.col, it.row, currentCells, it.code);
        if (it.code === "ferryterminal") {
            const berthSide = hasFerryBerths(currentCells, it.col, it.row, it.rotation || 0);
            g.rotation.y =
                rot +
                (berthSide === "north"
                    ? Math.PI
                    : berthSide === "east"
                      ? Math.PI / 2
                      : berthSide === "west"
                        ? -Math.PI / 2
                        : 0);
        }
        if (isTerminal(it.code))
            g.rotation.y = rot + (runway ? Math.atan2(-(runway.c - it.col), -(runway.r - it.row)) : 0);
        addItemGroup(it, g);
        if (isAttraction(it.code) || it.code === "windsock" || it.code === "seagull" || isMonorailStation(it.code))
            attractionModels.push({ group: g, code: it.code, phase: it.col * 0.7 + it.row * 0.4 });
        if (it.code === "cottage") cottageSpot = new THREE.Vector3(x - SP / 2, TOP + 1.2, z - SP / 2);
        return g;
    }
    function removeItemGroup(id) {
        const g = itemGroups.get(id);
        if (g) {
            disposeOne(g);
            itemGroups.delete(id);
        }
        vehicleSprites = vehicleSprites.filter((v) => v.id !== id);
        squishyModels = squishyModels.filter((m) => m.id !== id);
        attractionModels = attractionModels.filter((a) => a.group !== g);
    }
    function buildItems() {
        disposeGroup(props);
        props = new THREE.Group();
        scene.add(props);
        itemGroups.clear();
        vehicleSprites = [];
        attractionModels = [];
        squishyModels = [];
        cottageSpot = null;
        const liveIds = new Set();
        const liveSquishyIds = new Set();
        for (const it of placedItems) {
            if (it.col == null) continue;
            if (SHOP[it.code]?.vehicle && !isCargoPlane(it.code)) liveIds.add(it.id);
            if (isSquishy(it.code)) liveSquishyIds.add(it.id);
            if (isAnimal(it.code)) {
                addWalker(it.code, it);
                continue;
            }
            buildOneItem(it);
        }
        for (const id of [...vehicleState.keys()]) if (!liveIds.has(id)) vehicleState.delete(id);
        for (const id of [...squishyState.keys()]) if (!liveSquishyIds.has(id)) squishyState.delete(id);
        updateNightGlow();
        if (arrange) parkMoversForArrange();
        renderer.shadowMap.needsUpdate = true;
    }
    function buildLayout() {
        resetAnimalWalkers();
        reconcileCrosswalkPlacements();
        computeBounds();
        currentCells = computeCells();
        applyQuality();
        buildGround();
        buildPlants(true);
        buildItems();
        buildFarmCrops();
        syncSeaplane();
        buildHoliday();
        if (!userChangedView) {
            dist = defaultViewDistance();
            applyCamera();
        }
    }
    // Incremental edit: bounds change (world origin shifts) is the only case
    // that needs a full rebuild. Otherwise rebuild the ground layer (cheap,
    // instanced) and just the edited item; plants are never touched.
    function refreshAfterEdit(changedItem = null) {
        const info = changedItem ? SHOP[changedItem.code] : null;
        const plan = gardenEditPlan({
            code: changedItem?.code || null,
            surface: info?.surface || null,
            crosswalk: !!info?.crosswalk,
            building: !!changedItem && isBuilding(changedItem.code),
            unknown: !changedItem,
        });
        const prevB = { ...B };
        // Crosswalk reconcile only when a road/crosswalk/roundabout edit can
        // have invalidated one, reusing its cells map as currentCells.
        let cells = null;
        if (plan.crosswalk) {
            cells = computeCells();
            reconcileCrosswalkPlacements(cells);
        }
        computeBounds(true);
        let boundsChanged =
            prevB.minC !== B.minC || prevB.maxC !== B.maxC || prevB.minR !== B.minR || prevB.maxR !== B.maxR;
        currentCells = cells || computeCells();
        // Animals whose home the edit blocked re-home against the same map
        // (no per-animal computeCells). A rehome can grow the field, so
        // bounds/cells are refreshed once if any animal actually moved.
        const rehomed = rehomeBlockedAnimals(currentCells);
        if (rehomed.length) {
            for (const it of rehomed) {
                const w = walkers.find((wk) => wk.isAnimal && wk.id === it.id);
                if (w) { w.home = { c: it.col, r: it.row }; w.region = null; }
            }
            computeBounds(true);
            boundsChanged = boundsChanged ||
                prevB.minC !== B.minC || prevB.maxC !== B.maxC || prevB.minR !== B.minR || prevB.maxR !== B.maxR;
            currentCells = computeCells();
        }
        if (boundsChanged) applyQuality();
        const groundAffecting =
            boundsChanged ||
            !changedItem ||
            info?.surface ||
            info?.crosswalk ||
            isRoundabout(changedItem.code) ||
            isStation(changedItem.code) ||
            isTower(changedItem.code) ||
            isTerminal(changedItem.code) ||
            changedItem.code === "pond" ||
            changedItem.code === "fountain";
        if (groundAffecting) buildGround();
        const rebuiltGroups = [];
        if (changedItem) {
            if (isAnimal(changedItem.code)) {
                const idx = walkers.findIndex((w) => w.isAnimal && w.id === changedItem.id);
                if (idx >= 0) {
                    disposeOne(walkers[idx].obj);
                    walkers.splice(idx, 1);
                }
                if (placedItems.includes(changedItem) && changedItem.col != null)
                    addWalker(changedItem.code, changedItem);
            } else {
                removeItemGroup(changedItem.id);
                if (placedItems.includes(changedItem) && changedItem.col != null) {
                    const g = buildOneItem(changedItem);
                    if (g) rebuiltGroups.push(g);
                }
            }
        }
        // Vehicles re-anchor only when their own network changed (the edited
        // vehicle itself already reconciled inside buildOneItem).
        if (plan.vehicleNetworks === null || plan.vehicleNetworks.length)
            for (const it of placedItems)
                if (it !== changedItem && it.col != null && SHOP[it.code]?.vehicle && !isCargoPlane(it.code) &&
                    (plan.vehicleNetworks === null || plan.vehicleNetworks.includes(vehicleSurface(it.code))))
                    reconcileVehicle(it);
        // Holiday decor rebuilds only when its inputs changed: field bounds
        // (border + hero field) or a building/cottage/lamp/round-tree edit
        // (garland attach points). Road/tile/pond/squishy edits leave the
        // existing decor standing — it may briefly overlap a new tile until
        // the next holiday-relevant edit, which beats a full-field rebuild
        // (scan + quadrant sort + hero placement) on every placement.
        if (plan.holiday || boundsChanged) buildHoliday();
        if (groundAffecting && changedItem && !isStation(changedItem.code))
            for (const it of placedItems)
                if (
                    it !== changedItem &&
                    it.col != null &&
                    (isStation(it.code) || isTerminal(it.code) || it.code === "mountain" ||
                        (isCargoPlane(it.code) && info?.surface === "runway"))
                ) {
                    removeItemGroup(it.id);
                    const g = buildOneItem(it);
                    if (g) rebuiltGroups.push(g);
                }
        // Night glow: only freshly built groups can be out of sync.
        for (const g of rebuiltGroups) updateNightGlow(g);
        if (groundAffecting) syncSeaplane();
        if (arrange) parkMoversForArrange();
        renderer.shadowMap.needsUpdate = true;
    }


    // ── Seaplane: Harbour Air visits only gardens with a 10+ ocean run ────
    function syncSeaplane() {
        const ocean = [];
        for (const [key, cell] of currentCells) {
            if (cell.surface !== "ocean") continue;
            const [c, r] = key.split(":").map(Number);
            ocean.push({ col: c, row: r });
        }
        const run = findOceanRun(ocean);
        const key = run ? `${run.axis}:${run.start.col},${run.start.row}:${run.length}` : "";
        if (seaplane && seaplane.key === key) return;
        if (seaplane) { disposeOne(seaplane.group); seaplane = null; }
        if (!run) return;
        const group = buildSeaplane();
        group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
        scene.add(group);
        seaplane = { group, run, key };
        updateSeaplane(0);
    }
    function updateSeaplane(t) {
        if (!seaplane) return;
        const { group, run } = seaplane;
        const horiz = run.axis === "x";
        const sx = worldX(run.start.col), sz = worldZ(run.start.row);
        const ex = worldX(run.end.col), ez = worldZ(run.end.row);
        const hx = horiz ? 1 : 0, hz = horiz ? 0 : 1;
        const waterY = TOP + 0.03;
        const CYCLE = 32, ph = t % CYCLE;
        // Timeline: 0-6 approach+land, 6-10 taxi, 10-17 rest on the water,
        // 17-22 takeoff, 22-32 away (hidden).
        let along, y, visible = true;
        const runLen = Math.hypot(ex - sx, ez - sz);
        if (ph < 6) { const u = ph / 6; along = -5 + u * 6; y = waterY + (1 - u) * 2.4; }
        else if (ph < 10) { const u = (ph - 6) / 4; along = 1 + u * runLen * 0.45; y = waterY; }
        else if (ph < 17) { along = 1 + runLen * 0.45; y = waterY + Math.sin(t * 1.7) * 0.03; }
        else if (ph < 22) { const u = (ph - 17) / 5; along = 1 + runLen * 0.45 + u * (runLen * 0.55 + 7); y = waterY + u * u * 3.2; }
        else { visible = false; along = 0; y = waterY; }
        group.visible = visible;
        group.position.set(sx + hx * along, y, sz + hz * along);
        group.rotation.set(0, Math.atan2(-hz, hx), 0);
    }

    // ── Farm crops: layer build, controller API, cargo sale flight ─────────
    function buildFarmCrops() {
        disposeGroup(farmLayer);
        farmLayer = new THREE.Group();
        scene.add(farmLayer);
        farmGroups.clear();
        farmBadges = [];
        const sig = [];
        for (const crop of farmCrops) {
            if (!farmCropLive(crop)) continue;
            const stage = farmStageFor(crop);
            const st = normalizeCropStage(stage);
            sig.push(`${crop.id}:${st.index}:${Math.round((stage.scaleCells || 0) * 4)}`);
            const g = buildFarmCrop(farmCropDef(farmCropCode(crop)), stage);
            const cells = farmCellsForCrop(crop);
            const colsAt = cells.map((c) => c.col), rowsAt = cells.map((c) => c.row);
            const centreCol = (Math.min(...colsAt) + Math.max(...colsAt)) / 2;
            const centreRow = (Math.min(...rowsAt) + Math.max(...rowsAt)) / 2;
            g.position.set(worldX(centreCol), TOP, worldZ(centreRow));
            g.userData = { ...g.userData, farmCropId: crop.id, crop };
            g.traverse((o) => {
                if (o.isMesh && !o.material?.transparent) {
                    o.castShadow = true;
                    o.receiveShadow = true;
                }
                if (o.userData?.farmBadge)
                    farmBadges.push({ sprite: o, baseY: o.position.y, phase: crop.col * 0.7 + farmCropRow(crop) * 1.3 });
            });
            farmLayer.add(g);
            farmGroups.set(crop.id, g);
        }
        farmStageSig = sig.join("|");
        renderer.shadowMap.needsUpdate = true;
    }
    // Re-sync cells/ground/holiday after the crop list changes: occupancy
    // drives grass-decor + holiday avoidance, bounds may grow/shrink.
    function refreshFarmScene() {
        const prevB = { ...B };
        computeBounds(true); // keep world origin: no camera jump
        const boundsChanged =
            prevB.minC !== B.minC || prevB.maxC !== B.maxC || prevB.minR !== B.minR || prevB.maxR !== B.maxR;
        currentCells = computeCells();
        const rehomed = rehomeBlockedAnimals(currentCells);
        if (rehomed.length) {
            for (const it of rehomed) {
                const w = walkers.find((wk) => wk.isAnimal && wk.id === it.id);
                if (w) { w.home = { c: it.col, r: it.row }; w.region = null; }
            }
            computeBounds(true);
            currentCells = computeCells();
        }
        if (boundsChanged) applyQuality();
        buildGround();
        buildFarmCrops();
        buildHoliday();
        renderer.shadowMap.needsUpdate = true;
    }
    function addFarmCrop(crop) {
        if (!crop) return null;
        const copy = { ...crop };
        const idx = farmCrops.findIndex((c) => String(c.id) === String(copy.id));
        if (idx >= 0) farmCrops[idx] = copy;
        else farmCrops.push(copy);
        refreshFarmScene();
        return copy;
    }
    function removeFarmCrop(id) {
        const cropId = id && typeof id === "object" ? id.id : id;
        const before = farmCrops.length;
        farmCrops = farmCrops.filter((c) => String(c.id) !== String(cropId));
        if (farmCrops.length === before) return false;
        refreshFarmScene();
        return true;
    }
    function refreshFarmCrops(crops) {
        const byId = new Map();
        for (const crop of crops || []) if (crop) byId.set(String(crop.id), { ...crop });
        farmCrops = [...byId.values()];
        refreshFarmScene();
        return farmCrops.length;
    }
    // Sale flight: the owned plane (parked group hidden) or a rented
    // temporary plane takes off from the runway (or field edge when there
    // is no runway), climbs across the sky, and returns to its parking
    // cell if owned / leaves for good if rented. Resolves when done.
    // Runs in tick() even while Arrange/shop freeze ambient animation.
    function flyCargoPlane(opts = {}) {
        if (cargoFlight) return cargoFlight.promise;
        const owned = !!opts?.owned;
        const parked = owned
            ? placedItems.find((it) => isCargoPlane(it.code) && it.col != null && it.row != null)
            : null;
        const parkedGroup = parked ? itemGroups.get(parked.id) : null;
        let start, heading;
        if (parked) {
            start = new THREE.Vector3(worldX(parked.col), TOP + 0.14, worldZ(parked.row));
            const axis = runwayInfo(parked.col, parked.row, currentCells).axis;
            heading = axis === "z" ? { hx: 0, hz: 1 } : { hx: 1, hz: 0 };
            const turn = ((Number(parked.rotation || 0) % 4) + 4) % 4;
            for (let i = 0; i < turn; i++) heading = { hx: heading.hz, hz: -heading.hx };
        } else {
            // Rented (or owned but not placed): a runway cell with no
            // occupant, nearest the field centre; else the west edge.
            let best = null;
            for (const [key, cell] of currentCells) {
                if (cell.surface !== "runway" || cell.occupant) continue;
                const [c, r] = key.split(":").map(Number);
                const dist = Math.abs(c - (B.minC + B.maxC) / 2) + Math.abs(r - (B.minR + B.maxR) / 2);
                if (!best || dist < best.dist) best = { c, r, dist };
            }
            if (best) {
                const info = runwayInfo(best.c, best.r, currentCells);
                const dir = info.index * 2 < info.len - 1 ? 1 : -1; // toward the far end
                heading = info.axis === "z" ? { hx: 0, hz: dir } : { hx: dir, hz: 0 };
                start = new THREE.Vector3(worldX(best.c), TOP + 0.14, worldZ(best.r));
            } else {
                heading = { hx: 1, hz: 0 };
                start = new THREE.Vector3(
                    worldX(B.minC - PAD) - 2, TOP + 3.2, worldZ((B.minR + B.maxR) / 2));
            }
        }
        const h = new THREE.Vector3(heading.hx, 0, heading.hz);
        const side = new THREE.Vector3(-heading.hz, 0, heading.hx);
        const span = Math.max(cols, rows);
        const cruiseY = TOP + 5.5 + Math.min(3, span * 0.08);
        const centre = new THREE.Vector3(0, cruiseY, 0);
        const at = (along, sideways, y) =>
            start.clone().addScaledVector(h, along).addScaledVector(side, sideways).setY(y);
        const points = owned
            ? [
                start.clone(),
                at(2.4, 0, start.y + 0.25),
                at(6, span * 0.08, cruiseY * 0.72),
                centre.clone().addScaledVector(side, span * 0.3),
                centre.clone().addScaledVector(h, -span * 0.34).addScaledVector(side, span * 0.18),
                at(-7, span * 0.06, cruiseY * 0.6),
                at(-2.6, 0, start.y + 0.8),
                start.clone(),
            ]
            : [
                start.clone(),
                at(2.6, 0, start.y + 0.3),
                at(6.5, span * 0.06, cruiseY * 0.75),
                at(span * 0.7 + 8, span * 0.12, cruiseY),
                at(span + 18, span * 0.16, cruiseY + 2),
            ];
        const group = buildCargoPlane();
        group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
        group.position.copy(start);
        scene.add(group);
        if (parkedGroup) parkedGroup.visible = false;
        const duration = reducedMotion ? 900 : owned ? 4600 : 3400;
        let resolveFlight;
        const promise = new Promise((resolve) => { resolveFlight = resolve; });
        cargoFlight = {
            group,
            parkedGroup,
            owned,
            curve: new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.35),
            startAt: performance.now(),
            duration,
            promise,
            resolve: resolveFlight,
            // Safety: resolve even if the tab is hidden / canvas offscreen
            // and tick() never runs the animation to completion.
            timer: setTimeout(() => finishCargoFlight(), duration + 1500),
        };
        renderer.shadowMap.needsUpdate = true;
        return promise;
    }
    function finishCargoFlight() {
        const flight = cargoFlight;
        if (!flight) return;
        cargoFlight = null;
        clearTimeout(flight.timer);
        disposeOne(flight.group);
        if (flight.parkedGroup) flight.parkedGroup.visible = true;
        renderer.shadowMap.needsUpdate = true;
        flight.resolve();
    }
    function updateCargoFlight() {
        const flight = cargoFlight;
        if (!flight) return;
        const t = (performance.now() - flight.startAt) / flight.duration;
        if (t >= 1) { finishCargoFlight(); return; }
        const u = t * t * (3 - 2 * t); // gentle roll-out / landing
        const pos = flight.curve.getPointAt(u);
        const tan = flight.curve.getTangentAt(u);
        flight.group.position.copy(pos);
        flight.group.rotation.set(
            Math.sin(u * Math.PI * (flight.owned ? 2 : 1)) * 0.16,
            Math.atan2(-tan.z, tan.x),
            Math.max(-0.45, Math.min(0.45, Math.atan2(tan.y, Math.hypot(tan.x, tan.z)))),
        );
        renderer.shadowMap.needsUpdate = true;
    }
    // ── Re-grow / water a plant (plants layer only, never a full rebuild) ────
    function growPlant(wordId, level) {
        const p = plantsModel.get(wordId);
        if (p) {
            p.level = level;
            p.due = false;
        }
        const e = plantEntries.get(wordId);
        if (!e) return;
        // Swap only this plant: zero its instanced parts, stand an individual
        // group in its place (swayed in tick). Rebuilding all ~2,400 plants
        // for one level-up was a visible hitch after every review.
        if (e.group) disposeOne(e.group);
        for (const part of e.parts) {
            if (!part.mesh) continue;
            part.mesh.instanceMatrix.array.fill(0, part.index * 16, part.index * 16 + 16);
            part.mesh.instanceMatrix.needsUpdate = true;
        }
        e.parts = [];
        const lvl = Math.min(level, 5);
        const g = buildPlant(lvl, p?.seed);
        g.position.set(e.x, TOP, e.z);
        plantLayer.add(g);
        e.group = g;
        e.level = lvl;
        e.due = false;
        e.pop = 1;
        if (e.dropEntry) {
            e.dropEntry.sprite.removeFromParent();
            e.dropEntry.sprite.material.dispose();
            const idx = plantSprites.indexOf(e.dropEntry);
            if (idx >= 0) plantSprites.splice(idx, 1);
            e.dropEntry = null;
        }
        const top = plantTops.find((t) => t.wordId === wordId);
        if (top) top.top = TOP + 0.55 + lvl * 0.12;
    }
    function waterPlant(wordId) {
        const p = plantEntries.get(wordId);
        if (p) p.pop = 1;
    }
    // Dispose one group's per-instance resources (shared mats/geos are kept).
    function disposeOne(group) {
        group.traverse((o) => {
            if (o.isInstancedMesh) o.dispose();
            if (o.geometry && o.geometry !== blockGeo && o.geometry !== slabGeo && !o.userData?.sharedGeometry)
                o.geometry.dispose();
            if (o.material?.isSpriteMaterial) o.material.dispose();
            if (o.userData?.labelMaterial || o.userData?.holMaterial) o.material.dispose();
        });
        group.removeFromParent?.();
    }

    // ── Validation ──────────────────────────────────────────────────────────────
    const isHardSurface = (s) => HARD.includes(s);
    const railNeighbour = (cell) => ["rail", "crossing", "monorail", "monorailbridge"].includes(cell?.surface);
    const roadNeighbour = (cell) =>
        ["road", "crossing", "roundabout"].includes(cell?.surface) && !cell?.roundaboutCenter;
    const occupantBlocks = (cell, kind) => {
        if (!cell?.occupant) return false;
        return !(cell.occupant === "animal" && kind !== "animal");
    };
    function validPlacement(kind, c, r, skipRef, code = null, rotation = 0, cachedCells = null) {
        const cells = cachedCells || (skipRef == null ? currentCells : computeCells(skipRef));
        const cell = cells.get(cellKey(c, r));
        if (kind === "farm") {
            const cropCode = farmCropCodeOf(code) || code;
            const spots = farmCellsFor(cropCode, c, r);
            const side = Math.round(Math.sqrt(spots.length)) || 1;
            for (const spot of spots) {
                const target = cells.get(cellKey(spot.col, spot.row));
                if (!target) continue;
                if (
                    target.occupant ||
                    target.crosswalk ||
                    target.bridgeSurface ||
                    target.monorailSurface ||
                    (target.surface && target.surface !== "grass")
                )
                    return {
                        ok: false,
                        reason: `That crop needs ${side}×${side} clear grass blocks to grow.`,
                    };
            }
            return { ok: true };
        }
        if (kind === "cargo") {
            if (cell?.surface !== "runway")
                return { ok: false, reason: "The cargo plane rests on a runway block. Build a runway first." };
            if (cell.occupant || cell.crosswalk || cell.bridgeSurface || cell.monorailSurface)
                return { ok: false, reason: "That runway block already has something on it." };
            return { ok: true };
        }
        if (kind === "roundabout") {
            for (let dc = -1; dc <= 1; dc++) {
                for (let dr = -1; dr <= 1; dr++) {
                    const target = cells.get(cellKey(c + dc, r + dr));
                    if (target?.occupant || isHardSurface(target?.surface))
                        return { ok: false, reason: "The 3x3 roundabout needs nine empty grass blocks." };
                }
            }
            return { ok: true };
        }
        if (kind === "sidewalk") {
            if (cell && (occupantBlocks(cell, kind) || isHardSurface(cell.surface)))
                return { ok: false, reason: "That block is taken." };
            const nextToRoad = [
                [0, -1],
                [0, 1],
                [1, 0],
                [-1, 0],
            ].some(([dc, dr]) => {
                const next = cells.get(cellKey(c + dc, r + dr));
                return roadNeighbour(next) || next?.surface === "roadbridge" || next?.bridgeSurface === "roadbridge";
            });
            return nextToRoad ? { ok: true } : { ok: false, reason: "A sidewalk must touch a road." };
        }
        if (kind === "squishy") {
            // Whole footprint on clear grass/flat ground: no hard surface
            // (water/road/rail/runway/crossing/…), no monorail overhead, no
            // crosswalk, and no other occupant (no stacking). A roaming
            // animal's home cell is allowed — it re-homes after the drop.
            for (const spot of footprintCells(code, c, r, rotation)) {
                const target = cells.get(cellKey(spot.col, spot.row));
                if (!target) continue;
                if (
                    (target.occupant && target.occupant !== "animal") ||
                    isHardSurface(target.surface) ||
                    target.monorailSurface ||
                    target.crosswalk ||
                    (target.surface && target.surface !== "grass")
                )
                    return { ok: false, reason: "Squishies need clear grass blocks for their whole footprint." };
            }
            return { ok: true };
        }
        if (kind === "decor") {
            // Footprint on grass, plus any extra surfaces the item allows
            // (duck on water, footbridge over a trail, lamp by a sidewalk…).
            const allowed = new Set(["grass", ...(SHOP[code]?.decorSurfaces || [])]);
            for (const spot of footprintCells(code, c, r, rotation)) {
                const target = cells.get(cellKey(spot.col, spot.row));
                if (!target) continue;
                if (
                    (target.occupant && target.occupant !== "animal") ||
                    target.crosswalk ||
                    target.bridgeSurface ||
                    (target.monorailSurface && !["duck", "footbridge"].includes(code)) ||
                    (target.surface && !allowed.has(target.surface))
                )
                    return {
                        ok: false,
                        reason: code === "footbridge"
                            ? "A footbridge spans ocean, trail, sidewalk or beach — both ends need clear ground."
                            : "That decor needs clear ground for its whole footprint.",
                    };
            }
            return { ok: true };
        }
        if (kind === "building") {
            for (const spot of footprintCells(code, c, r, rotation)) {
                const target = cells.get(cellKey(spot.col, spot.row));
                const tunnelSurface = code === "mountain" && ["road", "rail"].includes(target?.surface);
                if (
                    target &&
                    ((target.occupant && target.occupant !== "animal") ||
                        (isHardSurface(target.surface) && !tunnelSurface))
                )
                    return { ok: false, reason: "The whole building footprint needs clear grass blocks." };
            }
            if (code === "ferryterminal" && !hasFerryBerths(cells, c, r, rotation))
                return { ok: false, reason: "The ferry terminal needs three ocean blocks together along one side." };
            return { ok: true };
        }
        if (kind === "plant" || kind === "track" || kind === "animal") {
            const trackSurface = SHOP[code]?.surface;
            const wantsMonorail = kind === "track" && MONORAIL_SURFACES.has(trackSurface);
            const wantsRoadOrRail = kind === "track" && ["road", "rail"].includes(trackSurface);
            const tunnelTrack =
                wantsRoadOrRail &&
                cell?.occupant === "structure" &&
                cell.code === "mountain" &&
                !cell.surface;
            const hasMonorail = !!cell?.monorailSurface || MONORAIL_SURFACES.has(cell?.surface);
            const overlapsCompatibleTrack =
                (wantsMonorail && ["road", "rail", "crossing", "roadbridge", "railbridge"].includes(cell?.surface)) ||
                (wantsRoadOrRail && hasMonorail);
            // Ocean can be laid under an existing (legacy) bridge deck, or
            // under a footbridge, turning it into a bridge-over-ocean.
            const oceanUnderBridge =
                ["ocean", "water"].includes(trackSurface) &&
                (!!cell?.bridgeSurface || ["roadbridge", "railbridge"].includes(cell?.surface));
            const duplicateMonorail = wantsMonorail && hasMonorail;
            if (
                cell &&
                ((occupantBlocks(cell, kind) && !tunnelTrack && !oceanUnderBridge) ||
                    (isHardSurface(cell.surface) && !overlapsCompatibleTrack && !oceanUnderBridge) ||
                    duplicateMonorail)
            ) {
                return {
                    ok: false,
                    reason:
                        cell.occupant === "plant"
                            ? "Move the plant on that block first."
                            : cell.occupant === "animal"
                              ? "Move the animal on that block first."
                              : "That block is taken.",
                };
            }
            return { ok: true };
        }
        if (kind === "station") {
            if (cell && (occupantBlocks(cell, kind) || isHardSurface(cell.surface)))
                return { ok: false, reason: "That block is taken." };
            const nextToTransit = [
                [0, -1],
                [0, 1],
                [1, 0],
                [-1, 0],
            ].some(([dc, dr]) => {
                const next = cells.get(cellKey(c + dc, r + dr));
                return isMonorailStation(code)
                    ? carriesCell(next, "monorail")
                    : ["rail", "crossing"].includes(next?.surface) || roadNeighbour(next);
            });
            if (!nextToTransit)
                return {
                    ok: false,
                    reason: isMonorailStation(code)
                        ? "A monorail station goes beside monorail track. Lay track next to it first."
                        : "A station goes beside a road or rail. Lay one next to it first.",
                };
            return { ok: true };
        }
        if (kind === "bridge") {
            // Bridge deck overlays an ocean block (ocean stays underneath);
            // monorail bridge may also overlay road/rail. Legacy grass
            // placement beside ocean still works as a bank approach.
            const onWater = ["ocean", "water", "beach"].includes(cell?.surface);
            const monorailOverlay =
                code === "monorailbridge" &&
                (onWater || ["road", "rail", "crossing", "roadbridge", "railbridge"].includes(cell?.surface)
                    || !!cell?.bridgeSurface);
            const bridgeOverlay = BRIDGE_SURFACES.has(SHOP[code]?.surface) && onWater;
            const duplicateMonorail =
                code === "monorailbridge" && (!!cell?.monorailSurface || MONORAIL_SURFACES.has(cell?.surface));
            if (
                cell &&
                (occupantBlocks(cell, kind) ||
                    cell.bridgeSurface ||
                    (isHardSurface(cell.surface) && !monorailOverlay && !bridgeOverlay) ||
                    duplicateMonorail)
            )
                return { ok: false, reason: "That block is taken." };
            const nextToOcean = [
                [0, -1],
                [0, 1],
                [1, 0],
                [-1, 0],
            ].some(([dc, dr]) => ["ocean", "water"].includes(cells.get(cellKey(c + dc, r + dr))?.surface));
            return onWater || nextToOcean
                ? { ok: true }
                : { ok: false, reason: "Place a bridge on ocean blocks, connecting the banks." };
        }
        if (kind === "crosswalk") {
            if (cell?.surface !== "road")
                return { ok: false, reason: "A crosswalk must overlay a road tile." };
            if (cell.crosswalk) return { ok: false, reason: "That road tile already has a crosswalk." };
            return { ok: true };
        }
        if (kind === "pedestrian") {
            if (
                cell &&
                (occupantBlocks(cell, kind) ||
                    (isHardSurface(cell.surface) && !WALKWAY_SURFACES.has(cell.surface)))
            )
                return { ok: false, reason: "Place the pedestrian on open ground, a Trail, or a Sidewalk." };
            return { ok: true };
        }
        if (kind === "boat") {
            if (cell?.surface !== "ocean") return { ok: false, reason: "A boat needs an ocean block." };
            // Raised bridge decks clear the mast — boats may sit/sail under them.
            if (occupantBlocks(cell, kind))
                return { ok: false, reason: "That ocean block already has something on it." };
            return { ok: true };
        }
        if (kind === "tower") {
            if (cell && (occupantBlocks(cell, kind) || isHardSurface(cell.surface)))
                return { ok: false, reason: "The control tower needs an empty grass block." };
            return { ok: true };
        }
        if (kind === "terminal") {
            if (cell && (occupantBlocks(cell, kind) || isHardSurface(cell.surface)))
                return { ok: false, reason: "The airport terminal needs an empty grass block." };
            if (!nearestRunwayCell(c, r, cells))
                return { ok: false, reason: "Build a runway before placing the terminal." };
            return { ok: true };
        }
        if (kind === "structure") {
            // Whole footprint clear (cottage 2x2; pond/fountain stay 1x1).
            // An animal home cell is allowed — it re-homes after the drop.
            for (const spot of footprintCells(code, c, r, rotation)) {
                const target = cells.get(cellKey(spot.col, spot.row));
                if (target && ((target.occupant && target.occupant !== "animal")
                    || isHardSurface(target.surface) || target.bridgeSurface || target.crosswalk))
                    return { ok: false, reason: code === "cottage"
                        ? "The cottage needs four clear grass blocks (2×2)."
                        : "That block is taken." };
            }
            return { ok: true };
        }
        if (kind === "attraction") {
            // Footprint attractions (roller coaster 4x3) need every cell clear;
            // 1x1 attractions keep the single-cell check. Moving/rotating an
            // existing coaster validates the new footprint the same way.
            for (const spot of footprintCells(code, c, r, rotation)) {
                const target = cells.get(cellKey(spot.col, spot.row));
                if (target && ((target.occupant && target.occupant !== "animal") || isHardSurface(target.surface) || target.monorailSurface))
                    return { ok: false, reason: code === "rollercoaster"
                        ? "The roller coaster needs a clear 4×3 area (3×4 rotated)."
                        : "That playground block is taken." };
            }
            return { ok: true };
        }
        if (kind === "car") {
            if (!carriesCell(cell, "road"))
                return { ok: false, reason: "A car needs a road. Place a road there first." };
            if (occupantBlocks(cell, kind)) return { ok: false, reason: "That road already has something on it." };
            return { ok: true };
        }
        if (kind === "train") {
            const trainTrack = SHOP[code]?.vehicle || "rail";
            if (!carriesCell(cell, trainTrack))
                return {
                    ok: false,
                    reason:
                        trainTrack === "monorail"
                            ? "A monorail train needs monorail track."
                            : "A train needs a rail. Place a rail there first.",
                };
            if (occupantBlocks(cell, kind)) return { ok: false, reason: "That track already has something on it." };
            return { ok: true };
        }
        if (kind === "jet") {
            if (!carriesCell(cell, "runway")) return { ok: false, reason: "A private jet needs runway blocks." };
            if (!runwayInfo(c, r, cells).active)
                return { ok: false, reason: "Build a straight runway of at least 10 connected blocks first." };
            if (occupantBlocks(cell, kind)) return { ok: false, reason: "That runway already has something on it." };
            return { ok: true };
        }
        if (kind === "car" && cell?.surface === "parking") {
            if (occupantBlocks(cell, kind)) return { ok: false, reason: "That parking space is occupied." };
            return { ok: true };
        }
        return { ok: false, reason: "Cannot place that here." };
    }
    function kindOf(code) {
        const info = SHOP[code];
        if (isFarmSeed(code)) return "farm";
        if (isCargoPlane(code)) return "cargo";
        if (code === "pedestrian") return "pedestrian";
        if (info?.animal) return "animal";
        if (isSquishy(code)) return "squishy";
        if (isDecor(code)) return "decor";
        if (isBuilding(code)) return "building";
        if (isStructure(code)) return "structure";
        if (info?.station) return "station";
        if (info?.monorailStation) return "station";
        if (info?.tower) return "tower";
        if (info?.terminal) return "terminal";
        if (code === "roundabout") return "roundabout";
        if (code === "sidewalk") return "sidewalk";
        if (code === "boat") return "boat";
        if (code === "crosswalk") return "crosswalk";
        if (isAttraction(code)) return "attraction";
        if (["roadbridge", "railbridge", "monorailbridge"].includes(code)) return "bridge";
        if (info?.surface) return "track";
        if (code === "bus") return "car";
        if (info?.vehicle === "road") return "car";
        if (info?.vehicle === "rail") return "train";
        if (info?.vehicle === "monorail") return "train";
        if (info?.vehicle === "runway") return "jet";
        if (info?.vehicle === "water") return "boat";
        return "track";
    }

    // ── Decorations & creatures (sky critters + the free-roaming gnome) ─────────
    const creatures = []; // wandering sky critters (voxel models)
    const walkers = []; // ground wanderers — gnome free-roams; animals obey fences
    let groupTarget = null;

    function addDecoration(code) {
        const info = SHOP[code];
        if (!info || info.layer === "theme" || info.type === "hint") return;
        if (info.placeable || info.station) return; // tray-placed items handled in layout
        if (code === "gnome" || info.walk) return addWalker(code);
        if (info.layer === "sky") {
            const kind = code === "bees" ? "bee" : code === "bird" ? "bird" : "butterfly";
            const obj = buildCritter(kind);
            const c = {
                obj,
                kind,
                pos: new THREE.Vector3(
                    (Math.random() - 0.5) * plotR,
                    3 + Math.random() * 2,
                    (Math.random() - 0.5) * plotR,
                ),
                target: new THREE.Vector3(),
                state: "fly",
                timer: 0,
                speed: 0.9 + Math.random() * 0.5,
                flap: Math.random() * 6,
                soundCd: 2 + Math.random() * 5,
            };
            obj.position.copy(c.pos);
            scene.add(obj);
            creatures.push(c);
            pickBehavior(c);
        }
    }

    function randomFieldPoint() {
        return new THREE.Vector3(
            (Math.random() - 0.5) * Math.max(1, cols - 1) * SP,
            TOP,
            (Math.random() - 0.5) * Math.max(1, rows - 1) * SP,
        );
    }
    const colFromWorld = (x) => Math.round(x / SP + centerC);
    const rowFromWorld = (z) => Math.round(z / SP + centerR);
    function randomPointInCell(c, r) {
        return new THREE.Vector3(
            worldX(c) + (Math.random() - 0.5) * 0.56,
            TOP,
            worldZ(r) + (Math.random() - 0.5) * 0.56,
        );
    }

    function reachableAnimalCells(home) {
        if (!home) return null;
        const minC = B.minC - PAD,
            maxC = B.maxC + PAD,
            minR = B.minR - PAD,
            maxR = B.maxR + PAD;
        const start = cellKey(home.c, home.r);
        if (currentCells.get(start)?.surface === "fence") return new Set();
        const seen = new Set([start]);
        const q = [{ c: home.c, r: home.r }];
        for (let i = 0; i < q.length; i++) {
            const cur = q[i];
            for (const [dc, dr] of [
                [0, -1],
                [0, 1],
                [1, 0],
                [-1, 0],
            ]) {
                const c = cur.c + dc,
                    r = cur.r + dr;
                if (c < minC || c > maxC || r < minR || r > maxR) continue;
                const k = cellKey(c, r);
                const cellAt = currentCells.get(k);
                if (seen.has(k) || cellAt?.surface === "fence" ||
                    cellAt?.occupant === "farm" || cellAt?.occupant === "cargo") continue;
                seen.add(k);
                q.push({ c, r });
            }
        }
        return seen;
    }

    function randomAnimalPoint(w) {
        if (!w.home) return randomFieldPoint();
        w.region = reachableAnimalCells(w.home);
        const keys = [...w.region];
        if (!keys.length) return randomPointInCell(w.home.c, w.home.r);
        const [c, r] = keys[Math.floor(Math.random() * keys.length)].split(":").map(Number);
        return randomPointInCell(c, r);
    }

    function pedestrianPathNodes() {
        const nodes = new Map();
        for (const [key, cell] of currentCells) {
            if (WALKWAY_SURFACES.has(cell.surface) || cell.bridgeSurface === "footbridge") {
                const [c, r] = key.split(":").map(Number);
                nodes.set(key, { c, r });
            }
        }
        let changed;
        do {
            changed = false;
            for (const [key, cell] of currentCells) {
                if (!cell.crosswalk || cell.surface !== "road" || nodes.has(key)) continue;
                const [c, r] = key.split(":").map(Number);
                const touchesPath = [
                    [0, -1],
                    [0, 1],
                    [1, 0],
                    [-1, 0],
                ].some(([dc, dr]) => nodes.has(cellKey(c + dc, r + dr)));
                if (touchesPath) {
                    nodes.set(key, { c, r });
                    changed = true;
                }
            }
        } while (changed);
        return nodes;
    }

    function targetNextPedestrianPathCell(w) {
        const nodes = pedestrianPathNodes();
        if (!nodes.size) return false;
        if (w.home && !w.region) w.region = reachableAnimalCells(w.home);
        const available = new Map([...nodes].filter(([key]) => !w.region || w.region.has(key)));
        if (!available.size) return false;

        const setTarget = (key) => {
            const { c, r } = available.get(key);
            w.target.set(worldX(c), TOP, worldZ(r));
            w.timer = 60;
        };
        while (w.path?.length) {
            const next = w.path.shift();
            if (!available.has(next)) continue;
            setTarget(next);
            return true;
        }

        const currentKey = cellKey(colFromWorld(w.pos.x), rowFromWorld(w.pos.z));
        if (!available.has(currentKey)) {
            let nearestKey = null;
            let nearestDistance = Infinity;
            for (const [key, { c, r }] of available) {
                const distance = Math.hypot(worldX(c) - w.pos.x, worldZ(r) - w.pos.z);
                if (distance < nearestDistance) {
                    nearestKey = key;
                    nearestDistance = distance;
                }
            }
            if (!nearestKey) return false;
            setTarget(nearestKey);
            return true;
        }

        const previous = new Map([[currentKey, null]]);
        const queue = [currentKey];
        for (let i = 0; i < queue.length; i++) {
            const key = queue[i];
            const { c, r } = available.get(key);
            for (const [dc, dr] of [
                [0, -1],
                [0, 1],
                [1, 0],
                [-1, 0],
            ]) {
                const next = cellKey(c + dc, r + dr);
                if (available.has(next) && !previous.has(next)) {
                    previous.set(next, key);
                    queue.push(next);
                }
            }
        }
        const destinations = [...previous.keys()].filter((key) => key !== currentKey);
        if (!destinations.length) return false;
        let destination = destinations[Math.floor(Math.random() * destinations.length)];
        const route = [];
        while (destination !== currentKey) {
            route.unshift(destination);
            destination = previous.get(destination);
        }
        w.path = route.slice(1);
        setTarget(route[0]);
        return true;
    }

    function resetAnimalWalkers() {
        for (let i = walkers.length - 1; i >= 0; i--) {
            const w = walkers[i];
            if (!w.isAnimal) continue;
            if (w.sleepBubble) scene.remove(w.sleepBubble);
            disposeOne(w.obj);
            walkers.splice(i, 1);
        }
    }

    // Ground walkers: the gnome (sleeps at night by the cottage) + roaming animals.
    function addWalker(code, item = null) {
        const isGnome = code === "gnome";
        const home = item ? { c: item.col, r: item.row } : null;
        const obj = isGnome ? buildGnome() : buildAnimal(code, item?.id);
        if (item) obj.userData = { ...obj.userData, itemId: item.id };
        let pos;
        if (!home) pos = randomFieldPoint();
        // Animals and pedestrians spawn at the home cell the learner
        // placed (exact centre in Arrange so it is easy to grab).
        else if (arrange) pos = new THREE.Vector3(worldX(home.c), TOP, worldZ(home.r));
        else pos = randomPointInCell(home.c, home.r);
        const [minSpeed, maxSpeed] = WALKER_SPEED_RANGES[code] || [0.55, 0.8];
        const w = {
            obj,
            kind: code,
            isGnome,
            isAnimal: !!item,
            id: item?.id || null,
            home,
            region: null,
            pos,
            target: pos.clone(),
            timer: 0,
            phase: Math.random() * 6,
            speed: isGnome ? 0.5 : minSpeed + Math.random() * (maxSpeed - minSpeed),
            pathWalker: code === "pedestrian" && Math.random() < PATH_WALKER_SHARE,
            path: [],
            soundCd: 4 + Math.random() * 6,
            sleepBubble: null,
            hx: 1,
            hz: 0,
        };
        obj.position.copy(pos);
        scene.add(obj);
        walkers.push(w);
        pickWalkerTarget(w);
        if (isGnome) updateWalkerSleep();
    }
    function vehicleHomeHeading(it) {
        if (it.code === "privatejet") {
            const runway = runwayInfo(it.col, it.row, currentCells);
            if (runway?.axis === "z") return { hx: 0, hz: 1 };
            return { hx: 1, hz: 0 };
        }
        const nb = trackNeighbours(it.col, it.row, vehicleSurface(it.code));
        if (nb.length) return { hx: nb[0].c - it.col, hz: nb[0].r - it.row };
        return { hx: 1, hz: 0 };
    }
    function parkVehicleAtHome(v) {
        const it = placedItems.find((p) => p.id === v.id);
        if (!it || it.col == null || it.row == null) return;
        const h = vehicleHomeHeading(it);
        let st = vehicleState.get(v.id);
        if (!st) {
            st = {};
            vehicleState.set(v.id, st);
        }
        Object.assign(st, {
            c: it.col,
            r: it.row,
            ein: { dc: 0, dr: 0 },
            eout: { dc: 0, dr: 0 },
            p: 0.5,
            hx: h.hx,
            hz: h.hz,
            dwell: 0,
            sound: st.sound ?? Math.random() * 4,
            stopAt: null,
            signDwell: null,
            jet: null,
        });
        const parked = vehicleBridgeLift(v.code, it.col, it.row, worldX(it.col), worldZ(it.row), h.hx, h.hz);
        v.group.position.set(worldX(it.col), vehicleRideY(v.code) + parked.lift, worldZ(it.row));
        v.group.rotation.set(0, Math.atan2(-h.hz, h.hx), parked.pitch);
    }
    function parkMoversForArrange() {
        for (const v of vehicleSprites) parkVehicleAtHome(v);
        for (const w of walkers) {
            if (!w.isAnimal || !w.home) continue;
            w.pos.set(worldX(w.home.c), TOP, worldZ(w.home.r));
            w.target.copy(w.pos);
            w.hx = 1;
            w.hz = 0;
            w.timer = 0;
            w.obj.position.copy(w.pos);
            w.obj.rotation.y = Math.atan2(-w.hz, w.hx);
        }
    }
    function pickWalkerTarget(w) {
        if (w.isGnome && isNight) return;
        if (w.isGnome && cottageSpot && Math.random() < 0.28) w.target.copy(cottageSpot);
        else if (w.pathWalker && targetNextPedestrianPathCell(w)) return;
        else if (w.isAnimal) w.target.copy(randomAnimalPoint(w));
        else w.target.copy(randomFieldPoint());
        w.timer = w.isAnimal ? 5 + Math.random() * 7 : 4 + Math.random() * 5;
    }
    function updateWalkerSleep() {
        for (const w of walkers) {
            if (!w.isGnome) continue;
            if (isNight) {
                w.target.copy(cottageSpot || w.pos);
                if (!w.sleepBubble) {
                    w.sleepBubble = makeSprite("💤", 0.5, true);
                    scene.add(w.sleepBubble);
                }
            } else if (w.sleepBubble) {
                scene.remove(w.sleepBubble);
                w.sleepBubble = null;
                pickWalkerTarget(w);
            }
        }
    }
    function pickBehavior(c) {
        const roll = Math.random();
        const flowerTops = plantTops.filter((t) => t.flower);
        const wantsFlower = c.kind === "bee" || c.kind === "butterfly";
        const landingChance = wantsFlower ? 0.72 : 0.4;
        if (roll < landingChance && plantTops.length) {
            const candidates = wantsFlower && flowerTops.length ? flowerTops : plantTops;
            const t = candidates[Math.floor(Math.random() * candidates.length)];
            const orbit = wantsFlower ? 0.12 + Math.random() * 0.18 : 0;
            c.target.set(
                t.x + (Math.random() - 0.5) * orbit,
                t.top + (wantsFlower ? 0.08 : 0),
                t.z + (Math.random() - 0.5) * orbit,
            );
            c.state = wantsFlower ? "flower" : "land";
            c.timer = wantsFlower ? 3.5 + Math.random() * 3.5 : 2.5 + Math.random() * 3;
        } else if (roll < 0.6 && creatures.length > 1) {
            if (!groupTarget || Math.random() < 0.3)
                groupTarget = new THREE.Vector3(
                    (Math.random() - 0.5) * plotR,
                    2.5 + Math.random() * 2,
                    (Math.random() - 0.5) * plotR,
                );
            c.target
                .copy(groupTarget)
                .add(
                    new THREE.Vector3(
                        (Math.random() - 0.5) * 1.5,
                        (Math.random() - 0.5) * 1,
                        (Math.random() - 0.5) * 1.5,
                    ),
                );
            c.state = "group";
            c.timer = 3 + Math.random() * 3;
        } else {
            c.target.set(
                (Math.random() - 0.5) * plotR * 1.6,
                2.5 + Math.random() * 3,
                (Math.random() - 0.5) * plotR * 1.6,
            );
            c.state = "fly";
            c.timer = 3 + Math.random() * 4;
        }
    }

    // ── Speech bubbles (DOM projected to screen) ────────────────────────────────
    const layer = document.createElement("div");
    layer.className = "garden-bubbles";
    canvas.parentElement.appendChild(layer);
    const bubbles = [];
    function speak(c) {
        const el = document.createElement("div");
        el.className = "garden-bubble";
        el.textContent = PHRASES[Math.floor(Math.random() * PHRASES.length)];
        layer.appendChild(el);
        bubbles.push({ el, src: c.obj, until: ambientTime + 2.4 }); // ambient clock (tick)
        creatureSound(c.kind);
    }
    function projectBubbles(now) {
        for (let i = bubbles.length - 1; i >= 0; i--) {
            const b = bubbles[i];
            if (now > b.until) {
                b.el.remove();
                bubbles.splice(i, 1);
                continue;
            }
            const v = b.src.position
                .clone()
                .add(new THREE.Vector3(0, 0.6, 0))
                .project(camera);
            const w = canvas.clientWidth,
                h = canvas.clientHeight;
            b.el.style.left = `${(v.x * 0.5 + 0.5) * w}px`;
            b.el.style.top = `${(-v.y * 0.5 + 0.5) * h}px`;
            b.el.style.opacity = v.z < 1 ? "1" : "0";
        }
    }

    // ── Squishy animation + interaction ─────────────────────────────────────
    // Tuning mirrors the approved preview: idle breathing squash-and-stretch
    // (bigger = slower/deeper), tap = pressed squash released through a
    // damped spring that overshoots into a stretch and settles in ~1 s.
    const SQUISH = {
        breatheRate: { small: 2.4, big: 1.5 },
        breatheDepth: { small: 0.06, big: 0.045 },
        tapSquash: { small: 0.46, big: 0.4 },
        stiffness: { small: 110, big: 70 },
        damping: { small: 8, big: 6.5 },
        holdSquash: 0.34,
        catSleepAfter: 60, // seconds untouched → asleep
        meowMinGap: 9, // rate limit between any two meows
    };
    let lastMeowAt = -99;
    function catMeow(st, force = false) {
        if (gardenTime - lastMeowAt < SQUISH.meowMinGap && !force) return;
        lastMeowAt = gardenTime;
        squishySound("meow");
        if (st) st.meowAt = gardenTime + 18 + Math.random() * 30;
    }
    function tapSquishy(entry) {
        const st = entry.state;
        const wasAsleep = st.asleep;
        st.asleep = false;
        st.lastTouch = gardenTime;
        st.squash = entry.big ? SQUISH.tapSquash.big : SQUISH.tapSquash.small;
        st.vel = 0;
        if (wasAsleep) st.stretchT = 0; // wake-up stretch
        const pos = entry.group.position;
        spawnParticles(pos.x, TOP + (entry.big ? 1.5 : 0.85), pos.z, ["💗", "✨", "💖"], entry.big ? 10 : 7);
        if (entry.code === "squish_cat") catMeow(st, true);
        else squishySound(entry.big ? "boing-big" : "boing");
    }
    function updateSquishies(dt, t) {
        for (const entry of squishyModels) {
            const st = entry.state;
            const size = entry.big ? "big" : "small";
            const isCat = entry.code === "squish_cat";
            if (isCat && !st.asleep && gardenTime - st.lastTouch > SQUISH.catSleepAfter) st.asleep = true;

            // Breathing (cat slows and deepens asleep) + spring/hold squash.
            let rate = SQUISH.breatheRate[size];
            let depth = SQUISH.breatheDepth[size];
            if (st.asleep) {
                rate = 0.85;
                depth = 0.07;
            }
            const breathe = Math.sin(t * rate + st.phase) * depth;
            if (st.held) {
                // Press-and-hold: ease into a held squash; cat purrs + trembles.
                st.squash += (SQUISH.holdSquash - st.squash) * Math.min(1, dt * 10);
                st.vel = 0;
                if (isCat && gardenTime >= st.purrAt) {
                    squishySound("purr");
                    st.purrAt = gardenTime + 0.85;
                }
            } else {
                st.vel += (-SQUISH.stiffness[size] * st.squash - SQUISH.damping[size] * st.vel) * dt;
                st.squash += st.vel * dt;
                if (Math.abs(st.squash) < 0.001 && Math.abs(st.vel) < 0.01) {
                    st.squash = 0;
                    st.vel = 0;
                }
            }
            let a = breathe + st.squash;
            if (st.held && isCat) a += Math.sin(t * 46) * 0.008; // purr tremble

            // Occasional stretch/yawn (cat) — lengthens briefly, mouth opens.
            let stretch = 0;
            if (isCat && !st.asleep) {
                if (st.stretchT < 0 && gardenTime >= st.stretchAt) st.stretchT = 0;
                if (st.stretchT >= 0) {
                    st.stretchT += dt / 1.7;
                    if (st.stretchT >= 1) {
                        st.stretchT = -1;
                        st.stretchAt = gardenTime + 20 + Math.random() * 26;
                    } else stretch = Math.sin(st.stretchT * Math.PI);
                }
            }
            entry.group.scale.set(
                1 + a * 0.75 + stretch * 0.1,
                1 - a + stretch * 0.05,
                1 + a * 0.75 + stretch * 0.16,
            );

            if (isCat) {
                const parts = entry.parts;
                // Blink (or eyes shut asleep).
                let eyeScale = 1;
                if (st.asleep) eyeScale = 0.08;
                else if (gardenTime >= st.blinkAt) {
                    const bt = (gardenTime - st.blinkAt) / 0.22;
                    if (bt >= 1) st.blinkAt = gardenTime + 2.2 + Math.random() * 3.4;
                    else eyeScale = 1 - Math.sin(bt * Math.PI) * 0.92;
                }
                if (parts.eyes) parts.eyes.scale.y = (parts.eyesBaseY || 1) * eyeScale;
                // Mouth: small asleep, wide on yawn/stretch.
                if (parts.mouth)
                    parts.mouth.scale.y =
                        (parts.mouthBaseY || 1) * (st.asleep ? 0.35 : 1 + stretch * 0.55);
                // Ear twitches.
                if (!st.asleep && gardenTime >= st.earAt) {
                    const et = (gardenTime - st.earAt) / 0.45;
                    if (et >= 1) st.earAt = gardenTime + 3.5 + Math.random() * 6;
                    else {
                        const flick = Math.sin(et * Math.PI * 3) * 0.16 * (1 - et);
                        if (parts.earL) parts.earL.rotation.z = (parts.earLBaseZ || 0) + flick;
                        if (parts.earR) parts.earR.rotation.z = (parts.earRBaseZ || 0) - flick * 0.6;
                    }
                }
                // Tail-tip flicks (whole curled tail sways from its base).
                if (parts.tail) {
                    let sway = Math.sin(t * 0.9 + st.phase) * 0.05;
                    if (!st.asleep && gardenTime >= st.tailAt) {
                        const tt = (gardenTime - st.tailAt) / 0.9;
                        if (tt >= 1) st.tailAt = gardenTime + 2.5 + Math.random() * 5;
                        else sway += Math.sin(tt * Math.PI * 4) * 0.22 * (1 - tt);
                    }
                    parts.tail.rotation.y = sway;
                }
                // Rare soft idle meow; Zzz while asleep.
                if (!st.asleep && gardenTime >= st.meowAt) catMeow(st);
                if (st.asleep && gardenTime >= st.zzzAt) {
                    st.zzzAt = gardenTime + 2.6;
                    const pos = entry.group.position;
                    spawnParticles(pos.x - 0.5, TOP + 1.9, pos.z + 0.4, ["💤"], 1, 0.15, 0.42);
                }
            }
            if (entry.code === "squish_bun") {
                // Glitter twinkles (slow sparkle shimmer) and the steamer lid
                // bobs gently with the breathing / squash.
                if (entry.parts.glitter) {
                    const tw = 1 + Math.sin(t * 3.1 + st.phase * 2) * 0.06;
                    entry.parts.glitter.scale.set(tw, 1, tw);
                    entry.parts.glitter.rotation.y = Math.sin(t * 0.7 + st.phase) * 0.05;
                }
                if (entry.parts.bunLid) {
                    entry.parts.bunLid.position.y =
                        (entry.parts.bunLid.userData.baseY || 0) + Math.max(0, -a) * 0.06 + Math.sin(t * 2.4 + st.phase) * 0.008;
                    entry.parts.bunLid.rotation.x =
                        (entry.parts.bunLid.userData.baseRotX || 0) + Math.sin(t * 1.8 + st.phase) * 0.03;
                }
            }
            if (entry.code === "squish_panda" && entry.parts.bamboo) {
                // Occasional bamboo nibble: quick bobbing bursts.
                let bob = Math.sin(t * 1.1 + st.phase) * 0.02;
                if (st.nibbleT < 0 && gardenTime >= st.nibbleAt) st.nibbleT = 0;
                if (st.nibbleT >= 0) {
                    st.nibbleT += dt / 1.4;
                    if (st.nibbleT >= 1) {
                        st.nibbleT = -1;
                        st.nibbleAt = gardenTime + 6 + Math.random() * 9;
                    } else bob += Math.sin(st.nibbleT * Math.PI * 6) * 0.07 * Math.sin(st.nibbleT * Math.PI);
                }
                entry.parts.bamboo.rotation.z = (entry.parts.bambooBaseZ || 0) + bob;
            }
        }
    }

    // ── Drag-to-place / arrange ─────────────────────────────────────────────────
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const highlight = new THREE.Mesh(slabGeo, okMat);
    highlight.visible = false;
    scene.add(highlight);
    let ghost = null;
    let drag = null; // { mode:'new'|'move', code, kind, id?, wordId?, cell, moved }
    let selectedId = null;

    function cellAt(clientX, clientY) {
        // Math instead of raycasting thousands of block meshes on every
        // drag move: intersect the ground plane, round to the nearest cell.
        const pt = groundPointAt(clientX, clientY);
        if (!pt) return null;
        const col = Math.round(pt.x / SP + centerC);
        const row = Math.round(pt.z / SP + centerR);
        if (col < B.minC - PAD || col > B.maxC + PAD || row < B.minR - PAD || row > B.maxR + PAD) return null;
        return { col, row };
    }
    // Tap picking without raycasting the whole garden. Plants: walk the
    // cells the ray crosses while inside the plant height band, look each
    // up in currentCells (the occupantAt cell lookup), and box-test only
    // those candidate plants — same 0.85x1.25x0.85 hit box the old
    // 2,365-instance hit mesh used, so tap feel/occlusion is unchanged.
    // Items: keep only groups whose vertical extent passes near the ray
    // (point-to-ray distance at base/mid/top), then raycast just those.
    // Nearest of {plant box, item mesh} wins, as with the old single
    // raycast over everything.
    function entityAt(clientX, clientY) {
        const r = canvas.getBoundingClientRect();
        ndc.x = ((clientX - r.left) / r.width) * 2 - 1;
        ndc.y = -((clientY - r.top) / r.height) * 2 + 1;
        ray.setFromCamera(ndc, camera);
        const origin = ray.ray.origin;
        const dir = ray.ray.direction;

        // Plant candidate via cell lookup along the ray's height band.
        let plantHit = null; // { wordId, dist }
        if (dir.y < -1e-6) {
            const tTop = Math.max(0, (TOP + 1.25 - origin.y) / dir.y);
            const tGround = (TOP - origin.y) / dir.y;
            const seen = new Set();
            const steps = Math.max(1, Math.min(40, Math.ceil(Math.abs(tGround - tTop) * 2)));
            for (let i = 0; i <= steps; i++) {
                const t = tTop + ((tGround - tTop) * i) / steps;
                if (t < 0) continue;
                const col = Math.round((origin.x + dir.x * t) / SP + centerC);
                const row = Math.round((origin.z + dir.z * t) / SP + centerR);
                const key = cellKey(col, row);
                if (seen.has(key)) continue;
                seen.add(key);
                const cell = currentCells.get(key);
                if (cell?.occupant !== "plant") continue;
                const x = worldX(col), z = worldZ(row);
                const box = new THREE.Box3(
                    new THREE.Vector3(x - 0.425, TOP - 0.005, z - 0.425),
                    new THREE.Vector3(x + 0.425, TOP + 1.245, z + 0.425),
                );
                const pt = ray.ray.intersectBox(box, new THREE.Vector3());
                if (pt) {
                    const dist = pt.distanceTo(origin);
                    if (!plantHit || dist < plantHit.dist) plantHit = { wordId: cell.ref, dist };
                }
            }
        }

        // Item targets spatially filtered by distance from the ray.
        const byId = new Map(placedItems.map((it) => [it.id, it]));
        const nearRay = (cx, baseY, cz, height, radius) => {
            for (const fy of [0, 0.5, 1]) {
                const px = cx - origin.x, py = baseY + height * fy - origin.y, pz = cz - origin.z;
                const along = px * dir.x + py * dir.y + pz * dir.z;
                if (along < 0) continue;
                const dx = px - dir.x * along, dy = py - dir.y * along, dz = pz - dir.z * along;
                if (dx * dx + dy * dy + dz * dz <= radius * radius) return true;
            }
            return false;
        };
        const targets = [];
        const consider = (obj, it, cx, baseY, cz) => {
            if (!it) { targets.push(obj); return; }
            const [fw, fd] = footprintSize(it.code, it.rotation || 0);
            const tall = isBuilding(it.code) || isStructure(it.code) || isAttraction(it.code) ||
                isStation(it.code) || isTower(it.code) || isTerminal(it.code);
            const height = tall ? 6 : isSquishy(it.code) || isDecor(it.code) ? 2.5 : 1.5;
            const radius = Math.max(
                SHOP[it.code]?.vehicle || isCargoPlane(it.code) ? 2.2 : 1.4,
                Math.max(fw, fd) / 2 + 0.9,
            );
            if (nearRay(cx, baseY, cz, height, radius)) targets.push(obj);
        };
        for (const o of [...ground.children, ...props.children, ...farmLayer.children]) {
            if (o.userData?.farmCropId) {
                const cells = farmCellsForCrop(o.userData.crop);
                const extent = Math.max(
                    Math.max(...cells.map((c) => c.col)) - Math.min(...cells.map((c) => c.col)) + 1,
                    Math.max(...cells.map((c) => c.row)) - Math.min(...cells.map((c) => c.row)) + 1,
                );
                if (nearRay(o.position.x, TOP, o.position.z, 3, extent / 2 + 0.9)) targets.push(o);
                continue;
            }
            if (!o.userData?.itemId) continue;
            const it = byId.get(o.userData.itemId);
            if (it && SHOP[it.code]?.vehicle) consider(o, it, o.position.x, o.position.y, o.position.z);
            else if (it && it.col != null) {
                const [fw, fd] = footprintSize(it.code, it.rotation || 0);
                consider(o, it,
                    worldX(it.col) - (fw % 2 === 0 ? SP / 2 : 0), TOP,
                    worldZ(it.row) - (fd % 2 === 0 ? SP / 2 : 0));
            } else targets.push(o);
        }
        for (const w of walkers)
            if (w.isAnimal) consider(w.obj, byId.get(w.id), w.obj.position.x, w.obj.position.y, w.obj.position.z);

        const hits = targets.length ? ray.intersectObjects(targets, true) : [];
        if (hits.length && (!plantHit || hits[0].distance <= plantHit.dist)) {
            let o = hits[0].object; // walk up to the tagged group
            while (o && !(o.userData?.wordId || o.userData?.itemId || o.userData?.farmCropId)) o = o.parent;
            if (o?.userData?.farmCropId)
                return { kind: "farm", farmCropId: o.userData.farmCropId, crop: o.userData.crop };
            if (o?.userData) return o.userData;
        }
        return plantHit ? { wordId: plantHit.wordId } : null;
    }
    // What sits on a block — used as a reliable fallback when the small sprite
    // raycast misses. Skips vehicles (they roam away from their home cell).
    function occupantAt(col, row) {
        const crosswalk = placedItems.find(
            (it) => it.code === "crosswalk" && it.col === col && it.row === row,
        );
        if (crosswalk) return { kind: "item", it: crosswalk };
        // Bridge deck over ocean: select/remove the bridge first; the ocean
        // block underneath remains and is selectable on the next tap.
        const bridge = placedItems.find(
            (it) =>
                ["roadbridge", "railbridge", "monorailbridge", "footbridge"].includes(it.code) &&
                ((it.col === col && it.row === row) ||
                    (it.code === "footbridge" &&
                        footprintCells(it.code, it.col, it.row, it.rotation || 0).some(
                            (spot) => spot.col === col && spot.row === row,
                        ))),
        );
        if (bridge) return { kind: "item", it: bridge };
        const cellHere = currentCells.get(cellKey(col, row));
        if (cellHere?.occupant === "farm") {
            const crop = farmCrops.find((c) => String(c.id) === String(cellHere.ref));
            if (crop) return { kind: "farm", farmCropId: crop.id, crop };
        }
        if (cellHere?.occupant === "cargo") {
            const it = placedItems.find((p) => String(p.id) === String(cellHere.ref));
            if (it) return { kind: "item", it };
        }
        if (cellHere?.occupant === "plant") return { kind: "plant", wordId: cellHere.ref };
        for (const it of placedItems) {
            const isInsideBuilding =
                (isBuilding(it.code) || isSquishy(it.code) || isDecor(it.code) || it.code === "rollercoaster" || it.code === "cottage") &&
                it.col != null &&
                footprintCells(it.code, it.col, it.row, it.rotation || 0).some(
                    (spot) => spot.col === col && spot.row === row,
                );
            if (
                ((it.col === col && it.row === row) || isInsideBuilding) &&
                (!SHOP[it.code]?.vehicle || isCargoPlane(it.code)) &&
                !isAnimal(it.code)
            )
                return { kind: "item", it };
        }
        for (const w of walkers) {
            if (!w.isAnimal) continue;
            if (colFromWorld(w.pos.x) !== col || rowFromWorld(w.pos.z) !== row) continue;
            const it = placedItems.find((p) => p.id === w.id);
            if (it) return { kind: "item", it };
        }
        return null;
    }

    function startDrag(state, icon) {
        drag = state;
        ghost = makeSprite(icon, 1.1, true);
        ghost.position.set(0, TOP + 1.2, 0);
        ghost.visible = false; // shown once the pointer moves over a cell
        scene.add(ghost);
        highlight.visible = false;
    }
    function setItemRotation(id, rotation) {
        const it = placedItems.find((p) => p.id === id);
        if (!it || !isRotatableCode(it.code) || it.col == null) return false;
        const prev = Number(it.rotation || 0);
        const next = (((Number(rotation) || 0) % 4) + 4) % 4;
        if (next === prev) return true;
        // Square / 1x1 footprints reserve the same cells at every turn, so
        // rotating is visual-only and always allowed (front/sign turn).
        // Non-square footprints swap width/depth and must pass the same
        // collision/surface validation as a move.
        const [pw, pd] = footprintSize(it.code, prev);
        const [nw, nd] = footprintSize(it.code, next);
        if (pw !== nw || pd !== nd || it.code === "ferryterminal") {
            it.rotation = next;
            const valid = validPlacement(kindOf(it.code), it.col, it.row, it.id, it.code, next);
            if (!valid.ok) {
                it.rotation = prev;
                cb.invalidDrop(valid.reason || "That rotation does not fit there.");
                return false;
            }
        }
        it.rotation = next;
        cb.itemMoved(it.id, it.col, it.row, next, {
            paint: it.paint || null,
            airline: it.airline || null,
            coating: it.coating || null,
            custom_label: it.custom_label || null,
        });
        refreshAfterEdit(it); // also re-homes any animal the rotation blocked
        return true;
    }
    function rotateItem(id) {
        const it = placedItems.find((p) => p.id === id);
        if (!it || !isRotatableCode(it.code)) return false;
        const next = (((Number(it.rotation || 0) + 1) % 4) + 4) % 4;
        return setItemRotation(id, next);
    }
    function dragTo(clientX, clientY) {
        if (!drag) return;
        const c = cellAt(clientX, clientY);
        drag.cell = c;
        if (!c) {
            highlight.visible = false;
            if (ghost) ghost.visible = false;
            return;
        }
        const x = worldX(c.col),
            z = worldZ(c.row);
        if (ghost) {
            ghost.visible = true;
            ghost.position.set(x, TOP + 1.0, z);
        }
        const skip = drag.mode === "move" ? drag.wordId || drag.id : null;
        const code = drag.code || placedItems.find((it) => it.id === drag.id)?.code;
        const rotation = Number(drag.rotation ?? placedItems.find((it) => it.id === drag.id)?.rotation ?? 0);
        if (!drag.cachedCells) drag.cachedCells = skip == null ? currentCells : computeCells(skip);
        const v = validPlacement(drag.kind, c.col, c.row, skip, code, rotation, drag.cachedCells);
        highlight.visible = true;
        highlight.material = v.ok ? okMat : badMat;
        if (drag.kind === "farm") {
            const spots = farmCellsFor(farmCropCodeOf(code) || code, c.col, c.row);
            const minC = Math.min(...spots.map((p) => p.col)), maxC = Math.max(...spots.map((p) => p.col));
            const minR = Math.min(...spots.map((p) => p.row)), maxR = Math.max(...spots.map((p) => p.row));
            highlight.position.set(
                worldX((minC + maxC) / 2), TOP + 0.08, worldZ((minR + maxR) / 2));
            highlight.scale.set(maxC - minC + 1, 1, maxR - minR + 1);
            return;
        }
        const [width, depth] = footprintSize(code, rotation);
        highlight.position.set(x - (width % 2 === 0 ? SP / 2 : 0), TOP + 0.08, z - (depth % 2 === 0 ? SP / 2 : 0));
        highlight.scale.set(width, 1, depth);
    }
    function endDrag(commit) {
        if (!drag) return false;
        const d = drag;
        drag = null;
        if (ghost) {
            scene.remove(ghost);
            ghost.material.map = null;
            ghost.material.dispose();
            ghost = null;
        }
        highlight.visible = false;
        if (!commit || !d.cell) return false;
        const skip = d.mode === "move" ? d.wordId || d.id : null;
        const code = d.code || placedItems.find((it) => it.id === d.id)?.code;
        const rotation = Number(d.rotation ?? placedItems.find((it) => it.id === d.id)?.rotation ?? 0);
        const v = validPlacement(d.kind, d.cell.col, d.cell.row, skip, code, rotation, d.cachedCells);
        if (!v.ok) {
            cb.invalidDrop(v.reason);
            return false;
        }
        if (d.kind === "farm" && d.mode === "new") {
            const cropCode = farmCropCodeOf(d.code) || d.code;
            const optimistic = {
                id: `pending-${d.id}`,
                purchase_id: d.id,
                seed_item_id: d.id,
                code: cropCode,
                crop_code: cropCode,
                col: d.cell.col,
                row: d.cell.row,
                grid_row: d.cell.row,
                planted_at: new Date().toISOString(),
                harvested_at: null,
            };
            farmCrops = [
                ...farmCrops.filter((c) => String(c.id) !== String(optimistic.id)),
                optimistic,
            ];
            refreshFarmScene();
            placementSound();
            if (!reducedMotion) {
                const spots = farmCellsFor(cropCode, d.cell.col, d.cell.row);
                const cx = worldX((Math.min(...spots.map((p) => p.col)) + Math.max(...spots.map((p) => p.col))) / 2);
                const cz = worldZ((Math.min(...spots.map((p) => p.row)) + Math.max(...spots.map((p) => p.row))) / 2);
                spawnParticles(cx, TOP + 0.7, cz, ["🌱", "✨", "💧"], 7, 0.8, 0.8, 0.85);
            }
            // Page persists the planting, then replaces the optimistic crop
            // via refreshFarmCrops (or removeFarmCrop + tray restore on
            // failure). Canonical object form, with every alias the page
            // might read; a returned promise is only guarded against an
            // unhandled rejection — the page owns success/failure.
            try {
                const result = cb.farmPlant({
                    seedItemId: d.id,
                    purchaseId: d.id,
                    purchase_id: d.id,
                    code: d.code,
                    cropCode,
                    crop_code: cropCode,
                    col: d.cell.col,
                    row: d.cell.row,
                    grid_row: d.cell.row,
                    crop: optimistic,
                });
                result?.catch?.(() => {});
            } catch { /* page callback errors must not break the drop */ }
            cb.itemPlaced(d.id, d.code); // tray chain to the next seed
            return true;
        }
        if (d.kind === "plant" || d.wordId) {
            const p = plantsModel.get(d.wordId);
            p.col = d.cell.col;
            p.row = d.cell.row;
            cb.plantMoved(d.wordId, d.cell.col, d.cell.row);
            const entry = plantEntries.get(d.wordId);
            if (entry) movePlantInstances(entry, worldX(d.cell.col), worldZ(d.cell.row));
            const prevB = { ...B };
            computeBounds(true);
            currentCells = computeCells();
            if (prevB.minC !== B.minC || prevB.maxC !== B.maxC || prevB.minR !== B.minR || prevB.maxR !== B.maxR) {
                applyQuality();
                buildGround();
                buildHoliday(); // land grew/shrank: border lights follow new edge
            }
            renderer.shadowMap.needsUpdate = true;
            return true;
        }
        let changed = null;
        if (d.mode === "new") {
            changed = { id: d.id, code: d.code, col: d.cell.col, row: d.cell.row, rotation: rotation || 0, paint: d.paint || null };
            placedItems.push(changed);
            cb.itemMoved(d.id, d.cell.col, d.cell.row, rotation || 0, { paint: d.paint || null });
        } else {
            changed = placedItems.find((p) => p.id === d.id);
            if (changed) {
                changed.col = d.cell.col;
                changed.row = d.cell.row;
                changed.rotation = rotation || 0;
                vehicleState.delete(changed.id); // restart driving from the new spot
                cb.itemMoved(changed.id, changed.col, changed.row, changed.rotation || 0, {
                    paint: changed.paint || null,
                    airline: changed.airline || null,
                    coating: changed.coating || null,
                    custom_label: changed.custom_label || null,
                });
            }
        }
        refreshAfterEdit(changed); // also re-homes any animal the drop blocked
        if (d.mode === "new" && changed) {
            arrivalDelight(changed);
            cb.itemPlaced(changed.id, changed.code);
        }
        return true;
    }

    // ── Garden arrival delight (#4.2) ────────────────────────────────────────
    // A newly placed item lands with a small squash bounce + sparkle +
    // soft pop. Squishies reuse their spring (state.squash, like a tap);
    // buildings/vehicles/decor get a generic scale squash on their group;
    // surface tiles have no group, so sparkle + pop only. Reduced motion
    // skips the bounce/sparkle; the pop respects the Sounds toggle.
    let arrivals = []; // { group, base:THREE.Vector3, t }
    function arrivalDelight(it) {
        if (!it || it.col == null) return;
        placementSound();
        if (reducedMotion) return;
        const [fw, fd] = footprintSize(it.code, it.rotation || 0);
        const x = worldX(it.col) - (fw % 2 === 0 ? SP / 2 : 0);
        const z = worldZ(it.row) - (fd % 2 === 0 ? SP / 2 : 0);
        const squishy = isSquishy(it.code);
        spawnParticles(x, TOP + 0.9, z, ["✨", "💗", "⭐"], squishy ? 9 : 6, 0.7, 0.8, 0.85);
        if (squishy) {
            const entry = squishyModels.find((m) => m.id === it.id);
            if (entry) {
                entry.state.squash = entry.big ? SQUISH.tapSquash.big : SQUISH.tapSquash.small;
                entry.state.vel = 0;
                entry.state.asleep = false;
                entry.state.lastTouch = gardenTime;
            }
            return;
        }
        const group = itemGroups.get(it.id);
        if (group) {
            arrivals = arrivals.filter((a) => a.group !== group);
            arrivals.push({ group, base: group.scale.clone(), t: 0 });
        }
    }
    function updateArrivals(dt) {
        if (!arrivals.length) return;
        arrivals = arrivals.filter((a) => {
            if (!a.group.parent) return false; // rebuilt/removed mid-bounce
            a.t += dt / 0.55;
            if (a.t >= 1) {
                a.group.scale.copy(a.base);
                return false;
            }
            // Squash on landing, overshoot into a stretch, settle.
            const k = Math.sin(a.t * Math.PI * 2.2) * (1 - a.t);
            a.group.scale.set(
                a.base.x * (1 + k * 0.07),
                a.base.y * (1 - k * 0.14),
                a.base.z * (1 + k * 0.07),
            );
            return true;
        });
        renderer.shadowMap.needsUpdate = true;
    }

    // ── Place now: tap-to-place (#3a) ────────────────────────────────────────
    // Shop "Place now" arms one tray item; the next tap on a square places
    // it (dragging still orbits, an invalid square keeps it armed with the
    // usual hint). The page owns the tray UI/hint and mirrors this state.
    let pendingPlace = null; // { code, id, paint }
    function armPlaceFromTray(code, id, paint = null) {
        if (!arrange || layoutLocked) return false;
        pendingPlace = { code, id, paint };
        return true;
    }
    function cancelPendingPlace() {
        pendingPlace = null;
    }
    function selectItem(id) {
        selectedId = id || null;
        cb.selectItem(selectedId);
    }

    // Tray → place a freshly-bought (or any unplaced) item. Page calls this on
    // pointerdown of a tray chip; we follow the pointer via window listeners.
    function beginPlaceFromTray(code, id, ev, paint = null) {
        if (!arrange || layoutLocked) return;
        pendingPlace = null; // a drag supersedes an armed tap-to-place
        startDrag({ mode: "new", code, kind: kindOf(code), id, cell: null, moved: true, paint }, SHOP[code]?.icon || "❓");
        const move = (e) => dragTo(e.clientX, e.clientY);
        const up = (e) => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            window.removeEventListener("pointercancel", cancel);
            endDrag(true);
        };
        const cancel = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            window.removeEventListener("pointercancel", cancel);
            endDrag(false); // iOS gesture interruption: no stuck ghost
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", cancel);
        if (ev) dragTo(ev.clientX, ev.clientY);
    }

    function setArrangeMode(on) {
        arrange = !!on;
        idle = 0;
        cancelSquishPress();
        if (arrange) cancelSetCenterMode();
        if (arrange) parkMoversForArrange();
        if (!arrange) {
            endDrag(false);
            pendingPlace = null;
            selectedId = null;
            cb.selectItem(null);
        }
    }
    // Page mirrors the shop sheet here so tick() can freeze ambient
    // animation behind it (same treatment as Arrange).
    function setShopOpen(on) {
        shopOpen = !!on;
        idle = 0;
    }
    function removeSelected() {
        const id = selectedId;
        if (!id) return;
        const removed = placedItems.find((p) => p.id === id);
        placedItems = placedItems.filter((p) => p.id !== id);
        selectedId = null;
        cb.selectItem(null);
        cb.itemRemoved(id);
        refreshAfterEdit(removed || null);
    }
    function setCarColor(id, paint) {
        const it = placedItems.find((p) => p.id === id);
        if (!it || it.code !== "car" || !["red", "blue", "green"].includes(paint)) return;
        it.paint = paint;
        cb.itemMoved(it.id, it.col, it.row, it.rotation || 0, { paint });
        refreshAfterEdit(it);
    }
    function setBunVariant(id, paint) {
        const it = placedItems.find((p) => p.id === id);
        if (!it || it.code !== "squish_bun") return false;
        it.paint = formatBunVariant(parseBunVariant(paint));
        cb.itemMoved(it.id, it.col, it.row, it.rotation || 0, { paint: it.paint });
        refreshAfterEdit(it);
        return true;
    }
    function setPlaneStyle(id, airline, coating) {
        const it = placedItems.find((p) => p.id === id);
        const airlines = ["Air Canada", "Westjet", "Flair", "China Eastern", "Air China"];
        const coatings = ["Gloss", "Matte", "Metallic"];
        if (!it || it.code !== "privatejet" || !airlines.includes(airline) || !coatings.includes(coating)) return;
        it.airline = airline;
        it.coating = coating;
        cb.itemMoved(it.id, it.col, it.row, it.rotation || 0, { paint: it.paint || null, airline, coating });
        refreshAfterEdit(it);
    }
    function setStreetLabel(id, value) {
        const it = placedItems.find((p) => p.id === id);
        if (!it || it.code !== "streetlabel") return false;
        it.custom_label = String(value || "")
            .trim()
            .slice(0, 24);
        cb.itemMoved(it.id, it.col, it.row, it.rotation || 0, {
            paint: it.paint || null,
            airline: it.airline || null,
            coating: it.coating || null,
            custom_label: it.custom_label,
        });
        refreshAfterEdit(it);
        return true;
    }

    // ── Camera controls (pointer: 1 = rotate, 2 = pinch, tap = select) ──────────
    let azim = 0.6,
        polar = 1.02,
        dist = 14;
    const target = new THREE.Vector3(0, 0.72, 0);
    let idle = 0,
        moved = false,
        pinchD = 0,
        pinchMid = null,
        userChangedView = false,
        setCenterMode = false;
    const pointers = new Map();
    // Squishy press tracking (normal mode only): a short tap (<6 px, <400 ms)
    // squishes; holding still ≥420 ms press-and-holds (cat purrs). Moving
    // ≥6 px cancels the press and hands the gesture back to camera orbit.
    let squishPress = null; // { pointerId, entry, x, y, at, holding, timer }
    function squishyEntryAt(clientX, clientY) {
        const ent = entityAt(clientX, clientY);
        if (ent?.itemId) {
            const entry = squishyModels.find((m) => m.id === ent.itemId);
            if (entry) return entry;
        }
        const cell = cellAt(clientX, clientY);
        if (cell) {
            const occ = occupantAt(cell.col, cell.row);
            if (occ?.kind === "item" && isSquishy(occ.it.code))
                return squishyModels.find((m) => m.id === occ.it.id) || null;
        }
        return null;
    }
    function cancelSquishPress(releaseHold = true) {
        if (!squishPress) return;
        clearTimeout(squishPress.timer);
        if (releaseHold && squishPress.holding) {
            squishPress.entry.state.held = false;
            squishPress.entry.state.lastTouch = gardenTime;
        }
        squishPress = null;
    }

    function defaultViewDistance() {
        const w = canvas.clientWidth || canvas.parentElement.clientWidth || 1;
        const h = canvas.clientHeight || canvas.parentElement.clientHeight || 1;
        const footprint = Math.max(cols, rows);
        const aspect = w / Math.max(1, h);
        return Math.max(7, footprint * (aspect > 1.25 ? 1.45 : 1.85) + 4.5);
    }
    function syncViewport() {
        const w = canvas.clientWidth || canvas.parentElement.clientWidth || 1;
        const h = canvas.clientHeight || canvas.parentElement.clientHeight || 1;
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
        return { w, h };
    }
    function canvasCenterClientPoint() {
        const r = canvas.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    function cameraBounds() {
        return {
            minX: worldX(B.minC - PAD),
            maxX: worldX(B.maxC + PAD),
            minZ: worldZ(B.minR - PAD),
            maxZ: worldZ(B.maxR + PAD),
        };
    }
    function clampTarget() {
        const b = cameraBounds();
        target.x = Math.max(b.minX, Math.min(b.maxX, target.x));
        target.z = Math.max(b.minZ, Math.min(b.maxZ, target.z));
        target.y = 0.72;
    }
    function applyCamera() {
        polar = Math.max(0.45, Math.min(1.45, polar));
        // Fit distance for a huge field exceeds the old fixed 60 cap, which
        // made Fit/zoom-out stop short of seeing the whole garden.
        dist = Math.max(7, Math.min(Math.max(60, defaultViewDistance() * 1.15), dist));
        clampTarget();
        // Dynamic near/far: fixed near=0.1/far=200 gives terrible depth
        // precision at fit distance (~90 on a 55x55 field), so ground
        // layers/tiles z-fight and parts vanish while orbiting on iPad.
        // Near scales with distance (ratio ~125 instead of 2000); far
        // always covers dist + field diagonal, so nothing clips.
        const fieldDiag = Math.hypot(cols, rows);
        const near = Math.max(0.3, Math.min(3, dist * 0.02));
        const far = dist + fieldDiag + 60;
        if (Math.abs(camera.near - near) > 0.01 || Math.abs(camera.far - far) > 1) {
            camera.near = near;
            camera.far = far;
            camera.updateProjectionMatrix();
        }
        camera.position.set(
            target.x + dist * Math.sin(polar) * Math.sin(azim),
            target.y + dist * Math.cos(polar),
            target.z + dist * Math.sin(polar) * Math.cos(azim),
        );
        camera.lookAt(target);
    }
    const pinchDist = () => {
        const [a, b] = [...pointers.values()];
        return Math.hypot(a.x - b.x, a.y - b.y);
    };
    const pointerMid = () => {
        const ps = [...pointers.values()];
        return {
            x: ps.reduce((sum, p) => sum + p.x, 0) / Math.max(1, ps.length),
            y: ps.reduce((sum, p) => sum + p.y, 0) / Math.max(1, ps.length),
        };
    };
    function groundPointAt(clientX, clientY) {
        const r = canvas.getBoundingClientRect();
        ndc.x = ((clientX - r.left) / r.width) * 2 - 1;
        ndc.y = -((clientY - r.top) / r.height) * 2 + 1;
        ray.setFromCamera(ndc, camera);
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TOP);
        const hit = new THREE.Vector3();
        return ray.ray.intersectPlane(plane, hit) ? hit : null;
    }
    function zoomAt(clientX, clientY, factor) {
        const before = groundPointAt(clientX, clientY);
        dist *= factor;
        applyCamera();
        const after = before ? groundPointAt(clientX, clientY) : null;
        if (before && after) {
            target.x += before.x - after.x;
            target.z += before.z - after.z;
            applyCamera();
        }
    }
    function centerWorldPointOnScreen(point) {
        syncViewport();
        target.x = point.x;
        target.z = point.z;
        applyCamera();
        const center = canvasCenterClientPoint();
        const centered = groundPointAt(center.x, center.y);
        if (centered) {
            target.x += point.x - centered.x;
            target.z += point.z - centered.z;
        }
        applyCamera();
    }
    function setCenterPicking(on) {
        setCenterMode = !!on;
        cb.setCenterMode(setCenterMode);
    }
    function zoomView(direction, steps = 1) {
        const r = canvas.getBoundingClientRect();
        const base = direction === "in" ? 0.88 : 1.12;
        zoomAt(r.left + r.width / 2, r.top + r.height / 2, Math.pow(base, steps));
        userChangedView = true;
        idle = 0;
    }
    function panView(dx = 0, dz = 0) {
        const step = Math.max(0.6, dist * 0.08);
        const rightX = Math.cos(azim),
            rightZ = -Math.sin(azim);
        const forwardX = -Math.sin(azim),
            forwardZ = -Math.cos(azim);
        target.x += (rightX * dx + forwardX * dz) * step;
        target.z += (rightZ * dx + forwardZ * dz) * step;
        userChangedView = true;
        idle = 0;
        applyCamera();
    }
    function recenterView() {
        syncViewport();
        dist = Math.max(dist, defaultViewDistance() * 0.55);
        userChangedView = true;
        idle = 0;
        centerWorldPointOnScreen({ x: 0, z: 0 });
    }
    function fitGardenView() {
        target.x = 0;
        target.z = 0;
        dist = defaultViewDistance();
        userChangedView = false;
        idle = 0;
        applyCamera();
    }
    function beginSetCenterMode() {
        if (arrange) return;
        setCenterPicking(true);
    }
    function cancelSetCenterMode() {
        if (setCenterMode) setCenterPicking(false);
    }
    function pickViewCenter(clientX, clientY) {
        let point;
        const cell = cellAt(clientX, clientY);
        if (cell) {
            point = { x: worldX(cell.col), z: worldZ(cell.row) };
        } else {
            const pt = groundPointAt(clientX, clientY);
            if (!pt) return false;
            point = pt;
        }
        userChangedView = true;
        idle = 0;
        setCenterPicking(false);
        centerWorldPointOnScreen(point);
        return true;
    }

    function onDown(e) {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
        if (pointers.size === 1) moved = false;
        idle = 0;
        if (pointers.size === 2) {
            pinchD = pinchDist();
            pinchMid = pointerMid();
            moved = true; // a pinch is never a tap
            cancelSquishPress();
            if (drag) endDrag(false); // second finger = camera, cancel item drag
        }
        if (!arrange && !setCenterMode && pointers.size === 1) {
            const entry = squishyEntryAt(e.clientX, e.clientY);
            if (entry) {
                squishPress = {
                    pointerId: e.pointerId,
                    entry,
                    x: e.clientX,
                    y: e.clientY,
                    at: performance.now(),
                    holding: false,
                    timer: setTimeout(() => {
                        if (!squishPress || squishPress.entry !== entry) return;
                        squishPress.holding = true;
                        entry.state.held = true;
                        entry.state.lastTouch = gardenTime;
                        if (entry.state.asleep) {
                            entry.state.asleep = false;
                            entry.state.stretchT = 0;
                        }
                    }, 420),
                };
            }
        }
        // In arrange mode, grabbing an entity starts a move (and suppresses orbit).
        // Try the sprite first (good for roaming vehicles), then fall back to the
        // block cell under the finger — a big, reliable target — so plants and
        // structures (incl. the pond, which has no sprite) are easy to grab.
        if (arrange && !layoutLocked && pointers.size === 1 && !drag && !pendingPlace) {
            const ent = entityAt(e.clientX, e.clientY);
            let grab = null;
            if (ent?.kind === "farm") grab = { kind: "farm", crop: ent.crop };
            else if (ent?.wordId) grab = { kind: "plant", wordId: ent.wordId };
            else if (ent?.itemId) {
                const it = placedItems.find((p) => p.id === ent.itemId);
                if (it) grab = { kind: "item", it };
            }
            if (!grab) {
                const cell = cellAt(e.clientX, e.clientY);
                if (cell) grab = occupantAt(cell.col, cell.row);
            }
            if (grab?.kind === "plant") {
                startDrag(
                    { mode: "move", kind: "plant", wordId: grab.wordId, cell: null, moved: false, sx: e.clientX, sy: e.clientY },
                    masteryEmoji(plantsModel.get(grab.wordId)?.level || 0),
                );
            } else if (grab?.kind === "item") {
                startDrag(
                    {
                        mode: "move",
                        kind: kindOf(grab.it.code),
                        code: grab.it.code,
                        id: grab.it.id,
                        cell: null,
                        moved: false,
                        rotation: Number(grab.it.rotation || 0),
                        sx: e.clientX,
                        sy: e.clientY,
                    },
                    SHOP[grab.it.code]?.icon || "❓",
                );
            }
        }
        try { canvas.setPointerCapture?.(e.pointerId); } catch {}
    }
    function onMove(e) {
        const prev = pointers.get(e.pointerId);
        if (!prev) return;
        const dx = e.clientX - prev.x,
            dy = e.clientY - prev.y;
        pointers.set(e.pointerId, { ...prev, x: e.clientX, y: e.clientY });
        idle = 0;
        if (drag && pointers.size === 1) {
            // Touch jitter must not turn a tap-to-select into a move.
            if (!drag.moved && drag.sx != null && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 9)
                return;
            drag.moved = true;
            dragTo(e.clientX, e.clientY);
            return;
        }
        if (pointers.size >= 2) {
            const d = pinchDist();
            const mid = pointerMid();
            if (pinchD && d > 0) {
                // Two-finger pan: garden follows the midpoint, then pinch zoom
                // anchored at the midpoint.
                if (pinchMid) {
                    const p0 = groundPointAt(pinchMid.x, pinchMid.y);
                    const p1 = groundPointAt(mid.x, mid.y);
                    if (p0 && p1) {
                        target.x += p0.x - p1.x;
                        target.z += p0.z - p1.z;
                        applyCamera();
                    }
                }
                zoomAt(mid.x, mid.y, pinchD / d);
                userChangedView = true;
            }
            pinchD = d;
            pinchMid = mid;
            moved = true;
            return;
        }
        if (squishPress && squishPress.pointerId === e.pointerId) {
            const dist = Math.hypot(e.clientX - squishPress.x, e.clientY - squishPress.y);
            if (dist < 6) return; // still a tap/hold candidate — don't orbit
            cancelSquishPress(); // it's a drag: orbit takes over
            moved = true;
        }
        if (Math.hypot(e.clientX - prev.sx, e.clientY - prev.sy) > 8) moved = true;
        azim -= dx * 0.008;
        polar -= dy * 0.006;
        userChangedView = true;
        applyCamera();
    }
    function onUp(e) {
        const wasSingle = pointers.size === 1;
        pointers.delete(e.pointerId);
        pinchD = 0;
        pinchMid = null;
        // Remaining finger after a pinch: re-anchor so orbit doesn't jump.
        for (const p of pointers.values()) { p.sx = p.x; p.sy = p.y; }
        if (squishPress && squishPress.pointerId === e.pointerId) {
            const press = squishPress;
            const dist = Math.hypot(e.clientX - press.x, e.clientY - press.y);
            const duration = performance.now() - press.at;
            cancelSquishPress();
            if (e.type !== "pointercancel" && !press.holding && dist < 6 && duration < 400)
                tapSquishy(press.entry);
            return;
        }
        if (drag) {
            if (drag.moved) endDrag(true);
            else {
                // a tap (no move) on an item selects it; on a plant in arrange does nothing
                const d = drag;
                endDrag(false);
                if (d.id) {
                    selectedId = d.id;
                    cb.selectItem(d.id);
                }
            }
            return;
        }
        if (wasSingle && !moved) {
            if (setCenterMode) {
                pickViewCenter(e.clientX, e.clientY);
                return;
            }
            if (arrange && !layoutLocked && pendingPlace) {
                const cell = cellAt(e.clientX, e.clientY);
                if (cell) {
                    const armed = pendingPlace;
                    startDrag(
                        { mode: "new", code: armed.code, kind: kindOf(armed.code), id: armed.id, cell: null, moved: true, paint: armed.paint || null },
                        SHOP[armed.code]?.icon || "❓",
                    );
                    dragTo(e.clientX, e.clientY);
                    // Disarm before placing: on success the page may re-arm
                    // the next bulk item from onItemPlaced (chain); on an
                    // invalid square restore the arm + keep the hint.
                    pendingPlace = null;
                    if (!endDrag(true)) pendingPlace = armed;
                }
            } else {
                const ent = entityAt(e.clientX, e.clientY);
                let farmCrop = ent?.kind === "farm" ? ent.crop : null;
                if (!farmCrop && !ent?.wordId && !ent?.itemId) {
                    const cell = cellAt(e.clientX, e.clientY);
                    const occ = cell ? occupantAt(cell.col, cell.row) : null;
                    if (occ?.kind === "farm") farmCrop = occ.crop;
                }
                if (farmCrop) {
                    if (arrange && selectedId) {
                        selectedId = null;
                        cb.selectItem(null);
                    }
                    cb.farmCropClick(farmCrop);
                } else if (arrange) {
                    selectedId = null;
                    cb.selectItem(null);
                } else if (ent?.wordId) {
                    const pe = plantEntries.get(ent.wordId);
                    if (pe) {
                        pe.pop = 1;
                        spawnParticles(pe.x, pe.baseY + 0.9, pe.z, ["✨", "🌸", "💗"], 6, 0.55, 0.85, 0.75);
                    }
                    onClick(ent.wordId);
                }
            }
        }
    }
    function onWheel(e) {
        e.preventDefault();
        zoomAt(e.clientX, e.clientY, 1 + Math.sign(e.deltaY) * 0.1);
        userChangedView = true;
        idle = 0;
    }

    canvas.style.touchAction = "none";
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    // ── Resize ───────────────────────────────────────────────────────────────
    function resize() {
        syncViewport();
        if (!userChangedView) {
            dist = defaultViewDistance();
        }
        applyCamera();
    }

    // ── Initial build ───────────────────────────────────────────────────────────
    buildLayout();
    (opts.items || []).forEach(addDecoration);
    setTheme({ night: isNight, warm: isWarm, light: opts.light || null });
    const ro = new ResizeObserver(resize);
    ro.observe(canvas.parentElement);
    // Offscreen canvas (scrolled away / covered by another view): skip
    // tick work entirely until it intersects again.
    let canvasVisible = true;
    const io = typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => { canvasVisible = entries.some((e) => e.isIntersecting); })
        : null;
    io?.observe(canvas);
    resize();

    // ── Render loop ────────────────────────────────────────────────────────────
    let raf = 0;
    const clock = new THREE.Clock();
    function recordTrainTrail(st, pose) {
        if (!st.trail) st.trail = [];
        const last = st.trail[0];
        if (!last || Math.hypot(last.x - pose.x, last.z - pose.z) > 0.015) {
            st.trail.unshift(pose);
            if (st.trail.length > 180) st.trail.length = 180;
        }
    }
    function sampleTrainTrail(trail, followDist) {
        if (!trail?.length) return null;
        let dist = 0;
        for (let i = 1; i < trail.length; i++) {
            const a = trail[i - 1];
            const b = trail[i];
            const seg = Math.hypot(a.x - b.x, a.z - b.z);
            if (dist + seg >= followDist) {
                const k = seg ? (followDist - dist) / seg : 0;
                const x = a.x + (b.x - a.x) * k;
                const z = a.z + (b.z - a.z) * k;
                // geometric tangent between a and b is more robust than stored hx/hz
                const tx = b.x - a.x;
                const tz = b.z - a.z;
                const tlen = Math.hypot(tx, tz);
                const hx = tlen ? tx / tlen : b.hx || a.hx || 1;
                const hz = tlen ? tz / tlen : b.hz || a.hz || 0;
                return {
                    x,
                    z,
                    y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * k,
                    // Gradient along travel (older b -> newer a): nose-up
                    // climbing a bridge ramp, nose-down descending.
                    pitch: seg ? Math.atan(((a.y ?? 0) - (b.y ?? 0)) / seg) : 0,
                    c: Math.round(x / SP + centerC),
                    r: Math.round(z / SP + centerR),
                    hx,
                    hz,
                };
            }
            dist += seg;
        }
        const last = trail[trail.length - 1];
        if (trail.length >= 2) {
            const prev = trail[trail.length - 2];
            const tx = last.x - prev.x;
            const tz = last.z - prev.z;
            const tlen = Math.hypot(tx, tz);
            return {
                x: last.x,
                z: last.z,
                c: last.c,
                r: last.r,
                hx: tlen ? tx / tlen : last.hx || prev.hx || 1,
                hz: tlen ? tz / tlen : last.hz || prev.hz || 0,
            };
        }
        return last;
    }
    function assignTrainCars() {
        const locomotives = vehicleSprites.filter((v) => v.code === "train");
        const cars = vehicleSprites.filter((v) => v.code === "traincar");
        const byLeader = new Map();
        for (const car of cars) {
            const cs = vehicleState.get(car.id);
            if (!cs) continue;
            let best = null;
            for (const train of locomotives) {
                const ts = vehicleState.get(train.id);
                if (!ts || !sameRailNetwork({ c: cs.c, r: cs.r }, { c: ts.c, r: ts.r })) continue;
                const d = Math.abs(cs.c - ts.c) + Math.abs(cs.r - ts.r);
                if (!best || d < best.dist) best = { train, dist: d };
            }
            if (!best) continue;
            if (!byLeader.has(best.train.id)) byLeader.set(best.train.id, []);
            byLeader.get(best.train.id).push({ car, dist: best.dist });
        }
        const assignments = new Map();
        for (const [leaderId, list] of byLeader) {
            list.sort((a, b) => a.dist - b.dist || String(a.car.id).localeCompare(String(b.car.id)));
            list.forEach((entry, slot) => assignments.set(entry.car.id, { leaderId, slot }));
        }
        return assignments;
    }
    let frameNo = 0;
    let lastRenderAt = 0;
    let ambientTime = 0; // advances only while ambient animation runs
    function tick() {
        raf = requestAnimationFrame(tick);
        if (document.hidden || !canvasVisible) return;
        // Arrange/shop: ambient animation freezes (plants, creatures,
        // walkers, vehicles, holiday/border, attractions, squishies) so
        // placement edits and shop scrolling get the whole frame budget.
        // Camera, drag ghost/highlight, arrival bounce and particles stay
        // live. Rendering caps at ~30fps while frozen or idle (no active
        // pointer/drag, so orbiting and dragging stay full-rate).
        const frozen = arrange || shopOpen;
        const nowMs = performance.now();
        if ((frozen || idle > 5) && pointers.size === 0 && !drag && !cargoFlight && nowMs - lastRenderAt < 33) return;
        frameNo++;
        lastRenderAt = nowMs;
        const dt = Math.min(0.05, clock.getDelta());
        if (!frozen) ambientTime += dt;
        const t = ambientTime;
        if (!frozen) gardenTime += dt; // sleep/meow timers pause while frozen/hidden
        if (!frozen) updateSquishies(dt, t);
        updateArrivals(dt);
        updateParticles(dt); // placement sparkles stay live while frozen
        updateCargoFlight(); // sale flight stays live while frozen (Arrange/shop)
        if (!frozen) updateSeaplane(t);
        if (!frozen)
            for (const badge of farmBadges)
                badge.sprite.position.y = badge.baseY + Math.sin(t * 2.4 + badge.phase) * 0.06;
        // Growth is day-scale: re-check stages rarely, rebuild only the
        // farm layer if a crop crossed a stage while the garden stayed open.
        if (frameNo % 1800 === 0 && farmCrops.length) {
            const sig = farmCrops
                .filter(farmCropLive)
                .map((crop) => {
                    const stage = farmStageFor(crop);
                    return `${crop.id}:${normalizeCropStage(stage).index}:${Math.round((stage.scaleCells || 0) * 4)}`;
                })
                .join("|");
            if (sig !== farmStageSig) buildFarmCrops();
        }

        // Plants sway/bob in the vertex shader (swayUniform); JS only handles
        // due drops, golden sparkles and tap/grow pops.
        if (!frozen) swayUniform.value = t;
        if (!frozen) for (const p of plantSprites) {
            if (p.drop) {
                p.sprite.position.y = p.baseY + Math.sin(t * 3 + p.phase) * 0.05;
                p.sprite.material.rotation = Math.sin(t * 1.1 + p.phase) * 0.04;
                continue;
            }
            if (p.level >= 5 && t > (p.sparkleAt || 0)) {
                p.sparkleAt = t + 5 + (p.phase % 3);
                spawnParticles(p.x, p.baseY + 1.15, p.z, ["✨"], 2, 0.6, 0.45, 0.55);
            }
            if (p.group) {
                // Individually grown plant (not instanced): sway like before.
                p.group.position.y = p.baseY + Math.sin(t * 1.4 + p.phase) * 0.04;
                p.group.rotation.z = Math.sin(t * 1.1 + p.phase) * 0.045;
                p.group.rotation.x = Math.cos(t * 0.9 + p.phase) * 0.03;
            }
            if (p.pop > 0) {
                p.pop = Math.max(0, p.pop - dt * 1.6);
                const k = Math.sin(Math.min(1, p.pop) * Math.PI);
                if (p.group) p.group.scale.set(1 + k * 0.22, 1 + k * 0.42, 1 + k * 0.22);
                else setPlantPop(p, k);
            } else if (p.group && p.group.scale.x !== 1) p.group.scale.set(1, 1, 1);
        }


        // Border chasing lights: a bright wave travels around the
        // perimeter via 16 phase materials, with a slow colour wave
        // (warm <-> cool tint) and a gentle per-phase twinkle on top.
        // Only 32 material values change per frame — no instance/matrix
        // uploads — so this stays cheap even on a 55x55 field. Strong
        // glow at night, clearly visible but dimmer by day, static
        // (steady glow) under reduced-motion.
        if (!frozen && borderPhaseMats.length) {
            const PH = Math.PI * 2 / 16;
            for (const mat of borderPhaseMats) {
                const ph = mat.userData.borderPhase;
                let k = 1; // reduced-motion: steady pleasant glow
                if (!reducedMotion) {
                    let wave;
                    if (holidayName === "halloween")
                        wave = 0.35 + (0.5 + 0.5 * Math.sin(t * 9 + ph * 1.05)) * (0.5 + 0.5 * Math.sin(t * 23 + ph * 0.5)) * 0.95;
                    else if (holidayName === "lunar")
                        wave = 0.55 + Math.pow(0.5 + 0.5 * Math.sin(t * 2.4 - ph * PH), 1.6) * 0.85;
                    else if (holidayName === "valentine") {
                        const u = (((t - ph * 0.045) % 1.6) + 1.6) % 1.6;
                        wave = 0.45 + (Math.exp(-u * 9) + 0.55 * Math.exp(-Math.abs(u - 0.28) * 11)) * 1.0;
                    } else if (holidayName === "canada")
                        wave = 0.3 + Math.pow(Math.max(0, Math.sin(t * 4.2 - ph * PH)), 3) * 1.35;
                    else // christmas + spring + default: clear travelling chase
                        wave = 0.28 + Math.pow(0.5 + 0.5 * Math.sin(t * 5.2 - ph * PH), 2.2) * 1.45;
                    // Twinkle: small fast shimmer, offset per phase so
                    // neighbours sparkle independently.
                    const twinkle = 1 + 0.13 * Math.sin(t * 13.7 + ph * 2.39)
                                      + 0.07 * Math.sin(t * 29.3 + ph * 5.13);
                    k = wave * twinkle;
                }
                const base = isNight ? 1.55 : 0.95;
                // Colour wave: tint rotates warm -> neutral -> cool as it
                // travels, multiplying the per-bulb palette colour.
                const cw = reducedMotion ? 0 : Math.sin(t * 1.7 - ph * PH);
                const amp = isNight ? 0.22 : 0.14;
                mat.color.setRGB(
                    base * k * (1 + amp * cw),
                    base * k,
                    base * k * (1 - amp * cw));
                mat.userData.borderK = k;
            }
            // Halo glow follows the same chase, stronger at night.
            for (const hmat of borderHaloMats) {
                const ph = hmat.userData.borderPhase;
                const src = borderPhaseMats.find((m) => m.userData.borderPhase === ph);
                const k = src?.userData.borderK ?? 1;
                hmat.opacity = isNight
                    ? Math.min(0.34, 0.05 + k * 0.16)
                    : Math.min(0.1, 0.015 + k * 0.045);
            }
        }

        // Holiday blinking, designed per holiday. Shared light materials
        // carry the emissive chase/flicker/pulse (no per-bulb materials);
        // per-object phase comes from scale/opacity. Static under
        // prefers-reduced-motion.
        if (!frozen && !reducedMotion && holidayAnim.length) {
            const beat = (x) => {
                const u = ((x % 1.6) + 1.6) % 1.6; // lub-dub every 1.6s
                return Math.exp(-u * 9) + 0.55 * Math.exp(-Math.abs(u - 0.28) * 11);
            };
            const flick = (x) =>
                0.72 + 0.28 * Math.sin(x * 11.3) + 0.18 * Math.sin(x * 23.7 + 1.7) + 0.1 * Math.sin(x * 41.1);
            // Shared-material emissive choreography for the active holiday.
            const chaseMats = [...HOL_LIGHTS, PAL.holLightPurple, PAL.holLightOrange, PAL.holLightWhite, PAL.holGold];
            chaseMats.forEach((mat, i) => {
                if (holidayName === "christmas")
                    mat.emissiveIntensity = 0.35 + Math.pow(Math.max(0, Math.sin(t * 4 - i * 1.26)), 2) * 1.7;
                else if (holidayName === "halloween")
                    mat.emissiveIntensity = 0.45 + flick(t + i * 0.37) * 0.85;
                else if (holidayName === "lunar")
                    mat.emissiveIntensity = 0.75 + Math.sin(t * 1.6 + i * 0.8) * 0.4;
                else if (holidayName === "valentine")
                    mat.emissiveIntensity = 0.65 + beat(t + i * 0.12) * 0.9;
                else if (holidayName === "canada")
                    mat.emissiveIntensity = 0.5 + Math.pow(Math.max(0, Math.sin(t * 3.4 + (i % 2) * Math.PI)), 3) * 1.3;
                else if (holidayName === "spring")
                    mat.emissiveIntensity = 0.7 + Math.sin(t * 2.1 + i * 1.1) * 0.35;
            });
            for (const a of holidayAnim) {
                if (!a.obj.userData.holBaseScale) a.obj.userData.holBaseScale = a.obj.scale.clone();
                const base = a.obj.userData.holBaseScale;
                let k = 1;
                if (a.kind === "bob") {
                    if (a.obj.userData.holBaseY == null) a.obj.userData.holBaseY = a.obj.position.y;
                    a.obj.position.y = a.obj.userData.holBaseY + Math.sin(t * 1.8 + a.phase) * 0.09;
                } else if (a.kind === "spin") {
                    a.obj.rotation.y = Math.sin(t * 0.9 + a.phase) * 0.35;
                } else if (a.kind === "ghost") {
                    if (a.obj.userData.holBaseY == null) a.obj.userData.holBaseY = a.obj.position.y;
                    a.obj.position.y = a.obj.userData.holBaseY + Math.sin(t * 1.5 + a.phase) * 0.11;
                    if (a.mat) a.mat.opacity = 0.62 + 0.3 * (0.5 + 0.5 * Math.sin(t * 0.9 + a.phase));
                } else if (a.kind === "chase") {
                    k = 0.82 + Math.pow(Math.max(0, Math.sin(t * 4 - a.phase)), 2) * 0.55;
                } else if (a.kind === "star") {
                    k = 1 + Math.sin(t * 2.4) * 0.22;
                    a.obj.rotation.z = Math.sin(t * 1.2) * 0.18;
                } else if (a.kind === "flicker") {
                    k = 0.75 + flick(t + a.phase) * 0.45;
                } else if (a.kind === "lantern") {
                    k = 1 + Math.sin(t * 1.6 + a.phase) * 0.3;
                } else if (a.kind === "heartbeat") {
                    k = 1 + beat(t + a.phase * 0.23) * 0.16;
                } else if (a.kind === "sparkle") {
                    k = 0.72 + Math.pow(Math.max(0, Math.sin(t * 3.4 + a.phase)), 6) * 0.75;
                } else if (a.kind === "shimmer") {
                    k = 1 + Math.sin(t * 2.1 + a.phase) * 0.24;
                } else if (a.kind === "twinkle") {
                    k = 1 + Math.sin(t * 3.2 + a.phase) * 0.28;
                }
                if (k !== 1) a.obj.scale.copy(base).multiplyScalar(k);
            }
        }

        if (!frozen) for (const ride of attractionModels) {
            const { group, code, phase } = ride;
            if (code === "swings") {
                group.traverse((o) => {
                    if (o.userData?.swingChain) {
                        const x = o.userData.swingChain;
                        o.rotation.z = Math.sin(t * 1.7 + x * 4 + phase) * 0.12;
                    }
                });
            } else if (code === "seesaw") {
                const beam = group.children.find((o) => o.userData?.seesawBeam);
                if (beam) beam.rotation.z = Math.sin(t * 1.2 + phase) * 0.16;
            } else if (code === "merrygoRound") {
                group.rotation.y = t * 0.35 + phase;
            } else if (code === "pendulumride") {
                group.traverse((o) => {
                    if (o.userData?.pendulumArm) o.rotation.z = Math.sin(t * 0.7 + phase) * 0.32;
                });
            } else if (code === "windsock") {
                const sock = group.userData.sock;
                if (sock) {
                    sock.rotation.y = Math.sin(t * 0.35 + phase) * 0.45;
                    sock.rotation.z = 0.1 + Math.sin(t * 1.6 + phase) * 0.07; // breeze lift/droop
                }
            } else if (code === "seagull") {
                const head = group.userData.head;
                if (head) {
                    head.rotation.y = Math.sin(t * 0.6 + phase) * 0.5;
                    head.rotation.x = Math.max(0, Math.sin(t * 2.2 + phase)) * 0.12; // occasional bob
                }
            } else if (code === "monorailstation") {
                const esc = group.userData.escalator;
                if (esc && !reducedMotion) {
                    esc.steps.forEach((step, i) => {
                        const u = (i / esc.steps.length + t * 0.14 + phase * 0.01) % 1;
                        step.position.x = esc.x0 + (esc.x1 - esc.x0) * u;
                        step.position.y = esc.y0 + (esc.y1 - esc.y0) * u;
                    });
                }
            } else if (code === "rollercoaster") {
                const co = group.userData.coaster;
                if (co) {
                    const N = co.frames.length;
                    const frameAt = (u) => co.frames[((Math.floor(u * N) % N) + N) % N];
                    if (!reducedMotion) {
                        const f = frameAt(co.s);
                        // Energy speed: slow chain lift, fast valley/loop,
                        // gentle through the station straight.
                        const onLift = f.pos.x > 0.25 && f.pos.z > 0.3 && f.tan.y > 0.25;
                        const inStation = f.pos.z > 0.9 && f.pos.y < 0.5;
                        const target = onLift ? 0.55 : inStation ? 0.85
                            : Math.min(3.4, 0.9 + Math.sqrt(Math.max(0, 1.95 - f.pos.y)) * 1.9);
                        co.speed += (target - co.speed) * Math.min(1, dt * (onLift || inStation ? 1.6 : 3.2));
                        co.s = (co.s + (co.speed * dt) / co.length) % 1;
                    }
                    co.cars.forEach((car, ci) => {
                        const f = frameAt(co.s - (ci * 0.62) / co.length);
                        car.position.copy(f.pos).add(f.up.clone().multiplyScalar(0.05));
                        car.quaternion.setFromRotationMatrix(
                            new THREE.Matrix4().makeBasis(f.tan, f.up, f.side));
                    });
                    // Night chase lights (shared phase materials).
                    [PAL.coasterLightA, PAL.coasterLightB, PAL.coasterLightC].forEach((mat, i) => {
                        mat.emissiveIntensity = isNight
                            ? 0.5 + Math.pow(Math.max(0, Math.sin(t * 5 - i * 2.1)), 2) * 1.6
                            : 0.25;
                    });
                }
            }
        }

    // Sky critters — fly, face travel, flap wings (userData.wing meshes).
        if (!frozen) for (const c of creatures) {
            c.timer -= dt;
            c.soundCd -= dt;
            if (c.soundCd <= 0) {
                c.soundCd = 5 + Math.random() * 7;
                if (c.kind !== "butterfly" && Math.random() < 0.6) creatureSound(c.kind);
            }
            const step = c.speed * dt;
            c.pos.x += (c.target.x - c.pos.x) * Math.min(1, step);
            c.pos.y += (c.target.y - c.pos.y) * Math.min(1, step);
            c.pos.z += (c.target.z - c.pos.z) * Math.min(1, step);
            const landed = (c.state === "land" || c.state === "flower") && c.pos.distanceTo(c.target) < 0.3;
            c.obj.position.set(c.pos.x, c.pos.y + (landed ? 0 : Math.sin(t * 4 + c.flap) * 0.12), c.pos.z);
            const dx = c.target.x - c.pos.x,
                dz = c.target.z - c.pos.z;
            if (Math.abs(dx) + Math.abs(dz) > 0.02) c.obj.rotation.y = Math.atan2(-dz, dx);
            const flap =
                c.kind === "bee"
                    ? landed
                        ? 0.08
                        : Math.sin(t * 44 + c.flap) * 0.42
                    : c.kind === "butterfly"
                      ? landed
                          ? 0.12
                          : Math.sin(t * 9 + c.flap) * 0.72
                      : landed
                        ? 0.1
                        : Math.sin(t * 16 + c.flap) * 0.5;
            c.obj.traverse((o) => {
                if (o.userData?.wing) {
                    const base = o.userData.wingBase || 0;
                    const scale = o.userData.flapScale || 1;
                    o.rotation.x = base + flap * o.userData.wing * scale;
                }
            });
            if (landed && Math.random() < 0.004) speak(c);
            if (c.timer <= 0) pickBehavior(c);
        }

        // Ground walkers — gnome + animals roam the land, facing travel direction.
        if (!frozen) for (const w of walkers) {
            if (arrange && w.isAnimal && w.home) {
                w.pos.set(worldX(w.home.c), TOP, worldZ(w.home.r));
                w.target.copy(w.pos);
                w.obj.position.copy(w.pos);
                w.obj.rotation.y = Math.atan2(-w.hz, w.hx);
                continue;
            }
            const night = w.isGnome && isNight;
            const targetDx = w.target.x - w.pos.x;
            const targetDz = w.target.z - w.pos.z;
            const distance = Math.hypot(targetDx, targetDz);
            const step = (night ? 0.3 : w.speed) * dt;
            const k = distance > step ? step / distance : 1;
            const nx = w.pos.x + targetDx * k;
            const nz = w.pos.z + targetDz * k;
            if (w.isAnimal) {
                if (!w.region) w.region = reachableAnimalCells(w.home);
                const nk = cellKey(colFromWorld(nx), rowFromWorld(nz));
                if (currentCells.get(nk)?.surface === "fence" || !w.region?.has(nk)) {
                    w.target.copy(randomAnimalPoint(w));
                    w.timer = 2 + Math.random() * 3;
                } else {
                    w.pos.x = nx;
                    w.pos.z = nz;
                }
            } else {
                w.pos.x = nx;
                w.pos.z = nz;
            }
            // Rise over a raised footbridge deck and up its bank ramps,
            // settle back to ground after.
            const walkerC = colFromWorld(w.pos.x), walkerR = rowFromWorld(w.pos.z);
            const walkElev = bridgeElev.get(cellKey(walkerC, walkerR))?.walk;
            const desiredY = walkElev
                ? TOP + bridgeLiftAt(walkElev, w.pos.x - worldX(walkerC), w.pos.z - worldZ(walkerR))
                    + (walkElev.kind === "deck" ? 0.34 : 0.12)
                : TOP;
            w.pos.y += (desiredY - w.pos.y) * Math.min(1, dt * 4);
            const dx = w.target.x - w.pos.x,
                dz = w.target.z - w.pos.z;
            const arrived = Math.hypot(dx, dz) < 0.12;
            if (!arrived) {
                w.hx = dx;
                w.hz = dz;
            }
            const bob = night || arrived ? 0 : Math.abs(Math.sin(t * 6 + w.phase)) * 0.05;
            const swing = night || arrived ? 0 : Math.sin(t * 6 + w.phase) * 0.32;
            for (const leg of w.obj.userData.walkLegs || []) leg.rotation.x = swing * (leg.userData.walkLeg || 1);
            for (const arm of w.obj.userData.walkArms || [])
                arm.rotation.x = -swing * (arm.userData.walkArm || 1);
            w.obj.position.set(w.pos.x, w.pos.y + bob, w.pos.z);
            w.obj.rotation.y = Math.atan2(-w.hz, w.hx);
            if (w.sleepBubble) w.sleepBubble.position.set(w.pos.x + 0.25, w.pos.y + 0.9, w.pos.z);
            w.timer -= dt;
            if (!night && (w.timer <= 0 || arrived)) pickWalkerTarget(w);
        }

        // Signals: compute the per-axis state, refresh the 3-lamp heads on change.
        const sig = axisStates(t);
        const sigKey = sig.ns + sig.ew;
        if (!frozen && sigKey !== lastSig) {
            lastSig = sigKey;
            for (const lt of trafficLights) setTrafficLight(lt, sig);
        }
        // Snapshot the cell each vehicle holds + direction (queueing), and which
        // crossings have a train on/entering them (cars hold for the train).
        const occ = new Map();
        const trainAtCrossing = new Set();
        if (!frozen) for (const v of vehicleSprites) {
            const s = vehicleState.get(v.id);
            if (!s) continue;
            if (v.code !== "traincar") occ.set(cellKey(s.c, s.r), dirKey(s.eout));
            if (v.code === "train" || v.code === "traincar") {
                if (currentCells.get(cellKey(s.c, s.r))?.surface === "crossing") trainAtCrossing.add(cellKey(s.c, s.r));
                const nk = cellKey(s.c + s.eout.dc, s.r + s.eout.dr);
                if (currentCells.get(nk)?.surface === "crossing") trainAtCrossing.add(nk);
            }
        }
        // Crossing signals: flash the lamps + lower both boom gates when a train is near.
        if (!frozen) for (const cs of crossingSignals) {
            const active = trainAtCrossing.has(cs.key);
            const flash = Math.sin(t * 8) > 0;
            cs.lamps.forEach((l, k) => {
                l.material = active && (k % 2 === 0 ? flash : !flash) ? PAL.lampRed : PAL.lampOff;
            });
            for (const gate of cs.gates) {
                const targetA = active ? (gate.userData.closedX ?? 0) : (gate.userData.openX ?? Math.PI / 2);
                gate.rotation.x += (targetA - gate.rotation.x) * Math.min(1, dt * 4);
            }
        }
        if (!frozen) for (const l of runwayLights) {
            l.lamp.material = isNight ? (Math.sin(t * 5 + l.phase) > 0 ? PAL.runwayLight : PAL.lampOff) : PAL.sockWhite;
        }

        // Vehicles drive the connected network: turn to face travel, arc through
        // corners, slow for curves, keep right (cars), stop at red lights and queue
        // behind a same-direction vehicle. Vehicles freeze while arranging. Each cell is
        // traversed edge→edge (straight=line, corner=arc, dead end=in-and-out); at a
        // junction the exit is random, never an immediate reverse unless it's a dead end.
        const trainCarAssignments = frozen ? new Map() : assignTrainCars();
        if (!frozen) for (const v of vehicleSprites) {
            const st = vehicleState.get(v.id);
            if (!st) continue;
            const surf = vehicleSurface(v.code);
            if (arrange) {
                parkVehicleAtHome(v);
                continue;
            }
            if (v.code === "traincar") {
                const assignment = trainCarAssignments.get(v.id);
                const leaderSt = assignment ? vehicleState.get(assignment.leaderId) : null;
                const pose = sampleTrainTrail(leaderSt?.trail, 0.78 * (assignment?.slot + 1 || 1));
                if (pose) {
                    const gridDir =
                        Math.abs(pose.hx) >= Math.abs(pose.hz)
                            ? { dc: Math.sign(pose.hx) || 1, dr: 0 }
                            : { dc: 0, dr: Math.sign(pose.hz) || 1 };
                    // If the sampled gridDir is axis-aligned (straight rail), prefer
                    // the grid direction to avoid small diagonal tangents causing
                    // a 45° tilt on straight track. Otherwise use the trail tangent
                    // for smooth facing through curves.
                    const isStraight = gridDir.dc === 0 || gridDir.dr === 0;
                    let useHx = isStraight ? gridDir.dc : typeof pose.hx === "number" ? pose.hx : gridDir.dc;
                    let useHz = isStraight ? gridDir.dr : typeof pose.hz === "number" ? pose.hz : gridDir.dr;
                    // Ensure the sampled tangent faces the same general direction as
                    // the grid exit; if it's roughly opposite, flip it to avoid a
                    // 180° reversed car orientation.
                    const dot = useHx * gridDir.dc + useHz * gridDir.dr;
                    if (dot < 0) {
                        useHx = -useHx;
                        useHz = -useHz;
                    }
                    Object.assign(st, {
                        c: pose.c,
                        r: pose.r,
                        ein: { dc: 0, dr: 0 },
                        eout: gridDir,
                        p: 0.5,
                        hx: useHx,
                        hz: useHz,
                        dwell: 0,
                        stopAt: null,
                        signDwell: null,
                    });
                    v.group.position.set(pose.x, pose.y ?? vehicleRideY(v.code), pose.z);
                    v.group.rotation.z = pose.pitch || 0;
                    // Smoothly rotate toward the target heading using shortest-angle
                    // interpolation so train cars turn naturally through curves.
                    const targetA = Math.atan2(-useHz, useHx);
                    const curA = v.group.rotation.y || 0;
                    let da = targetA - curA;
                    if (da > Math.PI) da -= 2 * Math.PI;
                    if (da < -Math.PI) da += 2 * Math.PI;
                    const maxStep = Math.min(1, dt * 6); // tuning: larger = snappier
                    v.group.rotation.y = curA + da * maxStep;
                } else {
                    parkVehicleAtHome(v);
                }
                continue;
            }
            if (v.code === "privatejet") {
                const home = placedItems.find((p) => p.id === v.id);
                const anchor = nearestValidRunway(home?.col ?? st.c, home?.row ?? st.r, currentCells);
                if (!anchor) {
                    const park = runwayInfo(st.c, st.r, currentCells);
                    const parkAxis = park.axis === "z" ? { hx: 0, hz: 1 } : { hx: 1, hz: 0 };
                    v.group.position.set(worldX(home?.col ?? st.c), vehicleRideY(v.code), worldZ(home?.row ?? st.r));
                    v.group.rotation.set(0, Math.atan2(-parkAxis.hz, parkAxis.hx), 0);
                    continue;
                }
                if (!jetRouteStillValid(st.jet?.route)) {
                    const route = chooseJetRoute(home?.col ?? st.c, home?.row ?? st.r);
                    if (!route) continue;
                    st.jet = { route, phase: "takeoff", u: 0, pause: 0.6 };
                }
                const jet = st.jet;
                if (jet.pause > 0) {
                    jet.pause -= dt;
                } else {
                    jet.u +=
                        dt *
                        (jet.phase === "fly" ? 0.045 : jet.phase === "land" ? 0.16 : jet.phase === "turn" ? 0.28 : 0.2);
                    if (jet.u >= 1) {
                        if (jet.phase === "turn") {
                            jet.phase = "takeoff";
                            jet.u = 0;
                            jet.pause = 0.2;
                        } else if (jet.phase === "takeoff") {
                            jet.phase = "fly";
                            jet.u = 0;
                        } else if (jet.phase === "fly") {
                            jet.phase = "land";
                            jet.u = 0;
                        } else {
                            st.c = jet.route.landing.ec;
                            st.r = jet.route.landing.er;
                            const oldLanding = jet.route.landing;
                            const route = chooseJetRoute(st.c, st.r);
                            st.jet = route
                                ? {
                                      route,
                                      phase: "turn",
                                      u: 0,
                                      pause: 0.45,
                                      fromHx: oldLanding.fx,
                                      fromHz: oldLanding.fz,
                                  }
                                : null;
                            continue;
                        }
                    }
                }

                const route = jet.route;
                const takeoff = route.takeoff;
                const landing = route.landing;
                const u = Math.max(0, Math.min(1, jet.u));
                let wx,
                    wy,
                    wz,
                    hx,
                    hz,
                    bank = 0,
                    pitch = 0;
                const groundY = vehicleRideY(v.code);
                if (jet.phase === "turn") {
                    const turn = smooth01(u);
                    const fromA = Math.atan2(jet.fromHz ?? -takeoff.fz, jet.fromHx ?? -takeoff.fx);
                    const toA = Math.atan2(takeoff.fz, takeoff.fx);
                    let da = toA - fromA;
                    if (da > Math.PI) da -= 2 * Math.PI;
                    if (da < -Math.PI) da += 2 * Math.PI;
                    const a = fromA + da * turn;
                    wx = takeoff.sx;
                    wy = groundY;
                    wz = takeoff.sz;
                    hx = Math.cos(a);
                    hz = Math.sin(a);
                } else if (jet.phase === "takeoff") {
                    const lift = smooth01((u - 0.55) / 0.45);
                    wx = takeoff.sx + (takeoff.ex - takeoff.sx) * u;
                    wz = takeoff.sz + (takeoff.ez - takeoff.sz) * u;
                    wy = groundY + lift * (route.p0.y - groundY);
                    pitch = lift * 0.2; // nose up while climbing away
                    hx = takeoff.fx;
                    hz = takeoff.fz;
                } else if (jet.phase === "fly") {
                    const p = cubicPoint(route.p0, route.p1, route.p2, route.p3, smooth01(u));
                    const h = cubicTangent(route.p0, route.p1, route.p2, route.p3, smooth01(u));
                    wx = p.x;
                    wy = p.y;
                    wz = p.z;
                    hx = h.x;
                    hz = h.z;
                    const cross = hx * landing.fz - hz * landing.fx;
                    bank = Math.max(-0.38, Math.min(0.38, cross * 0.1));
                    pitch = Math.max(-0.14, Math.min(0.16, Math.atan2(h.y, Math.hypot(h.x, h.z) || 1) * 0.7));
                } else {
                    const flareEnd = 0.42;
                    pitch = u < flareEnd ? 0.1 * (1 - u / flareEnd) + 0.04 : 0.04 * (1 - (u - flareEnd) / (1 - flareEnd));
                    if (u < flareEnd) {
                        const t = smooth01(u / flareEnd);
                        wx = route.p3.x + (landing.sx - route.p3.x) * t;
                        wz = route.p3.z + (landing.sz - route.p3.z) * t;
                        wy = route.p3.y + (groundY - route.p3.y) * t;
                    } else {
                        const t = (u - flareEnd) / (1 - flareEnd);
                        wx = landing.sx + (landing.ex - landing.sx) * t;
                        wz = landing.sz + (landing.ez - landing.sz) * t;
                        wy = groundY;
                    }
                    hx = landing.fx;
                    hz = landing.fz;
                }
                st.c = Math.round(wx / SP + centerC);
                st.r = Math.round(wz / SP + centerR);
                v.group.position.set(wx, wy, wz);
                v.group.rotation.set(bank, Math.atan2(-hz, hx), pitch);
                // Gear down on the ground / final approach, tucked away in cruise.
                const gear = v.group.userData.gear;
                if (gear)
                    gear.visible =
                        jet.phase === "turn" ||
                        (jet.phase === "takeoff" && u < 0.75) ||
                        (jet.phase === "land" && u > 0.25);
                continue;
            }
            const stopped = st.eout.dc === 0 && st.eout.dr === 0;
            if (st.dwell > 0) {
                // train dwelling at a station
                st.dwell -= dt;
            } else if (stopped) {
                const nb = trackNeighbours(st.c, st.r, surf);
                if (nb.length) {
                    const n = nb[Math.floor(Math.random() * nb.length)];
                    st.ein = { dc: n.c - st.c, dr: n.r - st.r };
                    st.eout = { ...st.ein };
                    st.p = 0.5; // start at the cell centre, drive out
                }
            } else {
                const arcing =
                    !(st.ein.dc === st.eout.dc && st.ein.dr === st.eout.dr) &&
                    !(st.ein.dc === -st.eout.dc && st.ein.dr === -st.eout.dr);
                const uturn = st.ein.dc === -st.eout.dc && st.ein.dr === -st.eout.dr;
                st.p += dt * VSPEED * (uturn ? 0.14 : arcing ? 0.6 : 1); // ease off for curves and turnarounds
                const nc = st.c + st.eout.dc,
                    nr = st.r + st.eout.dr;
                const nk = cellKey(nc, nr);
                const isRoad = surf === "road";
                const redLight = isRoad && lightCells.has(nk) && !canGo(sig, st.eout);
                const queued = occ.get(nk) === dirKey(st.eout); // a car ahead, same way
                const trainHold = isRoad && trainAtCrossing.has(nk); // wait for the train
                const lineP = stopLineP(v.code);
                // Stop sign: roll up to the line, then make one brief mandatory halt.
                let signHold = false;
                if (isRoad && stopCells.has(nk) && st.stopAt !== nk) {
                    signHold = true;
                    if (st.p >= lineP) {
                        st.signDwell = (st.signDwell ?? 0.8) - dt;
                        if (st.signDwell <= 0) {
                            st.signDwell = null;
                            st.stopAt = nk;
                            signHold = false;
                        }
                    }
                }
                if ((redLight || queued || trainHold || signHold) && st.p >= lineP) {
                    st.p = lineP; // hold before the intersection
                } else if (st.p >= 1) {
                    const ein = { ...st.eout };
                    const nb = trackNeighbours(nc, nr, surf);
                    const fwd = nb.filter((n) => !(n.c === nc - ein.dc && n.r === nr - ein.dr));
                    let eout;
                    if (fwd.length) {
                        const n = fwd[Math.floor(Math.random() * fwd.length)];
                        eout = { dc: n.c - nc, dr: n.r - nr };
                    } else if (nb.length)
                        eout = { dc: -ein.dc, dr: -ein.dr }; // dead end → turn back
                    else eout = { dc: 0, dr: 0 }; // track vanished → stop
                    st.c = nc;
                    st.r = nr;
                    st.ein = ein;
                    st.eout = eout;
                    st.p = Math.max(0, st.p - 1);
                    occ.set(nk, dirKey(eout)); // claim the cell this frame
                    if (st.stopAt && st.stopAt !== nk) st.stopAt = null; // left the stop sign behind
                    if (v.code === "train" && stationRailCells.has(nk)) st.dwell = 2.5; // pull into the station
                    if (v.code === "monorailtrain" && stationMonorailCells.has(nk)) st.dwell = 2.5;
                    if ((v.code === "bus" || v.code === "doubledeckerbus" || v.code === "icecreamtruck") && stationRoadCells.has(nk)) st.dwell = 2.0; // pull into the station
                }
            }

            // Position + heading for the current cell traversal.
            const cx = worldX(st.c),
                cz = worldZ(st.r);
            const inb = st.ein,
                out = st.eout;
            let px = cx,
                pz = cz,
                hx = st.hx ?? 1,
                hz = st.hz ?? 0;
            if (out.dc === 0 && out.dr === 0) {
                // parked — hold position and last heading
            } else if (inb.dc === out.dc && inb.dr === out.dr) {
                // straight
                const ex = cx - inb.dc * 0.5,
                    ez = cz - inb.dr * 0.5;
                px = ex + out.dc * st.p;
                pz = ez + out.dr * st.p;
                hx = out.dc;
                hz = out.dr;
            } else if (inb.dc === -out.dc && inb.dr === -out.dr) {
                // dead-end U-turn
                const ex = cx - inb.dc * 0.5,
                    ez = cz - inb.dr * 0.5;
                const k = 1 - Math.abs(2 * st.p - 1);
                px = ex + (cx - ex) * k;
                pz = ez + (cz - ez) * k;
                const side = (st.c + st.r) & 1 ? 1 : -1;
                const a = Math.atan2(inb.dr, inb.dc) + Math.PI * smooth01(st.p) * side;
                hx = Math.cos(a);
                hz = Math.sin(a);
            } else {
                // quarter-circle arc
                const ex = cx - inb.dc * 0.5,
                    ez = cz - inb.dr * 0.5;
                const fx = cx + out.dc * 0.5,
                    fz = cz + out.dr * 0.5;
                const pvx = cx - inb.dc * 0.5 + out.dc * 0.5,
                    pvz = cz - inb.dr * 0.5 + out.dr * 0.5;
                const a0 = Math.atan2(ez - pvz, ex - pvx);
                const a1 = Math.atan2(fz - pvz, fx - pvx);
                let da = a1 - a0;
                if (da > Math.PI) da -= 2 * Math.PI;
                if (da < -Math.PI) da += 2 * Math.PI;
                const a = a0 + da * st.p,
                    sgn = Math.sign(da) || 1;
                px = pvx + 0.5 * Math.cos(a);
                pz = pvz + 0.5 * Math.sin(a);
                hx = -Math.sin(a) * sgn;
                hz = Math.cos(a) * sgn;
            }
            st.hx = hx;
            st.hz = hz;
            if (surf === "road") {
                px += -hz * LANE;
                pz += hx * LANE;
            } // cars keep right
            const bridge = vehicleBridgeLift(v.code, st.c, st.r, px, pz, hx, hz);
            const rideY = vehicleRideY(v.code) + bridge.lift;
            v.group.position.set(px, rideY, pz);
            v.group.rotation.set(0, Math.atan2(-hz, hx), bridge.pitch);
            if (v.code === "train") recordTrainTrail(st, { x: px, y: rideY, z: pz, c: st.c, r: st.r, hx, hz });

            st.sound -= dt;
            if (st.sound <= 0) {
                st.sound = 5 + Math.random() * 6;
                if (!stopped && Math.random() < 0.5)
                    vehicleSound(v.code === "train" || v.code === "monorailtrain" ? "train" : "car");
            }
        }

        projectBubbles(t);

        idle += dt;
        if (!frozen && idle > 5 && pointers.size === 0 && !drag) {
            azim += 0.0012;
            applyCamera();
        }

        // Shadow map: static scene reuses it; moving casters refresh it at
        // ~10fps (their shadows are soft blobs — lag is invisible). While
        // arranging/shopping nothing ambient moves, so the map refreshes
        // only on edit (refreshAfterEdit/buildGround set needsUpdate).
        if (
            !frozen &&
            frameNo % 6 === 0 &&
            (vehicleSprites.length || walkers.length || squishyModels.length || attractionModels.length)
        )
            renderer.shadowMap.needsUpdate = true;
        renderer.render(scene, camera);
    }
    tick();

    // Free only per-instance resources on rebuild: the unique marking/rail box
    // geometries and the per-sprite SpriteMaterials. Shared mesh materials
    // (roadMat, grassMat, …), blockGeo/slabGeo, and cached emoji textures are
    // reused across rebuilds and must NOT be disposed here.
    function disposeGroup(group) {
        group.traverse((o) => {
            if (o.isInstancedMesh) o.dispose(); // instance buffers
            if (o.geometry && o.geometry !== blockGeo && o.geometry !== slabGeo && !o.userData?.sharedGeometry)
                o.geometry.dispose();
            if (o.material?.isSpriteMaterial) o.material.dispose(); // leave .map (texCache)
            if (o.userData?.labelMaterial) o.material.dispose();
        });
        group.removeFromParent?.();
        group.clear?.();
    }


    // Shop thumbnail: render the item's real 3D model with the EXISTING
    // renderer (no second WebGL context — iPad Safari context cap), cache
    // the data URL per code, restore viewport/shadow state afterwards.
    // Tiles/themes/hints have no standalone model -> null (emoji card).
    const thumbCache = new Map();
    function shopThumbnail(code, variantPaint = null) {
        const cacheKey = variantPaint ? `${code}|${variantPaint}` : code;
        if (thumbCache.has(cacheKey)) return thumbCache.get(cacheKey);
        let model = null;
        try {
            if (isFarmSeed(code)) model = buildFarmCrop(farmCropDef(farmCropCodeOf(code)), "ripe");
            else if (isCargoPlane(code)) model = buildCargoPlane();
            else if (isSquishy(code)) model = buildSquishy(THREE, code, variantPaint);
            else if (isDecor(code)) model = buildDecor(code);
            else if (isBuilding(code)) model = buildBuilding(code, code === "streetlabel" ? "YOUR STREET" : "", []);
            else if (isAttraction(code)) model = buildAttraction(code);
            else if (isStation(code)) model = buildStation(isMonorailStation(code));
            else if (isTower(code)) model = buildControlTower();
            else if (isTerminal(code)) model = buildAirportTerminal(true);
            else if (isStructure(code)) model = buildStructure(code);
            else if (isAnimal(code) || code === "pedestrian") model = buildAnimal(code, 1);
            else if (SHOP[code]?.vehicle) model = buildVehicleModel({ code, id: 1 });
            else if (code === "gnome") model = buildGnome();
            else if (["butterflies", "bees", "bird"].includes(code))
                model = buildCritter(code === "butterflies" ? "butterfly" : code === "bees" ? "bee" : "bird");
        } catch { model = null; }
        if (!model) { thumbCache.set(cacheKey, null); return null; }
        const sceneT = new THREE.Scene();
        sceneT.background = new THREE.Color(0xfdf3e3);
        sceneT.add(new THREE.HemisphereLight(0xffffff, 0x9db98a, 1.15));
        const sun = new THREE.DirectionalLight(0xfff2dd, 1.6);
        sun.position.set(3, 6, 4);
        sceneT.add(sun);
        const groundDisc = new THREE.Mesh(
            new THREE.CircleGeometry(1, 40),
            new THREE.MeshBasicMaterial({ color: 0xbfe3a8 }),
        );
        groundDisc.rotation.x = -Math.PI / 2;
        groundDisc.position.y = -0.02;
        sceneT.add(groundDisc);
        sceneT.add(model);
        const box = new THREE.Box3().setFromObject(model);
        const centre = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        // Bounding-sphere radius so tall/wide models (bunny ears, toast)
        // fit whole in frame instead of cropping at the thumb edge.
        const radius = Math.max(size.length() / 2, 0.6);
        groundDisc.scale.setScalar(radius * 0.85);
        groundDisc.position.x = centre.x; groundDisc.position.z = centre.z;
        groundDisc.position.y = box.min.y - 0.02;
        const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
        const distT = (radius / Math.sin((38 * Math.PI / 180) / 2)) * 1.08;
        cam.position.set(centre.x + distT * 0.72, centre.y + distT * 0.58, centre.z + distT * 0.72);
        cam.lookAt(centre.x, centre.y, centre.z);
        const prevPR = renderer.getPixelRatio();
        let url = null;
        try {
            renderer.setPixelRatio(1);
            renderer.setSize(192, 192, false);
            renderer.render(sceneT, cam);
            url = canvas.toDataURL("image/png");
        } catch { url = null; }
        renderer.setPixelRatio(prevPR);
        syncViewport();
        renderer.shadowMap.needsUpdate = true;
        disposeOne(model);
        groundDisc.geometry.dispose(); groundDisc.material.dispose();
        thumbCache.set(cacheKey, url);
        return url;
    }

    // ── Auto-arrange word plants ───────────────────────────────────────────
    // Plan only (no mutation): species/level grouping inside the area
    // the plants already occupy (minimal adjacent growth only when
    // duplicates/blocked cells leave too few original cells).
    // Blocked = every non-plant cell: surfaces,
    // buildings/structures/squishies/decor footprints (incl. grandfathered
    // cottage/coaster cells a plant currently overlaps), animals,
    // vehicles, crosswalks and bridge/monorail overlays.
    function planAutoArrangePlants() {
        const cells = computeCells();
        const blocked = new Set();
        for (const [key, cell] of cells) {
            if ((cell.occupant && cell.occupant !== "plant") ||
                (cell.surface && cell.surface !== "grass") ||
                cell.crosswalk || cell.bridgeSurface || cell.monorailSurface)
                blocked.add(key);
        }
        for (const it of placedItems) {
            if (it.col == null || it.row == null) continue;
            blocked.add(cellKey(it.col, it.row));
            if (isBuilding(it.code) || isSquishy(it.code) || isDecor(it.code) ||
                it.code === "cottage" || it.code === "rollercoaster")
                for (const spot of footprintCells(it.code, it.col, it.row, it.rotation || 0))
                    blocked.add(cellKey(spot.col, spot.row));
        }
        for (const crop of farmCrops)
            if (farmCropLive(crop))
                for (const spot of farmCellsForCrop(crop)) blocked.add(cellKey(spot.col, spot.row));
        const wordById = new Map(words.map((w) => [w.id, w.word || ""]));
        const plants = [...plantsModel.entries()]
            .filter(([, pl]) => pl.col != null && pl.row != null)
            .map(([wordId, pl]) => ({
                wordId,
                kind: plantSpecies(pl.seed).name,
                level: pl.level,
                col: pl.col,
                row: pl.row,
                word: wordById.get(wordId) || "",
            }));
        return planPlantAutoArrange({ plants, blocked, bounds: { ...B } });
    }

    // Apply plant positions in place: instance matrices move, nothing is
    // rebuilt — no ground, item or holiday rebuild (the December hitch).
    // Used for preview, cancel-restore, and (via snapshot diff) undo.
    function applyPlantPositions(positions) {
        const topByWordId = new Map(plantTops.map((t) => [t.wordId, t]));
        let missingEntry = false;
        let grew = false;
        for (const pos of positions || []) {
            const entry = plantsModel.get(pos.wordId);
            if (!entry) continue;
            if (pos.col < B.minC || pos.col > B.maxC || pos.row < B.minR || pos.row > B.maxR)
                grew = true;
            entry.col = pos.col;
            entry.row = pos.row;
            const sprite = plantEntries.get(pos.wordId);
            if (sprite) movePlantInstances(sprite, worldX(pos.col), worldZ(pos.row), topByWordId);
            else missingEntry = true;
        }
        if (grew) {
            computeBounds(true); // keep world origin: no camera jump
            buildGround(); // field edge moved; holiday border follows on next holiday edit/reload
        }
        currentCells = computeCells();
        if (missingEntry) buildPlants(true); // chunked first build had not reached every plant
        renderer.shadowMap.needsUpdate = true;
        return true;
    }

    function setLayoutLocked(on) {
        layoutLocked = !!on;
        if (layoutLocked) {
            endDrag(false);
            pendingPlace = null;
            selectedId = null;
            cb.selectItem(null);
        }
    }

    // ── Layout snapshot / restore (Arrange undo/redo) ─────────────────────
    // Farm crops are excluded from snapshots (planting/harvest are not
    // undoable); applyLayoutSnapshot preserves their occupancy because
    // computeCells always includes them.
    // Snapshot = placed items (position, rotation, paint/style metadata)
    // + plant positions. Tray (unplaced) items are page state, not scene
    // state. applyLayoutSnapshot rebuilds the scene from a snapshot
    // without firing persistence callbacks — the page diffs snapshots and
    // persists the difference itself.
    function getLayoutSnapshot() {
        return {
            items: placedItems
                .filter((it) => it.col != null && it.row != null)
                .map((it) => ({
                    id: it.id, code: it.code, col: it.col, row: it.row,
                    rotation: it.rotation || 0, paint: it.paint || null,
                    airline: it.airline || null, coating: it.coating || null,
                    custom_label: it.custom_label || null,
                }))
                .sort((a, b) => String(a.id).localeCompare(String(b.id))),
            plants: [...plantsModel.entries()]
                .filter(([, pl]) => pl.col != null && pl.row != null)
                .map(([wordId, pl]) => ({ wordId, col: pl.col, row: pl.row }))
                .sort((a, b) => String(a.wordId).localeCompare(String(b.wordId))),
        };
    }
    function applyLayoutSnapshot(snapshot) {
        if (!snapshot) return false;
        // Plant-only restore (auto-arrange undo/redo): move instances in
        // place instead of rebuilding ground/items/holiday.
        const currentItems = getLayoutSnapshot().items;
        if (JSON.stringify(currentItems) === JSON.stringify(snapshot.items || [])) {
            selectedId = null;
            pendingPlace = null;
            return applyPlantPositions(snapshot.plants || []);
        }
        placedItems = (snapshot.items || []).map((it) => ({ ...it }));
        for (const pl of snapshot.plants || []) {
            const entry = plantsModel.get(pl.wordId);
            if (entry) { entry.col = pl.col; entry.row = pl.row; }
        }
        selectedId = null;
        pendingPlace = null;
        vehicleState.clear(); // vehicles re-anchor on their restored cells
        resetAnimalWalkers();
        computeBounds(true); // keep world origin: no camera jump on undo
        currentCells = computeCells();
        applyQuality();
        buildGround();
        buildPlants(true);
        buildItems();
        buildFarmCrops();
        syncSeaplane();
        buildHoliday();
        renderer.shadowMap.needsUpdate = true;
        return true;
    }

    function dispose() {
        finishCargoFlight();
        if (seaplane) { disposeOne(seaplane.group); seaplane = null; }
        cancelSquishPress(false);
        cancelAnimationFrame(raf);
        ro.disconnect();
        io?.disconnect();
        canvas.removeEventListener("pointerdown", onDown);
        canvas.removeEventListener("pointermove", onMove);
        canvas.removeEventListener("pointerup", onUp);
        canvas.removeEventListener("pointercancel", onUp);
        canvas.removeEventListener("wheel", onWheel);
        layer.remove();
        scene.traverse((o) => {
            if (o.material) {
                const mats = Array.isArray(o.material) ? o.material : [o.material];
                mats.forEach((m) => {
                    m.map?.dispose?.();
                    m.dispose?.();
                });
            }
            o.geometry?.dispose?.();
        });
        texCache.forEach((tx) => tx.dispose());
        labelTextureCache.forEach((tx) => tx.dispose());
        renderer.dispose();
        // Free the context slot: Safari caps live WebGL contexts and SPA
        // revisits otherwise accumulate them until creation fails.
        renderer.forceContextLoss?.();
    }

    return {
        dispose,
        addDecoration,
        waterPlant,
        growPlant,
        setTheme,
        setHoliday,
        setArrangeMode,
        setShopOpen,
        beginPlaceFromTray,
        armPlaceFromTray,
        cancelPendingPlace,
        selectItem,
        removeSelected,
        rotateItem,
        setItemRotation,
        setCarColor,
        setBunVariant,
        setPlaneStyle,
        setStreetLabel,
        zoomView,
        panView,
        recenterView,
        fitGardenView,
        beginSetCenterMode,
        cancelSetCenterMode,
        shopThumbnail,
        getLayoutSnapshot,
        applyLayoutSnapshot,
        planAutoArrangePlants,
        applyPlantPositions,
        setLayoutLocked,
        addFarmCrop,
        removeFarmCrop,
        refreshFarmCrops,
        flyCargoPlane,
    };
}
