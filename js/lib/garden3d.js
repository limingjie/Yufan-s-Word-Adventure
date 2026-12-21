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

import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/+esm";

import { masteryEmoji } from "./srs.js";
import { SHOP } from "./coins.js";
import { creatureSound, vehicleSound, squishySound } from "./audio.js";
import { buildGrassCushion, buildGrassDecoration, buildSquishy } from "./squishies.js";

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
const cellKey = (c, r) => `${c}:${r}`;

export function createGarden(canvas, opts = {}) {
    const words = opts.words || [];
    const dueIds = opts.dueIds || new Set();
    const pedestrianOutfits = new Map();
    const pedestrianSpawnCells = new Map();
    const onClick = opts.onPlantClick || (() => {});
    const cb = {
        assignHomes: opts.onAssignHomes || (() => {}),
        itemMoved: opts.onItemMoved || (() => {}),
        itemRemoved: opts.onItemRemoved || (() => {}),
        plantMoved: opts.onPlantMoved || (() => {}),
        selectItem: opts.onSelectItem || (() => {}),
        invalidDrop: opts.onInvalidDrop || (() => {}),
        setCenterMode: opts.onSetCenterModeChange || (() => {}),
    };
    let isNight = !!opts.night;
    let isWarm = !!opts.warm;
    let arrange = false;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    // iPad Safari loses the WebGL context under GPU memory pressure
    // (getShaderInfoLog returns null -> Three.js throws). Cap the
    // drawing buffer harder on touch devices.
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, coarse ? 1.5 : 2));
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

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);

    // Flat lighting (no gradients). Warmer if "Sunny Day"; dimmer at night.
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.82);
    scene.add(ambientLight);
    const sunLight = new THREE.DirectionalLight(0xffffff, 0.9);
    sunLight.position.set(6, 14, 8);
    scene.add(sunLight);
    function setTheme({ night = isNight, warm = isWarm } = {}) {
        isNight = !!night;
        isWarm = !!warm;
        ambientLight.intensity = isNight ? 0.55 : isWarm ? 0.95 : 0.82;
        sunLight.color.set(isWarm && !isNight ? 0xfff0c0 : 0xffffff);
        sunLight.intensity = isNight ? 0.5 : 0.9;
        updateWalkerSleep();
        updateNightGlow();
    }

    // ── Materials & shared geometry ────────────────────────────────────────────
    const dirtMat = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 1, flatShading: true });
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x5fae3a, roughness: 1, flatShading: true });
    const grassMatAlt = new THREE.MeshStandardMaterial({ color: 0x69b943, roughness: 1, flatShading: true });
    const waterMat = new THREE.MeshStandardMaterial({ color: 0x2f8fe8, roughness: 0.7, flatShading: true });
    const oceanMat = new THREE.MeshStandardMaterial({ color: 0x1976d2, roughness: 0.55, flatShading: true });
    const beachMat = new THREE.MeshStandardMaterial({ color: 0xe8c878, roughness: 1, flatShading: true });
    const parkingMat = new THREE.MeshStandardMaterial({ color: 0x62676d, roughness: 1, flatShading: true });
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xb8bec8, roughness: 1, flatShading: true });
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x4a4a4f, roughness: 1, flatShading: true });
    const highwayMat = new THREE.MeshStandardMaterial({ color: 0x34383d, roughness: 1, flatShading: true });
    const trailMat = new THREE.MeshStandardMaterial({ color: 0xa77b48, roughness: 1, flatShading: true });
    const sidewalkMat = new THREE.MeshStandardMaterial({ color: 0xc3c6c8, roughness: 1, flatShading: true });
    const sidewalkJointMat = new THREE.MeshStandardMaterial({ color: 0x8e969c, roughness: 1, flatShading: true });
    const runwayMat = new THREE.MeshStandardMaterial({ color: 0x363a3f, roughness: 1, flatShading: true });
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xf2c84b, roughness: 1, flatShading: true });
    const tieMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 1, flatShading: true });
    const railMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.6, flatShading: true });
    const okMat = new THREE.MeshStandardMaterial({ color: 0x35c759, transparent: true, opacity: 0.45 });
    const badMat = new THREE.MeshStandardMaterial({ color: 0xff3b30, transparent: true, opacity: 0.45 });
    // BoxGeometry material order: +x,-x,+y(top),-y,+z,-z
    const blockMats = (top) => [dirtMat, dirtMat, top, dirtMat, dirtMat, dirtMat];
    const solidMats = (mat) => [mat, mat, mat, mat, mat, mat];
    const blockGeo = new THREE.BoxGeometry(SP, 1, SP);
    const slabGeo = new THREE.BoxGeometry(SP, 0.1, SP);

    // ── Voxel models (flat-colour boxes, no external assets) ────────────────────
    // Shared materials so rebuilds never dispose them (disposeGroup frees only the
    // per-box geometries). Models face +x and sit with their base on y = 0; the
    // caller positions the group on the block top. Windows tagged userData.glow
    // are swapped to a bright material at night (updateNightGlow).
    const flat = (c, extra) => new THREE.MeshStandardMaterial({ color: c, roughness: 1, flatShading: true, ...extra });
    const PAL = {
        carBody: flat(0xe23b3b),
        carRoof: flat(0xb52d2d),
        carBlue: flat(0x2878d0),
        carBlueRoof: flat(0x1d5599),
        carGreen: flat(0x2caa68),
        carGreenRoof: flat(0x1e7548),
        boat: flat(0xf4f6f8),
        boatHull: flat(0x7a3e2b),
        boatSail: flat(0xfff4cf, { side: THREE.DoubleSide }),
        busBody: flat(0x2574d8),
        busRoof: flat(0x1954a6),
        jetBody: flat(0xf4f6f8),
        jetStripe: flat(0x2f8fe8),
        tyre: flat(0x23282f),
        glass: flat(0x9fd8ff),
        headlight: flat(0xfff2a8),
        taillight: flat(0x8a1414),
        trainBody: flat(0x2f8f4e),
        trainRoof: flat(0x256b3c),
        trainTrim: flat(0xf2c84b),
        trainCarBody: flat(0xb94848),
        trainCarRoof: flat(0x7b3030),
        trainCarTrim: flat(0xf0d68a),
        monoBody: flat(0x27a5a0),
        monoRoof: flat(0x176e73),
        monoTrim: flat(0xffd34e),
        bikeFrame: flat(0xe34242),
        bikeMetal: flat(0x444b52),
        ferryBody: flat(0xf5f4ef),
        ferryTrim: flat(0xd83e3e),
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
        fwater: flat(0x3aa0f0, { transparent: true, opacity: 0.92 }),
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
        fencePost: flat(0x8a5a2b),
        fenceRail: flat(0xc89552),
        fenceCap: flat(0xe5b86b),
        // Animals.
        cat: flat(0xf0a23b),
        dog: flat(0xb07a45),
        rabbit: flat(0xeeeeee),
        chicken: flat(0xfafafa),
        pig: flat(0xf3a6c0),
        cow: flat(0xf2efe9),
        cowSpot: flat(0x2a2a2a),
        beak: flat(0xf2a23b),
        deer: flat(0xb47a3c),
        deerChest: flat(0xe8c596),
        antler: flat(0xdfc48a),
        bear: flat(0x6b4423),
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
        bfA: flat(0xff7fb0, { transparent: true, opacity: 0.92, side: THREE.DoubleSide }),
        bfB: flat(0x7fb6ff, { transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
        bfEdge: flat(0x2f2250, { side: THREE.DoubleSide }),
        bfSpot: flat(0xfff2a8, { side: THREE.DoubleSide }),
        birdBody: flat(0x6fb0e8),
        birdWing: flat(0x4a86c8),
        birdWingFace: flat(0x4a86c8, { side: THREE.DoubleSide }),
        birdChest: flat(0xeaf6ff),
        birdTail: flat(0x2f5f8f),
        // Gnome.
        gHat: flat(0xd33b3b),
        gBody: flat(0x3a6fd0),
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
        court: flat(0x287d63),
        courtLine: flat(0xf5f0dc),
        castleStone: flat(0xb6b4a8),
        mountainRock: flat(0x697176),
        mountainRockAlt: flat(0x777e82),
        mountainRockDark: flat(0x535b60),
        mountainSnow: flat(0xe5edf0),
        tunnelDark: flat(0x1d2226),
    };
    function vbox(group, w, h, d, x, y, z, mat, glow) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.set(x, y, z);
        if (glow) m.userData.glow = true;
        group.add(m);
        return m;
    }
    function vellipsoid(group, rx, ry, rz, x, y, z, mat, glow = false) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), mat);
        m.scale.set(rx, ry, rz);
        m.position.set(x, y, z);
        if (glow) m.userData.glow = true;
        group.add(m);
        return m;
    }
    function orientAxis(mesh, axis) {
        if (axis === "x") mesh.rotation.z = Math.PI / 2;
        else if (axis === "z") mesh.rotation.x = Math.PI / 2;
    }
    function vcyl(group, radius, depth, x, y, z, mat, axis = "y", segments = 14, glow = false) {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, depth, segments), mat);
        orientAxis(m, axis);
        m.position.set(x, y, z);
        if (glow) m.userData.glow = true;
        group.add(m);
        return m;
    }
    function vcone(group, radius, height, x, y, z, mat, axis = "y", segments = 14) {
        const m = new THREE.Mesh(new THREE.ConeGeometry(radius, height, segments), mat);
        orientAxis(m, axis);
        m.position.set(x, y, z);
        group.add(m);
        return m;
    }
    function vshape(group, points, x, y, z, mat, { scale = 1, rotX = -Math.PI / 2, rotY = 0, rotZ = 0 } = {}) {
        const s = new THREE.Shape();
        points.forEach(([px, py], i) => {
            if (i === 0) s.moveTo(px, py);
            else s.lineTo(px, py);
        });
        s.closePath();
        if (mat.side !== THREE.DoubleSide) {
            mat.side = THREE.DoubleSide;
            mat.needsUpdate = true;
        }
        const m = new THREE.Mesh(new THREE.ShapeGeometry(s), mat);
        m.position.set(x, y, z);
        m.rotation.set(rotX, rotY, rotZ);
        m.scale.set(scale, scale, scale);
        group.add(m);
        return m;
    }
    function vleaf(group, w, d, x, y, z, mat, rotY = 0, rotZ = 0) {
        return vshape(
            group,
            [
                [0, d * 0.5],
                [w * 0.42, d * 0.08],
                [w * 0.22, -d * 0.38],
                [0, -d * 0.5],
                [-w * 0.22, -d * 0.38],
                [-w * 0.42, d * 0.08],
            ],
            x,
            y,
            z,
            mat,
            { rotY, rotZ },
        );
    }
    function vpetal(group, w, h, x, y, z, mat, rotZ = 0) {
        const p = vshape(
            group,
            [
                [0, h * 0.5],
                [w * 0.38, h * 0.12],
                [w * 0.24, -h * 0.28],
                [0, -h * 0.42],
                [-w * 0.24, -h * 0.28],
                [-w * 0.38, h * 0.12],
            ],
            x,
            y,
            z,
            mat,
            { rotX: 0, rotZ },
        );
        return p;
    }
    function wingShape(type) {
        const s = new THREE.Shape();
        if (type === "beeHind") {
            s.moveTo(-0.04, 0);
            s.bezierCurveTo(-0.12, 0.04, -0.13, 0.16, -0.03, 0.2);
            s.bezierCurveTo(0.06, 0.18, 0.08, 0.05, 0.01, 0);
        } else if (type === "butterFore") {
            s.moveTo(0.02, 0);
            s.bezierCurveTo(0.2, 0.04, 0.25, 0.24, 0.11, 0.38);
            s.bezierCurveTo(-0.04, 0.43, -0.08, 0.16, 0.02, 0);
        } else if (type === "butterHind") {
            s.moveTo(-0.02, 0);
            s.bezierCurveTo(-0.18, 0.04, -0.23, 0.22, -0.09, 0.32);
            s.bezierCurveTo(0.06, 0.28, 0.08, 0.08, -0.02, 0);
        } else if (type === "birdWing") {
            s.moveTo(-0.12, 0);
            s.bezierCurveTo(0.02, 0.02, 0.2, 0.12, 0.23, 0.25);
            s.bezierCurveTo(0.1, 0.31, -0.09, 0.22, -0.16, 0.08);
            s.bezierCurveTo(-0.18, 0.04, -0.16, 0.01, -0.12, 0);
        } else {
            s.moveTo(-0.02, 0);
            s.bezierCurveTo(-0.12, 0.04, -0.14, 0.2, -0.02, 0.26);
            s.bezierCurveTo(0.12, 0.24, 0.16, 0.07, 0.03, 0);
        }
        return s;
    }
    function orientWingSurface(obj, side) {
        obj.rotation.x = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    function wingMembrane(type, mat, side, scale = 1) {
        const mesh = new THREE.Mesh(new THREE.ShapeGeometry(wingShape(type), 10), mat);
        orientWingSurface(mesh, side);
        mesh.scale.set(scale, scale, scale);
        return mesh;
    }
    function wingVeins(side, segments, scale = 1) {
        const pts = [];
        segments.forEach(([a, b]) => {
            pts.push(new THREE.Vector3(a[0], a[1], 0), new THREE.Vector3(b[0], b[1], 0));
        });
        const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), PAL.wingVein);
        orientWingSurface(line, side);
        line.scale.set(scale, scale, scale);
        return line;
    }
    function wingDot(parent, side, x, span, r, mat) {
        const dot = new THREE.Mesh(new THREE.CircleGeometry(r, 12), mat);
        dot.position.set(x, 0.003, side * span);
        orientWingSurface(dot, side);
        parent.add(dot);
        return dot;
    }
    function wingPivot(side, x, y, z, base, flapScale = 1) {
        const pivot = new THREE.Group();
        pivot.position.set(x, y, z);
        pivot.userData.wing = side;
        pivot.userData.wingBase = base;
        pivot.userData.flapScale = flapScale;
        pivot.rotation.x = base;
        return pivot;
    }
    function vwheel(group, radius, width, x, y, z, mat = PAL.tyre, hub = PAL.stone) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 16), mat);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(x, y, z);
        group.add(wheel);
        const outward = Math.sign(z) || 1;
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.42, radius * 0.42, 0.012, 12), hub);
        cap.rotation.x = Math.PI / 2;
        cap.position.set(x, y, z + outward * (width * 0.5 + 0.008));
        group.add(cap);
        return wheel;
    }
    function octagonGeometry(radius) {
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
        return new THREE.ShapeGeometry(s);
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
        const roof = color === "blue" ? PAL.carBlueRoof : color === "green" ? PAL.carGreenRoof : PAL.carRoof;
        vellipsoid(g, 0.4, 0.11, 0.23, 0, 0.18, 0, body); // rounded chassis
        vellipsoid(g, 0.23, 0.12, 0.21, -0.04, 0.34, 0, PAL.glass); // cabin glass
        vbox(g, 0.34, 0.07, 0.36, -0.04, 0.45, 0, roof); // roof
        vbox(g, 0.12, 0.1, 0.36, 0.23, 0.34, 0, PAL.glass); // windshield
        vbox(g, 0.12, 0.08, 0.34, -0.27, 0.32, 0, PAL.glass); // rear window
        vellipsoid(g, 0.16, 0.045, 0.18, 0.25, 0.27, 0, body); // hood
        vellipsoid(g, 0.12, 0.04, 0.17, -0.31, 0.26, 0, roof); // trunk
        vbox(g, 0.05, 0.05, 0.3, 0.42, 0.18, 0, PAL.dark); // grille
        vbox(g, 0.05, 0.035, 0.18, 0.47, 0.17, 0, PAL.signWhite); // plate
        for (const sz of [0.13, -0.13]) vellipsoid(g, 0.035, 0.028, 0.03, 0.39, 0.18, sz, PAL.headlight);
        for (const sz of [0.13, -0.13]) vellipsoid(g, 0.025, 0.026, 0.026, -0.39, 0.18, sz, PAL.taillight);
        vcyl(g, 0.018, 0.08, 0.15, 0.31, 0.25, PAL.dark, "z", 8); // side mirrors
        vcyl(g, 0.018, 0.08, 0.15, 0.31, -0.25, PAL.dark, "z", 8);
        for (const sz of [0.235, -0.235]) {
            vbox(g, 0.03, 0.13, 0.025, 0.02, 0.25, sz, roof); // door pillar
            vbox(g, 0.18, 0.035, 0.025, -0.05, 0.2, sz, roof); // door line
        }
        vbox(g, 0.08, 0.04, 0.34, -0.43, 0.12, 0, PAL.tyre); // rear bumper
        for (const sx of [0.22, -0.22]) for (const sz of [0.24, -0.24]) vwheel(g, 0.085, 0.075, sx, 0.08, sz);
        return g;
    }
    function buildBoat() {
        const g = new THREE.Group();
        vshape(
            g,
            [
                [-0.48, -0.18],
                [0.48, -0.18],
                [0.3, 0.18],
                [-0.3, 0.18],
            ],
            0,
            0.12,
            0,
            PAL.boatHull,
        );
        vbox(g, 0.08, 0.58, 0.06, 0, 0.5, 0, PAL.pole);
        vshape(
            g,
            [
                [0, 0],
                [0.34, -0.2],
                [0.34, 0.2],
            ],
            0.02,
            0.72,
            0,
            PAL.boatSail,
            { rotX: -Math.PI / 2 },
        );
        return g;
    }
    function buildFerry() {
        const g = new THREE.Group();
        vshape(
            g,
            [
                [-0.5, -0.24],
                [0.5, -0.24],
                [0.38, 0.24],
                [-0.38, 0.24],
            ],
            0,
            0.16,
            0,
            PAL.ferryBody,
        );
        vbox(g, 0.56, 0.22, 0.34, -0.03, 0.31, 0, PAL.ferryBody);
        vbox(g, 0.56, 0.035, 0.36, -0.03, 0.44, 0, PAL.ferryTrim);
        vbox(g, 0.34, 0.16, 0.04, 0.18, 0.33, 0.18, PAL.glass);
        vbox(g, 0.34, 0.16, 0.04, 0.18, 0.33, -0.18, PAL.glass);
        vbox(g, 0.08, 0.36, 0.08, -0.26, 0.55, 0, PAL.pole);
        vbox(g, 0.2, 0.04, 0.2, -0.26, 0.74, 0, PAL.ferryTrim);
        for (const x of [-0.28, 0, 0.28]) vellipsoid(g, 0.045, 0.045, 0.045, x, 0.22, 0.27, PAL.headlight);
        return g;
    }
    function buildBike() {
        const g = new THREE.Group();
        const rearX = -0.34;
        const frontX = 0.34;
        const wheelY = 0.18;
        for (const wheelX of [rearX, frontX]) {
            const tire = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.025, 8, 20), PAL.tyre);
            tire.position.set(wheelX, wheelY, 0);
            g.add(tire);
            const rim = new THREE.Mesh(new THREE.TorusGeometry(0.112, 0.008, 6, 20), PAL.bikeMetal);
            rim.position.set(wheelX, wheelY, 0);
            g.add(rim);
            vcyl(g, 0.025, 0.28, wheelX, wheelY, 0, PAL.bikeMetal, "z", 8);
            const spokePoints = [];
            for (let index = 0; index < 8; index++) {
                const angle = (index * Math.PI) / 4;
                for (const side of [-0.035, 0.035]) {
                    spokePoints.push(
                        new THREE.Vector3(wheelX, wheelY, side),
                        new THREE.Vector3(wheelX + Math.cos(angle) * 0.11, wheelY + Math.sin(angle) * 0.11, side),
                    );
                }
            }
            g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(spokePoints), PAL.bikeMetal));
        }
        const frameTube = (start, end, radius, material) => {
            const direction = new THREE.Vector3().subVectors(end, start);
            const tube = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, direction.length(), 8), material);
            tube.position.copy(start).add(end).multiplyScalar(0.5);
            tube.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
            g.add(tube);
        };
        const rearAxle = new THREE.Vector3(rearX, wheelY, 0);
        const frontAxle = new THREE.Vector3(frontX, wheelY, 0);
        const crank = new THREE.Vector3(-0.04, 0.25, 0);
        const seatJoint = new THREE.Vector3(-0.2, 0.49, 0);
        const headJoint = new THREE.Vector3(0.22, 0.48, 0);
        frameTube(rearAxle, crank, 0.022, PAL.bikeFrame);
        frameTube(crank, seatJoint, 0.022, PAL.bikeFrame);
        frameTube(seatJoint, headJoint, 0.022, PAL.bikeFrame);
        frameTube(headJoint, crank, 0.022, PAL.bikeFrame);
        frameTube(rearAxle, seatJoint, 0.018, PAL.bikeMetal);
        frameTube(headJoint, frontAxle, 0.02, PAL.bikeMetal);
        vbox(g, 0.2, 0.045, 0.11, -0.21, 0.55, 0, PAL.dark); // saddle
        frameTube(seatJoint, new THREE.Vector3(-0.2, 0.55, 0), 0.018, PAL.bikeMetal);
        frameTube(headJoint, new THREE.Vector3(0.27, 0.63, 0), 0.018, PAL.bikeMetal);
        vbox(g, 0.05, 0.035, 0.3, 0.27, 0.63, 0, PAL.bikeMetal); // handlebar
        vcyl(g, 0.03, 0.2, crank.x, crank.y, 0, PAL.bikeMetal, "z", 8);
        frameTube(crank, new THREE.Vector3(0.04, 0.18, 0.1), 0.016, PAL.bikeMetal);
        frameTube(crank, new THREE.Vector3(-0.12, 0.31, -0.1), 0.016, PAL.bikeMetal);
        vbox(g, 0.12, 0.24, 0.12, -0.04, 0.7, 0, PAL.buildingBlue); // seated rider
        vellipsoid(g, 0.075, 0.085, 0.07, -0.04, 0.87, 0, PAL.gFace);
        frameTube(new THREE.Vector3(0.01, 0.76, 0), new THREE.Vector3(0.24, 0.63, 0.07), 0.025, PAL.buildingBlue);
        frameTube(new THREE.Vector3(0.01, 0.76, 0), new THREE.Vector3(0.24, 0.63, -0.07), 0.025, PAL.buildingBlue);
        frameTube(new THREE.Vector3(-0.08, 0.61, 0.04), new THREE.Vector3(0.03, 0.3, 0.08), 0.035, PAL.dark);
        frameTube(new THREE.Vector3(-0.08, 0.61, -0.04), new THREE.Vector3(-0.12, 0.34, -0.08), 0.035, PAL.dark);
        return g;
    }
    function buildMonorailTrain() {
        const g = new THREE.Group();
        vbox(g, 0.94, 0.28, 0.48, 0, 0.62, 0, PAL.monoBody);
        vellipsoid(g, 0.42, 0.15, 0.24, 0.02, 0.77, 0, PAL.monoRoof);
        vbox(g, 0.9, 0.045, 0.5, 0, 0.86, 0, PAL.monoTrim);
        for (const x of [-0.28, 0, 0.28]) {
            vbox(g, 0.13, 0.13, 0.035, x, 0.69, 0.245, PAL.glass);
            vbox(g, 0.13, 0.13, 0.035, x, 0.69, -0.245, PAL.glass);
        }
        vbox(g, 0.06, 0.12, 0.28, 0.47, 0.68, 0, PAL.glass);
        vbox(g, 0.18, 0.05, 0.1, 0, 0.35, 0, PAL.monoRoof);
        vbox(g, 0.32, 0.08, 0.12, 0, 0.3, 0, PAL.monoTrim);
        for (const x of [-0.35, 0.35]) vcyl(g, 0.035, 0.12, x, 0.48, 0, PAL.bikeMetal, "y", 8);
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
        const legs = [];
        const arms = [];
        vellipsoid(g, 0.1, 0.12, 0.1, 0, 0.78, 0, PAL.gFace);
        vellipsoid(g, 0.1, 0.045, 0.1, 0, 0.87, 0, outfit.hair);
        if (outfit.hat) {
            vbox(g, 0.22, 0.045, 0.22, 0, 0.9, 0, outfit.hat);
            vbox(g, 0.14, 0.09, 0.14, 0, 0.96, 0, outfit.hat);
        }
        vbox(g, 0.18, 0.3, 0.14, 0, 0.52, 0, outfit.shirt);
        for (const z of [-0.13, 0.13]) {
            const arm = vbox(g, 0.055, 0.2, 0.055, 0, 0.51, z, outfit.shirt);
            arm.userData.walkArm = z > 0 ? 1 : -1;
            arms.push(arm);
            vellipsoid(g, 0.035, 0.035, 0.035, 0, 0.39, z, PAL.gFace);
        }
        for (const z of [-0.06, 0.06]) {
            const leg = vbox(g, 0.06, 0.28, 0.06, 0, 0.22, z, outfit.pants);
            leg.userData.walkLeg = z > 0 ? 1 : -1;
            legs.push(leg);
        }
        g.userData.walkLegs = legs;
        g.userData.walkArms = arms;
        return g;
    }
    function buildBus(doubleDeck = false) {
        const g = new THREE.Group();
        vbox(g, 0.94, 0.28, 0.44, 0, 0.22, 0, PAL.busBody); // long blue body
        vellipsoid(g, 0.43, 0.07, 0.23, -0.02, 0.4, 0, PAL.busRoof);
        for (const sx of [-0.26, -0.06, 0.14]) {
            vbox(g, 0.12, 0.11, 0.04, sx, 0.33, 0.24, PAL.glass);
            vbox(g, 0.12, 0.11, 0.04, sx, 0.33, -0.24, PAL.glass);
        }
        vbox(g, 0.12, 0.18, 0.04, 0.35, 0.25, 0.24, PAL.glass); // front door/window
        vbox(g, 0.12, 0.18, 0.04, 0.35, 0.25, -0.24, PAL.glass);
        vbox(g, 0.04, 0.2, 0.04, 0.23, 0.23, 0.25, PAL.dark); // door split
        vbox(g, 0.04, 0.2, 0.04, 0.23, 0.23, -0.25, PAL.dark);
        vbox(g, 0.04, 0.08, 0.3, 0.49, 0.28, 0, PAL.glass); // front windshield
        vbox(g, 0.18, 0.05, 0.26, 0.49, 0.39, 0, PAL.trainTrim); // route sign
        for (const sz of [0.13, -0.13]) vellipsoid(g, 0.028, 0.028, 0.03, 0.49, 0.22, sz, PAL.headlight);
        for (const sz of [0.13, -0.13]) vellipsoid(g, 0.024, 0.025, 0.028, -0.49, 0.2, sz, PAL.taillight);
        vbox(g, 0.2, 0.05, 0.46, 0.02, 0.11, 0, PAL.busRoof);
        vcyl(g, 0.025, 0.42, -0.18, 0.47, 0, PAL.busRoof, "z", 10);
        vcyl(g, 0.025, 0.42, 0.18, 0.47, 0, PAL.busRoof, "z", 10);
        if (doubleDeck) {
            vbox(g, 0.9, 0.24, 0.42, 0, 0.62, 0, PAL.busBody);
            for (const sx of [-0.26, -0.06, 0.14]) {
                vbox(g, 0.12, 0.1, 0.04, sx, 0.65, 0.23, PAL.glass);
                vbox(g, 0.12, 0.1, 0.04, sx, 0.65, -0.23, PAL.glass);
            }
            vbox(g, 0.94, 0.04, 0.44, 0, 0.49, 0, PAL.busRoof);
        }
        vbox(g, 0.72, 0.035, 0.035, -0.05, 0.18, 0.255, PAL.headlight);
        vbox(g, 0.72, 0.035, 0.035, -0.05, 0.18, -0.255, PAL.headlight);
        for (const sx of [0.3, -0.3]) for (const sz of [0.25, -0.25]) vwheel(g, 0.09, 0.08, sx, 0.08, sz);
        return g;
    }
    function buildTrain() {
        const g = new THREE.Group();
        vcyl(g, 0.2, 0.72, 0.02, 0.28, 0, PAL.trainBody, "x", 16); // boiler
        vbox(g, 0.78, 0.08, 0.44, 0.02, 0.11, 0, PAL.trainBody); // running board
        vbox(g, 0.28, 0.24, 0.42, -0.26, 0.48, 0, PAL.trainBody); // cab
        vbox(g, 0.3, 0.06, 0.44, -0.26, 0.62, 0, PAL.trainRoof); // cab roof
        vbox(g, 0.06, 0.1, 0.3, -0.12, 0.5, 0, PAL.glass); // cab window
        vbox(g, 0.07, 0.22, 0.44, 0.4, 0.22, 0, PAL.trainTrim); // front buffer (+x)
        vcyl(g, 0.055, 0.22, 0.22, 0.5, 0, PAL.stack, "y", 14); // smokestack
        vcyl(g, 0.08, 0.04, 0.22, 0.63, 0, PAL.stack, "y", 14);
        vellipsoid(g, 0.08, 0.055, 0.08, 0.02, 0.5, 0, PAL.trainTrim); // steam dome
        vbox(g, 0.58, 0.06, 0.04, 0.03, 0.37, 0.24, PAL.trainTrim); // side stripe
        vbox(g, 0.58, 0.06, 0.04, 0.03, 0.37, -0.24, PAL.trainTrim);
        vellipsoid(g, 0.07, 0.06, 0.055, 0.45, 0.36, 0, PAL.headlight); // front lamp
        vbox(g, 0.12, 0.1, 0.34, 0.47, 0.18, 0, PAL.stack); // cowcatcher/bumper
        vbox(g, 0.18, 0.04, 0.5, -0.43, 0.56, 0, PAL.trainRoof); // cab eave
        vbox(g, 0.04, 0.12, 0.34, -0.4, 0.46, 0, PAL.glass); // rear cab window
        vbox(g, 0.16, 0.06, 0.5, 0.45, 0.16, 0, PAL.trainTrim); // pilot face
        for (const sz of [0.26, -0.26]) {
            vbox(g, 0.18, 0.04, 0.035, 0.22, 0.43, sz, PAL.stack); // side handrail
            vbox(g, 0.18, 0.04, 0.035, -0.18, 0.43, sz, PAL.stack);
        }
        for (const sx of [-0.3, -0.08, 0.16, 0.34])
            for (const sz of [0.25, -0.25]) vwheel(g, 0.07, 0.065, sx, 0.07, sz);
        for (const sz of [0.285, -0.285]) vbox(g, 0.62, 0.025, 0.025, 0.02, 0.09, sz, PAL.trainTrim); // wheel rod
        vbox(g, 0.12, 0.035, 0.08, -0.54, 0.16, 0, PAL.stack); // rear coupler
        return g;
    }
    function buildTrainCar() {
        const g = new THREE.Group();
        vbox(g, 0.82, 0.28, 0.44, 0, 0.24, 0, PAL.trainCarBody);
        vellipsoid(g, 0.38, 0.07, 0.22, 0, 0.43, 0, PAL.trainCarRoof);
        vbox(g, 0.88, 0.06, 0.48, 0, 0.52, 0, PAL.trainCarRoof);
        vbox(g, 0.74, 0.045, 0.04, 0, 0.33, 0.245, PAL.trainCarTrim);
        vbox(g, 0.74, 0.045, 0.04, 0, 0.33, -0.245, PAL.trainCarTrim);
        for (const sx of [-0.24, 0, 0.24]) {
            vbox(g, 0.13, 0.12, 0.04, sx, 0.36, 0.245, PAL.glass, true);
            vbox(g, 0.13, 0.12, 0.04, sx, 0.36, -0.245, PAL.glass, true);
        }
        for (const sx of [-0.38, 0.38]) vbox(g, 0.055, 0.2, 0.36, sx, 0.25, 0, PAL.trainCarRoof);
        for (const sx of [-0.27, 0.27]) for (const sz of [0.25, -0.25]) vwheel(g, 0.075, 0.065, sx, 0.075, sz);
        for (const sz of [0.285, -0.285]) vbox(g, 0.55, 0.025, 0.025, 0, 0.095, sz, PAL.trainCarTrim);
        vbox(g, 0.1, 0.035, 0.08, 0.49, 0.16, 0, PAL.stack); // front coupler
        vbox(g, 0.1, 0.035, 0.08, -0.49, 0.16, 0, PAL.stack); // rear coupler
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
    function buildAirlineDecal(airline, z) {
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
        const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.24), material);
        decal.position.set(-0.45, 0.52, z);
        if (z < 0) decal.rotation.y = Math.PI;
        return decal;
    }
    function buildPrivateJet(airline = "Air Canada", coating = "Gloss") {
        const g = new THREE.Group();
        const airlineColors = {
            "Air Canada": [0xf4f6f8, 0xd71920],
            Westjet: [0xf4f6f8, 0x087e8b],
            Flair: [0xfff4e6, 0xf26b38],
            "China Eastern": [0xf4f6f8, 0x1f5aa6],
            "Air China": [0xf4f6f8, 0xd71920],
        };
        const [bodyColor, stripeColor] = airlineColors[airline] || airlineColors["Air Canada"];
        let finish = { roughness: 0.45 };
        if (coating === "Metallic") finish = { metalness: 0.65, roughness: 0.28 };
        if (coating === "Matte") finish = { roughness: 1 };
        const bodyMat = flat(bodyColor, finish);
        const stripeMat = flat(stripeColor, finish);
        vcyl(g, 0.1, 0.82, 0, 0.22, 0, bodyMat, "x", 16); // fuselage faces +x
        vellipsoid(g, 0.16, 0.09, 0.09, 0.38, 0.25, 0, PAL.glass); // cockpit
        vellipsoid(g, 0.13, 0.095, 0.095, 0.48, 0.22, 0, bodyMat); // rounded nose
        vbox(g, 0.42, 0.035, 0.08, -0.05, 0.21, 0.12, bodyMat); // wing root fairings
        vbox(g, 0.42, 0.035, 0.08, -0.05, 0.21, -0.12, bodyMat);
        vshape(
            g,
            [
                [0.22, 0.1],
                [-0.06, 0.62],
                [-0.34, 0.56],
                [-0.1, 0.11],
            ],
            -0.04,
            0.21,
            0,
            bodyMat,
        );
        vshape(
            g,
            [
                [0.22, -0.1],
                [-0.06, -0.62],
                [-0.34, -0.56],
                [-0.1, -0.11],
            ],
            -0.04,
            0.21,
            0,
            bodyMat,
        );
        vcone(g, 0.055, 0.13, -0.06, 0.25, 0.49, bodyMat, "y", 3); // winglets
        vcone(g, 0.055, 0.13, -0.06, 0.25, -0.49, bodyMat, "y", 3);
        vcyl(g, 0.055, 0.14, -0.04, 0.12, 0.38, PAL.stack, "x", 12); // engine pods
        vcyl(g, 0.055, 0.14, -0.04, 0.12, -0.38, PAL.stack, "x", 12);
        vshape(
            g,
            [
                [-0.58, 0.29],
                [-0.31, 0.3],
                [-0.34, 0.48],
                [-0.28, 0.74],
                [-0.48, 0.66],
            ],
            0,
            0,
            0.035,
            bodyMat,
            { rotX: 0 },
        );
        vshape(
            g,
            [
                [-0.58, 0.29],
                [-0.31, 0.3],
                [-0.34, 0.48],
                [-0.28, 0.74],
                [-0.48, 0.66],
            ],
            0,
            0,
            -0.035,
            bodyMat,
            { rotX: 0 },
        );
        g.add(buildAirlineDecal(airline, 0.052));
        g.add(buildAirlineDecal(airline, -0.052));
        vbox(g, 0.08, 0.16, 0.075, -0.52, 0.45, 0, stripeMat); // tail colour
        vbox(g, 0.24, 0.025, 0.05, -0.47, 0.29, 0.1, bodyMat); // tailplane roots
        vbox(g, 0.24, 0.025, 0.05, -0.47, 0.29, -0.1, bodyMat);
        vshape(
            g,
            [
                [0.1, 0.09],
                [-0.13, 0.34],
                [-0.25, 0.29],
                [-0.03, 0.11],
            ],
            -0.42,
            0.29,
            0,
            bodyMat,
        );
        vshape(
            g,
            [
                [0.1, -0.09],
                [-0.13, -0.34],
                [-0.25, -0.29],
                [-0.03, -0.11],
            ],
            -0.42,
            0.29,
            0,
            bodyMat,
        );
        vcyl(g, 0.018, 0.64, -0.06, 0.34, 0, stripeMat, "x", 10); // side stripe
        for (const sx of [0.2, 0.04, -0.12, -0.28]) vbox(g, 0.045, 0.035, 0.035, sx, 0.29, 0.095, PAL.glass);
        for (const sx of [0.2, 0.04, -0.12, -0.28]) vbox(g, 0.045, 0.035, 0.035, sx, 0.29, -0.095, PAL.glass);
        vbox(g, 0.12, 0.05, 0.12, 0.5, 0.22, 0, PAL.headlight); // nose light
        vbox(g, 0.025, 0.08, 0.025, 0.31, 0.08, 0, PAL.pole);
        vwheel(g, 0.04, 0.045, 0.31, 0.035, 0);
        for (const sz of [0.17, -0.17]) {
            vbox(g, 0.025, 0.07, 0.025, -0.12, 0.08, sz, PAL.pole);
            vwheel(g, 0.045, 0.045, -0.12, 0.035, sz);
        }
        g.scale.setScalar(1.5);
        return g;
    }
    function buildHouse() {
        const g = new THREE.Group();
        vbox(g, 0.72, 0.52, 0.62, 0, 0.26, 0, PAL.wall); // walls
        const roof = vcone(g, 0.62, 0.36, 0, 0.7, 0, PAL.roof, "y", 4);
        roof.rotation.y = Math.PI / 4;
        vcyl(g, 0.055, 0.3, 0.24, 0.74, -0.1, PAL.chimney, "y", 12); // chimney
        vcyl(g, 0.075, 0.04, 0.24, 0.9, -0.1, PAL.chimney, "y", 12);
        vbox(g, 0.18, 0.28, 0.05, 0, 0.16, 0.31, PAL.door); // door (front +z)
        vellipsoid(g, 0.025, 0.025, 0.018, 0.07, 0.27, 0.35, PAL.signRed); // doorknob
        vbox(g, 0.34, 0.06, 0.16, 0, 0.04, 0.4, PAL.stone); // front step
        vbox(g, 0.48, 0.04, 0.06, 0, 0.34, 0.37, PAL.roof); // tiny awning
        vbox(g, 0.36, 0.07, 0.07, 0, 0.2, 0.36, PAL.leaf); // flowerbox
        vellipsoid(g, 0.045, 0.045, 0.04, -0.12, 0.26, 0.39, PAL.bloom);
        vellipsoid(g, 0.045, 0.045, 0.04, 0.13, 0.26, 0.39, PAL.bloomY);
        vbox(g, 0.16, 0.16, 0.05, 0.22, 0.34, 0.31, PAL.win, true); // glowing windows
        vbox(g, 0.16, 0.16, 0.05, -0.22, 0.34, 0.31, PAL.win, true);
        vbox(g, 0.05, 0.16, 0.16, 0.36, 0.34, 0, PAL.win, true);
        return g;
    }
    function buildFountain() {
        const g = new THREE.Group();
        vcyl(g, 0.42, 0.14, 0, 0.07, 0, PAL.stone, "y", 16); // base
        vcyl(g, 0.34, 0.06, 0, 0.16, 0, PAL.fwater, "y", 16); // lower pool
        vcyl(g, 0.42, 0.055, 0, 0.19, 0, PAL.stone, "y", 16);
        vcyl(g, 0.08, 0.42, 0, 0.36, 0, PAL.stone, "y", 14); // pillar
        vcyl(g, 0.22, 0.08, 0, 0.58, 0, PAL.stone, "y", 16); // upper basin
        vcyl(g, 0.17, 0.045, 0, 0.63, 0, PAL.fwater, "y", 16); // upper water
        vcone(g, 0.035, 0.34, 0, 0.82, 0, PAL.fwater, "y", 12); // water jet
        for (const [x, z] of [
            [0.14, 0],
            [-0.14, 0],
            [0, 0.14],
            [0, -0.14],
        ])
            vellipsoid(g, 0.025, 0.045, 0.025, x, 0.78, z, PAL.fwater);
        for (const [x, z] of [
            [0.26, 0.26],
            [-0.26, 0.26],
            [0.26, -0.26],
            [-0.26, -0.26],
        ])
            vellipsoid(g, 0.055, 0.04, 0.055, x, 0.24, z, PAL.stone);
        return g;
    }
    function buildControlTower() {
        const g = new THREE.Group();
        vbox(g, 0.46, 0.16, 0.46, 0, 0.08, 0, PAL.stone); // base pad
        vcyl(g, 0.14, 1.2, 0, 0.72, 0, PAL.stnPlat, "y", 14); // tall shaft
        for (const [x, z] of [
            [0.17, 0],
            [-0.17, 0],
            [0, 0.17],
            [0, -0.17],
        ])
            vcyl(g, 0.024, 1.02, x, 0.68, z, PAL.pole, "y", 10);
        vbox(g, 0.66, 0.26, 0.66, 0, 1.36, 0, PAL.wall); // glass cabin
        vbox(g, 0.58, 0.16, 0.06, 0, 1.38, 0.34, PAL.win, true);
        vbox(g, 0.58, 0.16, 0.06, 0, 1.38, -0.34, PAL.win, true);
        vbox(g, 0.06, 0.16, 0.58, 0.34, 1.38, 0, PAL.win, true);
        vbox(g, 0.06, 0.16, 0.58, -0.34, 1.38, 0, PAL.win, true);
        vbox(g, 0.78, 0.1, 0.78, 0, 1.56, 0, PAL.stnRoof);
        vcyl(g, 0.035, 0.28, 0, 1.74, 0, PAL.pole, "y", 10);
        vellipsoid(g, 0.09, 0.06, 0.09, 0, 1.9, 0, PAL.runwayLight, true);
        return g;
    }
    function buildAirportTerminal(hasGate = false) {
        const g = new THREE.Group();
        vbox(g, 0.82, 0.42, 0.62, 0, 0.23, 0, PAL.terminal);
        vbox(g, 0.9, 0.08, 0.7, 0, 0.48, 0, PAL.terminalRoof);
        vbox(g, 0.68, 0.2, 0.04, 0, 0.28, 0.33, PAL.terminalGlass, true);
        vbox(g, 0.12, 0.28, 0.08, -0.28, 0.18, 0.36, PAL.door);
        vbox(g, 0.12, 0.28, 0.08, 0.28, 0.18, 0.36, PAL.door);
        if (hasGate) {
            vbox(g, 0.38, 0.08, 0.12, 0, 0.14, -0.42, PAL.stnPlat);
            vbox(g, 0.06, 0.24, 0.06, -0.14, 0.28, -0.42, PAL.stnPost);
            vbox(g, 0.06, 0.24, 0.06, 0.14, 0.28, -0.42, PAL.stnPost);
            vbox(g, 0.38, 0.06, 0.04, 0, 0.43, -0.46, PAL.gateR);
        }
        return g;
    }
    function buildBuilding(code, customLabel = "", mountainEntrances = []) {
        const g = new THREE.Group();
        if (code === "basketballcourt") {
            vbox(g, 2.85, 0.08, 5.85, 0, 0.04, 0, PAL.court);
            vbox(g, 2.72, 0.035, 0.035, 0, 0.1, 0, PAL.courtLine);
            for (const z of [-2.82, 2.82]) vbox(g, 2.72, 0.035, 0.035, 0, 0.1, z, PAL.courtLine);
            for (const x of [-1.38, 1.38]) vbox(g, 0.035, 0.035, 5.65, x, 0.1, 0, PAL.courtLine);
            vbox(g, 2.7, 0.035, 0.035, 0, 0.1, -1.92, PAL.courtLine);
            vbox(g, 2.7, 0.035, 0.035, 0, 0.1, 1.92, PAL.courtLine);
            const centerCircle = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.035, 6, 24), PAL.courtLine);
            centerCircle.rotation.x = Math.PI / 2;
            centerCircle.position.y = 0.1;
            g.add(centerCircle);
            for (const z of [-2.58, 2.58]) {
                vbox(g, 0.08, 0.85, 0.08, 0, 0.48, z, PAL.buildingDark);
                vbox(g, 0.68, 0.46, 0.08, 0, 0.88, z, PAL.buildingWhite);
                const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.035, 5, 16), PAL.buildingRed);
                hoop.rotation.x = Math.PI / 2;
                hoop.position.set(0, 0.67, z + (z < 0 ? 0.14 : -0.14));
                g.add(hoop);
            }
        } else if (code === "cityhall") {
            vbox(g, 1.82, 0.82, 1.82, 0, 0.42, 0, PAL.buildingWhite);
            vbox(g, 1.94, 0.12, 1.94, 0, 0.88, 0, PAL.buildingBlue);
            vbox(g, 0.72, 0.35, 0.06, 0, 0.52, 0.94, PAL.glass);
            vbox(g, 0.28, 0.55, 0.08, 0, 0.28, 0.98, PAL.door);
            for (const x of [-0.68, -0.34, 0.34, 0.68]) vcyl(g, 0.055, 0.68, x, 0.43, 0.84, PAL.stone, "y", 10);
            vbox(g, 1.25, 0.08, 1.25, 0, 1.05, 0, PAL.buildingRed);
            vbox(g, 0.16, 0.38, 0.16, 0, 1.26, 0, PAL.buildingBlue);
        } else if (code === "apartmentbuilding") {
            vbox(g, 4.25, 3.45, 4.25, 0, 1.73, 0, PAL.buildingWhite);
            vbox(g, 4.42, 0.16, 4.42, 0, 3.47, 0, PAL.buildingBlue);
            for (const y of [0.72, 1.42, 2.12, 2.82]) {
                for (const x of [-1.4, 0, 1.4]) {
                    vbox(g, 0.48, 0.38, 0.055, x, y, 2.15, PAL.win, true);
                    vbox(g, 0.48, 0.38, 0.055, x, y, -2.15, PAL.win, true);
                    vbox(g, 0.055, 0.38, 0.48, 2.15, y, x, PAL.win, true);
                    vbox(g, 0.055, 0.38, 0.48, -2.15, y, x, PAL.win, true);
                }
                for (const x of [-1.4, 0, 1.4]) {
                    vbox(g, 0.62, 0.07, 0.4, x, y - 0.25, 2.35, PAL.buildingDark);
                    vbox(g, 0.4, 0.07, 0.62, 2.35, y - 0.25, x, PAL.buildingDark);
                }
            }
            vbox(g, 0.72, 0.7, 0.08, 0, 0.4, 2.16, PAL.door);
            vbox(g, 1.2, 0.14, 0.12, 0, 0.83, 2.21, PAL.buildingRed);
            vbox(g, 4.42, 0.16, 0.16, 0, 3.62, 2.13, PAL.buildingDark);
            vbox(g, 4.42, 0.16, 0.16, 0, 3.62, -2.13, PAL.buildingDark);
            vbox(g, 0.16, 0.16, 4.42, 2.13, 3.62, 0, PAL.buildingDark);
            vbox(g, 0.16, 0.16, 4.42, -2.13, 3.62, 0, PAL.buildingDark);
        } else if (code === "mountain") {
            for (let ix = 0; ix < 8; ix++) {
                for (let iz = 0; iz < 8; iz++) {
                    const material = (ix + iz) % 4 === 0 ? PAL.mountainRockAlt : PAL.mountainRock;
                    vbox(g, 0.98, 1.5, 0.98, ix - 3.5, 0.75, iz - 3.5, material);
                }
            }
            for (let ix = 1; ix < 7; ix++)
                for (let iz = 1; iz < 7; iz++)
                    vbox(g, 0.98, 1.1, 0.98, ix - 3.5, 2.05, iz - 3.5, (ix + iz) % 3 ? PAL.mountainRock : PAL.mountainRockDark);
            for (let ix = 2; ix < 6; ix++)
                for (let iz = 2; iz < 6; iz++)
                    vbox(g, 0.98, 1, 0.98, ix - 3.5, 3.1, iz - 3.5, (ix * iz) % 3 ? PAL.mountainRockAlt : PAL.mountainRock);
            for (let ix = 3; ix < 5; ix++)
                for (let iz = 3; iz < 5; iz++)
                    vbox(g, 0.98, 0.9, 0.98, ix - 3.5, 4.05, iz - 3.5, PAL.mountainSnow);
            vbox(g, 1.55, 0.25, 1.55, 0, 4.62, 0, PAL.mountainSnow);

            for (const entrance of mountainEntrances) {
                const { x, z, side, surface } = entrance;
                const northSouth = side === "north" || side === "south";
                const face = side === "north" ? -3.98 : side === "south" ? 3.98 : side === "west" ? -3.98 : 3.98;
                const px = side === "west" || side === "east" ? face : x;
                const pz = northSouth ? face : z;
                const opening = northSouth
                    ? [0.78, 0.78, 0.08]
                    : [0.08, 0.78, 0.78];
                vbox(g, ...opening, px, 0.42, pz, PAL.tunnelDark);
                if (northSouth) {
                    for (const dx of [-0.48, 0.48]) vbox(g, 0.16, 1.02, 0.18, x + dx, 0.51, pz, PAL.mountainRockDark);
                    vbox(g, 1.1, 0.16, 0.18, x, 0.98, pz, PAL.mountainRockAlt);
                    if (surface === "road") vbox(g, 0.1, 0.04, 0.12, x, 0.22, pz + (side === "north" ? 0.05 : -0.05), PAL.buildingYellow);
                    else for (const dx of [-0.14, 0.14]) vbox(g, 0.035, 0.05, 0.12, x + dx, 0.22, pz, railMat);
                } else {
                    for (const dz of [-0.48, 0.48]) vbox(g, 0.18, 1.02, 0.16, px, 0.51, z + dz, PAL.mountainRockDark);
                    vbox(g, 0.18, 0.16, 1.1, px, 0.98, z, PAL.mountainRockAlt);
                    if (surface === "road") vbox(g, 0.12, 0.04, 0.1, px + (side === "west" ? 0.05 : -0.05), 0.22, z, PAL.buildingYellow);
                    else for (const dz of [-0.14, 0.14]) vbox(g, 0.12, 0.05, 0.035, px, 0.22, z + dz, railMat);
                }
            }
        } else if (code === "church") {
            vbox(g, 1.72, 1.15, 1.72, 0, 0.58, 0, PAL.buildingWhite);
            vbox(g, 1.82, 0.14, 1.82, 0, 1.18, 0, PAL.buildingRed);
            vbox(g, 0.48, 0.68, 0.08, 0, 0.34, 0.9, PAL.door);
            for (const x of [-0.58, 0.58]) vbox(g, 0.24, 0.48, 0.07, x, 0.78, 0.89, PAL.glass);
            vbox(g, 0.42, 0.66, 0.42, 0, 1.48, -0.32, PAL.buildingWhite);
            vcone(g, 0.38, 0.62, 0, 2.12, -0.32, PAL.buildingRed, "y", 4);
            vbox(g, 0.08, 0.38, 0.08, 0, 2.62, -0.32, PAL.buildingYellow);
            vbox(g, 0.27, 0.07, 0.08, 0, 2.65, -0.32, PAL.buildingYellow);
        } else if (code === "museum") {
            vbox(g, 5.55, 0.82, 4.55, 0, 0.42, 0, PAL.buildingWhite);
            vbox(g, 5.7, 0.14, 4.7, 0, 0.9, 0, PAL.buildingBlue);
            vbox(g, 5.05, 0.28, 0.07, 0, 0.66, 2.3, PAL.buildingYellow);
            vbox(g, 0.86, 0.56, 0.08, 0, 0.32, 2.36, PAL.door);
            for (const x of [-2.15, -1.3, -0.45, 0.45, 1.3, 2.15]) {
                vcyl(g, 0.075, 0.84, x, 0.42, 2.08, PAL.stone, "y", 12);
                vbox(g, 0.4, 0.28, 0.06, x, 0.7, 2.36, PAL.glass);
            }
            vbox(g, 5.0, 0.12, 0.9, 0, 1.12, -1.35, PAL.buildingRed);
            for (const x of [-2.2, 0, 2.2]) vbox(g, 0.12, 0.14, 4.2, x, 0.98, 0, PAL.buildingYellow);
        } else if (code === "store") {
            vbox(g, 0.88, 0.92, 1.8, 0, 0.46, 0, PAL.buildingWhite);
            vbox(g, 0.96, 0.14, 1.9, 0, 0.98, 0, PAL.buildingRed);
            vbox(g, 0.72, 0.24, 0.08, 0, 0.62, 0.93, PAL.glass);
            vbox(g, 0.22, 0.46, 0.08, 0, 0.25, 0.96, PAL.door);
            vbox(g, 0.94, 0.2, 0.22, 0, 1.15, 0.92, PAL.buildingGreen);
        } else if (code === "library") {
            vbox(g, 4.45, 1.22, 4.45, 0, 0.61, 0, PAL.buildingRed);
            vbox(g, 4.58, 0.14, 4.58, 0, 1.28, 0, PAL.buildingYellow);
            vbox(g, 3.55, 0.38, 0.08, 0, 0.78, 2.28, PAL.glass);
            vbox(g, 0.72, 0.62, 0.1, 0, 0.38, 2.3, PAL.door);
            for (const x of [-1.65, -0.85, 0.85, 1.65]) {
                vcyl(g, 0.075, 1.05, x, 0.58, 2.08, PAL.buildingWhite, "y", 12);
                vbox(g, 0.12, 0.12, 0.14, x, 1.18, 2.08, PAL.buildingBlue);
            }
            vbox(g, 2.25, 0.2, 0.08, 0, 1.55, 2.31, PAL.buildingBlue);
            for (const x of [-1.6, -0.8, 0, 0.8, 1.6]) vbox(g, 0.52, 0.42, 0.08, x, 0.55, -2.28, PAL.buildingYellow);
        } else if (code === "parkade") {
            for (const y of [0.38, 0.98, 1.58]) {
                vbox(g, 4.65, 0.12, 4.65, 0, y, 0, PAL.buildingDark);
                vbox(g, 4.75, 0.12, 0.12, 0, y + 0.2, 2.32, PAL.buildingYellow);
                for (const x of [-2.12, -1.28, -0.42, 0.42, 1.28, 2.12]) {
                    vbox(g, 0.12, 0.48, 0.12, x, y - 0.3, 2.2, PAL.buildingWhite);
                    vbox(g, 0.48, 0.055, 0.72, x, y + 0.09, 0.7, PAL.buildingBlue);
                }
            }
            vbox(g, 4.65, 0.18, 4.65, 0, 1.92, 0, PAL.buildingBlue);
            vbox(g, 0.08, 0.1, 1.25, 0, 2.07, 0, PAL.buildingYellow);
        } else if (code === "streetlabel") {
            vcyl(g, 0.055, 0.9, 0, 0.45, 0, PAL.pole, "y", 10);
            vbox(g, 0.94, 0.38, 0.1, 0, 0.9, 0.04, PAL.buildingGreen);
            const sign = new THREE.Mesh(
                new THREE.PlaneGeometry(0.88, 0.22),
                new THREE.MeshBasicMaterial({ map: streetLabelTexture(customLabel), side: THREE.DoubleSide }),
            );
            sign.position.set(0, 0.9, 0.105);
            sign.userData.labelMaterial = true;
            g.add(sign);
            const reverseSign = new THREE.Mesh(
                new THREE.PlaneGeometry(0.88, 0.22),
                new THREE.MeshBasicMaterial({ map: streetLabelTexture(customLabel), side: THREE.DoubleSide }),
            );
            reverseSign.position.set(0, 0.9, -0.025);
            reverseSign.rotation.y = Math.PI;
            reverseSign.userData.labelMaterial = true;
            g.add(reverseSign);
        } else if (code === "castle") {
            vbox(g, 4.5, 1.42, 4.5, 0, 0.71, 0, PAL.castleStone);
            vbox(g, 1.2, 0.92, 0.12, 0, 0.46, 2.31, PAL.door);
            vbox(g, 0.44, 0.38, 0.08, 0, 1.08, 2.32, PAL.buildingBlue);
            for (const [x, z] of [
                [-2, -2],
                [2, -2],
                [-2, 2],
                [2, 2],
            ]) {
                vbox(g, 1.12, 2.12, 1.12, x, 1.06, z, PAL.castleStone);
                vbox(g, 1.24, 0.18, 1.24, x, 2.2, z, PAL.buildingRed);
                for (const dx of [-0.38, 0, 0.38]) vbox(g, 0.18, 0.28, 0.18, x + dx, 2.42, z, PAL.castleStone);
                vcone(g, 0.72, 1.05, x, 3.02, z, PAL.buildingRed, "y", 4);
            }
            vbox(g, 1.2, 0.18, 4.5, 0, 1.55, 0, PAL.buildingYellow);
        } else if (code === "gasstation") {
            vbox(g, 1.75, 0.48, 1.05, -0.2, 0.24, -0.3, PAL.buildingWhite);
            vbox(g, 1.8, 0.12, 1.12, -0.2, 0.54, -0.3, PAL.buildingRed);
            vbox(g, 0.58, 0.23, 0.04, 0.42, 0.3, 0.24, PAL.glass);
            vbox(g, 0.24, 0.4, 0.06, -0.6, 0.2, 0.24, PAL.door);
            vbox(g, 1.85, 0.1, 0.68, 0.02, 0.93, 0.53, PAL.buildingBlue);
            for (const x of [-0.52, 0.02, 0.56]) {
                vbox(g, 0.16, 0.5, 0.16, x, 0.25, 0.86, PAL.buildingWhite);
                vbox(g, 0.1, 0.27, 0.18, x, 0.31, 0.96, PAL.buildingRed);
                vbox(g, 0.12, 0.08, 0.19, x, 0.55, 0.96, PAL.buildingYellow);
                vcyl(g, 0.025, 0.19, x + 0.09, 0.3, 0.91, PAL.buildingDark, "z", 8);
            }
        } else if (code === "restaurant") {
            vbox(g, 2.45, 0.78, 1.65, 0, 0.39, -0.2, PAL.buildingYellow);
            vbox(g, 2.55, 0.12, 1.78, 0, 0.84, -0.2, PAL.buildingRed);
            vbox(g, 1.8, 0.08, 1.22, 0, 0.93, -0.2, PAL.buildingDark);
            vbox(g, 0.62, 0.3, 0.05, 0, 0.47, 0.64, PAL.glass);
            vbox(g, 0.26, 0.48, 0.08, -0.87, 0.24, 0.66, PAL.door);
            for (const x of [-0.82, -0.4, 0.02, 0.44, 0.86])
                vbox(g, 0.2, 0.15, 0.07, x, 0.61, 0.7, x % 0.5 ? PAL.buildingRed : PAL.buildingWhite);
            vbox(g, 0.12, 0.38, 0.12, 0.86, 1.05, -0.78, PAL.buildingDark);
        } else if (code === "supermarket") {
            vbox(g, 4.35, 1.18, 3.55, 0, 0.59, 0, PAL.buildingWhite);
            vbox(g, 4.5, 0.14, 3.7, 0, 1.19, 0, PAL.buildingBlue);
            vbox(g, 3.45, 0.28, 0.06, 0, 0.82, 1.8, PAL.glass);
            vbox(g, 0.42, 0.48, 0.08, 0, 0.32, 1.83, PAL.door);
            vbox(g, 2.3, 0.24, 0.1, 0, 1.35, 1.86, PAL.buildingYellow);
            for (const x of [-1.65, -1.1, -0.55, 0, 0.55, 1.1, 1.65])
                vbox(g, 0.06, 0.42, 0.07, x, 0.83, 1.84, PAL.buildingBlue);
            for (const z of [-1.15, 0, 1.15]) vbox(g, 4.4, 0.06, 0.12, 0, 1.28, z, PAL.buildingDark);
        } else if (code === "school") {
            vbox(g, 3.55, 1.38, 2.1, 0, 0.69, -0.8, PAL.buildingYellow);
            vbox(g, 3.72, 0.14, 2.25, 0, 1.4, -0.8, PAL.buildingRed);
            vbox(g, 0.62, 0.72, 0.1, 0, 0.38, 0.28, PAL.door);
            vbox(g, 1.1, 0.16, 0.06, 0, 1.63, -0.8, PAL.buildingBlue);
            for (const x of [-1.35, -0.72, 0.72, 1.35]) vbox(g, 0.36, 0.42, 0.06, x, 0.92, 0.29, PAL.glass);
            vbox(g, 1.5, 0.08, 1.0, 0, 0.05, 1.42, PAL.playWood);
            vbox(g, 1.25, 0.05, 0.78, 0, 0.12, 1.42, PAL.playSand);
            for (const x of [-0.52, 0.52]) {
                vcyl(g, 0.035, 0.66, x, 0.46, 1.38, PAL.playBlue, "y", 10);
                vbox(g, 0.42, 0.06, 0.1, x, 0.78, 1.38, PAL.playRed);
            }
            vbox(g, 0.72, 0.07, 0.14, 0.72, 0.31, 1.42, PAL.playGreen);
        } else if (code === "ferryterminal") {
            vbox(g, 4.4, 0.12, 3.9, 0, 0.08, -0.15, PAL.dock);
            vbox(g, 3.2, 0.62, 1.55, 0, 0.42, -1.0, PAL.buildingWhite);
            vbox(g, 3.35, 0.12, 1.7, 0, 0.78, -1.0, PAL.buildingBlue);
            vbox(g, 2.2, 0.26, 0.06, 0, 0.48, -0.2, PAL.glass);
            vbox(g, 0.72, 0.3, 0.14, 0, 0.31, -0.12, PAL.buildingRed);
            for (const x of [-1.25, 0, 1.25]) {
                vbox(g, 0.38, 0.12, 2.35, x, 0.1, 1.45, PAL.dock);
                for (const z of [0.45, 1.35, 2.35]) vcyl(g, 0.07, 0.52, x, -0.18, z, PAL.dock, "y", 8);
                vbox(g, 0.34, 0.1, 0.18, x, 0.2, 2.48, PAL.buildingYellow);
                vbox(g, 0.38, 0.07, 0.08, x, 0.32, 0.86, PAL.buildingWhite);
            }
            vbox(g, 4.2, 0.08, 0.18, 0, 0.23, 0.2, PAL.buildingDark);
        }
        return g;
    }
    function buildPond() {
        const g = new THREE.Group();
        vleaf(g, 0.34, 0.3, 0.1, 0.035, -0.1, PAL.leaf, 0.3);
        dot(g, 0.1, 0.08, -0.1, 0.09, PAL.bloom);
        vleaf(g, 0.26, 0.22, -0.16, 0.035, 0.14, PAL.leafDk, -0.4);
        dot(g, -0.16, 0.07, 0.14, 0.08, PAL.bloomY);
        vellipsoid(g, 0.08, 0.04, 0.05, 0.22, 0.04, 0.18, PAL.leafDk);
        for (const [x, z] of [
            [0.28, 0.1],
            [-0.28, -0.08],
            [0.02, 0.28],
        ])
            vellipsoid(g, 0.06, 0.03, 0.045, x, 0.03, z, PAL.stone);
        return g;
    }
    function buildAttraction(code) {
        const g = new THREE.Group();
        const post = (x, z, h = 0.58, mat = PAL.playBlue) => vcyl(g, 0.035, h, x, h / 2, z, mat, "y", 10);
        const bar = (x, y, z, w, d, mat = PAL.playRed) => vbox(g, w, 0.06, d, x, y, z, mat);
        if (code === "slide") {
            post(-0.28, -0.16, 0.62, PAL.playRed);
            post(0.03, -0.16, 0.62, PAL.playBlue);
            bar(-0.12, 0.62, -0.16, 0.38, 0.07, PAL.playYellow);
            vbox(g, 0.38, 0.08, 0.16, 0.18, 0.38, 0.06, PAL.playOrange);
            vbox(g, 0.38, 0.06, 0.22, 0.34, 0.22, 0.16, PAL.playOrange);
            vbox(g, 0.38, 0.05, 0.25, 0.48, 0.08, 0.24, PAL.playOrange);
        } else if (code === "swings") {
            post(-0.34, 0, 0.7, PAL.playRed);
            post(0.34, 0, 0.7, PAL.playRed);
            bar(0, 0.7, 0, 0.78, 0.08, PAL.playYellow);
            for (const x of [-0.18, 0.18]) {
                const chain = vcyl(g, 0.012, 0.42, x, 0.48, 0, PAL.playBlue, "y", 8);
                chain.userData.swingChain = x;
                vbox(g, 0.18, 0.05, 0.16, x, 0.25, 0, PAL.playGreen);
            }
        } else if (code === "seesaw") {
            vcone(g, 0.16, 0.3, 0, 0.15, 0, PAL.playBlue, "y", 4);
            const beam = vbox(g, 0.82, 0.07, 0.12, 0, 0.42, 0, PAL.playRed);
            beam.userData.seesawBeam = true;
            for (const x of [-0.36, 0.36]) {
                vbox(g, 0.13, 0.12, 0.2, x, 0.49, 0, PAL.playYellow);
                vbox(g, 0.04, 0.25, 0.04, x, 0.61, 0, PAL.playBlue);
            }
        } else if (code === "sandbox") {
            vbox(g, 0.84, 0.08, 0.68, 0, 0.04, 0, PAL.playWood);
            vbox(g, 0.68, 0.035, 0.52, 0, 0.1, 0, PAL.playSand);
            for (const [x, z] of [
                [-0.34, -0.26],
                [0.34, -0.26],
                [-0.34, 0.26],
                [0.34, 0.26],
            ])
                vellipsoid(g, 0.08, 0.08, 0.08, x, 0.13, z, PAL.playRed);
        } else if (code === "climbingframe") {
            for (const [x, z] of [
                [-0.3, -0.2],
                [0.3, -0.2],
                [-0.3, 0.2],
                [0.3, 0.2],
            ])
                post(x, z, 0.62, PAL.playGreen);
            bar(0, 0.62, -0.2, 0.68, 0.06, PAL.playYellow);
            bar(0, 0.62, 0.2, 0.68, 0.06, PAL.playBlue);
            for (const x of [-0.2, 0, 0.2]) bar(x, 0.43, 0, 0.05, 0.46, PAL.playRed);
        } else if (code === "merrygoRound") {
            vcyl(g, 0.28, 0.08, 0, 0.04, 0, PAL.playBlue, "y", 16);
            vcyl(g, 0.045, 0.62, 0, 0.35, 0, PAL.playRed, "y", 12);
            vcone(g, 0.46, 0.16, 0, 0.7, 0, PAL.playYellow, "y", 12);
            for (const [x, z, mat] of [
                [0.27, 0, PAL.playRed],
                [-0.27, 0, PAL.playGreen],
                [0, 0.27, PAL.playOrange],
                [0, -0.27, PAL.playPurple],
            ]) {
                vcyl(g, 0.018, 0.38, x, 0.48, z, mat, "y", 8);
                vellipsoid(g, 0.07, 0.06, 0.07, x, 0.27, z, mat);
            }
            g.userData.carousel = true;
        } else if (code === "pendulumride") {
            g.scale.setScalar(0.72);
            post(-0.34, 0, 1.05, PAL.playBlue);
            post(0.34, 0, 1.05, PAL.playBlue);
            bar(0, 1.05, 0, 0.76, 0.08, PAL.playYellow);
            const arm = new THREE.Group();
            arm.position.set(0, 1.02, 0);
            vcyl(arm, 0.035, 0.72, 0, -0.34, 0, PAL.playRed, "y", 10);
            vbox(arm, 0.34, 0.12, 0.24, 0, -0.76, 0, PAL.playGreen);
            arm.userData.pendulumArm = true;
            g.add(arm);
        } else {
            g.scale.setScalar(0.78);
            const track = (x, z, w, d, mat) => vbox(g, w, 0.045, d, x, 0.35, z, mat);
            for (const [x, z] of [
                [-0.42, -0.35],
                [0.42, -0.35],
                [-0.42, 0.35],
                [0.42, 0.35],
            ])
                post(x, z, 0.34, PAL.playBlue);
            track(0, -0.35, 0.92, 0.06, PAL.coasterRail);
            track(0, 0.35, 0.92, 0.06, PAL.coasterRail);
            track(-0.3, 0, 0.06, 0.7, PAL.coasterRail);
            track(0.3, 0.12, 0.06, 0.46, PAL.coasterRail);
            vbox(g, 0.24, 0.12, 0.18, -0.18, 0.48, -0.35, PAL.playRed);
            vbox(g, 0.24, 0.12, 0.18, 0.08, 0.48, -0.35, PAL.playYellow);
            g.userData.coaster = true;
        }
        return g;
    }
    const isAttraction = (code) => ATTRACTION_CODES.has(code);
    function buildStructure(code) {
        if (code === "cottage") return buildHouse();
        if (code === "pond") return buildPond();
        if (code === "controltower") return buildControlTower();
        if (code === "airportterminal") return buildAirportTerminal();
        return buildFountain();
    }

    // Plants — 6 voxel growth stages mapped to mastery (review_level 0–5). Each
    // stage carries vivid bloom dots / colourful leaves so it stands out on grass.
    const BLOOMS = [PAL.bloom, PAL.bloomY, PAL.bloomR, PAL.bloomP, PAL.bloomO, PAL.bloomW];
    function dot(g, x, y, z, s, col) {
        vellipsoid(g, s * 0.55, s * 0.55, s * 0.55, x, y, z, col);
    }
    function buildPlant(level) {
        const g = new THREE.Group();
        const lv = Math.max(0, Math.min(5, level | 0));
        if (lv === 0) {
            vellipsoid(g, 0.26, 0.07, 0.24, 0, 0.07, 0, PAL.soil);
            for (const [dx, dz] of [
                [0.16, 0.12],
                [-0.14, -0.1],
                [0.02, -0.18],
            ])
                vellipsoid(g, 0.045, 0.025, 0.045, dx, 0.15, dz, PAL.trunk);
            vcyl(g, 0.032, 0.2, 0, 0.22, 0, PAL.sprout, "y", 10);
            vleaf(g, 0.18, 0.12, 0.1, 0.29, 0, PAL.leaf, 0, -0.35);
            vleaf(g, 0.14, 0.1, -0.07, 0.25, -0.02, PAL.leafDk, 0.35, 0.45);
            vleaf(g, 0.12, 0.09, 0.02, 0.22, 0.08, PAL.leaf, Math.PI / 2, -0.18);
            vleaf(g, 0.11, 0.08, -0.03, 0.27, -0.08, PAL.leafDk, -Math.PI / 2, 0.22);
            dot(g, 0, 0.34, 0, 0.1, PAL.bloomY);
        } else if (lv === 1) {
            vcyl(g, 0.035, 0.34, 0, 0.17, 0, PAL.sprout, "y", 10);
            vleaf(g, 0.22, 0.12, 0.11, 0.29, 0, PAL.leaf, 0, -0.35);
            vleaf(g, 0.2, 0.12, -0.1, 0.25, 0, PAL.leaf, 0.15, 0.45);
            vleaf(g, 0.14, 0.22, 0, 0.33, 0.09, PAL.leafDk, 0.15, 0.12);
            vleaf(g, 0.16, 0.1, 0.02, 0.21, -0.1, PAL.leafDk, -Math.PI / 2, 0.2);
            vleaf(g, 0.17, 0.1, -0.03, 0.37, -0.04, PAL.leaf, Math.PI / 2, -0.25);
            vleaf(g, 0.13, 0.09, 0.12, 0.23, 0.08, PAL.leaf, 0.65, -0.35);
            dot(g, 0.16, 0.3, 0, 0.1, PAL.bloomR);
            dot(g, -0.16, 0.26, 0, 0.1, PAL.bloom);
            dot(g, 0, 0.36, 0, 0.1, PAL.bloomY);
        } else if (lv === 2) {
            vcyl(g, 0.04, 0.24, 0, 0.12, 0, PAL.trunk, "y", 10);
            vellipsoid(g, 0.24, 0.18, 0.23, 0, 0.36, 0, PAL.leaf);
            vellipsoid(g, 0.18, 0.11, 0.16, 0.04, 0.53, 0.03, PAL.leafDk);
            for (const [dx, dz] of [
                [0.24, 0],
                [-0.22, 0.06],
                [0.02, -0.24],
            ])
                vleaf(g, 0.18, 0.14, dx, 0.35, dz, PAL.leafDk, Math.atan2(dx, dz), dx > 0 ? -0.4 : 0.4);
            const spots = [
                [0.16, 0.46, 0.12],
                [-0.15, 0.42, -0.1],
                [0.05, 0.6, 0.05],
                [-0.1, 0.5, 0.16],
                [0.14, 0.52, -0.13],
            ];
            spots.forEach((p, k) => dot(g, p[0], p[1], p[2], 0.12, BLOOMS[k % BLOOMS.length]));
        } else if (lv === 3) {
            vcyl(g, 0.03, 0.42, 0, 0.21, 0, PAL.sprout, "y", 10);
            vleaf(g, 0.2, 0.12, 0.12, 0.32, 0, PAL.leaf, 0, -0.35);
            vleaf(g, 0.18, 0.12, -0.12, 0.27, 0, PAL.leaf, 0.25, 0.45);
            vleaf(g, 0.14, 0.22, 0.02, 0.38, 0.1, PAL.leafDk, 0.25, 0.1);
            dot(g, 0, 0.5, 0, 0.2, PAL.bloomY);
            for (const [dx, dz, col, rz] of [
                [0.17, 0, PAL.bloomR, -Math.PI / 2],
                [-0.17, 0, PAL.bloomP, Math.PI / 2],
                [0, 0.17, PAL.bloom, 0],
                [0, -0.17, PAL.bloomO, Math.PI],
                [0.12, 0.12, PAL.bloomW, -Math.PI / 4],
                [-0.12, -0.12, PAL.bloom, (Math.PI * 3) / 4],
            ])
                vpetal(g, 0.13, 0.2, dx, 0.5, dz, col, rz);
        } else if (lv === 4) {
            vcyl(g, 0.075, 0.48, 0, 0.24, 0, PAL.trunk, "y", 12);
            vcyl(g, 0.055, 0.26, 0.08, 0.48, 0, PAL.trunk, "x", 10);
            vcyl(g, 0.05, 0.24, -0.1, 0.54, 0.02, PAL.trunk, "z", 10);
            vellipsoid(g, 0.32, 0.22, 0.31, 0, 0.58, 0, PAL.leaf);
            vellipsoid(g, 0.24, 0.16, 0.23, 0, 0.82, 0, PAL.leafDk);
            vellipsoid(g, 0.15, 0.11, 0.14, 0.28, 0.74, -0.05, PAL.leaf);
            vellipsoid(g, 0.14, 0.1, 0.13, -0.26, 0.7, 0.06, PAL.leafDk);
            const spots = [
                [0.22, 0.6, 0.1],
                [-0.2, 0.56, -0.14],
                [0.1, 0.86, 0.12],
                [-0.12, 0.8, 0.1],
                [0.18, 0.7, -0.18],
                [0, 0.96, 0],
            ];
            spots.forEach((p, k) => dot(g, p[0], p[1], p[2], 0.13, BLOOMS[k % BLOOMS.length]));
        } else {
            vcyl(g, 0.08, 0.52, 0, 0.26, 0, PAL.trunk, "y", 12);
            vcyl(g, 0.052, 0.26, 0.1, 0.5, 0, PAL.trunk, "x", 10);
            vcyl(g, 0.05, 0.26, -0.12, 0.56, 0.04, PAL.trunk, "z", 10);
            vellipsoid(g, 0.34, 0.23, 0.34, 0, 0.64, 0, PAL.gold);
            vellipsoid(g, 0.25, 0.17, 0.24, 0, 0.92, 0, PAL.gold);
            vellipsoid(g, 0.15, 0.1, 0.14, 0.3, 0.76, 0.04, PAL.gold);
            vellipsoid(g, 0.14, 0.095, 0.13, -0.28, 0.78, -0.06, PAL.gold);
            dot(g, 0, 1.14, 0, 0.14, PAL.bloomR);
            for (const [dx, dz] of [
                [0.24, 0.1],
                [-0.22, -0.12],
                [0.12, -0.22],
            ])
                dot(g, dx, 0.72, dz, 0.12, PAL.bloomW);
        }
        return g;
    }

    // Ground animals — smooth low-poly bodies, all facing +x (like vehicles).
    function buildAnimal(kind, id) {
        if (kind === "pedestrian") return buildPedestrian(id);
        const g = new THREE.Group();
        const C =
            {
                cat: PAL.cat,
                dog: PAL.dog,
                rabbit: PAL.rabbit,
                chicken: PAL.chicken,
                pig: PAL.pig,
                cow: PAL.cow,
                deer: PAL.deer,
                bear: PAL.bear,
            }[kind] || PAL.cat;
        const legs = [];
        const leg = (x, z, h = 0.16, mat = C) => {
            const l = vcyl(g, 0.033, h, x, h * 0.5, z, mat, "y", 10);
            l.userData.walkLeg = z > 0 ? 1 : -1;
            legs.push(l);
            vellipsoid(
                g,
                0.052,
                0.022,
                0.04,
                x + 0.015,
                0.012,
                z,
                kind === "cow" || kind === "deer" ? PAL.hoof : PAL.dark,
            );
            return l;
        };
        const eye = (x, y, z) => vellipsoid(g, 0.018, 0.018, 0.018, x, y, z, PAL.dark);
        const ear = (x, y, z, mat = C, inner = null) => {
            const e = vellipsoid(g, 0.035, 0.07, 0.025, x, y, z, mat);
            e.rotation.z = -0.25;
            if (inner) vellipsoid(g, 0.016, 0.04, 0.011, x + 0.005, y, z, inner);
            return e;
        };
        if (kind === "chicken") {
            vellipsoid(g, 0.16, 0.14, 0.12, -0.02, 0.22, 0, C);
            vellipsoid(g, 0.085, 0.09, 0.075, 0.13, 0.38, 0, C);
            vcone(g, 0.045, 0.09, 0.22, 0.38, 0, PAL.beak, "x", 12);
            eye(0.18, 0.42, 0.045);
            eye(0.18, 0.42, -0.045);
            for (const dx of [-0.025, 0.015, 0.055]) vcone(g, 0.025, 0.085, 0.11 + dx, 0.49, 0, PAL.comb, "y", 10);
            vellipsoid(g, 0.03, 0.04, 0.03, 0.19, 0.31, 0, PAL.comb);
            for (const sz of [0.07, -0.07]) {
                const wing = vshape(
                    g,
                    [
                        [-0.1, 0],
                        [0.08, 0.04],
                        [0.1, 0.14],
                        [-0.1, 0.1],
                    ],
                    -0.03,
                    0.29,
                    sz,
                    PAL.signWhite,
                    { rotX: sz > 0 ? Math.PI / 2 : -Math.PI / 2, rotZ: -0.15 },
                );
                wing.userData.walkLeg = sz > 0 ? 1 : -1;
            }
            for (const sz of [-0.06, 0, 0.06]) {
                const tail = vpetal(g, 0.08, 0.16, -0.17, 0.3, sz, PAL.signWhite, -0.45);
                tail.rotation.y = Math.PI / 2;
            }
            for (const sz of [0.06, -0.06]) {
                const l = vcyl(g, 0.014, 0.11, 0.02, 0.055, sz, PAL.beak, "y", 8);
                l.userData.walkLeg = sz > 0 ? 1 : -1;
                legs.push(l);
                vellipsoid(g, 0.045, 0.012, 0.018, 0.06, 0.004, sz, PAL.beak);
            }
            g.userData.walkLegs = legs;
            return g;
        }
        const bw = kind === "bear" ? 0.62 : kind === "deer" ? 0.54 : kind === "cow" ? 0.5 : kind === "pig" ? 0.46 : 0.4;
        const bh = kind === "bear" ? 0.28 : 0.22;
        const bodyY = kind === "bear" ? 0.25 : 0.23;
        vellipsoid(g, bw * 0.5, bh * 0.62, 0.15, -0.02, bodyY, 0, C);
        vellipsoid(g, bw * 0.34, 0.035, 0.16, -0.03, bodyY + bh * 0.55, 0, kind === "deer" ? PAL.deerChest : C);
        vellipsoid(
            g,
            kind === "bear" ? 0.14 : 0.12,
            kind === "bear" ? 0.12 : 0.105,
            0.11,
            bw / 2 - 0.015,
            0.34 + (bh - 0.22),
            0,
            C,
        );
        if (kind === "rabbit")
            for (const sz of [0.06, -0.06]) {
                const e = vellipsoid(g, 0.028, 0.12, 0.018, bw / 2 - 0.035, 0.55, sz, C);
                e.rotation.z = -0.1;
                vellipsoid(g, 0.012, 0.08, 0.008, bw / 2 - 0.025, 0.56, sz, PAL.pink);
            }
        else if (kind === "cat")
            for (const sz of [0.07, -0.07]) {
                vcone(g, 0.045, 0.09, bw / 2 - 0.02, 0.48, sz, C, "y", 3);
                vellipsoid(g, 0.012, 0.026, 0.01, bw / 2 - 0.01, 0.475, sz, PAL.pink);
            }
        else if (kind === "dog") for (const sz of [0.1, -0.1]) ear(bw / 2 - 0.03, 0.42, sz, PAL.dark);
        else if (kind === "cow") {
            for (const sz of [0.09, -0.09]) ear(bw / 2 - 0.01, 0.47, sz, PAL.cowSpot);
            for (const sz of [0.08, -0.08]) {
                const horn = vcone(g, 0.025, 0.1, bw / 2 + 0.055, 0.49, sz, PAL.antler, "x", 10);
                horn.rotation.z = 0.5;
            }
            vellipsoid(g, 0.065, 0.055, 0.085, bw / 2 + 0.075, 0.31, 0, PAL.pink);
            vellipsoid(g, 0.075, 0.05, 0.08, -0.05, 0.14, 0, PAL.pink);
        } else if (kind === "pig") {
            vellipsoid(g, 0.045, 0.045, 0.065, bw / 2 + 0.08, 0.31, 0, PAL.snout);
            eye(bw / 2 + 0.115, 0.32, 0.03);
            eye(bw / 2 + 0.115, 0.32, -0.03);
            for (const sz of [0.07, -0.07]) vcone(g, 0.04, 0.07, bw / 2 - 0.035, 0.45, sz, C, "y", 3);
        } else if (kind === "deer") {
            for (const sz of [0.08, -0.08]) {
                ear(bw / 2 - 0.03, 0.48, sz, C);
                vcyl(g, 0.015, 0.2, bw / 2 + 0.02, 0.6, sz, PAL.antler, "y", 8);
                vcyl(g, 0.014, 0.12, bw / 2 + 0.05, 0.7, sz, PAL.antler, "x", 8);
                vcyl(g, 0.012, 0.08, bw / 2 + 0.08, 0.64, sz, PAL.antler, "x", 8);
            }
            vellipsoid(g, 0.055, 0.045, 0.07, bw / 2 + 0.08, 0.32, 0, PAL.dark);
            for (const sx of [-0.15, 0.05])
                for (const sz of [0.11, -0.11]) vellipsoid(g, 0.035, 0.02, 0.025, sx, 0.42, sz, PAL.deerChest);
        } else if (kind === "bear") {
            for (const sz of [0.08, -0.08]) vellipsoid(g, 0.05, 0.05, 0.035, bw / 2 - 0.03, 0.48, sz, C);
            vellipsoid(g, 0.07, 0.055, 0.075, bw / 2 + 0.1, 0.31, 0, PAL.snout);
            vellipsoid(g, 0.17, 0.03, 0.09, -0.02, 0.41, 0, PAL.dark);
            vellipsoid(g, 0.16, 0.085, 0.11, 0.05, 0.22, 0, PAL.deerChest);
        }
        eye(bw / 2 + 0.09, 0.39, 0.07);
        eye(bw / 2 + 0.09, 0.39, -0.07);
        if (kind === "cat" || kind === "dog") {
            vellipsoid(g, 0.055, 0.04, 0.055, bw / 2 + 0.09, 0.3, 0, PAL.dark);
            vcyl(g, 0.013, 0.26, bw / 2 - 0.06, 0.32, 0, kind === "dog" ? PAL.signRed : PAL.pink, "z", 10);
        }
        if (kind === "cat") {
            vbox(g, 0.012, 0.012, 0.22, bw / 2 + 0.12, 0.36, 0, PAL.dark);
            vbox(g, 0.012, 0.012, 0.18, bw / 2 + 0.12, 0.33, 0, PAL.dark);
        }
        for (const sx of [bw / 2 - 0.06, -(bw / 2 - 0.06)])
            for (const sz of [0.08, -0.08]) {
                leg(sx, sz, kind === "bear" ? 0.17 : 0.145, kind === "cow" ? PAL.hoof : C);
            }
        if (kind === "pig") vcyl(g, 0.018, 0.05, -bw / 2 - 0.03, 0.31, 0, PAL.pink, "z", 10);
        else if (kind === "rabbit") vellipsoid(g, 0.06, 0.06, 0.06, -bw / 2 - 0.04, 0.3, 0, PAL.signWhite);
        else if (kind === "deer") vellipsoid(g, 0.035, 0.035, 0.09, -bw / 2 - 0.04, 0.34, 0, PAL.deerChest);
        else if (kind === "bear") vellipsoid(g, 0.05, 0.04, 0.065, -bw / 2 - 0.03, 0.3, 0, C);
        else {
            const tail = vcyl(g, 0.025, 0.16, -bw / 2 - 0.04, 0.31, 0, kind === "cow" ? PAL.cowSpot : C, "z", 10);
            if (kind === "cat" || kind === "dog") tail.rotation.z = kind === "cat" ? 0.65 : -0.45;
        }
        if (kind === "cow") {
            vellipsoid(g, 0.07, 0.02, 0.06, -0.06, 0.35, 0.05, PAL.cowSpot);
            vellipsoid(g, 0.055, 0.018, 0.05, 0.1, 0.35, -0.07, PAL.cowSpot);
            vellipsoid(g, 0.065, 0.018, 0.07, -0.2, 0.27, -0.08, PAL.cowSpot);
        }
        g.userData.walkLegs = legs;
        return g;
    }

    // Sky critters — wings tagged userData.wing (±1) so tick() can flap them.
    function buildCritter(kind) {
        const g = new THREE.Group();
        if (kind === "bee") {
            vellipsoid(g, 0.14, 0.07, 0.07, -0.03, 0, 0, PAL.bee);
            vellipsoid(g, 0.07, 0.065, 0.065, 0.1, 0.004, 0, PAL.beeDk);
            vbox(g, 0.025, 0.13, 0.13, -0.09, 0, 0, PAL.beeDk);
            vbox(g, 0.025, 0.13, 0.13, -0.015, 0, 0, PAL.beeDk);
            vbox(g, 0.035, 0.025, 0.025, -0.175, 0, 0, PAL.beeDk); // stinger
            for (const sz of [0.035, -0.035]) {
                vbox(g, 0.018, 0.018, 0.018, 0.155, 0.025, sz, PAL.dark);
                vbox(g, 0.075, 0.01, 0.01, 0.165, 0.075, sz * 1.9, PAL.beeDk).rotation.z = -0.62;
            }
            for (const side of [1, -1]) {
                const front = wingPivot(side, 0.02, 0.065, side * 0.035, -side * 0.46, 0.82);
                front.add(wingMembrane("beeFore", PAL.wing, side, 0.9));
                front.add(
                    wingVeins(
                        side,
                        [
                            [
                                [0, 0],
                                [0.03, 0.21],
                            ],
                            [
                                [0, 0.05],
                                [0.08, 0.16],
                            ],
                        ],
                        0.9,
                    ),
                );
                g.add(front);

                const hind = wingPivot(side, -0.04, 0.055, side * 0.03, -side * 0.35, 0.68);
                hind.add(wingMembrane("beeHind", PAL.wing, side, 0.72));
                hind.add(
                    wingVeins(
                        side,
                        [
                            [
                                [-0.02, 0],
                                [-0.02, 0.15],
                            ],
                            [
                                [-0.02, 0.04],
                                [0.04, 0.12],
                            ],
                        ],
                        0.72,
                    ),
                );
                g.add(hind);
            }
            return g;
        }
        if (kind === "bird") {
            vellipsoid(g, 0.16, 0.09, 0.08, -0.02, 0, 0, PAL.birdBody);
            vellipsoid(g, 0.07, 0.07, 0.065, 0.13, 0.045, 0, PAL.birdBody);
            vellipsoid(g, 0.08, 0.035, 0.055, 0.02, -0.025, 0, PAL.birdChest);
            vbox(g, 0.075, 0.035, 0.035, 0.205, 0.045, 0, PAL.beak);
            vbox(g, 0.018, 0.018, 0.018, 0.17, 0.075, 0.042, PAL.dark);
            vbox(g, 0.018, 0.018, 0.018, 0.17, 0.075, -0.042, PAL.dark);
            for (const side of [1, -1]) {
                const wing = wingPivot(side, -0.05, 0.02, side * 0.06, -side * 0.38, 0.92);
                wing.add(wingMembrane("birdWing", PAL.birdWingFace, side, 1.08));
                vbox(wing, 0.16, 0.012, 0.025, 0.04, 0.16, side * 0.01, PAL.birdTail).rotation.z = -0.2;
                g.add(wing);
            }
            for (const sz of [-0.06, 0, 0.06]) {
                const tail = vbox(g, 0.13, 0.025, 0.04, -0.18, 0.02, sz, PAL.birdTail);
                tail.rotation.z = -0.35;
            }
            return g;
        }
        vellipsoid(g, 0.045, 0.12, 0.035, -0.01, 0.005, 0, PAL.beeDk);
        vellipsoid(g, 0.04, 0.04, 0.035, 0.065, 0.08, 0, PAL.beeDk);
        vbox(g, 0.11, 0.012, 0.012, 0.09, 0.13, 0.045, PAL.beeDk).rotation.z = 0.55;
        vbox(g, 0.11, 0.012, 0.012, 0.09, 0.13, -0.045, PAL.beeDk).rotation.z = 0.55;
        for (const side of [1, -1]) {
            const wing = wingPivot(side, -0.005, 0.035, side * 0.026, -side * 0.72, 1.15);
            wing.add(wingMembrane("butterFore", side > 0 ? PAL.bfA : PAL.bfB, side));
            wing.add(wingMembrane("butterHind", side > 0 ? PAL.bfB : PAL.bfA, side, 0.95));
            wing.add(
                wingVeins(side, [
                    [
                        [0.02, 0],
                        [0.1, 0.34],
                    ],
                    [
                        [-0.02, 0],
                        [-0.08, 0.28],
                    ],
                    [
                        [0, 0.08],
                        [0.12, 0.22],
                    ],
                    [
                        [0, 0.08],
                        [-0.12, 0.2],
                    ],
                ]),
            );
            wingDot(wing, side, 0.1, 0.25, 0.028, PAL.bfSpot);
            wingDot(wing, side, -0.09, 0.18, 0.023, PAL.bfEdge);
            g.add(wing);
        }
        return g;
    }

    function buildGnome() {
        const g = new THREE.Group();
        vcone(g, 0.16, 0.34, 0, 0.18, 0, PAL.gBody, "y", 14); // robe
        vcyl(g, 0.13, 0.035, 0, 0.22, 0, PAL.dark, "y", 12); // belt
        vellipsoid(g, 0.05, 0.025, 0.06, 0.08, 0.05, 0.08, PAL.dark); // boots
        vellipsoid(g, 0.05, 0.025, 0.06, 0.08, 0.05, -0.08, PAL.dark);
        vellipsoid(g, 0.13, 0.06, 0.1, 0.02, 0.31, 0, PAL.gBeard); // beard
        vellipsoid(g, 0.11, 0.09, 0.095, 0.02, 0.4, 0, PAL.gFace); // face
        vellipsoid(g, 0.035, 0.028, 0.028, 0.12, 0.39, 0, PAL.snout); // nose
        vellipsoid(g, 0.014, 0.014, 0.014, 0.09, 0.43, 0.055, PAL.dark);
        vellipsoid(g, 0.014, 0.014, 0.014, 0.09, 0.43, -0.055, PAL.dark);
        vcyl(g, 0.14, 0.055, 0, 0.49, 0, PAL.gHat, "y", 14); // hat brim
        vcone(g, 0.11, 0.34, 0, 0.62, 0, PAL.gHat, "y", 14); // hat
        return g;
    }

    function buildStation(monorail = false) {
        const g = new THREE.Group();
        vbox(g, 0.92, 0.1, 0.5, 0, 0.05, 0, PAL.stnPlat); // platform
        for (const sx of [-0.36, 0, 0.36]) vcyl(g, 0.03, 0.34, sx, 0.27, -0.14, PAL.stnPost, "y", 10); // posts
        vbox(g, 0.98, 0.08, 0.36, 0, 0.46, -0.05, PAL.stnRoof); // roof
        vcyl(g, 0.04, 0.98, 0, 0.51, -0.05, PAL.stnRoof, "x", 12);
        vbox(g, 0.52, 0.16, 0.04, 0, 0.34, -0.2, PAL.stnBoard); // name board
        vbox(g, 0.18, 0.05, 0.05, -0.16, 0.34, -0.23, PAL.signWhite);
        vbox(g, 0.18, 0.05, 0.05, 0.16, 0.34, -0.23, PAL.signWhite);
        if (monorail) {
            vbox(g, 0.34, 0.12, 0.04, 0, 0.34, -0.24, PAL.monoBody);
            vbox(g, 0.2, 0.04, 0.04, 0, 0.34, -0.27, PAL.monoTrim);
        } else {
            vbox(g, 0.16, 0.12, 0.04, -0.28, 0.34, -0.24, PAL.busBody); // bus/train badges on sign
            vbox(g, 0.16, 0.12, 0.04, 0.28, 0.34, -0.24, PAL.trainBody);
        }
        vcyl(g, 0.03, 0.12, -0.34, 0.14, 0.18, PAL.stnPost, "y", 10); // bench legs
        vcyl(g, 0.03, 0.12, 0.34, 0.14, 0.18, PAL.stnPost, "y", 10);
        vbox(g, 0.78, 0.06, 0.08, 0, 0.24, 0.18, PAL.stnPost);
        vbox(g, 0.18, 0.2, 0.04, 0.3, 0.22, 0.23, PAL.win, true); // glowing window
        return g;
    }

    function signalHead(group, x, y, z, faceZ) {
        vbox(group, faceZ ? 0.16 : 0.1, 0.46, faceZ ? 0.1 : 0.16, x, y, z, PAL.dark);
        const dx = faceZ ? 0 : 0.06,
            dz = faceZ ? 0.06 : 0;
        return {
            r: vellipsoid(group, 0.052, 0.052, 0.04, x + dx, y + 0.14, z + dz, PAL.lampOff),
            y: vellipsoid(group, 0.052, 0.052, 0.04, x + dx, y, z + dz, PAL.lampOff),
            g: vellipsoid(group, 0.052, 0.052, 0.04, x + dx, y - 0.14, z + dz, PAL.lampOff),
        };
    }
    const faceRotation = (dir) => Math.atan2(dir.dc, dir.dr); // local +z faces dir
    const rightSide = (dir) => ({ dc: -dir.dr, dr: dir.dc }); // right side for traffic driving toward the junction
    const opposite = (dir) => ({ dc: -dir.dc, dr: -dir.dr });
    const roadCornerOffset = (a, b) => ({ dc: a.dc * 0.5 + b.dc * 0.5, dr: a.dr * 0.5 + b.dr * 0.5 });
    function vdirBox(group, len, h, thick, dir, x, y, z, mat) {
        const alongX = dir.dc !== 0;
        return vbox(group, alongX ? len : thick, h, alongX ? thick : len, x, y, z, mat);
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
            const armLen = 0.36;
            const pole = new THREE.Group();
            vcyl(pole, 0.038, 0.94, 0, 0.47, 0, PAL.pole, "y", 10);
            vdirBox(
                pole,
                armLen,
                0.08,
                0.08,
                driverLeft,
                driverLeft.dc * armLen * 0.5,
                0.88,
                driverLeft.dr * armLen * 0.5,
                PAL.pole,
            );
            const headGroup = new THREE.Group();
            const head = signalHead(headGroup, 0, 0, 0, true);
            headGroup.position.set(driverLeft.dc * armLen, 0.78, driverLeft.dr * armLen);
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
        vbox(g, 0.06, 0.6, 0.06, 0, 0.3, 0, PAL.pole);
        const border = new THREE.Mesh(octagonGeometry(0.22), PAL.signWhiteFace);
        border.position.set(0, 0.63, 0.026);
        g.add(border);
        const face = new THREE.Mesh(octagonGeometry(0.188), PAL.signRedFace);
        face.position.set(0, 0.63, 0.03);
        g.add(face);
        const letters = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.112), stopTextMat);
        letters.position.set(0, 0.63, 0.034);
        g.add(letters);
        vbox(g, 0.08, 0.04, 0.04, 0, 0.52, 0.015, PAL.pole); // bracket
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
        const gates = [],
            lamps = [];
        for (const arm of arms) {
            const dir = { dc: arm.c, dr: arm.r };
            const driverRight = rightSide(opposite(dir));
            const corner = roadCornerOffset(dir, driverRight);
            const pole = new THREE.Group();
            vcyl(pole, 0.034, 0.62, 0, 0.31, 0, PAL.pole, "y", 10); // post
            const face = new THREE.Group();
            vbox(face, 0.3, 0.07, 0.04, 0, 0.56, 0, PAL.signWhite); // crossbuck faces road traffic
            vbox(face, 0.07, 0.3, 0.04, 0, 0.56, 0, PAL.signWhite);
            lamps.push(vellipsoid(face, 0.04, 0.04, 0.025, -0.1, 0.44, 0.04, PAL.lampOff));
            lamps.push(vellipsoid(face, 0.04, 0.04, 0.025, 0.1, 0.44, 0.04, PAL.lampOff));
            face.rotation.y = faceRotation(dir);
            pole.add(face);
            const gatePivot = new THREE.Group();
            gatePivot.position.set(0, 0.36, 0); // hinge at the roadside
            gatePivot.rotation.y = faceRotation(driverRight); // aim across the road
            const gate = new THREE.Group(); // child boom only pivots up/down
            vcyl(gate, 0.026, 0.9, 0, 0, -0.45, PAL.gateW, "z", 10); // arm reaches across road (-z)
            vbox(gate, 0.06, 0.06, 0.16, 0, 0, -0.16, PAL.gateR); // red stripes
            vbox(gate, 0.06, 0.06, 0.16, 0, 0, -0.5, PAL.gateR);
            vbox(gate, 0.06, 0.06, 0.16, 0, 0, -0.84, PAL.gateR);
            gate.userData.openX = Math.PI / 2;
            gate.userData.closedX = 0;
            gate.rotation.x = gate.userData.openX; // up (open) by default; closedX = down/blocking
            gatePivot.add(gate);
            pole.add(gatePivot);
            pole.position.set(corner.dc, 0, corner.dr);
            g.add(pole);
            gates.push(gate);
        }
        return { group: g, lamps, gates };
    }
    function updateNightGlow() {
        props.traverse((o) => {
            if (o.userData?.glow) o.material = isNight ? PAL.winGlow : PAL.win;
        });
    }

    // ── The model: authoritative, stored layout ────────────────────────────────
    // placedItems holds every positioned ground item: road/rail/runway (surface),
    // car/bus/train/jet (vehicle), AND structures. All remember
    // col/grid_row in garden_items, so nothing jumps around between visits.
    const plantsModel = new Map(); // wordId → { col, row, level, due }
    let placedItems = (opts.placed || []).map((p) => ({ ...p })); // { id, code, col, row, rotation }
    const isStructure = (code) => STRUCTURE_CODES.includes(code);
    const isBuilding = (code) => BUILDING_CODES.has(code);
    const isSquishy = (code) => !!SHOP[code]?.squishy;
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
        });
    });

    // Occupancy ignoring one entity (the one being moved), for validation/render.
    function computeCells(skipRef = null) {
        const cells = new Map();
        const set = (c, r, patch) => {
            const k = cellKey(c, r);
            cells.set(k, { ...(cells.get(k) || {}), ...patch });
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
            } else if (info?.surface) {
                const existing = cells.get(cellKey(it.col, it.row));
                const monorailSurface =
                    existing?.monorailSurface || (MONORAIL_SURFACES.has(existing?.surface) ? existing.surface : null);
                set(it.col, it.row, {
                    surface: info.surface,
                    code: it.code,
                    ...(monorailSurface ? { monorailSurface } : {}),
                });
            } else if (isBuilding(it.code) || isSquishy(it.code)) {
                for (const spot of footprintCells(it.code, it.col, it.row, it.rotation || 0))
                    set(spot.col, spot.row, {
                        occupant: isSquishy(it.code) ? "squishy" : "structure",
                        code: it.code,
                        ref: it.id,
                    });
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
            if (info?.vehicle) set(it.col, it.row, { occupant: "vehicle", code: it.code, ref: it.id });
        }
        for (const [wid, p] of plantsModel) {
            if (wid === skipRef) continue;
            if (p.col == null || p.row == null) continue;
            set(p.col, p.row, { occupant: "plant", ref: wid });
        }
        return cells;
    }
    function reconcileCrosswalkPlacements() {
        const claimed = new Set();
        for (const it of placedItems) {
            if (it.code !== "crosswalk" || it.col == null || it.row == null) continue;
            const cells = computeCells(it.id);
            const key = cellKey(it.col, it.row);
            const current = cells.get(key);
            if (current?.surface === "road" && !current.crosswalk && !claimed.has(key)) {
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
            it.col = alternatives[0].col;
            it.row = alternatives[0].row;
            claimed.add(cellKey(it.col, it.row));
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

    // Give every structure (pond/fountain/cottage) a fixed home, persisting any
    // that lack one. Runs before plant homes so structures sit centrally.
    function assignStructureHomes() {
        const need = placedItems.filter((it) => isStructure(it.code) && it.col == null);
        if (!need.length) return;
        const cells = computeCells();
        for (const it of need) {
            const spot = nearestFreeCell(0, 0, cells);
            it.col = spot.col;
            it.row = spot.row;
            it.rotation = it.rotation || 0;
            cells.set(cellKey(spot.col, spot.row), {
                surface: structureSurface(it.code),
                occupant: "structure",
                code: it.code,
            });
            cb.itemMoved(it.id, it.col, it.row, 0);
        }
    }

    // Give bought ground animals a fixed home cell. Their live walking position
    // is runtime-only; the home cell controls their fenced roaming region.
    function assignAnimalHomes() {
        const need = placedItems.filter((it) => isAnimal(it.code) && it.col == null);
        if (!need.length) return;
        const cells = computeCells();
        for (const it of need) {
            const spot = nearestFreeCell(0, 0, cells);
            it.col = spot.col;
            it.row = spot.row;
            it.rotation = it.rotation || 0;
            cells.set(cellKey(spot.col, spot.row), { occupant: "animal", code: it.code, ref: it.id });
            cb.itemMoved(it.id, it.col, it.row, 0);
        }
    }

    function animalHomeBlocked(it) {
        if (!isAnimal(it.code) || it.col == null || it.row == null) return false;
        const cell = computeCells(it.id).get(cellKey(it.col, it.row));
        return !!cell && (cell.occupant || HARD.includes(cell.surface));
    }

    function rehomeBlockedAnimals() {
        for (const it of placedItems) {
            if (!animalHomeBlocked(it)) continue;
            const cells = computeCells(it.id);
            const spot = nearestFreeCell(it.col, it.row, cells);
            it.col = spot.col;
            it.row = spot.row;
            it.rotation = it.rotation || 0;
            cb.itemMoved(it.id, it.col, it.row, it.rotation || 0, { paint: it.paint || null });
        }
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

    assignStructureHomes();
    assignAnimalHomes();
    assignPlantHomes();
    rehomeBlockedAnimals();

    // ── Field bounds (content bounding box + PAD rings) ─────────────────────────
    let B = { minC: 0, maxC: 0, minR: 0, maxR: 0 };
    let cols = 1,
        rows = 1,
        centerC = 0,
        centerR = 0,
        plotR = 3;
    function computeBounds() {
        const all = [];
        for (const [, p] of plantsModel) if (p.col != null) all.push([p.col, p.row]);
        for (const it of placedItems) {
            if (it.col == null) continue;
            if (isBuilding(it.code) || isSquishy(it.code)) {
                for (const spot of footprintCells(it.code, it.col, it.row, it.rotation || 0))
                    all.push([spot.col, spot.row]);
            } else all.push([it.col, it.row]);
        }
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
        centerC = (B.minC + B.maxC) / 2;
        centerR = (B.minR + B.maxR) / 2;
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
    const blockCells = []; // { mesh, col, row } for raycast → cell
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
    function spawnParticles(x, y, z, emojis, count, spread = 0.55, rise = 0.85) {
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
            const sc = 0.34 + Math.random() * 0.22;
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
    const vehicleState = new Map(); // id → { c, r, ein, eout, p, sound, hx, hz, dwell, stopAt }
    const VSPEED = 1.25; // cells per second
    const LANE = 0.16; // keep-right lateral offset (cars only)
    const stopLineP = (code) => (code === "bus" || code === "doubledeckerbus" ? 0.52 : 0.6); // keep vehicle noses behind junctions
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
              ? TOP + 0.16
              : code === "privatejet"
                ? TOP + 0.14
                : TOP + 0.115;
    // A car drives road OR crossing; a train drives rail OR crossing (the Level
    // Crossing tile belongs to both networks — Decision #10 stays one-surface).
    // Runways are separate airport surfaces and only jets use them.
    const carries = (surface, vehSurf) =>
        surface === vehSurf ||
        (vehSurf === "road" && ["crossing", "parking", "roadbridge", "roundabout"].includes(surface)) ||
        (vehSurf === "rail" && ["crossing", "railbridge"].includes(surface)) ||
        (vehSurf === "monorail" && surface === "monorailbridge") ||
        (vehSurf === "water" && surface === "ocean");
    const carriesCell = (cell, vehSurf) =>
        vehSurf === "monorail"
            ? carries(cell?.monorailSurface || cell?.surface, vehSurf)
            : carries(cell?.surface, vehSurf);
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
        if (!carries(currentCells.get(start)?.surface, "rail") || !carries(currentCells.get(goal)?.surface, "rail"))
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

    function addRoadTile(x, z, adj, { curbs = true, highway = false } = {}) {
        const slab = new THREE.Mesh(slabGeo, solidMats(highway ? highwayMat : roadMat));
        slab.position.set(x, TOP + 0.06, z);
        ground.add(slab);
        // Yellow centre markings reach toward connected neighbours (auto-connect).
        const ns = adj.n || adj.s,
            ew = adj.e || adj.w,
            iso = !ns && !ew;
        const markY = TOP + 0.12;
        if (ns || iso) {
            const m = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, SP), solidMats(lineMat));
            m.position.set(x, markY, z);
            ground.add(m);
        }
        if (ew) {
            const m = new THREE.Mesh(new THREE.BoxGeometry(SP, 0.04, 0.08), solidMats(lineMat));
            m.position.set(x, markY, z);
            ground.add(m);
        }
        if (highway) {
            const edgeMat = solidMats(PAL.buildingWhite);
            if (ns || iso) {
                for (const ox of [-0.39, 0.39]) {
                    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.04, SP), edgeMat);
                    edge.position.set(x + ox, markY, z);
                    ground.add(edge);
                }
            }
            if (ew) {
                for (const oz of [-0.39, 0.39]) {
                    const edge = new THREE.Mesh(new THREE.BoxGeometry(SP, 0.04, 0.035), edgeMat);
                    edge.position.set(x, markY, z + oz);
                    ground.add(edge);
                }
            }
        }
        if (!curbs) return;
        const curbEdges = [
            ["n", 0, -0.46, SP, 0.04],
            ["s", 0, 0.46, SP, 0.04],
            ["w", -0.46, 0, 0.04, SP],
            ["e", 0.46, 0, 0.04, SP],
        ];
        for (const [dir, ox, oz, w, d] of curbEdges) {
            if (adj[dir]) continue;
            const curb = new THREE.Mesh(new THREE.BoxGeometry(w, 0.035, d), solidMats(stoneMat));
            curb.position.set(x + ox, TOP + 0.13, z + oz);
            ground.add(curb);
        }
    }
    function addTrailTile(x, z, adj) {
        const pathMat = solidMats(trailMat);
        const path = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.1, 0.58), pathMat);
        path.position.set(x, TOP + 0.06, z);
        ground.add(path);
        for (const dir of ["n", "s", "e", "w"]) {
            if (!adj[dir]) continue;
            const alongZ = dir === "n" || dir === "s";
            const arm = new THREE.Mesh(
                new THREE.BoxGeometry(alongZ ? 0.58 : 0.5, 0.1, alongZ ? 0.5 : 0.58),
                pathMat,
            );
            arm.position.set(
                x + (dir === "e" ? 0.25 : dir === "w" ? -0.25 : 0),
                TOP + 0.06,
                z + (dir === "s" ? 0.25 : dir === "n" ? -0.25 : 0),
            );
            ground.add(arm);
        }
    }
    function addSidewalkTile(x, z, adj, roadAdj) {
        const slab = new THREE.Mesh(slabGeo, solidMats(sidewalkMat));
        slab.position.set(x, TOP + 0.06, z);
        ground.add(slab);
        for (const [dir, hasJoint] of Object.entries(adj)) {
            if (!hasJoint) continue;
            const alongZ = dir === "n" || dir === "s";
            const joint = new THREE.Mesh(
                new THREE.BoxGeometry(alongZ ? 0.025 : SP, 0.015, alongZ ? SP : 0.025),
                solidMats(sidewalkJointMat),
            );
            joint.position.set(x, TOP + 0.115, z);
            ground.add(joint);
        }
        for (const [dir, touchesRoad] of Object.entries(roadAdj)) {
            if (!touchesRoad) continue;
            const alongZ = dir === "n" || dir === "s";
            const curb = new THREE.Mesh(
                new THREE.BoxGeometry(alongZ ? SP : 0.06, 0.08, alongZ ? 0.06 : SP),
                solidMats(stoneMat),
            );
            curb.position.set(
                x + (dir === "e" ? 0.47 : dir === "w" ? -0.47 : 0),
                TOP + 0.14,
                z + (dir === "s" ? 0.47 : dir === "n" ? -0.47 : 0),
            );
            ground.add(curb);
        }
    }
    function addCrosswalkTile(x, z, roadAdj) {
        const roadRunsNorthSouth = roadAdj.n || roadAdj.s;
        for (const offset of [-0.32, -0.16, 0, 0.16, 0.32]) {
            const stripe = roadRunsNorthSouth
                ? new THREE.BoxGeometry(0.085, 0.035, 0.82)
                : new THREE.BoxGeometry(0.82, 0.035, 0.085);
            const mesh = new THREE.Mesh(stripe, solidMats(PAL.runwayLine));
            mesh.position.set(
                x + (roadRunsNorthSouth ? offset : 0),
                TOP + 0.13,
                z + (roadRunsNorthSouth ? 0 : offset),
            );
            ground.add(mesh);
        }
    }
    function addRoundaboutTile(x, z, cell, adj) {
        if (cell.roundaboutCenter) {
            const island = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.12, 12), solidMats(grassMat));
            island.position.set(x, TOP + 0.12, z);
            ground.add(island);
            const marker = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.34), solidMats(PAL.bloomY));
            marker.position.set(x, TOP + 0.2, z);
            ground.add(marker);
            return;
        }
        addRoadTile(x, z, adj);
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
            const tieY = TOP + 0.075;
            const addTie = (w, d, ox, oz) => {
                const tie = new THREE.Mesh(new THREE.BoxGeometry(w, 0.065, d), solidMats(tieMat));
                tie.position.set(x + ox, tieY, z + oz);
                ground.add(tie);
            };
            const tieOffsets = [-0.4, -0.2, 0, 0.2, 0.4];
            if (ns || iso) for (const oz of tieOffsets) addTie(0.72, 0.075, 0, oz);
            if (ew) for (const ox of tieOffsets) addTie(0.075, 0.72, ox, 0);
        }
        const railY = TOP + 0.13;
        const addPair = (along) => {
            for (const off of [-0.22, 0.22]) {
                const geo =
                    along === "z" ? new THREE.BoxGeometry(0.06, 0.06, SP) : new THREE.BoxGeometry(SP, 0.06, 0.06);
                const m = new THREE.Mesh(geo, solidMats(railMat));
                m.position.set(along === "z" ? x + off : x, railY, along === "z" ? z : z + off);
                ground.add(m);
            }
        };
        if (ns || iso) addPair("z");
        if (ew) addPair("x");
    }
    function addMonorailTile(x, z, adj, bridge = false, itemId = null) {
        const trackGroup = new THREE.Group();
        trackGroup.userData.itemId = itemId;
        const ns = adj.n || adj.s,
            ew = adj.e || adj.w,
            iso = !ns && !ew;
        const beamMat = bridge ? PAL.monoRoof : PAL.monoBody;
        const supportMat = bridge ? PAL.stnPlat : PAL.pole;
        const addBeam = (along) => {
            const beam = new THREE.Mesh(
                new THREE.BoxGeometry(along === "x" ? SP : 0.2, 0.14, along === "z" ? SP : 0.2),
                solidMats(beamMat),
            );
            beam.position.set(x, TOP + 0.78, z);
            trackGroup.add(beam);
            const guide = new THREE.Mesh(
                new THREE.BoxGeometry(along === "x" ? SP : 0.06, 0.08, along === "z" ? SP : 0.06),
                solidMats(PAL.monoTrim),
            );
            guide.position.set(x, TOP + 0.88, z);
            trackGroup.add(guide);
        };
        if (ns || iso) addBeam("z");
        if (ew) addBeam("x");
        for (const offset of [-0.38, 0.38]) {
            if (ns || iso) vcyl(trackGroup, 0.055, 0.72, x + offset, TOP + 0.36, z, supportMat, "y", 8);
            if (ew) vcyl(trackGroup, 0.055, 0.72, x, TOP + 0.36, z + offset, supportMat, "y", 8);
        }
        ground.add(trackGroup);
    }
    function addCurvedRailTile(x, z, dirs, skipTies = false) {
        const railY = TOP + 0.13;
        const gauge = 0.22;
        const vertical = dirs.includes("n") ? "n" : "s";
        const horizontal = dirs.includes("e") ? "e" : "w";
        const sx = horizontal === "e" ? 1 : -1;
        const sz = vertical === "s" ? 1 : -1;
        const corner = {
            x: sx * 0.5,
            z: sz * 0.5,
        };
        const a0 = sx > 0 ? Math.PI : 0;
        const a1 = sz > 0 ? -Math.PI / 2 : Math.PI / 2;
        let da = a1 - a0;
        if (da > Math.PI) da -= Math.PI * 2;
        if (da < -Math.PI) da += Math.PI * 2;
        const arcPoint = (radius, t, y = railY) => {
            const a = a0 + da * t;
            return new THREE.Vector3(x + corner.x + Math.cos(a) * radius, y, z + corner.z + Math.sin(a) * radius);
        };
        const addRailCurve = (radius) => {
            const curve = new THREE.CatmullRomCurve3(Array.from({ length: 13 }, (_, i) => arcPoint(radius, i / 12)));
            const rail = new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.035, 8, false), railMat);
            ground.add(rail);
        };
        addRailCurve(0.5 - gauge);
        addRailCurve(0.5 + gauge);
        if (skipTies) return;

        for (const t of [0.08, 0.27, 0.48, 0.69, 0.88]) {
            const a = a0 + da * t;
            const p = arcPoint(0.5, t, TOP + 0.075);
            const tie = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.065, 0.075), solidMats(tieMat));
            tie.position.copy(p);
            tie.rotation.y = Math.atan2(-Math.sin(a), Math.cos(a));
            ground.add(tie);
        }
    }
    function addRunwayTile(x, z, adj, info) {
        const slab = new THREE.Mesh(slabGeo, solidMats(runwayMat));
        slab.position.set(x, TOP + 0.065, z);
        ground.add(slab);
        const ns = adj.n || adj.s,
            ew = adj.e || adj.w,
            iso = !ns && !ew;
        const cross = ns && ew;
        const axis = info.active ? info.axis : ns && !ew ? "z" : "x";
        const markY = TOP + 0.13;
        const addMark = (w, d, ox, oz) => {
            const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.035, d), solidMats(PAL.runwayLine));
            m.position.set(x + ox, markY, z + oz);
            ground.add(m);
        };
        if (cross) {
            addMark(0.72, 0.06, 0, 0);
            addMark(0.06, 0.72, 0, 0);
            for (const [ox, oz] of [
                [-0.28, -0.28],
                [0.28, -0.28],
                [-0.28, 0.28],
                [0.28, 0.28],
            ])
                addMark(0.14, 0.04, ox, oz);
        } else if (info.active) {
            if (axis === "x") {
                addMark(0.3, 0.06, 0, 0);
                if (info.index <= 1 || info.index >= info.len - 2)
                    for (const oz of [-0.16, 0, 0.16]) addMark(0.08, 0.18, 0, oz);
            } else {
                addMark(0.06, 0.3, 0, 0);
                if (info.index <= 1 || info.index >= info.len - 2)
                    for (const ox of [-0.16, 0, 0.16]) addMark(0.18, 0.08, ox, 0);
            }
        } else {
            if (ns || iso) addMark(0.05, 0.7, 0, 0);
            if (ew) addMark(0.7, 0.05, 0, 0);
        }
        const addLight = (ox, oz, phase) => {
            const lamp = vellipsoid(ground, 0.045, 0.026, 0.045, x + ox, TOP + 0.16, z + oz, PAL.lampOff);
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
        const dirs = [
            ["n", 0, -0.26, 0.1, 0.1, 0.54],
            ["s", 0, 0.26, 0.1, 0.1, 0.54],
            ["e", 0.26, 0, 0.54, 0.1, 0.1],
            ["w", -0.26, 0, 0.54, 0.1, 0.1],
        ];
        const iso = !adj.n && !adj.s && !adj.e && !adj.w;
        const add = (w, h, d, ox, oy, oz, mat) => {
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
            mesh.position.set(x + ox, TOP + oy, z + oz);
            ground.add(mesh);
        };
        vcyl(ground, 0.07, 0.62, x, TOP + 0.34, z, PAL.fencePost, "y", 12);
        vcyl(ground, 0.09, 0.07, x, TOP + 0.67, z, PAL.fenceCap, "y", 12);
        for (const [dir, ox, oz, w, h, d] of dirs) {
            if (!iso && !adj[dir]) continue;
            add(w, h, d, ox, 0.34, oz, PAL.fenceRail);
            add(w, h, d, ox, 0.54, oz, PAL.fenceRail);
            vcyl(ground, 0.055, 0.5, x + ox * 1.8, TOP + 0.3, z + oz * 1.8, PAL.fencePost, "y", 10);
        }
    }
    function buildVehicleModel(it) {
        if (it.code === "monorailtrain") return buildMonorailTrain();
        if (it.code === "train") return buildTrain();
        if (it.code === "traincar") return buildTrainCar();
        if (it.code === "bus") return buildBus();
        if (it.code === "doubledeckerbus") return buildBus(true);
        if (it.code === "privatejet") return buildPrivateJet(it.airline, it.coating);
        if (it.code === "ferry") return buildFerry();
        if (it.code === "boat") return buildBoat();
        if (it.code === "bike") return buildBike();
        return buildCar(it.paint || carColor(it.id));
    }

    function buildLayout() {
        resetAnimalWalkers();
        // dispose old dynamic meshes
        disposeGroup(ground);
        disposeGroup(props);
        ground = new THREE.Group();
        props = new THREE.Group();
        scene.add(ground);
        scene.add(props);
        blockCells.length = 0;
        plantSprites = [];
        vehicleSprites = [];
        attractionModels = [];
        squishyModels = [];
        plantTops = [];
        runwayLights = [];
        cottageSpot = null;

        reconcileCrosswalkPlacements();
        computeBounds();
        const cells = computeCells();
        currentCells = cells;

        // Blocks for the whole padded rectangle.
        for (let r = B.minR - PAD; r <= B.maxR + PAD; r++) {
            for (let c = B.minC - PAD; c <= B.maxC + PAD; c++) {
                const cell = cells.get(cellKey(c, r));
                const x = worldX(c),
                    z = worldZ(r);
                let mats;
                if (cell?.surface === "water") mats = solidMats(waterMat);
                else if (cell?.surface === "ocean") mats = solidMats(oceanMat);
                else if (cell?.surface === "beach") mats = blockMats(beachMat);
                else if (cell?.surface === "parking") mats = blockMats(parkingMat);
                else if (cell?.surface === "stone") mats = blockMats(stoneMat);
                else mats = blockMats((r + c) & 1 ? grassMat : grassMatAlt); // flat checker
                const b = new THREE.Mesh(blockGeo, mats);
                b.position.set(x, 0, z);
                b.userData = { col: c, row: r };
                ground.add(b);
                blockCells.push({ mesh: b, col: c, row: r });

                // Grass upgrade (visual only): cushion tile top flush with TOP
                // plus sparse seeded flowers/clover/pebbles/tufts on empty grass.
                if (!cell?.surface || cell.surface === "grass") {
                    const cushion = buildGrassCushion(THREE, c, r);
                    cushion.position.set(x, TOP, z);
                    ground.add(cushion);
                    if (!cell?.occupant) {
                        const decor = buildGrassDecoration(THREE, c, r);
                        if (decor) {
                            decor.position.set(x, TOP, z);
                            ground.add(decor);
                        }
                    }
                }

                if (cell?.surface === "road")
                    addRoadTile(x, z, adjacentTrack(c, r, "road", cells), { highway: cell.code === "highway" });
                if (cell?.surface === "trail") addTrailTile(x, z, adjacentTrack(c, r, "trail", cells));
                if (cell?.surface === "sidewalk")
                    addSidewalkTile(
                        x,
                        z,
                        adjacentTrack(c, r, "sidewalk", cells),
                        adjacentTrack(c, r, "road", cells),
                    );
                if (cell?.surface === "roundabout") addRoundaboutTile(x, z, cell, adjacentTrack(c, r, "road", cells));
                if (cell?.surface === "roadbridge")
                    addRoadTile(x, z, adjacentTrack(c, r, "road", cells), { curbs: false });
                if (cell?.surface === "rail") addRailTile(x, z, adjacentTrack(c, r, "rail", cells));
                if (cell?.surface === "railbridge") addRailTile(x, z, adjacentTrack(c, r, "rail", cells), true);
                const monorailSurface =
                    cell?.monorailSurface || (MONORAIL_SURFACES.has(cell?.surface) ? cell.surface : null);
                if (monorailSurface)
                    addMonorailTile(
                        x,
                        z,
                        adjacentTrack(c, r, "monorail", cells),
                        monorailSurface === "monorailbridge",
                        cell.monorailItemId,
                    );
                if (cell?.surface === "runway")
                    addRunwayTile(x, z, adjacentTrack(c, r, "runway", cells), runwayInfo(c, r, cells));
                if (cell?.surface === "fence") addFenceTile(x, z, adjacentFence(c, r, cells));
                if (cell?.surface === "crossing") {
                    // level crossing — both networks
                    addRoadTile(x, z, adjacentTrack(c, r, "road", cells), { curbs: false });
                    addRailTile(x, z, adjacentTrack(c, r, "rail", cells), true);
                }
                if (cell?.surface === "parking") {
                    for (const [ox, oz] of [
                        [-0.28, -0.28],
                        [0.28, -0.28],
                        [-0.28, 0.28],
                        [0.28, 0.28],
                    ]) {
                        const mark = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.035, 0.35), solidMats(lineMat));
                        mark.position.set(x + ox, TOP + 0.13, z + oz);
                        mark.rotation.y = Math.PI / 4;
                        ground.add(mark);
                    }
                }
                if (cell?.crosswalk && cell.surface === "road")
                    addCrosswalkTile(x, z, adjacentTrack(c, r, "road", cells));
            }
        }

        // Plants — voxel growth-stage models (group tagged with wordId for taps).
        let i = 0;
        for (const [wid, p] of plantsModel) {
            if (p.col == null) continue;
            const x = worldX(p.col),
                z = worldZ(p.row);
            const lvl = Math.min(p.level, 5);
            const g = buildPlant(lvl);
            g.position.set(x, TOP, z);
            g.userData = { wordId: wid };
            if (p.due) g.rotation.z = 0.28; // droop
            props.add(g);
            const topY = TOP + 0.55 + lvl * 0.12;
            const entry = { group: g, baseY: TOP, phase: i * 0.7, wordId: wid, due: p.due };
            plantSprites.push(entry);
            plantTops.push({ x, z, top: topY, wordId: wid, flower: lvl >= 2 });
            if (p.due) {
                const drop = makeSprite("💧", 0.45);
                drop.position.set(x, topY + 0.25, z);
                props.add(drop);
                const dropEntry = { sprite: drop, baseY: drop.position.y, phase: i, drop: true };
                plantSprites.push(dropEntry);
                entry.dropEntry = dropEntry;
            }
            i++;
        }

        // Vehicles (ride + drive along their track network). Motion is animated
        // in tick(); state persists across rebuilds and is repaired here.
        const liveIds = new Set();
        for (const it of placedItems) {
            const info = SHOP[it.code];
            if (!info?.vehicle || it.col == null) continue;
            liveIds.add(it.id);
            reconcileVehicle(it);
            const g = buildVehicleModel(it);
            const st = vehicleState.get(it.id);
            g.position.set(worldX(st?.c ?? it.col), vehicleRideY(it.code), worldZ(st?.r ?? it.row));
            g.userData = { itemId: it.id };
            props.add(g);
            vehicleSprites.push({ group: g, id: it.id, code: it.code, phase: Math.random() * 6 });
        }
        for (const id of [...vehicleState.keys()]) if (!liveIds.has(id)) vehicleState.delete(id);

        // Structures, attractions, and stations as voxel models. Tappable to move/remove.
        for (const it of placedItems) {
            if (
                it.col == null ||
                !(
                    isStructure(it.code) ||
                    isBuilding(it.code) ||
                    isAttraction(it.code) ||
                    isStation(it.code) ||
                    isTower(it.code) ||
                    isTerminal(it.code)
                )
            )
                continue;
            const x = worldX(it.col),
                z = worldZ(it.row);
            const runway = isTerminal(it.code) ? nearestRunwayCell(it.col, it.row, currentCells) : null;
            const rot = Number(it.rotation || 0) * (Math.PI / 2);
            const g = isBuilding(it.code)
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
                      : buildStructure(it.code);
            const [footWidth, footDepth] = footprintSize(it.code, it.rotation || 0);
            g.position.set(x - (footWidth % 2 === 0 ? SP / 2 : 0), TOP, z - (footDepth % 2 === 0 ? SP / 2 : 0));
            if (isBuilding(it.code)) g.rotation.y = it.code === "mountain" ? -rot : rot;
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
            if (runway) g.rotation.y = rot + Math.atan2(-(runway.c - it.col), -(runway.r - it.row));
            g.userData = { ...g.userData, itemId: it.id };
            props.add(g);
            if (isAttraction(it.code))
                attractionModels.push({ group: g, code: it.code, phase: it.col * 0.7 + it.row * 0.4 });
            if (it.code === "cottage") cottageSpot = new THREE.Vector3(x, TOP + 0.6, z);
        }

        // Squishies — soft animated placeables. Outer group carries position,
        // rotation and squash scale (anchored at the base, y = TOP); the inner
        // model keeps its approved preview pose.
        const liveSquishyIds = new Set();
        for (const it of placedItems) {
            if (it.col == null || !isSquishy(it.code)) continue;
            liveSquishyIds.add(it.id);
            const inner = buildSquishy(THREE, it.code);
            if (!inner) continue;
            // Preview poses angle the toast/cake for the lineup; in the garden
            // they sit axis-aligned so the model stays inside its footprint.
            if (it.code === "squish_toast") inner.rotation.y = 0.5;
            if (it.code === "squish_cake") inner.rotation.y = -0.35;
            const group = new THREE.Group();
            group.add(inner);
            const [footWidth, footDepth] = footprintSize(it.code, it.rotation || 0);
            group.position.set(
                worldX(it.col) - (footWidth % 2 === 0 ? SP / 2 : 0),
                TOP,
                worldZ(it.row) - (footDepth % 2 === 0 ? SP / 2 : 0),
            );
            group.rotation.y = Number(it.rotation || 0) * (Math.PI / 2);
            group.userData = { itemId: it.id, squishy: it.code };
            props.add(group);
            const fp = SHOP[it.code].footprint || [1, 1];
            const parts = {};
            inner.traverse((o) => {
                if (["earL", "earR", "eyes", "mouth", "tail", "bamboo"].includes(o.name)) parts[o.name] = o;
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
        }
        for (const id of [...squishyState.keys()]) if (!liveSquishyIds.has(id)) squishyState.delete(id);

        // Persisted ground animals. They are walkers, but their saved home cell
        // is selectable/movable and defines the fenced region they may roam.
        for (const it of placedItems) {
            if (it.col == null || !isAnimal(it.code)) continue;
            addWalker(it.code, it);
        }

        // Traffic control. At each road cell count road-network arms (road + crossing):
        // 4-way → traffic light; 3-way (T) → stop sign. Crossings get a train-triggered
        // signal; a station marks neighbouring rail cells as train dwell stops.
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
                    ground.add(lt.group);
                    trafficLights.push(lt);
                } else if (arms.length === 3) {
                    stopCells.add(key);
                    addStopSigns(c, r, arms);
                }
            } else if (cell.surface === "crossing") {
                const cs = buildCrossingSignal(trackNeighbours(c, r, "road").map((a) => ({ c: a.c - c, r: a.r - r })));
                cs.group.position.set(worldX(c), TOP, worldZ(r));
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
                    if (s === "rail" || s === "crossing") stationRailCells.add(nk);
                    if (isMonorailStation(cell.code) && carriesCell(currentCells.get(nk), "monorail"))
                        stationMonorailCells.add(nk);
                    if (s === "road" || s === "crossing") stationRoadCells.add(nk);
                }
            }
        }
        lastSig = ""; // force a lamp refresh next tick
        updateNightGlow();
        if (arrange) parkMoversForArrange();
        if (!userChangedView) {
            dist = defaultViewDistance();
            applyCamera();
        }
    }

    // ── Re-grow / water a plant in place (no rebuild → keeps the pop animation) ─
    function growPlant(wordId, level) {
        const p = plantsModel.get(wordId);
        if (p) {
            p.level = level;
            p.due = false;
        }
        const e = plantSprites.find((o) => o.wordId === wordId);
        if (!e) return;
        const lvl = Math.min(level, 5);
        // Swap in a fresh voxel growth-stage model at the same cell, with a pop.
        const old = e.group;
        const g = buildPlant(lvl);
        g.position.copy(old.position);
        g.userData = { wordId };
        props.add(g);
        disposeOne(old);
        e.group = g;
        e.due = false;
        e.pop = 1;
        if (e.dropEntry) {
            props.remove(e.dropEntry.sprite);
            const idx = plantSprites.indexOf(e.dropEntry);
            if (idx >= 0) plantSprites.splice(idx, 1);
            e.dropEntry = null;
        }
        const top = plantTops.find((t) => t.wordId === wordId);
        if (top) top.top = TOP + 0.55 + lvl * 0.12;
    }
    function waterPlant(wordId) {
        const p = plantSprites.find((o) => o.wordId === wordId);
        if (p) p.pop = 1;
    }
    // Dispose one group's per-instance geometries (shared mats/geos are kept).
    function disposeOne(group) {
        group.traverse((o) => {
            if (o.geometry && o.geometry !== blockGeo && o.geometry !== slabGeo && !o.userData?.sharedGeometry)
                o.geometry.dispose();
            if (o.material?.isSpriteMaterial) o.material.dispose();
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
    function validPlacement(kind, c, r, skipRef, code = null, rotation = 0) {
        const cells = computeCells(skipRef);
        const cell = cells.get(cellKey(c, r));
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
                return roadNeighbour(next) || next?.surface === "roadbridge";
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
            const duplicateMonorail = wantsMonorail && hasMonorail;
            if (
                cell &&
                ((occupantBlocks(cell, kind) && !tunnelTrack) ||
                    (isHardSurface(cell.surface) && !overlapsCompatibleTrack) ||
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
            const monorailOverlay =
                code === "monorailbridge" &&
                ["road", "rail", "crossing", "roadbridge", "railbridge"].includes(cell?.surface);
            const duplicateMonorail =
                code === "monorailbridge" && (!!cell?.monorailSurface || MONORAIL_SURFACES.has(cell?.surface));
            if (
                cell &&
                (occupantBlocks(cell, kind) || (isHardSurface(cell.surface) && !monorailOverlay) || duplicateMonorail)
            )
                return { ok: false, reason: "That block is taken." };
            const nextToOcean = [
                [0, -1],
                [0, 1],
                [1, 0],
                [-1, 0],
            ].some(([dc, dr]) => ["ocean", "water"].includes(cells.get(cellKey(c + dc, r + dr))?.surface));
            return nextToOcean ? { ok: true } : { ok: false, reason: "A bridge must touch ocean blocks." };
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
        if (kind === "attraction") {
            if (cell && (occupantBlocks(cell, kind) || isHardSurface(cell.surface)))
                return { ok: false, reason: "That playground block is taken." };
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
        if (code === "pedestrian") return "pedestrian";
        if (info?.animal) return "animal";
        if (isSquishy(code)) return "squishy";
        if (isBuilding(code)) return "building";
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
        if (info.placeable || STRUCTURE_CODES.includes(code) || info.station || info.animal) return; // placed/structure/animals handled in layout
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
                if (seen.has(k) || currentCells.get(k)?.surface === "fence") continue;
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

    function randomPedestrianStart(home, id) {
        const region = reachableAnimalCells(home);
        const isFreeStart = (key) => {
            if (!region.has(key)) return false;
            const cell = currentCells.get(key);
            return (
                !cell?.occupant ||
                (cell.occupant === "animal" && cell.code === "pedestrian" && cell.ref === id)
            );
        };
        const pathStarts = [...region].filter(
            (key) => isFreeStart(key) && WALKWAY_SURFACES.has(currentCells.get(key)?.surface),
        );
        const eligible = pathStarts.length ? pathStarts : [...region].filter(isFreeStart);
        const eligibleSet = new Set(eligible);
        const saved = pedestrianSpawnCells.get(id);
        if (saved && eligibleSet.has(saved)) {
            const [c, r] = saved.split(":").map(Number);
            return randomPointInCell(c, r);
        }

        const reserved = new Set(
            [...pedestrianSpawnCells.entries()]
                .filter(([otherId, key]) => otherId !== id && eligibleSet.has(key))
                .map(([, key]) => key),
        );
        const candidates = eligible.filter((key) => !reserved.has(key));
        if (!candidates.length && !eligible.length) return randomPointInCell(home.c, home.r);

        const choices = candidates.length ? candidates : eligible;
        const key = choices[Math.floor(Math.random() * choices.length)];
        pedestrianSpawnCells.set(id, key);
        const [c, r] = key.split(":").map(Number);
        return randomPointInCell(c, r);
    }

    function pedestrianPathNodes() {
        const nodes = new Map();
        for (const [key, cell] of currentCells) {
            if (WALKWAY_SURFACES.has(cell.surface)) {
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
        else if (arrange) pos = new THREE.Vector3(worldX(home.c), TOP, worldZ(home.r));
        else if (code === "pedestrian") pos = randomPedestrianStart(home, item.id);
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
        v.group.position.set(worldX(it.col), vehicleRideY(v.code), worldZ(it.row));
        v.group.rotation.set(0, Math.atan2(-h.hz, h.hx), 0);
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
        bubbles.push({ el, src: c.obj, until: clock.getElapsedTime() + 2.4 });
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
        updateParticles(dt);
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
        const r = canvas.getBoundingClientRect();
        ndc.x = ((clientX - r.left) / r.width) * 2 - 1;
        ndc.y = -((clientY - r.top) / r.height) * 2 + 1;
        ray.setFromCamera(ndc, camera);
        const hits = ray.intersectObjects(blockCells.map((b) => b.mesh));
        return hits.length ? hits[0].object.userData : null;
    }
    function entityAt(clientX, clientY) {
        const r = canvas.getBoundingClientRect();
        ndc.x = ((clientX - r.left) / r.width) * 2 - 1;
        ndc.y = -((clientY - r.top) / r.height) * 2 + 1;
        ray.setFromCamera(ndc, camera);
        const targets = [
            ...ground.children.filter((o) => o.userData?.itemId),
            ...props.children.filter((o) => o.userData?.wordId || o.userData?.itemId),
            ...walkers.filter((w) => w.isAnimal).map((w) => w.obj),
        ];
        const hits = ray.intersectObjects(targets, true); // recurse into voxel groups
        if (!hits.length) return null;
        let o = hits[0].object; // walk up to the tagged group
        while (o && !(o.userData?.wordId || o.userData?.itemId)) o = o.parent;
        return o?.userData || null;
    }
    // What sits on a block — used as a reliable fallback when the small sprite
    // raycast misses. Skips vehicles (they roam away from their home cell).
    function occupantAt(col, row) {
        const crosswalk = placedItems.find(
            (it) => it.code === "crosswalk" && it.col === col && it.row === row,
        );
        if (crosswalk) return { kind: "item", it: crosswalk };
        for (const [wid, p] of plantsModel) if (p.col === col && p.row === row) return { kind: "plant", wordId: wid };
        for (const it of placedItems) {
            const isInsideBuilding =
                (isBuilding(it.code) || isSquishy(it.code)) &&
                it.col != null &&
                footprintCells(it.code, it.col, it.row, it.rotation || 0).some(
                    (spot) => spot.col === col && spot.row === row,
                );
            if (
                ((it.col === col && it.row === row) || isInsideBuilding) &&
                !SHOP[it.code]?.vehicle &&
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
        if (!it || !SHOP[it.code]?.footprint) return false;
        const prev = Number(it.rotation || 0);
        const next = (((Number(rotation) || 0) % 4) + 4) % 4;
        it.rotation = next;
        const valid = validPlacement(kindOf(it.code), it.col, it.row, it.id, it.code, next);
        if (!valid.ok) {
            it.rotation = prev;
            return false;
        }
        cb.itemMoved(it.id, it.col, it.row, next, {
            paint: it.paint || null,
            airline: it.airline || null,
            coating: it.coating || null,
            custom_label: it.custom_label || null,
        });
        rehomeBlockedAnimals();
        buildLayout();
        return true;
    }
    function rotateItem(id) {
        const it = placedItems.find((p) => p.id === id);
        if (!it || !SHOP[it.code]?.footprint) return false;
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
        const v = validPlacement(drag.kind, c.col, c.row, skip, code, rotation);
        highlight.visible = true;
        highlight.material = v.ok ? okMat : badMat;
        const [width, depth] = footprintSize(code, rotation);
        highlight.position.set(x - (width % 2 === 0 ? SP / 2 : 0), TOP + 0.08, z - (depth % 2 === 0 ? SP / 2 : 0));
        highlight.scale.set(width, 1, depth);
    }
    function endDrag(commit) {
        if (!drag) return;
        const d = drag;
        drag = null;
        if (ghost) {
            scene.remove(ghost);
            ghost.material.map = null;
            ghost.material.dispose();
            ghost = null;
        }
        highlight.visible = false;
        if (!commit || !d.cell) return;
        const skip = d.mode === "move" ? d.wordId || d.id : null;
        const code = d.code || placedItems.find((it) => it.id === d.id)?.code;
        const rotation = Number(d.rotation ?? placedItems.find((it) => it.id === d.id)?.rotation ?? 0);
        const v = validPlacement(d.kind, d.cell.col, d.cell.row, skip, code, rotation);
        if (!v.ok) {
            cb.invalidDrop(v.reason);
            return;
        }
        if (d.kind === "plant" || d.wordId) {
            const p = plantsModel.get(d.wordId);
            p.col = d.cell.col;
            p.row = d.cell.row;
            cb.plantMoved(d.wordId, d.cell.col, d.cell.row);
        } else if (d.mode === "new") {
            placedItems.push({ id: d.id, code: d.code, col: d.cell.col, row: d.cell.row, rotation: rotation || 0 });
            cb.itemMoved(d.id, d.cell.col, d.cell.row, rotation || 0);
        } else {
            const it = placedItems.find((p) => p.id === d.id);
            if (it) {
                it.col = d.cell.col;
                it.row = d.cell.row;
                it.rotation = rotation || 0;
                vehicleState.delete(it.id); // restart driving from the new spot
                cb.itemMoved(it.id, it.col, it.row, it.rotation || 0);
            }
        }
        rehomeBlockedAnimals();
        buildLayout();
    }

    // Tray → place a freshly-bought (or any unplaced) item. Page calls this on
    // pointerdown of a tray chip; we follow the pointer via window listeners.
    function beginPlaceFromTray(code, id, ev) {
        if (!arrange) return;
        startDrag({ mode: "new", code, kind: kindOf(code), id, cell: null, moved: true }, SHOP[code]?.icon || "❓");
        const move = (e) => dragTo(e.clientX, e.clientY);
        const up = (e) => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            endDrag(true);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        if (ev) dragTo(ev.clientX, ev.clientY);
    }

    function setArrangeMode(on) {
        arrange = !!on;
        cancelSquishPress();
        if (arrange) cancelSetCenterMode();
        if (arrange) parkMoversForArrange();
        if (!arrange) {
            endDrag(false);
            selectedId = null;
            cb.selectItem(null);
        }
    }
    function removeSelected() {
        const id = selectedId;
        if (!id) return;
        placedItems = placedItems.filter((p) => p.id !== id);
        selectedId = null;
        cb.selectItem(null);
        cb.itemRemoved(id);
        buildLayout();
    }
    // A freshly-bought structure (pond/fountain/cottage) gets an auto-assigned,
    // persisted home and appears live — no full page reload, so the shop stays open.
    function addStructure(id, code) {
        placedItems.push({ id, code, col: null, row: null, rotation: 0 });
        assignStructureHomes();
        buildLayout();
    }
    function addAnimal(id, code) {
        placedItems.push({ id, code, col: null, row: null, rotation: 0 });
        assignAnimalHomes();
        buildLayout();
    }
    function setCarColor(id, paint) {
        const it = placedItems.find((p) => p.id === id);
        if (!it || it.code !== "car" || !["red", "blue", "green"].includes(paint)) return;
        it.paint = paint;
        cb.itemMoved(it.id, it.col, it.row, it.rotation || 0, { paint });
        buildLayout();
    }
    function setPlaneStyle(id, airline, coating) {
        const it = placedItems.find((p) => p.id === id);
        const airlines = ["Air Canada", "Westjet", "Flair", "China Eastern", "Air China"];
        const coatings = ["Gloss", "Matte", "Metallic"];
        if (!it || it.code !== "privatejet" || !airlines.includes(airline) || !coatings.includes(coating)) return;
        it.airline = airline;
        it.coating = coating;
        cb.itemMoved(it.id, it.col, it.row, it.rotation || 0, { paint: it.paint || null, airline, coating });
        buildLayout();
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
        buildLayout();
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
        dist = Math.max(7, Math.min(60, dist));
        clampTarget();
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
    function zoomView(direction) {
        const r = canvas.getBoundingClientRect();
        zoomAt(r.left + r.width / 2, r.top + r.height / 2, direction === "in" ? 0.88 : 1.12);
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
        dist = Math.max(dist, Math.min(60, defaultViewDistance() * 0.55));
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
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        moved = false;
        idle = 0;
        if (pointers.size === 2) {
            pinchD = pinchDist();
            cancelSquishPress();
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
        if (arrange && pointers.size === 1 && !drag) {
            const ent = entityAt(e.clientX, e.clientY);
            let grab = null;
            if (ent?.wordId) grab = { kind: "plant", wordId: ent.wordId };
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
                    { mode: "move", kind: "plant", wordId: grab.wordId, cell: null, moved: false },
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
                    },
                    SHOP[grab.it.code]?.icon || "❓",
                );
            }
        }
        canvas.setPointerCapture?.(e.pointerId);
    }
    function onMove(e) {
        const prev = pointers.get(e.pointerId);
        if (!prev) return;
        const dx = e.clientX - prev.x,
            dy = e.clientY - prev.y;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        idle = 0;
        if (drag) {
            drag.moved = true;
            dragTo(e.clientX, e.clientY);
            return;
        }
        if (pointers.size >= 2) {
            const d = pinchDist();
            if (pinchD) {
                const mid = pointerMid();
                zoomAt(mid.x, mid.y, pinchD / d);
                userChangedView = true;
            }
            pinchD = d;
            moved = true;
            return;
        }
        if (squishPress && squishPress.pointerId === e.pointerId) {
            const dist = Math.hypot(e.clientX - squishPress.x, e.clientY - squishPress.y);
            if (dist < 6) return; // still a tap/hold candidate — don't orbit
            cancelSquishPress(); // it's a drag: orbit takes over
            moved = true;
        }
        if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
        azim -= dx * 0.008;
        polar -= dy * 0.006;
        userChangedView = true;
        applyCamera();
    }
    function onUp(e) {
        const wasSingle = pointers.size === 1;
        pointers.delete(e.pointerId);
        pinchD = 0;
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
            if (arrange) {
                selectedId = null;
                cb.selectItem(null);
            } else {
                const ent = entityAt(e.clientX, e.clientY);
                if (ent?.wordId) onClick(ent.wordId);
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
    setTheme({ night: isNight, warm: isWarm });
    const ro = new ResizeObserver(resize);
    ro.observe(canvas.parentElement);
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
    function tick() {
        raf = requestAnimationFrame(tick);
        if (document.hidden) return;
        const dt = Math.min(0.05, clock.getDelta());
        const t = clock.getElapsedTime();
        gardenTime += dt; // accumulates only while visible — sleep/meow timers pause in background
        updateSquishies(dt, t);

        // Plants — voxel groups sway/tilt; the floating 💧 (sprite) bobs.
        for (const p of plantSprites) {
            if (p.drop) {
                p.sprite.position.y = p.baseY + Math.sin(t * 3 + p.phase) * 0.05;
                p.sprite.material.rotation = Math.sin(t * 1.1 + p.phase) * 0.04;
                continue;
            }
            const g = p.group;
            g.position.y = p.baseY + Math.sin(t * 1.4 + p.phase) * 0.04;
            g.rotation.z = (p.due ? 0.28 : 0) + Math.sin(t * 1.1 + p.phase) * 0.03;
            if (p.pop > 0) {
                p.pop = Math.max(0, p.pop - 0.04);
                const k = 1 + p.pop * 0.4;
                g.scale.set(k, k, k);
            } else if (g.scale.x !== 1) g.scale.set(1, 1, 1);
        }

        for (const ride of attractionModels) {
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
            } else if (code === "rollercoaster") {
                const car = group.children.find((o) => o.material === PAL.playRed || o.material === PAL.playYellow);
                if (car) car.position.x = -0.18 + ((t * 0.12 + phase) % 0.54);
            }
        }

        // Sky critters — fly, face travel, flap wings (userData.wing meshes).
        for (const c of creatures) {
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
        for (const w of walkers) {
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
            w.pos.y = TOP;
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
        if (sigKey !== lastSig) {
            lastSig = sigKey;
            for (const lt of trafficLights) setTrafficLight(lt, sig);
        }
        // Snapshot the cell each vehicle holds + direction (queueing), and which
        // crossings have a train on/entering them (cars hold for the train).
        const occ = new Map();
        const trainAtCrossing = new Set();
        for (const v of vehicleSprites) {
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
        for (const cs of crossingSignals) {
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
        for (const l of runwayLights) {
            l.lamp.material = isNight && Math.sin(t * 5 + l.phase) > 0 ? PAL.runwayLight : PAL.lampOff;
        }

        // Vehicles drive the connected network: turn to face travel, arc through
        // corners, slow for curves, keep right (cars), stop at red lights and queue
        // behind a same-direction vehicle. Vehicles freeze while arranging. Each cell is
        // traversed edge→edge (straight=line, corner=arc, dead end=in-and-out); at a
        // junction the exit is random, never an immediate reverse unless it's a dead end.
        const trainCarAssignments = assignTrainCars();
        for (const v of vehicleSprites) {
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
                    v.group.position.set(pose.x, vehicleRideY(v.code), pose.z);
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
                    bank = 0;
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
                    bank = Math.max(-0.32, Math.min(0.32, cross * 0.08));
                } else {
                    const flareEnd = 0.42;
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
                v.group.rotation.set(0, Math.atan2(-hz, hx), bank);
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
                    if ((v.code === "bus" || v.code === "doubledeckerbus") && stationRoadCells.has(nk)) st.dwell = 2.0; // pull into the station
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
            v.group.position.set(px, vehicleRideY(v.code), pz);
            v.group.rotation.y = Math.atan2(-hz, hx);
            if (v.code === "train") recordTrainTrail(st, { x: px, z: pz, c: st.c, r: st.r, hx, hz });

            st.sound -= dt;
            if (st.sound <= 0) {
                st.sound = 5 + Math.random() * 6;
                if (!stopped && Math.random() < 0.5)
                    vehicleSound(v.code === "train" || v.code === "monorailtrain" ? "train" : "car");
            }
        }

        projectBubbles(t);

        idle += dt;
        if (idle > 5 && pointers.size === 0 && !drag) {
            azim += 0.0012;
            applyCamera();
        }

        renderer.render(scene, camera);
    }
    tick();

    // Free only per-instance resources on rebuild: the unique marking/rail box
    // geometries and the per-sprite SpriteMaterials. Shared mesh materials
    // (roadMat, grassMat, …), blockGeo/slabGeo, and cached emoji textures are
    // reused across rebuilds and must NOT be disposed here.
    function disposeGroup(group) {
        group.traverse((o) => {
            if (o.geometry && o.geometry !== blockGeo && o.geometry !== slabGeo && !o.userData?.sharedGeometry)
                o.geometry.dispose();
            if (o.material?.isSpriteMaterial) o.material.dispose(); // leave .map (texCache)
            if (o.userData?.labelMaterial) o.material.dispose();
        });
        group.removeFromParent?.();
        group.clear?.();
    }

    function dispose() {
        cancelSquishPress(false);
        cancelAnimationFrame(raf);
        ro.disconnect();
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
        setArrangeMode,
        beginPlaceFromTray,
        removeSelected,
        rotateItem,
        setItemRotation,
        addStructure,
        addAnimal,
        setCarColor,
        setPlaneStyle,
        setStreetLabel,
        zoomView,
        panView,
        recenterView,
        fitGardenView,
        beginSetCenterMode,
        cancelSetCenterMode,
    };
}
