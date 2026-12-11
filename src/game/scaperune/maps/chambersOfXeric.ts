import { Ground } from "../Ground";
import { SealRegion, assertReachable, sealFrom } from "../collision";
import { MAP_SQUARE_SIZE, TILE_BLOCKED } from "../format";
import type { GeneratedMap } from "../generator";
import { cutPrefab, rotatePrefab } from "../prefab";
import { isDoor } from "../prefabs";
import { BuildContext, MapPoint, MapRecipe } from "../recipe";

// The Chambers of Xeric, as a raid (MapDef.raid): every room of OSRS's Challenge Mode layout, cut
// from the raid's own templates in the cache (map squares 50 to 52, 80 to 89, a room to each 32 by
// 32 quadrant, on level 0, 1 or 2), and a hall a floor for its scavengers' waves, cut from the real
// caves under Kebos. Each is walled off in the dark: the sim takes the party between them.
//
// A row a floor: its hall, then its four rooms in a row of cells. The Great Olm's arena is the top
// row, its real chamber with more floor let in down its middle, so there's room to dodge.

const MAP_X = 80;
const MAP_Y = 168;
const MARGIN = 1;
const FLOOR_HEIGHT = 24;

// A room: a quadrant of the template, and its level
const ROOM = 32;
// Rooms stand in cells this big, with void between them
const CELL = 40;
// A floor's hall, as cut, and its row's height
const HALL_X = 120;
const HALL_Y = 100;
const ROW = HALL_Y + 8;
// Columns of floor let into the Olm's chamber, down its middle: a little more room to dodge, with
// both his walls still on screen from the middle (OSRS's floor is 10 across)
const OLM_WIDER = 4;
const OLM_X = 64 + OLM_WIDER;
const OLM_Y = 64;

const ARENA_X = 4 + HALL_X + 4 + 4 * CELL;
const ARENA_Y = 3 * ROW + OLM_Y + 4;
const SQUARES_X = Math.ceil(ARENA_X / MAP_SQUARE_SIZE) + MARGIN * 2;
const SQUARES_Y = Math.ceil(ARENA_Y / MAP_SQUARE_SIZE) + MARGIN * 2;
const SIZE_X = SQUARES_X * MAP_SQUARE_SIZE;
const SIZE_Y = SQUARES_Y * MAP_SQUARE_SIZE;
const ARENA_MIN = MARGIN * MAP_SQUARE_SIZE;

export type CoxRoomId =
    | "tekton"
    | "crabs"
    | "ice_demon"
    | "shamans"
    | "vanguards"
    | "thieving"
    | "vespula"
    | "tightrope"
    | "guardians"
    | "vasa"
    | "mystics"
    | "muttadiles";

// A room: its quadrant's south-west corner in the world, its level, and where in it (tiles from
// that corner) the party's brought in and its boss turns up. Every room's way in is the 2-wide gap
// in its south wall, at x 15 and 16.
type RoomCut = {
    x: number;
    y: number;
    plane: number;
    arrive: [x: number, y: number];
    boss: [x: number, y: number];
};

// The best-looking of each room's three layouts
const ROOMS: Record<CoxRoomId, RoomCut> = {
    // The anvil on the north rim, a ring of lava round the floor
    tekton: { x: 3264, y: 5280, plane: 1, arrive: [16, 5], boss: [16, 13] },
    crabs: { x: 3264, y: 5344, plane: 2, arrive: [16, 7], boss: [19, 15] },
    // The demon on his mound of ice, the braziers round its east rim
    ice_demon: { x: 3328, y: 5344, plane: 0, arrive: [12, 5], boss: [14, 16] },
    shamans: { x: 3264, y: 5248, plane: 0, arrive: [12, 7], boss: [15, 15] },
    vanguards: { x: 3264, y: 5312, plane: 0, arrive: [17, 9], boss: [15, 16] },
    thieving: { x: 3264, y: 5376, plane: 0, arrive: [16, 10], boss: [17, 15] },
    vespula: { x: 3264, y: 5312, plane: 1, arrive: [16, 3], boss: [13, 14] },
    tightrope: { x: 3264, y: 5344, plane: 1, arrive: [16, 3], boss: [14, 14] },
    guardians: { x: 3264, y: 5248, plane: 2, arrive: [16, 5], boss: [19, 17] },
    // A crystal on a pad in each corner
    vasa: { x: 3264, y: 5280, plane: 0, arrive: [16, 3], boss: [16, 15] },
    mystics: { x: 3264, y: 5248, plane: 1, arrive: [22, 9], boss: [17, 16] },
    muttadiles: { x: 3264, y: 5280, plane: 2, arrive: [17, 4], boss: [12, 10] },
};

// The floors' rooms in Challenge Mode's order
const FLOORS: CoxRoomId[][] = [
    ["tekton", "crabs", "ice_demon", "shamans"],
    ["vanguards", "thieving", "vespula", "tightrope"],
    ["guardians", "vasa", "mystics", "muttadiles"],
];

// A floor's hall: a rectangle of a real cave, HALL_X by HALL_Y once turned (a quarter turn
// clockwise for each of `turns`), and where in it the party starts and the teleporter stands
type HallCut = {
    x: number;
    y: number;
    plane: number;
    turns: number;
    start: [x: number, y: number];
    portal: [x: number, y: number];
};

// A mossy cave with a stream and brick bridges, under Kebos (world 1240, 9340). Floor 2 has it
// turned round. shortcut: one cave for all three floors; give 2 and 3 their own once one's found
// that's open enough for waves (Karuulm's, the Lizardman Caves' and the Catacombs' are corridors).
const MOSS_CAVE = { x: 1240, y: 9340, plane: 0 };
const HALLS: HallCut[] = [
    { ...MOSS_CAVE, turns: 0, start: [56, 14], portal: [47, 79] },
    { ...MOSS_CAVE, turns: 2, start: [63, 85], portal: [71, 19] },
    { ...MOSS_CAVE, turns: 0, start: [56, 14], portal: [47, 79] },
];

// The Olm's chamber: the 64 by 64 square of the template that holds it (level 0). Its floor runs
// x 3228 to 3237, between the alcoves he rises from, west (x 3220) and east (x 3238).
const OLM_SQUARE = { x: 3200, y: 5696 };
// Where the chamber's split, and the columns repeated to widen it
const OLM_SPLIT = 3232;
const OLM_FILL = { x: 3230, width: 4 };
// What isn't repeated with them: the barrier's ring, the steps and a rope, each one of a kind
const OLM_FILL_SKIPS = new Set([29879, 29778, 29996]);

type Rect = { x0: number; y0: number; x1: number; y1: number };
type Point = { x: number; y: number };

type RoomPlace = { id: CoxRoomId; rect: Rect; arrive: Point; boss: Point };
type HallPlace = { floor: number; rect: Rect; start: Point; portal: Point };

function placeRooms(): RoomPlace[] {
    return FLOORS.flatMap((rooms, floor) =>
        rooms.map((id, i) => {
            const x0 = ARENA_MIN + 4 + HALL_X + 4 + i * CELL + (CELL - ROOM) / 2;
            const y0 = ARENA_MIN + floor * ROW + (ROW - ROOM) / 2;
            const cut = ROOMS[id];
            return {
                id,
                rect: { x0, y0, x1: x0 + ROOM - 1, y1: y0 + ROOM - 1 },
                arrive: { x: x0 + cut.arrive[0], y: y0 + cut.arrive[1] },
                boss: { x: x0 + cut.boss[0], y: y0 + cut.boss[1] },
            };
        }),
    );
}

function placeHalls(): HallPlace[] {
    return HALLS.map((cut, floor) => {
        const x0 = ARENA_MIN + 4;
        const y0 = ARENA_MIN + floor * ROW + 4;
        return {
            floor,
            rect: { x0, y0, x1: x0 + HALL_X - 1, y1: y0 + HALL_Y - 1 },
            start: { x: x0 + cut.start[0], y: y0 + cut.start[1] },
            portal: { x: x0 + cut.portal[0], y: y0 + cut.portal[1] },
        };
    });
}

const PLACES = placeRooms();
const HALL_PLACES = placeHalls();

// The Olm's chamber in the grid, and his alcoves (the head's middle tile in each): he rises in one
// and swaps to the other
const OLM_RECT: Rect = {
    x0: ARENA_MIN + 4,
    y0: ARENA_MIN + 3 * ROW,
    x1: ARENA_MIN + 4 + OLM_X - 1,
    y1: ARENA_MIN + 3 * ROW + OLM_Y - 1,
};
// A tile of the real chamber, in the grid: the east half moves over by OLM_WIDER
function olmTile(x: number, y: number): Point {
    return {
        x: OLM_RECT.x0 + x - OLM_SQUARE.x + (x >= OLM_SPLIT ? OLM_WIDER : 0),
        y: OLM_RECT.y0 + y - OLM_SQUARE.y,
    };
}
// His frames in the wall, 8 by 5 as they stand, by the south-west tile of each (world): left in
// for the game to draw, with him in them or not (GameView.drawOlm, OLM_WALL)
const OLM_FRAMES = new Set([29882, 29885, 29888]);
const frame = (x: number, y: number) => {
    const at = olmTile(x, y);
    return { x: at.x + 4, y: at.y + 2.5 };
};
const OLM_FRAME_SIDES = [
    { rotation: 3, head: frame(3220, 5738), left: frame(3220, 5733), right: frame(3220, 5743) },
    { rotation: 1, head: frame(3238, 5738), left: frame(3238, 5743), right: frame(3238, 5733) },
];

// The middle of the floor's south rows, where the party comes in
const OLM_ARRIVE = {
    x: Math.round((olmTile(3228, 0).x + olmTile(3237, 0).x) / 2),
    y: olmTile(0, 5733).y,
};
// His two sides: the head's middle in its alcove, and his claws' in the frames either side of it
// (the left claw, the one that clenches, is south of the head on the west wall, north on the east)
const OLM_SIDES = [
    { head: olmTile(3222, 5740), left: olmTile(3222, 5735), right: olmTile(3222, 5745) },
    { head: olmTile(3242, 5740), left: olmTile(3242, 5745), right: olmTile(3242, 5735) },
];

const worldTile = (p: Point) => ({
    x: MAP_X * MAP_SQUARE_SIZE + p.x + 0.5,
    y: MAP_Y * MAP_SQUARE_SIZE + p.y + 0.5,
});
const worldRect = (r: Rect) => ({
    minX: MAP_X * MAP_SQUARE_SIZE + r.x0,
    minY: MAP_Y * MAP_SQUARE_SIZE + r.y0,
    maxX: MAP_X * MAP_SQUARE_SIZE + r.x1 + 1,
    maxY: MAP_Y * MAP_SQUARE_SIZE + r.y1 + 1,
});

// Where everything is in world tiles, for the raid's MapDef
export const COX_PLACES = {
    rooms: PLACES.map((place) => ({
        id: place.id,
        arrive: worldTile(place.arrive),
        boss: worldTile(place.boss),
        chamber: worldRect(place.rect),
        // A tile of the quadrant as the cache has it (world x, y) where it stands in the raid
        at: (x: number, y: number) => {
            const cut = ROOMS[place.id];
            return worldTile({ x: place.rect.x0 + x - cut.x, y: place.rect.y0 + y - cut.y });
        },
    })),
    halls: HALL_PLACES.map((place) => ({
        start: worldTile(place.start),
        teleporter: {
            x: MAP_X * MAP_SQUARE_SIZE + place.portal.x + 1,
            y: MAP_Y * MAP_SQUARE_SIZE + place.portal.y + 1,
        },
        chamber: worldRect(place.rect),
    })),
    olm: {
        arrive: worldTile(OLM_ARRIVE),
        sides: OLM_SIDES.map((side) => ({
            head: worldTile(side.head),
            left: worldTile(side.left),
            right: worldTile(side.right),
        })),
        // His frames: their middles in world tiles (not tile middles), and their rotation
        frames: OLM_FRAME_SIDES.map((side) => ({
            yaw: side.rotation * 512,
            head: {
                x: MAP_X * MAP_SQUARE_SIZE + side.head.x,
                y: MAP_Y * MAP_SQUARE_SIZE + side.head.y,
            },
            left: {
                x: MAP_X * MAP_SQUARE_SIZE + side.left.x,
                y: MAP_Y * MAP_SQUARE_SIZE + side.left.y,
            },
            right: {
                x: MAP_X * MAP_SQUARE_SIZE + side.right.x,
                y: MAP_Y * MAP_SQUARE_SIZE + side.right.y,
            },
        })),
        chamber: worldRect(OLM_RECT),
    },
};

const REGIONS: SealRegion[] = [
    ...HALL_PLACES.map((place) => ({
        name: `hall ${place.floor + 1}`,
        rect: place.rect,
        from: place.start,
        min: 2000,
    })),
    ...PLACES.map((place) => ({
        name: place.id,
        rect: place.rect,
        from: place.arrive,
        min: 100,
    })),
    { name: "olm", rect: OLM_RECT, from: OLM_ARRIVE, min: 300 },
];

const POINTS: MapPoint[] = [
    ...HALL_PLACES.flatMap((place) => [
        {
            name: `hall ${place.floor + 1} start`,
            ...place.start,
            region: `hall ${place.floor + 1}`,
        },
    ]),
    ...PLACES.flatMap((place) => [
        { name: `${place.id} arrival`, ...place.arrive, region: place.id },
        { name: `${place.id}'s boss`, ...place.boss, region: place.id },
    ]),
    { name: "olm arrival", ...OLM_ARRIVE, region: "olm" },
];

function inRect(rect: Rect, x: number, y: number): boolean {
    return x >= rect.x0 && y >= rect.y0 && x <= rect.x1 && y <= rect.y1;
}

function stampHall(ground: Ground, context: BuildContext, cut: HallCut, at: Rect): void {
    const [sizeX, sizeY] = cut.turns & 1 ? [HALL_Y, HALL_X] : [HALL_X, HALL_Y];
    const hall = rotatePrefab(
        cutPrefab(context.maps, cut.x, cut.y, sizeX, sizeY, { plane: cut.plane }),
        cut.turns,
        context.locs,
    );
    ground.stamp(hall, at.x0, at.y0, {
        // Doors off, and the one-tile things that block, which cut a cave into pieces
        skipLoc: (loc) => {
            const info = context.locs(loc.id);
            return (
                isDoor(context, loc) ||
                (loc.type >= 10 && info.sizeX * info.sizeY === 1 && info.clipType > 0)
            );
        },
        floor: "all",
        feather: 0,
        flatten: false,
        height: FLOOR_HEIGHT,
        anchor: Math.min(...hall.levels[0].heights),
    });
}

// The Olm's chamber: its west half, its east half moved over, and between them its middle
// columns again, as many times as it takes
function stampOlm(ground: Ground, context: BuildContext): void {
    const options = {
        floor: "all",
        feather: 0,
        flatten: true,
        height: FLOOR_HEIGHT,
        skipLoc: (loc: { id: number }) => OLM_FRAMES.has(loc.id),
    } as const;
    const { x, y } = OLM_SQUARE;
    const west = OLM_SPLIT - x;
    ground.stamp(cutPrefab(context.maps, x, y, west, OLM_Y), OLM_RECT.x0, OLM_RECT.y0, options);
    for (let i = 0; i < OLM_WIDER; i += OLM_FILL.width) {
        const fill = cutPrefab(context.maps, OLM_FILL.x, y, OLM_FILL.width, OLM_Y);
        ground.stamp(fill, OLM_RECT.x0 + west + i, OLM_RECT.y0, {
            ...options,
            skipLoc: (loc) => OLM_FILL_SKIPS.has(loc.id) || OLM_FRAMES.has(loc.id),
        });
    }
    const east = cutPrefab(context.maps, OLM_SPLIT, y, 64 - west, OLM_Y);
    ground.stamp(east, OLM_RECT.x0 + west + OLM_WIDER, OLM_RECT.y0, options);
}

function buildDetail(context: BuildContext): GeneratedMap {
    const ground = new Ground(SIZE_X, SIZE_Y);
    for (let y = 0; y <= SIZE_Y; y++) {
        for (let x = 0; x <= SIZE_X; x++) {
            ground.setHeight(x, y, FLOOR_HEIGHT);
        }
    }
    HALL_PLACES.forEach((place) => stampHall(ground, context, HALLS[place.floor], place.rect));
    for (const place of PLACES) {
        const cut = ROOMS[place.id];
        const room = cutPrefab(context.maps, cut.x, cut.y, ROOM, ROOM, { plane: cut.plane });
        ground.stamp(room, place.rect.x0, place.rect.y0, {
            floor: "all",
            feather: 0,
            flatten: true,
            height: FLOOR_HEIGHT,
        });
    }
    stampOlm(ground, context);

    // Only what the party can walk to from where they're brought in is open
    const sealed = sealFrom(ground.grid, context.locs, REGIONS, {
        outside: "block",
        label: "Chambers of Xeric",
    });
    assertReachable(sealed, POINTS, "Chambers of Xeric");
    const rects = [...HALL_PLACES.map((p) => p.rect), ...PLACES.map((p) => p.rect), OLM_RECT];
    // Nothing to see outside them
    for (let y = 0; y < SIZE_Y; y++) {
        for (let x = 0; x < SIZE_X; x++) {
            if (!rects.some((rect) => inRect(rect, x, y))) {
                const i = ground.tile(x, y);
                ground.level0.underlays[i] = 0;
                ground.level0.overlays[i] = 0;
                ground.level0.flags[i] |= TILE_BLOCKED;
            }
        }
    }
    return {
        grid: ground.grid,
        footprint: ground.footprint,
        roadTiles: new Uint8Array(SIZE_X * SIZE_Y),
        lines: [],
        buildings: [],
        landmarks: [],
        passes: [],
        walkSlope: 12,
        caves: [],
        falls: [],
        waterfalls: [],
        // Cut from the real raid and caves
        designed: rects,
    };
}

export const CHAMBERS_OF_XERIC: MapRecipe = {
    id: "chambers_of_xeric",
    mapX: MAP_X,
    mapY: MAP_Y,
    squaresX: SQUARES_X,
    squaresY: SQUARES_Y,
    margin: MARGIN,
    spawn: HALL_PLACES[0]?.start ?? PLACES[0].arrive,
    build: (context) => buildDetail(context).grid,
    detail: buildDetail,
    regions: REGIONS,
    points: POINTS,
};
