import { Ground } from "../Ground";
import { assertReachable, sealFrom } from "../collision";
import { dressGround } from "../dress";
import { MAP_SQUARE_SIZE, TILE_BLOCKED } from "../format";
import type { GeneratedMap } from "../generator";
import { LOC_NORMAL, LOC_WALL, WALL_EAST, WALL_NORTH, WALL_SOUTH, WALL_WEST } from "../mapBuild";
import { Rng, createNoise, createRng, smoothField } from "../noise";
import { Placer } from "../placer";
import { PrefabKit } from "../prefabs";
import type { BuildContext, MapPoint, MapRecipe } from "../recipe";

// Christmas Eve (content/christmas.ts, docs/design/christmas-eve.md): Santa's snowbound village on
// the night Anti-Santa raids it. Built as Hallowed Night is: flat snow, all of its look in what
// stands on it.
//
// The village green is the middle, a square kept open for the fights (GREEN), with the great
// Wintumber tree north of the start and nothing else solid on it. Four places fill the quarters:
// Santa's workshop (north west), the candy cane grove (north east), the sleigh yard (south west)
// and Anti-Santa's camp (south east), with trodden paths out to each. A lane round the edge, the
// corners and two lanes across the map are kept open too (isLane), so the map never closes in.

const MAP_X = 66;
const MAP_Y = 72;
const SQUARES = 5;
const MARGIN = 1;
const SIZE = SQUARES * MAP_SQUARE_SIZE;
const ARENA_MIN = MARGIN * MAP_SQUARE_SIZE;
const ARENA_MAX = SIZE - ARENA_MIN - 1;
const MIDDLE = (ARENA_MIN + ARENA_MAX + 1) / 2;

// Nothing solid within these, in tiles
const EDGE_LANE = 10;
const CORNER = 20;
const CROSS_LANE = 6;

const GROUND_HEIGHT = 40;
const GROUND_ROLL = 3;

// The most tiles that can be shut in, as a closed room is: the rest must reach the start
const MAX_SEALED = 200;

// Floors, as the map files store them: the snow biome's snow, trodden paths (a cool grey: the
// biome's own road went near black under the night's light), and the camp's trampled grey
const SNOW = [58, 216];
const TRAMPLED = 55;
const PATH = 142;

// The green's middle: the great Wintumber tree, with presents under it and tables to the sides
const GREAT_TREE = 46539;
const SMALL_TREE = 46538;
const PRESENTS = [46467, 46468, 46469, 46470];
const FESTIVE_TABLE = 46495;
// Santa's workshop
const FIREPLACE = 46499;
const TOY_BOXES = [18798, 18800, 18802];
const TOY_STALL = 5595;
const TOY_CORNER = 9324;
// The candy cane grove: canes in rows (solid, one tile each), its fence, and what's walked over
const CANES = [55919, 55921, 55923, 55925, 55927, 55929];
const CANE_FENCE = [55931, 55932];
const CANE_CRATE = 55965;
const GINGERBREAD = [46449, 46450, 46451, 46452];
const HOPPER = 46446;
// The sleigh yard
const SNOWMAN = 46516;
const SANTAS_LOG = 46536;
const HAYSTACK = 300;
// Anti-Santa's camp: the portal he came through, his fire, igloos, his coal and broken canes
const PORTAL = 46442;
const CAMPFIRE = 4265;
const IGLOO = 26837;
const COAL = 16474;
const BROKEN_CANES = 55967;
// The snow biome's own
const TREES = [1330, 1331, 1332];
const ROCKS = 19686;
const BOULDER = 5039;
const ICE_MOUNDS = [60404, 60405];
const ICE_PATCHES = [60397, 60398, 60399, 60400];
const SNOW_HEAPS = [46528, 46529, 46530, 46531];
const SNOW_DECOR = [561, 560, 559];
const FENCE = 4246;

type Tile = { x: number; y: number };

// Where the run starts, south of the great tree
const START: Tile = { x: 160, y: 152 };
// The great tree, 2 by 2 from its south-west tile: six tiles north of the start, the first
// thing on screen
const TREE: Tile = { x: 159, y: 158 };
// How far round the tree its presents and tables go, the only solid things on the green
const TREE_REACH = 9;

// The green, in grid tiles: kept open for the fights, and how far round it nothing solid goes
const GREEN = { x: 128, y: 128, size: 64 };
const GREEN_MARGIN = 4;

// MapDef.bossArena, in world tiles
export const CHRISTMAS_BOSS_ARENA = {
    baseX: MAP_X * MAP_SQUARE_SIZE + GREEN.x,
    baseY: MAP_Y * MAP_SQUARE_SIZE + GREEN.y,
    size: GREEN.size,
};

const WORKSHOP: Tile = { x: 104, y: 216 };
const GROVE: Tile = { x: 216, y: 216 };
const YARD: Tile = { x: 104, y: 104 };
const CAMP: Tile = { x: 216, y: 104 };

// Santa at his workshop (a MapDef prop, drawn by the game): his 3 by 3 tiles from the south-west,
// blocked here as he blocks nothing himself, with his fireplace behind him
const SANTA = { x: 103, y: 207, size: 3 };
export const CHRISTMAS_SANTA = {
    x: MAP_X * MAP_SQUARE_SIZE + SANTA.x + SANTA.size / 2,
    y: MAP_Y * MAP_SQUARE_SIZE + SANTA.y + SANTA.size / 2,
};

// The paths: from the green's corners out to each place
const PATHS: Tile[][] = [
    [
        { x: 140, y: 180 },
        { x: 122, y: 198 },
        { x: WORKSHOP.x + 6, y: WORKSHOP.y - 8 },
    ],
    [
        { x: 180, y: 180 },
        { x: 198, y: 198 },
        { x: GROVE.x - 6, y: GROVE.y - 10 },
    ],
    [
        { x: 140, y: 140 },
        { x: 122, y: 122 },
        { x: YARD.x + 4, y: YARD.y + 4 },
    ],
    [
        { x: 180, y: 140 },
        { x: 198, y: 122 },
        { x: CAMP.x - 4, y: CAMP.y + 2 },
    ],
];

type Field = { x0: number; y0: number; x1: number; y1: number };

// The grove's fields: candy canes in rows, a track round each, and a fence round that
const FIELDS: Field[] = [
    { x0: 190, y0: 207, x1: 208, y1: 229 },
    { x0: 222, y0: 207, x1: 242, y1: 229 },
];
// Tiles of track round a field, tiles from one row to the next and from one cane to the next,
// and half a gate in the fence
const TRACK = 2;
const ROW = 3;
const SPOT = 3;
const GATE = 2;

const POINTS: MapPoint[] = [
    { name: "the start", ...START },
    { name: "in front of Santa", x: SANTA.x + 1, y: SANTA.y - 2 },
    { name: "the green's south-west corner", x: GREEN.x + 2, y: GREEN.y + 2 },
    {
        name: "the green's north-east corner",
        x: GREEN.x + GREEN.size - 3,
        y: GREEN.y + GREEN.size - 3,
    },
    { name: "the camp", x: CAMP.x, y: CAMP.y - 4 },
];

const pick = <T>(rng: Rng, from: T[]): T => from[Math.floor(rng() * from.length)];

function toEdge(x: number, y: number): [x: number, y: number] {
    return [Math.min(x - ARENA_MIN, ARENA_MAX - x), Math.min(y - ARENA_MIN, ARENA_MAX - y)];
}

function inArena(x: number, y: number): boolean {
    const [edgeX, edgeY] = toEdge(x, y);
    return edgeX >= 0 && edgeY >= 0;
}

function isGreen(x: number, y: number): boolean {
    const { x: baseX, y: baseY, size } = GREEN;
    return (
        x >= baseX - GREEN_MARGIN &&
        x < baseX + size + GREEN_MARGIN &&
        y >= baseY - GREEN_MARGIN &&
        y < baseY + size + GREEN_MARGIN
    );
}

// Round the great tree, where its presents and tables may stand
function byTree(x: number, y: number): boolean {
    return Math.hypot(x - TREE.x - 0.5, y - TREE.y - 0.5) <= TREE_REACH;
}

// The lane round the edge, the corners, and two lanes across the map
function isLane(x: number, y: number): boolean {
    if (!inArena(x, y)) {
        return false;
    }
    const [edgeX, edgeY] = toEdge(x, y);
    return (
        Math.min(edgeX, edgeY) < EDGE_LANE ||
        (edgeX < CORNER && edgeY < CORNER) ||
        Math.abs(x + 0.5 - MIDDLE) <= CROSS_LANE ||
        Math.abs(y + 0.5 - MIDDLE) <= CROSS_LANE
    );
}

function isStart(x: number, y: number): boolean {
    return Math.abs(x - START.x) <= 3 && Math.abs(y - START.y) <= 3;
}

function segmentDistance(
    x: number,
    y: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
): number {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const t = Math.min(Math.max(((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy), 0), 1);
    return Math.hypot(x - x0 - dx * t, y - y0 - dy * t);
}

class Village {
    readonly rng = createRng(2412);
    readonly ground = new Ground(SIZE, SIZE);
    readonly kit: PrefabKit;
    readonly placer: Placer;

    constructor(readonly context: BuildContext) {
        this.kit = new PrefabKit(context);
        this.placer = new Placer(this.ground, { rng: this.rng, locs: context.locs })
            .refuse("lanes", isLane)
            .refuse("green", isGreen)
            .refuse("start", isStart)
            .refuse("outside", (x, y) => !inArena(x, y));
    }

    turn(): number {
        return Math.floor(this.rng() * 4);
    }

    // Turned so that a way out comes nearest what it's asked to face
    stampFacing(name: string, x: number, y: number, to: Tile): void {
        let best = 0;
        let bestDistance = Infinity;
        for (let turns = 0; turns < 4; turns++) {
            for (const exit of this.kit.get(name, turns).exits) {
                const distance = Math.hypot(x + exit.outX - to.x, y + exit.outY - to.y);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = turns;
                }
            }
        }
        this.kit.stamp(this.ground, name, best, x, y);
    }
}

function paintGround(village: Village): void {
    const { ground } = village;
    const colour = createNoise(2413, 2);
    const roll = createNoise(2414, 2);
    const trample = createNoise(2415, 2);
    const { underlays } = ground.level0;
    for (let y = 0; y <= SIZE; y++) {
        for (let x = 0; x <= SIZE; x++) {
            ground.setHeight(x, y, GROUND_HEIGHT + roll(x / 24, y / 24) * GROUND_ROLL);
        }
    }
    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
            const shade = colour(x / 28, y / 28);
            const band = Math.min(Math.floor(shade * SNOW.length * 1.5), SNOW.length - 1);
            // The camp's trodden snow, ragged at its edge
            const fromCamp = Math.hypot(x - CAMP.x, y - CAMP.y) + trample(x / 6, y / 6) * 8;
            underlays[ground.tile(x, y)] = fromCamp < 20 ? TRAMPLED : SNOW[band];
        }
    }
}

// The paths, as one field: a tile holds one overlay
function paintPaths(village: Village): void {
    const { ground } = village;
    const cornersX = SIZE + 1;
    const wander = createNoise(2416, 2);
    const paths = new Float32Array(cornersX * (SIZE + 1)).fill(-9);
    for (let y = 0; y <= SIZE; y++) {
        for (let x = 0; x <= SIZE; x++) {
            const wide = 1.5 + (wander(x / 14, y / 14) - 0.5) * 1.2;
            for (const path of PATHS) {
                for (let i = 1; i < path.length; i++) {
                    const a = path[i - 1];
                    const b = path[i];
                    const distance = segmentDistance(x, y, a.x, a.y, b.x, b.y);
                    paths[x + y * cornersX] = Math.max(paths[x + y * cornersX], wide - distance);
                }
            }
        }
    }
    ground.paintField(smoothField(paths, cornersX, SIZE + 1, 1), PATH, false);
}

// The great Wintumber tree with its presents round it and tables to the sides, and smaller
// trees round the green's edge
function placeGreen(village: Village): void {
    const { placer, rng } = village;
    const onGreen = ["green", "lanes"];
    placer.solid(GREAT_TREE, TREE.x, TREE.y, { allow: onGreen, kind: "great tree" });
    for (const [dx, dy] of [
        [-2, -1],
        [-2, 1],
        [3, 0],
        [3, 2],
        [-1, -2],
        [2, -2],
        [0, 3],
        [-2, 3],
    ]) {
        placer.solid(pick(rng, PRESENTS), TREE.x + dx, TREE.y + dy, {
            allow: onGreen,
            rotation: village.turn(),
            kind: "presents",
        });
    }
    placer.solid(FESTIVE_TABLE, TREE.x - 6, TREE.y + 4, { allow: onGreen, kind: "tables" });
    placer.solid(FESTIVE_TABLE, TREE.x + 6, TREE.y + 4, { allow: onGreen, kind: "tables" });
    // A tree every few tiles along each side, just past the green's margin, but on the paths
    const out = GREEN_MARGIN + 1;
    const low = GREEN.x - out;
    const high = GREEN.x + GREEN.size - 1 + out;
    for (let along = low; along <= high; along += 6) {
        if (Math.abs(along + 0.5 - MIDDLE) <= CROSS_LANE + 2) {
            continue;
        }
        for (const [x, y] of [
            [along, low],
            [along, high],
            [low, along],
            [high, along],
        ]) {
            placer.solid(SMALL_TREE, x, y, { allow: ["lanes"], kind: "green's trees" });
        }
    }
}

function placeWorkshop(village: Village): void {
    const { placer, rng, ground } = village;
    const { x, y } = WORKSHOP;
    village.stampFacing("rellekka_house", x - 22, y + 2, WORKSHOP);
    village.stampFacing("rellekka_hut", x + 4, y + 10, WORKSHOP);
    village.stampFacing("rellekka_hut", x - 24, y - 18, WORKSHOP);
    // Santa's tiles, then his fireplace behind him
    for (let ty = SANTA.y; ty < SANTA.y + SANTA.size; ty++) {
        for (let tx = SANTA.x; tx < SANTA.x + SANTA.size; tx++) {
            const i = ground.tile(tx, ty);
            ground.level0.flags[i] |= TILE_BLOCKED;
            ground.occupied[i] = 1;
        }
    }
    placer.solid(FIREPLACE, SANTA.x + 1, SANTA.y + SANTA.size + 1, { rotation: 1 });
    placer.solid(FESTIVE_TABLE, SANTA.x - 4, SANTA.y + 1, { rotation: 1 });
    placer.solid(FESTIVE_TABLE, SANTA.x + SANTA.size + 3, SANTA.y + 1, { rotation: 1 });
    // Toys about the yard, a stall and a corner of them, and presents waiting to go
    placer.solid(TOY_STALL, x + 8, y - 2, { gap: 1 });
    placer.solid(TOY_CORNER, x - 10, y - 6, { gap: 1 });
    placer.scatter(
        "toy boxes",
        8,
        () => [x - 14 + Math.floor(rng() * 28), y - 12 + Math.floor(rng() * 22)],
        (tx, ty) =>
            placer.solid(pick(rng, TOY_BOXES), tx, ty, { rotation: village.turn(), gap: 1 }),
    );
    placer.scatter(
        "workshop presents",
        10,
        () => [x - 14 + Math.floor(rng() * 28), y - 12 + Math.floor(rng() * 22)],
        (tx, ty) => placer.solid(pick(rng, PRESENTS), tx, ty, { rotation: village.turn(), gap: 1 }),
    );
    placer.solid(HOPPER, x + 2, y - 10, { gap: 1 });
}

// A field of candy canes: a cane every few tiles along each row, a track round it and a fence
// round that, with a gate in the middle of each side
function placeField(village: Village, { x0, y0, x1, y1 }: Field): void {
    const { ground, placer, rng } = village;
    const { overlays, shapes, rotations } = ground.level0;
    for (let y = y0 - TRACK; y <= y1 + TRACK; y++) {
        for (let x = x0 - TRACK; x <= x1 + TRACK; x++) {
            if (x >= x0 && x <= x1 && y >= y0 && y <= y1) {
                continue;
            }
            const i = ground.tile(x, y);
            overlays[i] = PATH;
            shapes[i] = 0;
            rotations[i] = 0;
            ground.reserved[i] = 1;
        }
    }
    for (let y = y0; y <= y1; y += ROW) {
        for (let x = x0 + 1; x <= x1; x += SPOT) {
            placer.solid(pick(rng, CANES), x, y, { rotation: village.turn(), kind: "canes" });
        }
        // Gingerbread dropped between the rows
        if (rng() < 0.6) {
            const x = x0 + Math.floor(rng() * (x1 - x0));
            placer.dress(pick(rng, GINGERBREAD), x, y + 1, { type: LOC_NORMAL });
        }
    }
    const left = x0 - TRACK - 1;
    const right = x1 + TRACK + 1;
    const bottom = y0 - TRACK - 1;
    const top = y1 + TRACK + 1;
    const midX = (left + right) >> 1;
    const midY = (bottom + top) >> 1;
    // The fence's pieces are two tiles long: across the field turned a quarter, up it as they are
    for (let x = left; x + 1 <= right; x += 2) {
        if (Math.abs(x + 1 - midX) > GATE) {
            for (const y of [bottom, top]) {
                placer.solid(pick(rng, CANE_FENCE), x, y, { rotation: 1, kind: "cane fence" });
            }
        }
    }
    for (let y = bottom + 1; y + 1 <= top - 1; y += 2) {
        if (Math.abs(y + 1 - midY) > GATE) {
            for (const x of [left, right]) {
                placer.solid(pick(rng, CANE_FENCE), x, y, { kind: "cane fence" });
            }
        }
    }
}

function placeGrove(village: Village): void {
    const { placer, rng } = village;
    FIELDS.forEach((field) => placeField(village, field));
    const { x, y } = GROVE;
    placer.scatter(
        "cane crates",
        6,
        () => [x - 30 + Math.floor(rng() * 60), y - 18 + Math.floor(rng() * 8)],
        (tx, ty) => placer.solid(CANE_CRATE, tx, ty, { rotation: village.turn(), gap: 1 }),
    );
    placer.scatter(
        "hoppers",
        3,
        () => [x - 30 + Math.floor(rng() * 60), y - 18 + Math.floor(rng() * 8)],
        (tx, ty) => placer.solid(HOPPER, tx, ty, { gap: 1 }),
    );
}

// Presents piled high for the sleigh, snowmen, Santa's logs and hay for the reindeer
function placeYard(village: Village): void {
    const { placer, rng } = village;
    const { x, y } = YARD;
    for (const [pileX, pileY] of [
        [-10, 6],
        [6, 10],
        [-4, -8],
        [12, -4],
    ]) {
        placer.scatter(
            "piled presents",
            7,
            () => [x + pileX - 2 + Math.floor(rng() * 5), y + pileY - 2 + Math.floor(rng() * 5)],
            (tx, ty) => placer.solid(pick(rng, PRESENTS), tx, ty, { rotation: village.turn() }),
        );
    }
    for (const [hayX, hayY] of [
        [-18, -2],
        [-16, 14],
        [16, 14],
    ]) {
        placer.solid(HAYSTACK, x + hayX, y + hayY, { rotation: village.turn(), gap: 1 });
    }
    for (let i = 0; i < 6; i++) {
        const angle = (i * 2 * Math.PI) / 6 + 0.3;
        const tx = Math.round(x + Math.cos(angle) * 20);
        const ty = Math.round(y + Math.sin(angle) * 20);
        placer.solid(SNOWMAN, tx, ty, { rotation: village.turn(), gap: 1, kind: "snowmen" });
    }
    placer.scatter(
        "santa's logs",
        4,
        () => [x - 12 + Math.floor(rng() * 24), y - 14 + Math.floor(rng() * 6)],
        (tx, ty) => placer.solid(SANTAS_LOG, tx, ty, { rotation: village.turn(), gap: 1 }),
    );
}

// The portal he came through, his fire and igloos, coal and broken canes trodden into the snow
function placeCamp(village: Village): void {
    const { placer, rng } = village;
    const { x, y } = CAMP;
    placer.solid(PORTAL, x - 2, y + 8, { gap: 1, kind: "portal" });
    placer.solid(CAMPFIRE, x - 1, y - 2, { gap: 2, kind: "campfire" });
    placer.solid(IGLOO, x - 14, y - 6, { gap: 2 });
    placer.solid(IGLOO, x + 12, y + 4, { rotation: 3, gap: 2 });
    placer.scatter(
        "coal",
        10,
        () => [x - 16 + Math.floor(rng() * 32), y - 16 + Math.floor(rng() * 32)],
        (tx, ty) => placer.solid(COAL, tx, ty, { rotation: village.turn(), gap: 1 }),
    );
    placer.scatter(
        "broken canes",
        12,
        () => [x - 18 + Math.floor(rng() * 36), y - 18 + Math.floor(rng() * 36)],
        (tx, ty) => placer.solid(BROKEN_CANES, tx, ty, { rotation: village.turn(), gap: 1 }),
    );
}

// What's left of the arena: snow heaps and ice underfoot, and evergreens, boulders and ice
// wherever they're out of the way
function dressArena(village: Village): void {
    const { placer, rng } = village;
    for (let y = ARENA_MIN; y <= ARENA_MAX; y++) {
        for (let x = ARENA_MIN; x <= ARENA_MAX; x++) {
            const roll = rng();
            if (roll < 0.012) {
                placer.dress(pick(rng, SNOW_HEAPS), x, y, { type: LOC_NORMAL, kind: "snow" });
            } else if (roll < 0.02) {
                placer.dress(pick(rng, ICE_PATCHES), x, y, { type: LOC_NORMAL, kind: "ice" });
            } else if (roll < 0.032) {
                placer.solid(pick(rng, TREES), x, y, {
                    rotation: village.turn(),
                    gap: 3,
                    kind: "trees",
                });
            } else if (roll < 0.036) {
                placer.solid(ROCKS, x, y, { rotation: village.turn(), gap: 2, kind: "rocks" });
            } else if (roll < 0.039) {
                placer.solid(BOULDER, x, y, { rotation: village.turn(), gap: 2, kind: "boulders" });
            } else if (roll < 0.042) {
                placer.solid(pick(rng, ICE_MOUNDS), x, y, {
                    rotation: village.turn(),
                    gap: 2,
                    kind: "ice mounds",
                });
            }
        }
    }
}

// The arena's fence, and a snowy wood past it that goes on until the dark takes it
function placeBoundary(village: Village): void {
    const { ground, rng } = village;
    const fence = (x: number, y: number, rotation: number) => {
        ground.grid.locs.push({ id: FENCE, type: LOC_WALL, rotation, level: 0, x, y });
    };
    for (let along = ARENA_MIN; along <= ARENA_MAX; along++) {
        fence(along, ARENA_MIN, WALL_SOUTH);
        fence(along, ARENA_MAX, WALL_NORTH);
        fence(ARENA_MIN, along, WALL_WEST);
        fence(ARENA_MAX, along, WALL_EAST);
    }
    for (let y = 2; y < SIZE - 4; y++) {
        for (let x = 2; x < SIZE - 4; x++) {
            if (inArena(x, y) || rng() > 0.06) {
                continue;
            }
            const [edgeX, edgeY] = toEdge(x, y);
            const out = -Math.min(edgeX, edgeY);
            const id = rng() < 0.85 ? pick(rng, TREES) : ROCKS;
            const size = id === ROCKS ? 2 : 3;
            const clear =
                !inArena(x + size - 1, y) &&
                !inArena(x, y + size - 1) &&
                !inArena(x + size - 1, y + size - 1);
            // Thinner far out, where the camera only glimpses it
            if (clear && (out < 20 || rng() < 0.4) && ground.isClear(x, y, size, size)) {
                ground.place(
                    { id, type: LOC_NORMAL, rotation: Math.floor(rng() * 4), level: 0, x, y },
                    size,
                    size,
                );
            }
        }
    }
}

// Blocks what's shut in, keeps the green open, and dresses the ground last of all
function finish(village: Village): void {
    const { context, ground } = village;
    const level = ground.grid.levels[0];
    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
            if (!inArena(x, y)) {
                level.flags[x + y * SIZE] |= TILE_BLOCKED;
            }
        }
    }
    const rect = { x0: ARENA_MIN, y0: ARENA_MIN, x1: ARENA_MAX, y1: ARENA_MAX };
    const sealed = sealFrom(
        ground.grid,
        context.locs,
        [{ name: "the village", rect, from: START, maxSealed: MAX_SEALED }],
        { label: "Christmas Eve" },
    );
    assertReachable(sealed, POINTS, "Christmas Eve");
    for (let y = GREEN.y - GREEN_MARGIN; y < GREEN.y + GREEN.size + GREEN_MARGIN; y++) {
        for (let x = GREEN.x - GREEN_MARGIN; x < GREEN.x + GREEN.size + GREEN_MARGIN; x++) {
            const i = ground.tile(x, y);
            if (!byTree(x, y) && (!sealed.reached[0][i] || level.flags[i] & TILE_BLOCKED)) {
                throw new Error(`Christmas Eve: something solid on the green at ${x},${y}`);
            }
        }
    }
    dressGround(ground, { seed: 2417, density: 1, biomeDecor: () => SNOW_DECOR });
}

function buildDetail(context: BuildContext): GeneratedMap {
    const village = new Village(context);
    paintGround(village);
    paintPaths(village);
    placeGreen(village);
    placeWorkshop(village);
    placeGrove(village);
    placeYard(village);
    placeCamp(village);
    placeBoundary(village);
    dressArena(village);
    finish(village);
    const { ground } = village;
    return {
        grid: ground.grid,
        footprint: ground.footprint,
        roadTiles: new Uint8Array(SIZE * SIZE),
        lines: [],
        buildings: [],
        landmarks: [],
        passes: [],
        walkSlope: 12,
        caves: [],
        falls: [],
        waterfalls: [],
    };
}

export const CHRISTMAS_EVE: MapRecipe = {
    id: "christmas",
    mapX: MAP_X,
    mapY: MAP_Y,
    squaresX: SQUARES,
    squaresY: SQUARES,
    margin: MARGIN,
    spawn: START,
    build: (context) => buildDetail(context).grid,
    detail: buildDetail,
    points: POINTS,
};
