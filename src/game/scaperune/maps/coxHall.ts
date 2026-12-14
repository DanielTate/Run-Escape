import { SOLID_FLAGS } from "../../core/world/ArenaGrid";
import { Ground } from "../Ground";
import { getCollisionFlags, getLocSize } from "../collision";
import { PlacedLoc, TILE_BLOCKED, TileGrid } from "../format";
import { Rng, createNoise, createRng, distanceTo } from "../noise";
import { cutPrefab } from "../prefab";
import { BuildContext } from "../recipe";

// A hall of the Chambers of Xeric for its scavengers' waves: one big open cave in the raid's own
// style, made to measure rather than cut. Its shape is drawn here (a blob with bays, a few rock
// islands and a pool), and the rock round it is copied tile by tile from the raid's real rooms,
// which are built in layers: the floor, a band of rock tiles 1 to 3 deep (29826 to 29833 and
// boulders), the wall's faces behind it (29781 and 29782, walls of type 0, 1 and 9, on rock tops
// that are floor decoration), and rock past them. Each of our tiles gets a tile of the same layer
// from the rooms, one with the same neighbours where it's beside the floor, so the faces come
// turned as they stand there. The floor's carpet is the rooms' own pebbles.

type Rect = { x0: number; y0: number; x1: number; y1: number };

// The rooms the kit's learnt from: plain caves, no lava rooms (their rims are lava rock)
const KIT_ROOMS: [x: number, y: number, plane: number][] = [
    [3264, 5248, 0], // shamans
    [3296, 5248, 0],
    [3264, 5280, 0], // Vasa
    [3296, 5280, 0],
    [3264, 5248, 1], // mystics
    [3296, 5248, 1],
    [3264, 5344, 2], // crabs
    [3264, 5248, 2], // guardians
    [3264, 5216, 0], // scavenger hallways
    [3264, 5216, 1],
    [3296, 5216, 1],
];

// Locs a tile may bring with it: the cave wall (faces 29781 and 29782, rock tops, ledges),
// boulders, ferns and pebbles. Not a room's own things (pads, pillars, crystals: those are placed
// on purpose below), nor lava rock.
const KIT_LOCS = new Set([
    27122,
    27899,
    27903,
    27907,
    27911,
    27915,
    27916,
    27917,
    ...range(29781, 29788),
    // not the Passage (29789), a room's way in
    ...range(29790, 29793),
    ...range(29822, 29833),
    ...range(29844, 29862),
]);
// The floor's own pebbles, walked over
const FLOOR_LOCS = new Set([22653, 22654, 22655, 29822, 29823, 29824]);
// Floors a copied tile may have: the rock's (72 under 37) and the cave floor's (103), not the
// paler ones that show between rocks
const KIT_UNDERLAYS = new Set([72, 103]);
const ROCK_OVERLAY = 37;

const CAVE_FLOOR = 103;

// Crystal clusters, big (2 by 2) and small, by colour: the raid's purple most of all
const CRYSTALS = {
    purple: { big: [29796, 29801], small: [29797, 29804] },
    green: { big: [29794, 29800], small: [29795, 29803] },
    red: { big: [29798, 29802], small: [29799, 29805] },
};

// Vespula's teal pool: a floor that draws nothing (67) under tiles of teal water (30074),
// copied from its room. Blocked.
const POOL_ROOMS: [x: number, y: number, plane: number, overlay: number][] = [[3264, 5312, 1, 67]];
const POOL_WATER = 30074;
// The shamans' pale blue pool is only an underlay, walked over
const FROST = 73;

// The rock band between the floor and the wall's faces, 1 to this many tiles deep
const BAND = 3;
// Rock past the wall's faces that's drawn, before the void
const OUTER = 2;
// The narrowest way between rock: every open tile is in a square this wide that's all open
const WIDTH = 7;
// Tiles kept between the cave and the rect's edge, for its wall
const MARGIN = 7;
const TARGET = { min: 3400, max: 5600 };

function* range(from: number, to: number) {
    for (let id = from; id <= to; id++) {
        yield id;
    }
}

type KitLoc = { id: number; type: number; rotation: number };
type KitTile = {
    underlay: number;
    overlay: number;
    shape: number;
    rotation: number;
    locs: KitLoc[];
};
// Tiles by a key of which neighbours are what, with the keys in order for the nearest
type Keyed = { tiles: Map<number, KitTile[]>; keys: number[] };
type Kit = {
    // The band's tiles beside the floor, by which of their 8 neighbours are open
    band: Keyed;
    // The band's tiles further in
    bandDeep: KitTile[];
    // The wall's faces, by which neighbours are floor or band
    wall: Keyed;
    // Rock past them
    outer: KitTile[];
    // Open floor's pebbles
    floor: KitLoc[][];
    // Pools' tiles by overlay
    pools: Map<number, KitTile[]>;
};

// The 8 neighbours, as the bits of a key
const AROUND: [number, number][] = [
    [0, 1],
    [1, 1],
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, -1],
    [-1, 0],
    [-1, 1],
];

// What a tile of a room is
const OPEN = 1;
const ROCK = 2;
const WALL = 3;
const PAST = 4;
const VOID = 0;

const kits = new WeakMap<BuildContext["maps"], Kit>();

// Chebyshev depth into rock from open tiles, up to a limit
function rockDepth(open: Uint8Array, sizeX: number, sizeY: number, limit: number): Uint8Array {
    const depth = new Uint8Array(open.length).fill(limit + 1);
    let front: number[] = [];
    for (let i = 0; i < open.length; i++) {
        if (open[i]) {
            depth[i] = 0;
            front.push(i);
        }
    }
    for (let d = 1; d <= limit && front.length; d++) {
        const next: number[] = [];
        for (const i of front) {
            const x = i % sizeX;
            const y = (i / sizeX) | 0;
            for (const [dx, dy] of AROUND) {
                const nx = x + dx;
                const ny = y + dy;
                const j = nx + ny * sizeX;
                if (nx >= 0 && ny >= 0 && nx < sizeX && ny < sizeY && depth[j] > d) {
                    depth[j] = d;
                    next.push(j);
                }
            }
        }
        front = next;
    }
    return depth;
}

function addKeyed(keyed: Keyed, key: number, tile: KitTile): void {
    const list = keyed.tiles.get(key) ?? [];
    list.push(tile);
    keyed.tiles.set(key, list);
}

// How a room's tiles are built: floor, the band of rock tiles round it, the wall's faces (type 0
// to 9) behind that, and rock past them. The kit's each kind, keyed by what's round it.
function learnKit(context: BuildContext): Kit {
    const known = kits.get(context.maps);
    if (known) {
        return known;
    }
    const empty = (): Keyed => ({ tiles: new Map(), keys: [] });
    const kit: Kit = {
        band: empty(),
        bandDeep: [],
        wall: empty(),
        outer: [],
        floor: [],
        pools: new Map(),
    };
    const SIZE = 32;
    const cut = (worldX: number, worldY: number, plane: number) => {
        const room = cutPrefab(context.maps, worldX, worldY, SIZE, SIZE, { plane });
        const flags = getCollisionFlags(room, context.locs);
        const anchored = new Map<number, KitLoc[]>();
        const wall = new Uint8Array(SIZE * SIZE);
        const covered = new Uint8Array(SIZE * SIZE);
        for (const loc of room.locs) {
            if (loc.level !== 0) {
                continue;
            }
            const i = loc.x + loc.y * SIZE;
            const list = anchored.get(i) ?? [];
            list.push({ id: loc.id, type: loc.type, rotation: loc.rotation });
            anchored.set(i, list);
            if (loc.type <= 3 || loc.type === 9) {
                wall[i] = 1;
            } else if (loc.type === 10 || loc.type === 11) {
                const [w, h] = getLocSize(loc, context.locs(loc.id));
                for (let ty = loc.y; ty < Math.min(loc.y + h, SIZE); ty++) {
                    for (let tx = loc.x; tx < Math.min(loc.x + w, SIZE); tx++) {
                        covered[tx + ty * SIZE] = 1;
                    }
                }
            }
        }
        return { room, flags, anchored, wall, covered };
    };
    const tileOf = (room: TileGrid, i: number, locs: KitLoc[]): KitTile => {
        const level = room.levels[0];
        return {
            underlay: level.underlays[i],
            overlay: level.overlays[i],
            shape: level.shapes[i],
            rotation: level.rotations[i],
            locs,
        };
    };
    for (const [worldX, worldY, plane] of KIT_ROOMS) {
        const { room, flags, anchored, wall, covered } = cut(worldX, worldY, plane);
        const level = room.levels[0];
        const kind = new Uint8Array(SIZE * SIZE);
        for (let i = 0; i < kind.length; i++) {
            kind[i] = !(flags[i] & SOLID_FLAGS)
                ? OPEN
                : wall[i]
                  ? WALL
                  : covered[i]
                    ? ROCK
                    : level.underlays[i] || level.overlays[i]
                      ? PAST
                      : VOID;
        }
        const is = (x: number, y: number, kinds: number[]) =>
            x >= 0 && y >= 0 && x < SIZE && y < SIZE && kinds.includes(kind[x + y * SIZE]);
        for (let y = 1; y < SIZE - 1; y++) {
            for (let x = 1; x < SIZE - 1; x++) {
                const i = x + y * SIZE;
                const locs = anchored.get(i) ?? [];
                const overlay = level.overlays[i];
                if (kind[i] === OPEN) {
                    if (overlay === 0 && !AROUND.some(([dx, dy]) => !is(x + dx, y + dy, [OPEN]))) {
                        kit.floor.push(
                            locs.filter((loc) => loc.type === 22 && FLOOR_LOCS.has(loc.id)),
                        );
                    }
                    continue;
                }
                if (
                    (overlay !== 0 && overlay !== ROCK_OVERLAY) ||
                    !KIT_UNDERLAYS.has(level.underlays[i])
                ) {
                    continue;
                }
                const tile = tileOf(
                    room,
                    i,
                    locs.filter((loc) => KIT_LOCS.has(loc.id)),
                );
                const beside = (kinds: number[]) =>
                    AROUND.reduce(
                        (key, [dx, dy], bit) => key | (is(x + dx, y + dy, kinds) ? 1 << bit : 0),
                        0,
                    );
                // A band tile's one with a rock of its own, a wall's one with its face
                const rock = tile.locs.some(
                    (loc) => loc.type >= 10 && loc.type <= 11 && context.locs(loc.id).sizeX === 1,
                );
                const face = tile.locs.some((loc) => loc.type <= 3 || loc.type === 9);
                if (kind[i] === ROCK && rock) {
                    const open = beside([OPEN]);
                    if (open) {
                        addKeyed(kit.band, open, tile);
                    } else {
                        kit.bandDeep.push(tile);
                    }
                } else if (kind[i] === WALL && face) {
                    const inner = beside([OPEN, ROCK]);
                    if (inner) {
                        addKeyed(kit.wall, inner, tile);
                    }
                } else if (kind[i] === PAST && beside([WALL])) {
                    kit.outer.push(tile);
                }
            }
        }
    }
    for (const [worldX, worldY, plane, overlay] of POOL_ROOMS) {
        const { room, anchored } = cut(worldX, worldY, plane);
        const list: KitTile[] = [];
        for (let i = 0; i < SIZE * SIZE; i++) {
            if (room.levels[0].overlays[i] === overlay) {
                // Only the pool's middle: its bank pieces don't fill their tiles, and the floor
                // under them draws nothing
                const locs = (anchored.get(i) ?? []).filter(
                    (loc) => loc.type === 22 || loc.id === POOL_WATER,
                );
                if (room.levels[0].shapes[i] === 0 && locs.some((loc) => loc.id === POOL_WATER)) {
                    list.push({ ...tileOf(room, i, locs), shape: 0, rotation: 0 });
                }
            }
        }
        kit.pools.set(overlay, list);
    }
    for (const keyed of [kit.band, kit.wall]) {
        keyed.keys = [...keyed.tiles.keys()].sort((a, b) => a - b);
    }
    kits.set(context.maps, kit);
    return kit;
}

function bits(n: number): number {
    let count = 0;
    for (; n; n &= n - 1) {
        count++;
    }
    return count;
}

// The kit's tiles for this key, or for the nearest key the rooms have
function nearest(keyed: Keyed, key: number): KitTile[] {
    const exact = keyed.tiles.get(key);
    if (exact) {
        return exact;
    }
    let best = keyed.keys[0];
    for (const other of keyed.keys) {
        if (bits(other ^ key) < bits(best ^ key)) {
            best = other;
        }
    }
    return keyed.tiles.get(best)!;
}

const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length)];

// Keeps only what's in a WIDTH-wide square that's all open: corridors narrower go
function openWide(mask: Uint8Array, sizeX: number, sizeY: number): Uint8Array {
    const half = (WIDTH - 1) / 2;
    const core = new Uint8Array(mask.length);
    for (let y = half; y < sizeY - half; y++) {
        for (let x = half; x < sizeX - half; x++) {
            let all = true;
            for (let dy = -half; dy <= half && all; dy++) {
                for (let dx = -half; dx <= half && all; dx++) {
                    all = mask[x + dx + (y + dy) * sizeX] === 1;
                }
            }
            core[x + y * sizeX] = all ? 1 : 0;
        }
    }
    const out = new Uint8Array(mask.length);
    for (let y = 0; y < sizeY; y++) {
        for (let x = 0; x < sizeX; x++) {
            if (!core[x + y * sizeX]) {
                continue;
            }
            for (let dy = -half; dy <= half; dy++) {
                for (let dx = -half; dx <= half; dx++) {
                    out[x + dx + (y + dy) * sizeX] = 1;
                }
            }
        }
    }
    return out;
}

// The biggest 4-connected piece of a mask
function biggestPiece(mask: Uint8Array, sizeX: number, sizeY: number): Uint8Array {
    const seen = new Int32Array(mask.length).fill(-1);
    let best = -1;
    let bestSize = 0;
    for (let start = 0; start < mask.length; start++) {
        if (!mask[start] || seen[start] >= 0) {
            continue;
        }
        const stack = [start];
        seen[start] = start;
        let size = 0;
        while (stack.length) {
            const i = stack.pop()!;
            size++;
            const x = i % sizeX;
            const y = (i / sizeX) | 0;
            for (const [dx, dy] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1],
            ]) {
                const nx = x + dx;
                const ny = y + dy;
                const j = nx + ny * sizeX;
                if (nx >= 0 && ny >= 0 && nx < sizeX && ny < sizeY && mask[j] && seen[j] < 0) {
                    seen[j] = start;
                    stack.push(j);
                }
            }
        }
        if (size > bestSize) {
            bestSize = size;
            best = start;
        }
    }
    return Uint8Array.from(seen, (owner) => (owner === best && best >= 0 ? 1 : 0));
}

function count(mask: Uint8Array): number {
    let n = 0;
    for (const v of mask) {
        n += v;
    }
    return n;
}

type Blob = { x: number; y: number; r: number };

// The cave's outline: an ellipse pushed about by noise, with bays let into its sides
function drawOutline(sizeX: number, sizeY: number, seed: number, scale: number): Uint8Array {
    const rng = createRng(seed);
    const noise = createNoise(seed + 11, 2);
    const cx = sizeX / 2;
    const cy = sizeY / 2;
    const rx = (sizeX / 2 - MARGIN) * scale;
    const ry = (sizeY / 2 - MARGIN) * scale;
    const bays: Blob[] = [];
    const bayCount = 3 + Math.floor(rng() * 3);
    for (let b = 0; b < bayCount; b++) {
        const angle = ((b + 0.2 + rng() * 0.6) / bayCount) * Math.PI * 2;
        bays.push({
            x: cx + Math.cos(angle) * rx * 0.95,
            y: cy + Math.sin(angle) * ry * 0.95,
            r: 9 + rng() * 6,
        });
    }
    const mask = new Uint8Array(sizeX * sizeY);
    for (let y = MARGIN; y < sizeY - MARGIN; y++) {
        for (let x = MARGIN; x < sizeX - MARGIN; x++) {
            const ex = (x + 0.5 - cx) / rx;
            const ey = (y + 0.5 - cy) / ry;
            let inside = 1 - Math.hypot(ex, ey);
            for (const bay of bays) {
                inside = Math.max(inside, 1 - Math.hypot(x + 0.5 - bay.x, y + 0.5 - bay.y) / bay.r);
            }
            const wobble = (noise(x / 14, y / 14) - 0.5) * 0.5;
            mask[x + y * sizeX] = inside + wobble > 0 ? 1 : 0;
        }
    }
    return mask;
}

// Islands of rock and a pool: round blobs where there's room to go round them
function placeIslands(
    mask: Uint8Array,
    sizeX: number,
    sizeY: number,
    rng: Rng,
    start: { x: number; y: number },
): { rock: Blob[]; pool: Blob | undefined } {
    const rock = new Uint8Array(mask.length);
    for (let i = 0; i < mask.length; i++) {
        rock[i] = mask[i] ? 0 : 1;
    }
    const clearance = distanceTo(rock, sizeX, sizeY, 99);
    const taken: Blob[] = [];
    const fits = (blob: Blob) =>
        clearance[Math.floor(blob.x) + Math.floor(blob.y) * sizeX] > blob.r + WIDTH + 2 &&
        Math.hypot(blob.x - start.x, blob.y - start.y) > blob.r + 12 &&
        taken.every((o) => Math.hypot(blob.x - o.x, blob.y - o.y) > blob.r + o.r + WIDTH + 3);
    const tryPlace = (rMin: number, rMax: number): Blob | undefined => {
        for (let attempt = 0; attempt < 200; attempt++) {
            const blob = {
                x: MARGIN + rng() * (sizeX - 2 * MARGIN),
                y: MARGIN + rng() * (sizeY - 2 * MARGIN),
                r: rMin + rng() * (rMax - rMin),
            };
            if (fits(blob)) {
                taken.push(blob);
                return blob;
            }
        }
        return undefined;
    };
    const rocks: Blob[] = [];
    const want = 2 + Math.floor(rng() * 3);
    for (let n = 0; n < want; n++) {
        const blob = tryPlace(n === 0 ? 5.5 : 3.5, n === 0 ? 7.5 : 5);
        if (blob) {
            rocks.push(blob);
        }
    }
    const pool = tryPlace(4, 6);
    return { rock: rocks, pool };
}

function inBlob(blob: Blob, x: number, y: number, noise: (x: number, y: number) => number) {
    const d = Math.hypot(x + 0.5 - blob.x, y + 0.5 - blob.y);
    return d < blob.r * (0.8 + noise(x / 4, y / 4) * 0.4);
}

// Paints a Chambers of Xeric cave inside rect: its floor, its walls and islands from the rooms' own
// kit, crystals on its rock, a pool, the floor dressed, and everything else in rect blocked and
// left as void. The start's near the south middle, with room round it.
export function buildCoxHall(
    ground: Ground,
    context: BuildContext,
    rect: Rect,
    seed: number,
): { start: { x: number; y: number } } {
    const kit = learnKit(context);
    const sizeX = rect.x1 - rect.x0 + 1;
    const sizeY = rect.y1 - rect.y0 + 1;
    const rng = createRng(seed * 7919 + 1);

    // The outline, sized until its floor's about right
    let cave: Uint8Array = new Uint8Array(sizeX * sizeY);
    let scale = 0.86;
    for (let tries = 0; tries < 12; tries++) {
        cave = biggestPiece(
            openWide(drawOutline(sizeX, sizeY, seed, scale), sizeX, sizeY),
            sizeX,
            sizeY,
        );
        const n = count(cave);
        if (n > TARGET.max) {
            scale *= 0.95;
        } else if (n < TARGET.min) {
            scale *= 1.05;
        } else {
            break;
        }
    }

    // The start: the south-most stretch of floor near the middle with room all round
    const findStart = (open: Uint8Array) => {
        let best = { x: Math.floor(sizeX / 2), y: MARGIN, score: Infinity };
        let south = sizeY;
        for (let i = 0; i < open.length; i++) {
            if (open[i]) {
                south = Math.min(south, (i / sizeX) | 0);
            }
        }
        for (let y = 4; y < sizeY - 4; y++) {
            for (let x = 4; x < sizeX - 4; x++) {
                let roomy = true;
                for (let dy = -4; dy <= 4 && roomy; dy++) {
                    for (let dx = -4; dx <= 4 && roomy; dx++) {
                        roomy = open[x + dx + (y + dy) * sizeX] === 1;
                    }
                }
                const score = Math.abs(x - sizeX / 2) + 2 * (y - south);
                if (roomy && score < best.score) {
                    best = { x, y, score };
                }
            }
        }
        return best;
    };
    const start0 = findStart(cave);

    // Islands, then again only what's wide enough, in one piece
    const islands = placeIslands(cave, sizeX, sizeY, rng, start0);
    const islandNoise = createNoise(seed + 23, 1);
    const rockBlobs = islands.rock;
    for (let y = 0; y < sizeY; y++) {
        for (let x = 0; x < sizeX; x++) {
            if (rockBlobs.some((blob) => inBlob(blob, x, y, islandNoise))) {
                cave[x + y * sizeX] = 0;
            }
        }
    }
    // The pool's blocked too, so the floor's kept wide round it as well; the cave's floor and pool
    const pool = new Uint8Array(sizeX * sizeY);
    if (islands.pool) {
        for (let y = 0; y < sizeY; y++) {
            for (let x = 0; x < sizeX; x++) {
                if (cave[x + y * sizeX] && inBlob(islands.pool, x, y, islandNoise)) {
                    pool[x + y * sizeX] = 1;
                }
            }
        }
    }
    const floor = Uint8Array.from(cave, (v, i) => (v && !pool[i] ? 1 : 0));
    const wide = biggestPiece(openWide(floor, sizeX, sizeY), sizeX, sizeY);
    cave = Uint8Array.from(wide, (v, i) => (v || pool[i] ? 1 : 0));

    const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < sizeX && y < sizeY;
    const level = ground.level0;
    const at = (x: number, y: number) => ground.tile(rect.x0 + x, rect.y0 + y);
    const place = (loc: KitLoc, x: number, y: number) => {
        const placed: PlacedLoc = { ...loc, level: 0, x: rect.x0 + x, y: rect.y0 + y };
        const [w, h] = getLocSize(placed, context.locs(loc.id));
        ground.place(placed, w, h);
    };

    // What each tile is: the floor, the band of rock tiles round it (1 to BAND deep, as noise
    // says), the wall's faces behind the band, rock past them, and the void
    const kind = new Uint8Array(sizeX * sizeY);
    const depth = rockDepth(cave, sizeX, sizeY, BAND);
    const bandNoise = createNoise(seed + 41, 2);
    for (let y = 0; y < sizeY; y++) {
        for (let x = 0; x < sizeX; x++) {
            const i = x + y * sizeX;
            const deep = 1 + Math.min(BAND - 1, Math.floor(bandNoise(x / 7, y / 7) * BAND));
            kind[i] = cave[i] ? OPEN : depth[i] <= deep ? ROCK : VOID;
        }
    }
    const inner = Uint8Array.from(kind, (k) => (k === OPEN || k === ROCK ? 1 : 0));
    const past = rockDepth(inner, sizeX, sizeY, OUTER + 1);
    for (let i = 0; i < kind.length; i++) {
        if (kind[i] === VOID && past[i] === 1) {
            kind[i] = WALL;
        } else if (kind[i] === VOID && past[i] <= OUTER + 1) {
            kind[i] = PAST;
        }
    }
    const is = (x: number, y: number, kinds: number[]) =>
        inside(x, y) && kinds.includes(kind[x + y * sizeX]);
    const beside = (x: number, y: number, kinds: number[]) =>
        AROUND.reduce((key, [dx, dy], bit) => key | (is(x + dx, y + dy, kinds) ? 1 << bit : 0), 0);

    // A patch or two of the shamans' pale blue pool on the floor
    const frost = new Uint8Array(sizeX * sizeY);
    const patches = 1 + Math.floor(rng() * 2);
    for (let n = 0, tries = 0; n < patches && tries < 200; tries++) {
        const blob = { x: rng() * sizeX, y: rng() * sizeY, r: 5 + rng() * 4 };
        if (!cave[Math.floor(blob.x) + Math.floor(blob.y) * sizeX]) {
            continue;
        }
        n++;
        for (let y = 0; y < sizeY; y++) {
            for (let x = 0; x < sizeX; x++) {
                if (inBlob(blob, x, y, islandNoise)) {
                    frost[x + y * sizeX] = 1;
                }
            }
        }
    }

    // Floors: the cave's, and nothing but blocked void round it till the kit's painted
    for (let y = 0; y < sizeY; y++) {
        for (let x = 0; x < sizeX; x++) {
            const i = at(x, y);
            const open = cave[x + y * sizeX] === 1;
            level.underlays[i] = !open ? 0 : frost[x + y * sizeX] ? FROST : CAVE_FLOOR;
            level.overlays[i] = 0;
            level.shapes[i] = 0;
            level.rotations[i] = 0;
            if (open) {
                level.flags[i] &= ~TILE_BLOCKED;
            } else {
                level.flags[i] |= TILE_BLOCKED;
            }
        }
    }

    // Scenery bigger than a tile goes only where all its tiles are band and nothing solid's there
    const taken = new Uint8Array(sizeX * sizeY);
    const fits = (loc: KitLoc, x: number, y: number, kinds: number[]) => {
        const [w, h] = getLocSize({ ...loc }, context.locs(loc.id));
        for (let ty = y; ty < y + h; ty++) {
            for (let tx = x; tx < x + w; tx++) {
                if (!is(tx, ty, kinds) || taken[tx + ty * sizeX]) {
                    return false;
                }
            }
        }
        for (let ty = y; ty < y + h; ty++) {
            for (let tx = x; tx < x + w; tx++) {
                taken[tx + ty * sizeX] = 1;
            }
        }
        return true;
    };

    // Crystals first, so they get their tiles: clusters in the band where the floor can see them,
    // mostly the raid's purple
    const colours = [
        CRYSTALS.purple,
        CRYSTALS.purple,
        CRYSTALS.purple,
        pick(rng, [CRYSTALS.green, CRYSTALS.red]),
    ];
    const rim: number[] = [];
    for (let i = 0; i < kind.length; i++) {
        if (kind[i] === ROCK && beside(i % sizeX, (i / sizeX) | 0, [OPEN])) {
            rim.push(i);
        }
    }
    const crystals = Math.round(rim.length / 18);
    for (let n = 0, tries = 0; n < crystals && tries < crystals * 20; tries++) {
        const i = pick(rng, rim);
        const colour = pick(rng, colours);
        const big = rng() < 0.5;
        const loc: KitLoc = {
            id: pick(rng, big ? colour.big : colour.small),
            type: 10,
            rotation: Math.floor(rng() * 4),
        };
        // A big one's south-west tile moved so that all four are band
        let x = i % sizeX;
        let y = (i / sizeX) | 0;
        if (big && !is(x + 1, y, [ROCK])) {
            x--;
        }
        if (big && !is(x, y + 1, [ROCK])) {
            y--;
        }
        if (fits(loc, x, y, [ROCK])) {
            place(loc, x, y);
            n++;
        }
    }

    // Each rock tile as a tile like it in the rooms
    for (let y = 0; y < sizeY; y++) {
        for (let x = 0; x < sizeX; x++) {
            const k = kind[x + y * sizeX];
            let tiles: KitTile[];
            if (k === ROCK) {
                const open = beside(x, y, [OPEN]);
                tiles = open ? nearest(kit.band, open) : kit.bandDeep;
            } else if (k === WALL) {
                tiles = nearest(kit.wall, beside(x, y, [OPEN, ROCK]));
            } else if (k === PAST) {
                tiles = kit.outer;
            } else {
                continue;
            }
            const tile = pick(rng, tiles);
            const i = at(x, y);
            level.underlays[i] = tile.underlay;
            level.overlays[i] = tile.overlay;
            level.shapes[i] = tile.shape;
            level.rotations[i] = tile.rotation;
            for (const loc of tile.locs) {
                // Walls and rock tops are the tile's own; scenery needs all its tiles
                if (loc.type === 22 || loc.type <= 9) {
                    place(loc, x, y);
                } else if (fits(loc, x, y, k === ROCK ? [ROCK] : [WALL, PAST])) {
                    place(loc, x, y);
                }
            }
        }
    }

    // The pool, blocked, as one of the rooms' own
    const poolTiles = kit.pools.get(pick(rng, POOL_ROOMS)[3])!;
    for (let i = 0; i < pool.length; i++) {
        if (!pool[i]) {
            continue;
        }
        const x = i % sizeX;
        const y = (i / sizeX) | 0;
        const tile = pick(rng, poolTiles);
        const g = at(x, y);
        level.underlays[g] = tile.underlay;
        level.overlays[g] = tile.overlay;
        level.flags[g] |= TILE_BLOCKED;
        tile.locs.forEach((loc) => place(loc, x, y));
    }

    // The floor's carpet, as the rooms have it: a pebble to most tiles
    for (let y = 0; y < sizeY; y++) {
        for (let x = 0; x < sizeX; x++) {
            const local = x + y * sizeX;
            if (!cave[local] || pool[local]) {
                continue;
            }
            for (const loc of pick(rng, kit.floor)) {
                place(loc, x, y);
            }
        }
    }

    const open = new Uint8Array(sizeX * sizeY);
    for (let i = 0; i < open.length; i++) {
        open[i] = cave[i] && !pool[i] ? 1 : 0;
    }
    const start = findStart(open);
    return { start: { x: rect.x0 + start.x, y: rect.y0 + start.y } };
}
