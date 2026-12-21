// ============================================================================
// squishies.js — Squishy series models + grass-tile upgrade (bun1: glitter bun variants)
// ============================================================================
// Code-built Three.js models matching the approved concept image: soft rounded
// shapes, pastel matte colours, cute faces as small geometry. No external
// assets. THREE is passed in by the caller (garden3d.js / preview page) so
// this module never loads a second Three.js copy.
//
// Model convention (same as garden3d builders): base sits on y = 0, footprint
// centred on (0, 0), face/front toward +z. One garden tile = 1 world unit.
// Wired into the Garden Shop (cat "squishies" in coins.js), tray placement
// with footprint reservation/rotation, breathing + tap-to-squish animation
// and giant-cat behaviour in garden3d.js. The cat's tail/ears/eyes/mouth and
// the panda's bamboo are named sub-groups for that animation.

export const SQUISHIES = {
    squish_strawberry: { name: "Strawberry", icon: "🍓", footprint: [1, 1], cost: 15 },
    squish_peach: { name: "Peach", icon: "🍑", footprint: [1, 1], cost: 15 },
    squish_frog: { name: "Frog", icon: "🐸", footprint: [1, 1], cost: 20 },
    squish_bunny: { name: "Bunny", icon: "🐰", footprint: [1, 1], cost: 20 },
    squish_catpaw: { name: "Cat Paw", icon: "🐾", footprint: [1, 1], cost: 25 },
    squish_donut: { name: "Donut", icon: "🍩", footprint: [1, 1], cost: 20 },
    squish_boba: { name: "Boba Tea", icon: "🧋", footprint: [2, 2], cost: 60 },
    squish_cake: { name: "Cake Slice", icon: "🍰", footprint: [2, 2], cost: 70 },
    squish_toast: { name: "Toast Loaf", icon: "🍞", footprint: [4, 2], cost: 120 },
    squish_butter: { name: "Butter Bar", icon: "🧈", footprint: [5, 1], cost: 150 },
    squish_panda: { name: "Giant Panda", icon: "🐼", footprint: [3, 3], cost: 200 },
    squish_cat: { name: "Giant Cat", icon: "🐱", footprint: [3, 3], cost: 200 },
    squish_bun: { name: "Glitter Bun", icon: "🥟", footprint: [1, 1], cost: 35 },
};

// ── Glitter bun variants ─────────────────────────────────────────────────────
// One shop item; each owned bun carries its own colour + style in the
// existing garden_items.paint text column (no schema change), encoded as
// "bun:<color>:<lid>:<face>", e.g. "bun:pink:ajar:wink". Colours mirror the
// reference photo: gold, clear glitter, iridescent, red, blue, purple, pink,
// dark blue. Lid styles: ajar (leaning open), side (resting beside the
// basket), closed (tilted on top, face still peeking out).
export const BUN_COLORS = [
    { id: "iridescent", label: "Iridescent", css: "linear-gradient(135deg,#fdf6ff,#c9f2ff 35%,#ffd9ec 65%,#fff3c4)", body: 0xf3ecff, deep: 0xcdbcf2, sparkle: [0xffc2e0, 0xa8e6ff, 0xfff0a8, 0xc8ffd8], opacity: 0.88 },
    { id: "gold", label: "Gold", css: "#f2c94c", body: 0xf6cf5e, deep: 0xd9a52e, sparkle: [0xfff3b0, 0xffdf6b, 0xffffff], opacity: 1 },
    { id: "clear", label: "Clear Glitter", css: "#f4ead8", body: 0xf7efdd, deep: 0xdcc9a8, sparkle: [0xffffff, 0xffe9b8, 0xffd1e8], opacity: 0.9 },
    { id: "pink", label: "Pink", css: "#f78fb8", body: 0xf9a8c6, deep: 0xef7fa8, sparkle: [0xffffff, 0xffd9ec, 0xfff0a8], opacity: 1 },
    { id: "red", label: "Red", css: "#e84a4a", body: 0xef5a52, deep: 0xc93a36, sparkle: [0xffd1a8, 0xffffff, 0xffb3b3], opacity: 1 },
    { id: "blue", label: "Blue", css: "#4db8e8", body: 0x63c3ec, deep: 0x3598c9, sparkle: [0xffffff, 0xc9f2ff, 0xfff0a8], opacity: 1 },
    { id: "purple", label: "Purple", css: "#9b5de5", body: 0xa86fe0, deep: 0x7f45c4, sparkle: [0xffd1f2, 0xffffff, 0xc9b8ff], opacity: 1 },
    { id: "darkblue", label: "Dark Blue", css: "#2b50c8", body: 0x3a63d8, deep: 0x27439c, sparkle: [0xa8e6ff, 0xffffff, 0xffd1f2], opacity: 1 },
];
export const BUN_LIDS = [
    { id: "ajar", label: "Lid Ajar" },
    { id: "side", label: "Lid Beside" },
    { id: "closed", label: "Lid On Top" },
];
export const BUN_FACES = [
    { id: "happy", label: "Happy" },
    { id: "wink", label: "Wink" },
    { id: "sleepy", label: "Sleepy" },
];
export const BUN_DEFAULT = { color: "iridescent", lid: "ajar", face: "happy" };
export function parseBunVariant(paint) {
    const parts = String(paint || "").split(":");
    const v = { ...BUN_DEFAULT };
    if (parts[0] === "bun") {
        if (BUN_COLORS.some((c) => c.id === parts[1])) v.color = parts[1];
        if (BUN_LIDS.some((l) => l.id === parts[2])) v.lid = parts[2];
        if (BUN_FACES.some((f) => f.id === parts[3])) v.face = parts[3];
    }
    return v;
}
export function formatBunVariant(v) {
    const p = parseBunVariant(`bun:${v?.color}:${v?.lid}:${v?.face}`);
    return `bun:${p.color}:${p.lid}:${p.face}`;
}
export function bunVariantLabel(paint) {
    const v = parseBunVariant(paint);
    return `${BUN_COLORS.find((c) => c.id === v.color).label} · ${BUN_LIDS.find((l) => l.id === v.lid).label} · ${BUN_FACES.find((f) => f.id === v.face).label}`;
}

// ── Shared materials (matte pastel, flat colours like the rest of the garden) ─
const matCache = new Map();
function mat(THREE, color, extra = {}) {
    const key = color + JSON.stringify(extra);
    if (!matCache.has(key)) {
        matCache.set(
            key,
            new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...extra }),
        );
    }
    return matCache.get(key);
}

const C = {
    dark: 0x33302e,
    white: 0xfffaf2,
    cream: 0xfff3df,
    blush: 0xffa8b8,
    pink: 0xf7a8c4,
    pinkDeep: 0xef7fa8,
    pinkSoft: 0xfbd3e0,
    red: 0xef4b4b,
    peach: 0xffb59a,
    peachDeep: 0xff9d7e,
    green: 0x58c96b,
    greenDeep: 0x3da653,
    leaf: 0x4caf50,
    yellow: 0xffd94d,
    butter: 0xffe89a,
    butterCut: 0xfff3c4,
    crust: 0xe79a4e,
    crumb: 0xfff0d6,
    tea: 0xf3d9b8,
    pearl: 0x5a3a2e,
    bamboo: 0x58b368,
    bambooDark: 0x3f9950,
    catOrange: 0xf6b26b,
    catStripe: 0xee9a44,
    dish: 0xf4f8fb,
    dishRim: 0xa8cdea,
};

// ── Small geometry helpers ───────────────────────────────────────────────────
// Shared unit geometries: every ellipsoid previously allocated its own
// SphereGeometry (hundreds of GPU buffers with grass decor + squishies,
// enough to lose the WebGL context on iPad Safari). Scale via mesh.scale.
const geoCache = new Map();
function sharedGeo(key, make) {
    if (!geoCache.has(key)) geoCache.set(key, make());
    return geoCache.get(key);
}
function ell(THREE, g, rx, ry, rz, x, y, z, color, extra) {
    const geo = sharedGeo("sphere", () => new THREE.SphereGeometry(1, 14, 10));
    const m = new THREE.Mesh(geo, mat(THREE, color, extra));
    m.userData.sharedGeometry = true;
    m.scale.set(rx, ry, rz);
    m.position.set(x, y, z);
    g.add(m);
    return m;
}
function box(THREE, g, w, h, d, x, y, z, color, extra) {
    const geo = sharedGeo("unitBox", () => new THREE.BoxGeometry(1, 1, 1));
    const m = new THREE.Mesh(geo, mat(THREE, color, extra));
    m.userData.sharedGeometry = true;
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    g.add(m);
    return m;
}
function cyl(THREE, g, rTop, rBot, h, x, y, z, color, seg = 24, extra) {
    const geo = sharedGeo(`cyl:${rTop}:${rBot}:${h}:${seg}`, () => new THREE.CylinderGeometry(rTop, rBot, h, seg));
    const m = new THREE.Mesh(geo, mat(THREE, color, extra));
    m.userData.sharedGeometry = true;
    m.position.set(x, y, z);
    g.add(m);
    return m;
}
// Rounded box via extruded rounded-rect shape with bevel — the squishy staple.
function roundedBox(THREE, g, w, h, d, r, x, y, z, color, extra) {
    r = Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001);
    const s = new THREE.Shape();
    const hw = w / 2 - r,
        hh = h / 2 - r;
    s.moveTo(-hw, -h / 2);
    s.lineTo(hw, -h / 2);
    s.quadraticCurveTo(w / 2, -h / 2, w / 2, -hh);
    s.lineTo(w / 2, hh);
    s.quadraticCurveTo(w / 2, h / 2, hw, h / 2);
    s.lineTo(-hw, h / 2);
    s.quadraticCurveTo(-w / 2, h / 2, -w / 2, hh);
    s.lineTo(-w / 2, -hh);
    s.quadraticCurveTo(-w / 2, -h / 2, -hw, -h / 2);
    const geo = sharedGeo(`rbox:${w}:${h}:${d}:${r}`, () => {
        const e = new THREE.ExtrudeGeometry(s, {
            depth: Math.max(0.01, d - r * 2),
            bevelEnabled: true,
            bevelThickness: r,
            bevelSize: r * 0.9,
            bevelSegments: 2,
            curveSegments: 6,
        });
        e.translate(0, 0, -(d - r * 2) / 2);
        return e;
    });
    const m = new THREE.Mesh(geo, mat(THREE, color, extra));
    m.userData.sharedGeometry = true;
    m.position.set(x, y, z);
    g.add(m);
    return m;
}
function cone(THREE, g, r, h, x, y, z, color, seg = 20) {
    const geo = sharedGeo(`cone:${r}:${h}:${seg}`, () => new THREE.ConeGeometry(r, h, seg));
    const m = new THREE.Mesh(geo, mat(THREE, color));
    m.userData.sharedGeometry = true;
    m.position.set(x, y, z);
    g.add(m);
    return m;
}
function torus(THREE, g, radius, tube, arc, x, y, z, color, extra) {
    const geo = sharedGeo(`torus:${radius}:${tube}:${arc}`, () => new THREE.TorusGeometry(radius, tube, 10, 24, arc));
    const m = new THREE.Mesh(geo, mat(THREE, color, extra));
    m.userData.sharedGeometry = true;
    m.position.set(x, y, z);
    g.add(m);
    return m;
}

// Cute face on the +z front: closed happy eyes (arcs), tiny mouth, blush.
// opts: eyeGap, y, z (front surface), s (overall scale), open (round eyes),
//       mouth: 'smile' | 'open' | 'cat' | 'none'
function face(THREE, g, { x = 0, y = 0.4, z = 0.3, gap = 0.13, s = 1, open = false, mouth = "smile", blush = true } = {}) {
    const f = new THREE.Group();
    f.name = "face";
    for (const side of [-1, 1]) {
        if (open) {
            ell(THREE, f, 0.035 * s, 0.045 * s, 0.02 * s, x + side * gap, y, z, C.dark);
            ell(THREE, f, 0.012 * s, 0.014 * s, 0.008 * s, x + side * gap + 0.012 * s, y + 0.016 * s, z + 0.016 * s, 0xffffff);
        } else {
            const eye = torus(THREE, f, 0.045 * s, 0.011 * s, Math.PI, x + side * gap, y, z, C.dark);
            eye.rotation.z = 0; // arc opens downward = ∩ happy closed eye
        }
        if (blush) ell(THREE, f, 0.045 * s, 0.026 * s, 0.012 * s, x + side * (gap + 0.11 * s), y - 0.07 * s, z - 0.01 * s, C.blush);
    }
    if (mouth === "smile") {
        const m = torus(THREE, f, 0.035 * s, 0.01 * s, Math.PI, x, y - 0.055 * s, z + 0.005 * s, C.dark);
        m.rotation.z = Math.PI; // ∪
    } else if (mouth === "open") {
        ell(THREE, f, 0.045 * s, 0.055 * s, 0.02 * s, x, y - 0.09 * s, z, 0x8a3b46);
        ell(THREE, f, 0.032 * s, 0.028 * s, 0.012 * s, x, y - 0.115 * s, z + 0.014 * s, 0xff8fa3);
    } else if (mouth === "cat") {
        for (const side of [-1, 1]) {
            const m = torus(THREE, f, 0.028 * s, 0.009 * s, Math.PI, x + side * 0.028 * s, y - 0.05 * s, z + 0.005 * s, C.dark);
            m.rotation.z = Math.PI;
        }
    }
    g.add(f);
    return f;
}
function leaf(THREE, g, x, y, z, s = 1, rotZ = 0.5, rotY = 0) {
    const m = ell(THREE, g, 0.11 * s, 0.035 * s, 0.055 * s, x, y, z, C.leaf);
    m.rotation.set(0, rotY, rotZ);
    return m;
}
function bow(THREE, g, x, y, z, s = 1, color = C.pinkDeep) {
    const b = new THREE.Group();
    b.name = "bow";
    b.position.set(x, y, z);
    for (const side of [-1, 1]) {
        const loop = ell(THREE, b, 0.11 * s, 0.07 * s, 0.045 * s, side * 0.1 * s, 0.02 * s, 0, color);
        loop.rotation.z = side * 0.45;
        const tail = box(THREE, b, 0.07 * s, 0.13 * s, 0.03 * s, side * 0.07 * s, -0.1 * s, -0.01 * s, color);
        tail.rotation.z = side * 0.35;
    }
    ell(THREE, b, 0.05 * s, 0.05 * s, 0.05 * s, 0, 0, 0.02 * s, color);
    g.add(b);
    return b;
}

// ── The 12 squishies ─────────────────────────────────────────────────────────
function buildStrawberry(THREE) {
    const g = new THREE.Group();
    const body = ell(THREE, g, 0.4, 0.38, 0.36, 0, 0.36, 0, C.red);
    body.scale.y = 0.42;
    cone(THREE, g, 0.3, 0.35, 0, 0.18, 0, C.red).rotation.x = Math.PI; // tapered bottom
    // seeds
    const seedSpots = [
        [-0.22, 0.52], [0.22, 0.52], [-0.3, 0.36], [0.3, 0.36], [-0.18, 0.2], [0.18, 0.2], [0, 0.58], [-0.1, 0.42], [0.12, 0.3],
    ];
    for (const [sx, sy] of seedSpots) {
        const zz = 0.36 * Math.sqrt(Math.max(0.05, 1 - (sx / 0.4) ** 2 - ((sy - 0.36) / 0.42) ** 2));
        ell(THREE, g, 0.018, 0.028, 0.01, sx, sy, zz, 0xffe9c9);
    }
    for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        leaf(THREE, g, Math.cos(a) * 0.16, 0.74, Math.sin(a) * 0.14, 0.9, Math.cos(a) * 0.7, -a);
    }
    cyl(THREE, g, 0.025, 0.035, 0.14, 0, 0.82, 0, C.greenDeep, 10);
    face(THREE, g, { y: 0.42, z: 0.35, gap: 0.14, mouth: "open" });
    return g;
}
function buildPeach(THREE) {
    const g = new THREE.Group();
    ell(THREE, g, 0.38, 0.36, 0.34, 0, 0.36, 0, C.peach);
    ell(THREE, g, 0.3, 0.3, 0.3, 0.1, 0.34, 0.08, C.peachDeep); // blush cheek volume
    const crease = torus(THREE, g, 0.3, 0.012, Math.PI * 0.9, 0, 0.42, 0.3, C.peachDeep);
    crease.rotation.z = Math.PI * 1.05;
    cyl(THREE, g, 0.02, 0.03, 0.12, 0, 0.76, 0, 0x8a5a2b, 10);
    leaf(THREE, g, -0.14, 0.74, 0, 1, 0.4);
    leaf(THREE, g, 0.14, 0.74, 0, 1, -0.4);
    face(THREE, g, { y: 0.4, z: 0.34, gap: 0.13, mouth: "cat" });
    return g;
}
function buildFrog(THREE) {
    const g = new THREE.Group();
    ell(THREE, g, 0.4, 0.34, 0.34, 0, 0.32, 0, C.green);
    ell(THREE, g, 0.24, 0.22, 0.1, 0, 0.24, 0.26, 0xf3f7d9); // belly
    for (const side of [-1, 1]) {
        ell(THREE, g, 0.11, 0.11, 0.1, side * 0.19, 0.62, 0.08, C.green); // eye bumps
        ell(THREE, g, 0.062, 0.062, 0.04, side * 0.19, 0.64, 0.16, 0xffffff);
        ell(THREE, g, 0.04, 0.04, 0.025, side * 0.19, 0.64, 0.19, C.dark);
        ell(THREE, g, 0.014, 0.014, 0.01, side * 0.19 + 0.015, 0.66, 0.21, 0xffffff);
        ell(THREE, g, 0.13, 0.07, 0.16, side * 0.34, 0.08, 0.08, C.greenDeep); // feet
        ell(THREE, g, 0.045, 0.026, 0.012, side * 0.27, 0.38, 0.3, C.blush);
    }
    const m = torus(THREE, g, 0.07, 0.011, Math.PI, 0, 0.46, 0.33, C.dark);
    m.rotation.z = Math.PI;
    return g;
}
function buildBunny(THREE) {
    const g = new THREE.Group();
    ell(THREE, g, 0.34, 0.36, 0.3, 0, 0.34, 0, C.white);
    for (const side of [-1, 1]) {
        const ear = ell(THREE, g, 0.09, 0.24, 0.05, side * 0.14, 0.82, 0, C.white);
        ear.rotation.z = side * -0.12;
        const inner = ell(THREE, g, 0.045, 0.16, 0.02, side * 0.14, 0.82, 0.04, C.pinkSoft);
        inner.rotation.z = side * -0.12;
        ell(THREE, g, 0.09, 0.13, 0.07, side * 0.3, 0.26, 0.14, C.white); // arms
        ell(THREE, g, 0.11, 0.06, 0.14, side * 0.18, 0.05, 0.2, C.white); // feet
        ell(THREE, g, 0.04, 0.02, 0.012, side * 0.18, 0.06, 0.33, C.pink);
    }
    face(THREE, g, { y: 0.44, z: 0.29, gap: 0.12, mouth: "cat" });
    ell(THREE, g, 0.028, 0.02, 0.015, 0, 0.42, 0.31, C.pinkDeep); // nose
    return g;
}
function buildCatPaw(THREE) {
    const g = new THREE.Group();
    // Paw silhouette: one big main-pad lobe at the bottom and four distinct
    // toe lobes arcing across the top, joined by a palm lobe behind them so
    // the notches between toes stay visible from the front.
    ell(THREE, g, 0.39, 0.31, 0.21, 0, 0.31, 0, C.pink); // main pad lobe
    ell(THREE, g, 0.34, 0.3, 0.2, 0, 0.44, -0.02, C.pink); // palm webbing
    const toes = [
        // x, y, rx, ry, tilt — outer toes lower and leaning outward
        [-0.36, 0.66, 0.11, 0.135, 0.28],
        [-0.125, 0.77, 0.12, 0.145, 0.08],
        [0.125, 0.77, 0.12, 0.145, -0.08],
        [0.36, 0.66, 0.11, 0.135, -0.28],
    ];
    for (const [tx, ty, trx, try_, tilt] of toes) {
        const toe = ell(THREE, g, trx, try_, 0.19, tx, ty, 0, C.pink);
        toe.rotation.z = tilt;
        // darker bean on the front of each toe lobe
        const bean = ell(THREE, g, trx * 0.52, try_ * 0.55, 0.035, tx, ty - 0.01, 0.175, C.pinkDeep);
        bean.rotation.z = tilt;
    }
    ell(THREE, g, 0.2, 0.155, 0.055, 0, 0.3, 0.185, C.pinkDeep); // main pad bean
    face(THREE, g, { y: 0.345, z: 0.245, gap: 0.09, s: 0.8, mouth: "cat", blush: false });
    // mandatory bow, tucked into the top-left notch so no toe is covered
    const b = bow(THREE, g, -0.31, 0.9, 0.24, 0.72, 0xe75480);
    b.rotation.z = 0.25;
    return g;
}
function buildDonut(THREE) {
    const g = new THREE.Group();
    const dough = torus(THREE, g, 0.27, 0.16, Math.PI * 2, 0, 0.17, 0, 0xf2c078);
    dough.rotation.x = Math.PI / 2;
    dough.scale.set(1, 1, 0.75);
    const icing = torus(THREE, g, 0.27, 0.165, Math.PI * 2, 0, 0.21, 0, C.pink);
    icing.rotation.x = Math.PI / 2;
    icing.scale.set(1, 1, 0.55);
    // icing drips
    for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + 0.3;
        ell(THREE, g, 0.05, 0.07 + (i % 3) * 0.025, 0.05, Math.cos(a) * 0.4, 0.2, Math.sin(a) * 0.4, C.pink);
    }
    const sprinkleCols = [0xffffff, 0xffd94d, 0x7fd4ff, 0x9be15d, 0xff8fa3];
    for (let i = 0; i < 22; i++) {
        const a = i * 2.39996; // golden angle spread
        const rr = 0.27 + ((i * 37) % 10 - 5) * 0.016;
        const sp = box(THREE, g, 0.055, 0.016, 0.02, Math.cos(a) * rr, 0.33, Math.sin(a) * rr, sprinkleCols[i % 5]);
        sp.rotation.y = a * 3;
    }
    face(THREE, g, { y: 0.2, z: 0.42, gap: 0.13, s: 0.9, mouth: "cat" });
    return g;
}
function buildBoba(THREE) {
    const g = new THREE.Group();
    cyl(THREE, g, 0.62, 0.5, 1.25, 0, 0.63, 0, C.tea, 28);
    cyl(THREE, g, 0.66, 0.66, 0.14, 0, 1.32, 0, C.pink, 28); // lid
    ell(THREE, g, 0.6, 0.08, 0.6, 0, 1.4, 0, C.pink);
    const straw = cyl(THREE, g, 0.09, 0.09, 0.62, 0.22, 1.62, 0, C.pinkSoft, 16);
    straw.rotation.z = -0.22;
    for (let i = 0; i < 3; i++) {
        const band = cyl(THREE, g, 0.095, 0.095, 0.09, 0.22 - (i - 1) * 0.045, 1.62 + (i - 1) * 0.2, 0, C.pinkDeep, 16);
        band.rotation.z = -0.22;
    }
    // pearls around the lower front/sides
    for (let i = 0; i < 14; i++) {
        const a = -1.25 + (i % 7) * 0.42;
        const py = i < 7 ? 0.2 : 0.42;
        const pr = 0.52 + (py - 0.2) * 0.18;
        ell(THREE, g, 0.085, 0.085, 0.05, Math.sin(a) * pr, py, Math.cos(a) * pr, C.pearl);
    }
    ell(THREE, g, 0.09, 0.09, 0.03, 0.34, 0.92, 0.52, C.pinkDeep); // heart-ish badge
    face(THREE, g, { y: 0.88, z: 0.58, gap: 0.2, s: 1.5, mouth: "cat" });
    return g;
}
function buildCake(THREE) {
    const g = new THREE.Group();
    // triangular slice: extruded wedge, point toward +z front-left like reference
    const shape = new THREE.Shape();
    shape.moveTo(-0.75, -0.62);
    shape.lineTo(0.75, -0.62);
    shape.lineTo(0, 0.78);
    shape.closePath();
    // Layers are inset/outset alternately (sponge tucked in, cream and
    // frosting proud) and each extrusion's depth accounts for its bevel,
    // so no two side walls are coplanar and bevels don't interpenetrate —
    // identical stacked outlines z-fought into horizontal banding stripes.
    const layers = [
        // [height, colour, footprint scale]
        [0.3, 0xf7d774, 0.965], [0.14, 0xfff6ea, 1.0], [0.12, 0xf28ba8, 1.015],
        [0.3, 0xf7d774, 0.965], [0.16, 0xffffff, 1.03],
    ];
    let y = 0;
    for (const [h, col, inset] of layers) {
        const bevel = 0.008;
        const geo = sharedGeo(`cake:${h}`, () =>
            new THREE.ExtrudeGeometry(shape, {
                depth: h - bevel * 2, bevelEnabled: true,
                bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1,
            }));
        const m = new THREE.Mesh(geo, mat(THREE, col));
        m.userData.sharedGeometry = true;
        m.rotation.x = -Math.PI / 2;
        // Local x/y are the footprint axes (local z becomes world height):
        // scale only the footprint so layer heights stay exact.
        m.scale.set(inset, inset, 1);
        m.position.y = y + bevel; // extrusion z=-bevel..h-bevel maps to world y..y+h
        g.add(m);
        y += h;
    }
    // cream dollop + strawberry on top
    for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        ell(THREE, g, 0.16, 0.11, 0.16, Math.cos(a) * 0.24, y + 0.06, -0.08 + Math.sin(a) * 0.24, 0xffffff);
    }
    ell(THREE, g, 0.26, 0.14, 0.26, 0, y + 0.12, -0.08, 0xffffff);
    const berry = ell(THREE, g, 0.24, 0.3, 0.24, 0, y + 0.38, -0.08, C.red);
    cone(THREE, g, 0.18, 0.24, 0, y + 0.2, -0.08, C.red).rotation.x = Math.PI;
    for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        leaf(THREE, g, Math.cos(a) * 0.11, y + 0.66, -0.08 + Math.sin(a) * 0.1, 0.7, Math.cos(a) * 0.7, -a);
    }
    face(THREE, g, { y: 0.52, z: 0.66, gap: 0.2, s: 1.4, mouth: "cat" });
    g.rotation.y = 0.35;
    return g;
}
function buildToast(THREE) {
    const g = new THREE.Group();
    roundedBox(THREE, g, 3.6, 1.35, 1.55, 0.34, 0, 0.68, 0, C.crust);
    // domed top ridges
    for (const dx of [-1.15, 0, 1.15]) {
        const ridge = cyl(THREE, g, 0.42, 0.42, 1.5, dx, 1.28, 0, C.crust, 20);
        ridge.rotation.x = Math.PI / 2;
        ridge.scale.set(1, 1, 0.55);
    }
    // pale crumb face on the front end (-x end, like the reference)
    roundedBox(THREE, g, 0.14, 1.16, 1.36, 0.3, -1.78, 0.64, 0, C.crumb);
    const f = new THREE.Group();
    f.position.set(-1.87, 0.66, 0);
    f.rotation.y = -Math.PI / 2;
    face(THREE, f, { y: 0.05, z: 0, gap: 0.26, s: 1.9, mouth: "open" });
    g.add(f);
    g.rotation.y = -0.5;
    return g;
}
function buildButter(THREE) {
    const g = new THREE.Group();
    // oval dish
    const dish = cyl(THREE, g, 1, 0.82, 0.14, 0, 0.07, 0, C.dish, 36);
    dish.scale.set(2.55, 1, 0.62);
    const rim = torus(THREE, g, 1, 0.045, Math.PI * 2, 0, 0.15, 0, C.dishRim);
    rim.rotation.x = Math.PI / 2;
    rim.scale.set(2.55, 0.62, 1);
    // butter block, bite taken out of the +x end (notched corner + crumbs)
    roundedBox(THREE, g, 4.15, 1.12, 0.82, 0.14, -0.18, 0.72, 0, C.butter);
    roundedBox(THREE, g, 0.5, 1.0, 0.78, 0.12, 2.02, 0.66, 0, C.butterCut); // cut face
    for (const [bx, by, bz, br] of [[2.24, 1.08, 0.18, 0.17], [2.28, 0.82, -0.14, 0.15], [2.2, 0.55, 0.22, 0.13]]) {
        ell(THREE, g, br, br, br, bx, by, bz, C.dish); // bite scoops (dish-coloured)
    }
    ell(THREE, g, 0.17, 0.11, 0.15, 2.32, 0.2, 0.28, C.butter); // fallen crumb
    ell(THREE, g, 0.11, 0.08, 0.1, 2.5, 0.17, -0.05, C.butterCut);
    face(THREE, g, { x: -0.85, y: 0.78, z: 0.43, gap: 0.3, s: 2.1, mouth: "cat" });
    return g;
}
function buildPanda(THREE) {
    const g = new THREE.Group();
    ell(THREE, g, 1.18, 1.05, 0.95, 0, 1.0, 0, C.white); // body
    ell(THREE, g, 1.02, 0.92, 0.88, 0, 2.05, 0.08, C.white); // head
    for (const side of [-1, 1]) {
        ell(THREE, g, 0.3, 0.3, 0.2, side * 0.78, 2.82, 0, C.dark); // ears
        const patch = ell(THREE, g, 0.24, 0.32, 0.1, side * 0.38, 2.18, 0.82, C.dark); // eye patches
        patch.rotation.z = side * -0.35;
        ell(THREE, g, 0.085, 0.095, 0.05, side * 0.38, 2.2, 0.92, 0x17130f);
        ell(THREE, g, 0.028, 0.028, 0.02, side * 0.38 + 0.03, 2.24, 0.96, 0xffffff);
        ell(THREE, g, 0.11, 0.07, 0.03, side * 0.72, 1.92, 0.78, C.blush);
        ell(THREE, g, 0.42, 0.34, 0.55, side * 0.82, 0.34, 0.42, C.dark); // feet
        const arm = ell(THREE, g, 0.34, 0.62, 0.34, side * 0.78, 1.28, 0.55, C.dark); // arms to bamboo
        arm.rotation.z = side * 0.55;
        arm.rotation.x = -0.35;
    }
    ell(THREE, g, 0.11, 0.075, 0.06, 0, 2.02, 0.94, C.dark); // nose
    const m = torus(THREE, g, 0.11, 0.022, Math.PI, 0, 1.92, 0.93, C.dark);
    m.rotation.z = Math.PI;
    ell(THREE, g, 0.07, 0.05, 0.03, 0, 1.84, 0.92, 0xff8fa3); // tongue
    // bamboo stalk held diagonally
    const bamboo = new THREE.Group();
    bamboo.name = "bamboo";
    bamboo.position.set(0.05, 1.35, 0.98);
    bamboo.rotation.z = 0.62;
    cyl(THREE, bamboo, 0.09, 0.09, 1.9, 0, 0, 0, C.bamboo, 14);
    for (const dy of [-0.6, 0, 0.6]) cyl(THREE, bamboo, 0.105, 0.105, 0.09, 0, dy, 0, C.bambooDark, 14);
    leaf(THREE, bamboo, -0.22, 0.72, 0, 1.6, 0.9);
    leaf(THREE, bamboo, 0.2, 0.45, 0, 1.4, -0.9);
    leaf(THREE, bamboo, -0.18, -0.55, 0, 1.3, 2.4);
    g.add(bamboo);
    return g;
}
function buildCat(THREE) {
    const g = new THREE.Group();
    // loaf body: cream base, orange top blanket with stripes
    ell(THREE, g, 1.42, 0.88, 1.08, 0.12, 0.82, 0, C.cream);
    ell(THREE, g, 1.34, 0.78, 1.0, 0.22, 1.02, -0.06, C.catOrange);
    ell(THREE, g, 1.05, 0.72, 0.92, -0.55, 1.02, 0.22, C.cream); // face/front
    ell(THREE, g, 0.78, 0.55, 0.72, -0.72, 1.28, 0.3, C.catOrange); // orange cap
    for (let i = 0; i < 5; i++) {
        const stripe = ell(THREE, g, 0.13, 0.05, 0.62 - i * 0.05, 0.15 + i * 0.34, 1.72 - i * 0.1, -0.1, C.catStripe);
        stripe.rotation.z = -0.25;
    }
    // ears (named groups for Stage 2 twitch animation)
    for (const side of [-1, 1]) {
        const ear = new THREE.Group();
        ear.name = side < 0 ? "earL" : "earR";
        ear.position.set(-0.78 + side * 0.52, 1.86, 0.28);
        const outer = cone(THREE, ear, 0.3, 0.55, 0, 0.2, 0, C.catOrange, 4);
        outer.rotation.y = Math.PI / 4;
        outer.scale.z = 0.55;
        const inner = cone(THREE, ear, 0.17, 0.36, 0, 0.16, 0.1, C.pink, 4);
        inner.rotation.y = Math.PI / 4;
        inner.scale.z = 0.4;
        ear.rotation.z = side * -0.18;
        g.add(ear);
    }
    // eyes (named, for blink), nose, open meow mouth (named)
    const eyes = new THREE.Group();
    eyes.name = "eyes";
    for (const side of [-1, 1]) {
        ell(THREE, eyes, 0.095, 0.11, 0.05, -0.62 + side * 0.36, 1.22, 1.02, C.dark);
        ell(THREE, eyes, 0.03, 0.03, 0.02, -0.62 + side * 0.36 + 0.03, 1.27, 1.06, 0xffffff);
        ell(THREE, eyes, 0.13, 0.08, 0.03, -0.62 + side * 0.62, 1.02, 0.92, C.blush);
        // whiskers
        for (let w = 0; w < 3; w++) {
            const whisker = cyl(THREE, eyes, 0.012, 0.012, 0.52, -0.62 + side * 0.72, 1.08 - w * 0.11, 0.95, 0xffffff, 6);
            whisker.rotation.z = Math.PI / 2 + side * (0.12 - w * 0.14);
            whisker.rotation.y = side * -0.35;
        }
    }
    g.add(eyes);
    ell(THREE, g, 0.2, 0.15, 0.12, -0.62, 1.04, 1.06, C.white); // muzzle
    ell(THREE, g, 0.065, 0.045, 0.04, -0.62, 1.12, 1.16, C.pinkDeep); // nose
    const mouth = new THREE.Group();
    mouth.name = "mouth";
    mouth.position.set(-0.62, 0.86, 1.08);
    ell(THREE, mouth, 0.14, 0.17, 0.06, 0, 0, 0, 0x8a3b46);
    ell(THREE, mouth, 0.1, 0.09, 0.04, 0, -0.07, 0.04, 0xff8fa3); // tongue
    g.add(mouth);
    // front paw stretched forward with toe beans
    const paw = ell(THREE, g, 0.52, 0.24, 0.3, -0.35, 0.24, 0.95, C.cream);
    paw.rotation.y = 0.25;
    ell(THREE, g, 0.3, 0.2, 0.28, 0.05, 0.3, 0.82, C.catOrange);
    for (const [tx, ty] of [[-0.72, 0.32], [-0.6, 0.4], [-0.48, 0.42], [-0.38, 0.38]]) {
        ell(THREE, g, 0.045, 0.045, 0.03, tx, ty, 1.18, C.pink);
    }
    ell(THREE, g, 0.09, 0.07, 0.03, -0.55, 0.22, 1.2, C.pink); // main pad
    // curled tail (named group, segmented so Stage 2 can flick the tip)
    const tail = new THREE.Group();
    tail.name = "tail";
    const tailPts = [
        [1.42, 0.42, 0.25], [1.62, 0.3, 0.62], [1.55, 0.26, 1.0], [1.28, 0.26, 1.28], [0.95, 0.28, 1.36],
    ];
    tailPts.forEach(([tx, ty, tz], i) => {
        ell(THREE, tail, 0.21, 0.19, 0.21, tx, ty, tz, i % 2 ? C.catStripe : C.catOrange);
    });
    g.add(tail);
    return g;
}

// Glitter bao bun in a bamboo steamer, after the reference photo: pleated
// glitter dome with a kawaii face, woven basket, woven lid ajar / beside /
// on top. Glitter specks sit on the dome surface in a named "glitter" group
// so garden3d can twinkle them; the lid is named "bunLid" for a gentle bob.
function buildGlitterBun(THREE, paint) {
    const v = parseBunVariant(paint);
    const col = BUN_COLORS.find((c) => c.id === v.color);
    const g = new THREE.Group();
    const bamboo = 0xd9b078, bambooDark = 0xbf9455, bambooLight = 0xe8c891;

    // ── Steamer basket: wall, woven verticals + rings, rim, dark interior ──
    cyl(THREE, g, 0.46, 0.42, 0.24, 0, 0.12, 0, bamboo, 28);
    for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const strip = box(THREE, g, 0.055, 0.2, 0.02, Math.cos(a) * 0.455, 0.12, Math.sin(a) * 0.455, i % 2 ? bambooLight : bambooDark);
        strip.rotation.y = -a + Math.PI / 2;
    }
    for (const [ry, rr] of [[0.05, 0.45], [0.19, 0.465]]) {
        const ring = torus(THREE, g, rr, 0.022, Math.PI * 2, 0, ry, 0, bambooDark);
        ring.rotation.x = Math.PI / 2;
    }
    const rim = torus(THREE, g, 0.46, 0.035, Math.PI * 2, 0, 0.25, 0, bambooLight);
    rim.rotation.x = Math.PI / 2;
    cyl(THREE, g, 0.43, 0.43, 0.03, 0, 0.235, 0, 0x8a6a3e, 28); // shadowed interior

    // ── Bun dome: glossy glitter body, pleats radiating to a top knot ──
    const bodyExtra = {
        roughness: 0.32, metalness: 0.12,
        emissive: col.deep, emissiveIntensity: 0.14,
        ...(col.opacity < 1 ? { transparent: true, opacity: col.opacity } : {}),
    };
    const dome = ell(THREE, g, 0.39, 0.31, 0.37, 0, 0.42, 0, col.body, bodyExtra);
    dome.name = "bunDome";
    // Pleat ridges: thin curved ribs from the knot down the dome.
    for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + 0.18;
        for (let s = 0; s < 3; s++) {
            const t = 0.25 + s * 0.3; // 0 at knot → 1 at rim
            const px = Math.cos(a) * 0.37 * t, pz = Math.sin(a) * 0.35 * t;
            const py = 0.42 + 0.31 * Math.sqrt(Math.max(0, 1 - t * t)) - 0.015;
            const rib = ell(THREE, g, 0.028, 0.02, 0.085, px, py, pz, col.deep, { roughness: 0.4, metalness: 0.1 });
            rib.rotation.y = -a + Math.PI / 2;
            rib.rotation.x = Math.sin(a) * t * 0.7;
            rib.rotation.z = -Math.cos(a) * t * 0.7;
        }
    }
    const knot = ell(THREE, g, 0.085, 0.065, 0.085, 0, 0.72, 0, col.body, bodyExtra);
    knot.rotation.y = 0.5;
    ell(THREE, g, 0.045, 0.04, 0.045, 0.02, 0.77, 0.01, col.deep, { roughness: 0.4 });

    // Glitter specks on the dome (deterministic golden-angle spread).
    const glitter = new THREE.Group();
    glitter.name = "glitter";
    for (let i = 0; i < 56; i++) {
        const a = i * 2.39996;
        const t = 0.15 + ((i * 37) % 80) / 100; // radial fraction
        const px = Math.cos(a) * 0.39 * t, pz = Math.sin(a) * 0.37 * t;
        const py = 0.42 + 0.31 * Math.sqrt(Math.max(0.02, 1 - t * t)) + 0.006;
        const s = 0.012 + ((i * 13) % 10) * 0.0016;
        ell(THREE, glitter, s, s * 0.55, s, px, py, pz, col.sparkle[i % col.sparkle.length],
            { roughness: 0.2, metalness: 0.35, emissive: col.sparkle[i % col.sparkle.length], emissiveIntensity: 0.55 });
    }
    g.add(glitter);

    // ── Face variants on the dome front ──
    const f = new THREE.Group();
    f.name = "face";
    const fy = 0.44, fz = 0.355;
    for (const side of [-1, 1]) {
        const winkEye = v.face === "wink" && side === 1;
        if (v.face === "sleepy" || winkEye) {
            const eye = torus(THREE, f, 0.042, 0.011, Math.PI, side * 0.13, fy, fz, C.dark);
            eye.rotation.z = Math.PI; // ∪ closed content eye
        } else {
            ell(THREE, f, 0.04, 0.052, 0.02, side * 0.13, fy, fz, C.dark);
            ell(THREE, f, 0.014, 0.016, 0.008, side * 0.13 + 0.014, fy + 0.018, fz + 0.016, 0xffffff);
            ell(THREE, f, 0.008, 0.008, 0.006, side * 0.13 - 0.012, fy - 0.02, fz + 0.016, 0xffffff);
        }
        // dotted blush like the photo
        for (let d = 0; d < 3; d++)
            ell(THREE, f, 0.011, 0.011, 0.008, side * (0.2 + d * 0.032), fy - 0.085, fz - 0.045 - d * 0.012, 0xef7fa8);
    }
    if (v.face === "sleepy") {
        ell(THREE, f, 0.028, 0.034, 0.016, 0, fy - 0.085, fz + 0.005, 0x8a3b46); // tiny yawn
    } else {
        const m = torus(THREE, f, 0.038, 0.011, Math.PI, 0, fy - 0.06, fz + 0.005, C.dark);
        m.rotation.z = Math.PI;
        if (v.face === "wink") ell(THREE, f, 0.03, 0.02, 0.012, 0.035, fy - 0.095, fz + 0.008, 0xff8fa3); // tongue tip
    }
    g.add(f);

    // ── Woven lid: disc + concentric weave rings + radial strips + handle ──
    const lid = new THREE.Group();
    lid.name = "bunLid";
    cyl(THREE, lid, 0.47, 0.47, 0.055, 0, 0, 0, bambooLight, 28);
    for (const rr of [0.14, 0.26, 0.38]) {
        const ring = torus(THREE, lid, rr, 0.016, Math.PI * 2, 0, 0.032, 0, bambooDark);
        ring.rotation.x = Math.PI / 2;
    }
    for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const strip = box(THREE, lid, 0.42, 0.018, 0.045, Math.cos(a) * 0.22, 0.03, Math.sin(a) * 0.22, i % 2 ? bamboo : bambooLight);
        strip.rotation.y = -a;
    }
    const lidRim = torus(THREE, lid, 0.47, 0.032, Math.PI * 2, 0, -0.01, 0, bamboo);
    lidRim.rotation.x = Math.PI / 2;
    roundedBox(THREE, lid, 0.2, 0.05, 0.09, 0.02, 0, 0.065, 0, bambooDark); // handle
    if (v.lid === "ajar") {
        // Leaning open against the back-right rim, like the photo.
        lid.position.set(0.34, 0.52, -0.3);
        lid.rotation.set(-0.95, 0.25, 0.55);
    } else if (v.lid === "side") {
        lid.position.set(0.52, 0.045, 0.34);
        lid.rotation.set(0.06, 0.4, -0.04);
    } else {
        // On top, tilted so the face peeks out underneath.
        lid.position.set(0.05, 0.68, -0.1);
        lid.rotation.set(-0.32, 0.15, 0.14);
    }
    lid.userData.baseY = lid.position.y;
    lid.userData.baseRotX = lid.rotation.x;
    g.add(lid);
    return g;
}

const BUILDERS = {
    squish_strawberry: buildStrawberry,
    squish_peach: buildPeach,
    squish_frog: buildFrog,
    squish_bunny: buildBunny,
    squish_catpaw: buildCatPaw,
    squish_donut: buildDonut,
    squish_boba: buildBoba,
    squish_cake: buildCake,
    squish_toast: buildToast,
    squish_butter: buildButter,
    squish_panda: buildPanda,
    squish_cat: buildCat,
    squish_bun: buildGlitterBun,
};

// variantPaint: only the glitter bun uses it (see parseBunVariant).
export function buildSquishy(THREE, code, variantPaint = null) {
    const builder = BUILDERS[code];
    if (!builder) return null;
    const g = builder(THREE, variantPaint);
    g.name = code;
    g.userData.squishy = code;
    g.traverse((o) => {
        if (o.isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
        }
    });
    return g;
}

// ── Grass tile upgrade ───────────────────────────────────────────────────────
// Two-tone checkerboard cushion tiles + sparse deterministic decoration
// (flowers / clover / pebbles / tufts) seeded by (col,row), so every visit
// looks identical. Purely visual: no surface/occupancy logic changes.
export const GRASS = { light: 0x7cc24a, dark: 0x69b23e, edge: 0x5da337 };

let cushionGeo = null;
export function grassCushionGeometry(THREE) {
    if (cushionGeo) return cushionGeo;
    const r = 0.14,
        s = 0.5;
    const shape = new THREE.Shape();
    shape.moveTo(-s + r, -s);
    shape.lineTo(s - r, -s);
    shape.quadraticCurveTo(s, -s, s, -s + r);
    shape.lineTo(s, s - r);
    shape.quadraticCurveTo(s, s, s - r, s);
    shape.lineTo(-s + r, s);
    shape.quadraticCurveTo(-s, s, -s, s - r);
    shape.lineTo(-s, -s + r);
    shape.quadraticCurveTo(-s, -s, -s + r, -s);
    cushionGeo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.05,
        bevelEnabled: true,
        bevelThickness: 0.045,
        bevelSize: 0.04,
        bevelSegments: 1,
        curveSegments: 2,
    });
    cushionGeo.rotateX(-Math.PI / 2); // shape XY -> ground XZ, extrude up
    return cushionGeo;
}
// Cushion top sits at y=0 in local space; caller positions it at block TOP.
export function buildGrassCushion(THREE, col, row) {
    const m = new THREE.Mesh(
        grassCushionGeometry(THREE),
        mat(THREE, (col + row) & 1 ? GRASS.dark : GRASS.light),
    );
    m.userData.sharedGeometry = true;
    m.receiveShadow = true;
    return m;
}

function seededRand(col, row, salt) {
    let h = (col * 374761393 + row * 668265263 + salt * 2246822519) >>> 0;
    h = (h ^ (h >> 13)) * 1274126177 >>> 0;
    return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}
// Sparse decoration for one grass tile, local coords, base y=0 at tile top.
// Returns null for most tiles (~70% plain, like the reference image).
export function buildGrassDecoration(THREE, col, row) {
    const roll = seededRand(col, row, 1);
    if (roll > 0.18) return null;
    const g = new THREE.Group();
    g.name = "grassDecor";
    const ox = (seededRand(col, row, 2) - 0.5) * 0.62;
    const oz = (seededRand(col, row, 3) - 0.5) * 0.62;
    const kind = seededRand(col, row, 4);
    if (kind < 0.42) {
        // tiny flower: stem, 5 petals, yellow centre
        cyl(THREE, g, 0.012, 0.016, 0.16, ox, 0.08, oz, C.greenDeep, 6);
        const petalCol = seededRand(col, row, 5) < 0.5 ? 0xffffff : 0xffc2d4;
        for (let i = 0; i < 5; i++) {
            const a = (i / 5) * Math.PI * 2;
            ell(THREE, g, 0.045, 0.02, 0.045, ox + Math.cos(a) * 0.055, 0.17, oz + Math.sin(a) * 0.055, petalCol);
        }
        ell(THREE, g, 0.035, 0.03, 0.035, ox, 0.18, oz, C.yellow);
        leaf(THREE, g, ox + 0.06, 0.04, oz, 0.45, 0.6);
    } else if (kind < 0.68) {
        // clover patch
        for (let i = 0; i < 3; i++) {
            const a = (i / 3) * Math.PI * 2 + seededRand(col, row, 6);
            ell(THREE, g, 0.055, 0.025, 0.055, ox + Math.cos(a) * 0.055, 0.05, oz + Math.sin(a) * 0.055, C.greenDeep);
        }
        cyl(THREE, g, 0.01, 0.013, 0.07, ox, 0.03, oz, C.greenDeep, 6);
    } else if (kind < 0.86) {
        // pebbles
        ell(THREE, g, 0.07, 0.04, 0.055, ox, 0.03, oz, 0xd8d8ce);
        ell(THREE, g, 0.045, 0.03, 0.04, ox + 0.1, 0.02, oz + 0.05, 0xc9c9bd);
    } else {
        // grass tuft: 5 blades
        for (let i = 0; i < 5; i++) {
            const a = seededRand(col, row, 10 + i) * Math.PI * 2;
            const blade = cone(THREE, g, 0.022, 0.17, ox + Math.cos(a) * 0.05, 0.08, oz + Math.sin(a) * 0.05, C.green, 6);
            blade.rotation.set(Math.sin(a) * 0.35, 0, Math.cos(a) * 0.35);
        }
    }
    // Decor never casts shadows: at field scale these are thousands of
    // invisible-in-the-shadow-map casters.
    return g;
}
