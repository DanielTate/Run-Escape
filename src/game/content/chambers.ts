import { CHAMBERS_OF_XERIC, COX_PLACES, CoxRoomId } from "../scaperune/maps/chambersOfXeric";
import { getRecipeArena } from "../scaperune/recipe";
import { allOf, roomEvents, roomWaves } from "./raidRooms";
import { BossAttackDef, EnemyDef, MapDef, RaidRoomDef } from "./types";

// The Chambers of Xeric (docs/design/chambers-of-xeric.md): its enemies, its bosses and its rooms.

// ---- Its enemies ----

const SCAVENGER_BEAST: EnemyDef = {
    id: "scavenger_beast",
    name: "Scavenger beast",
    npcId: 7548,
    idleSeq: 257,
    walkSeq: 254,
    attackSeq: 255,
    deathSeq: 7497,
    hp: 34,
    damage: 5,
    speed: 2.1,
    radius: 0.45,
    xp: 20,
    sounds: { attack: 4787, hit: 4492, death: 4479 },
};

// ---- Tekton ----

// His swings: the wide one, its overhead crush, and enraged the wider, faster one
const TEKTON_SLASH = 7484;
const TEKTON_CRUSH = 7483;
const TEKTON_FURY = 7492;
// At his anvil, hammering
const TEKTON_ANVIL = 7473;
// How long a swing that hits nobody leaves him open (BossDef.guard): OSRS's flinch, kept
const TEKTON_OPENS = 1.4;

// Where he goes back to: the tile in front of the anvil on his room's north rim
const tektonRoom = COX_PLACES.rooms.find((room) => room.id === "tekton")!;
const TEKTON_ANVIL_AT = tektonRoom.at(3280, 5300);

const TEKTON_ATTACKS: BossAttackDef[] = [
    {
        // Ahead of him and round to his right, as OSRS's: step out of it as it falls
        name: "Hammer",
        kind: "swing",
        seq: TEKTON_SLASH,
        damage: 7,
        windup: 1,
        cooldown: 0,
        range: 4,
        weight: 6,
        radius: 3.6,
        cone: 2,
        underRadius: 1.6,
        opens: TEKTON_OPENS,
    },
    {
        name: "Crush",
        kind: "swing",
        seq: TEKTON_CRUSH,
        damage: 11,
        windup: 1.5,
        cooldown: 5,
        range: 4,
        weight: 2,
        radius: 2.8,
        opens: TEKTON_OPENS * 1.5,
    },
    {
        // Enraged off his anvil: wider, quicker, and it hurts
        name: "Furious hammer",
        kind: "swing",
        seq: TEKTON_FURY,
        damage: 11,
        windup: 0.75,
        cooldown: 0,
        range: 4.5,
        weight: 10,
        radius: 4,
        cone: 2.8,
        underRadius: 1.8,
        enraged: true,
        opens: TEKTON_OPENS,
    },
    {
        // Back to his anvil, over whoever's in his way (BossDef.retreat)
        name: "Lumbering back",
        kind: "surge",
        damage: 6,
        windup: 0,
        cooldown: 0,
        range: -1,
        weight: 0,
        speed: 5,
        radius: 1.6,
    },
    {
        // Sparks off the anvil, at each player: two tiles away and they miss
        name: "Anvil sparks",
        kind: "ground",
        damage: 6,
        windup: 1.4,
        cooldown: 0,
        range: -1,
        weight: 0,
        ground: {
            spots: [{ shape: "player" }, { shape: "scatter", count: 1, spread: 3 }],
            radius: 1.5,
            spotAnim: 1369,
        },
    },
];

const TEKTON: EnemyDef = {
    id: "tekton",
    name: "Tekton",
    npcId: 7541,
    idleSeq: 7476,
    walkSeq: 7477,
    attackSeq: TEKTON_SLASH,
    deathSeq: -1,
    hp: 4000,
    damage: 0,
    speed: 1.6,
    radius: 1.6,
    xp: 1000,
    sounds: { attack: 3317, hit: 3836, death: 3847 },
    knockbackResist: 1,
    spawnMessage: "Tekton looks up from his anvil!",
    boss: {
        attackInterval: 1.6,
        // He enrages off his anvil (retreat), not off his hitpoints
        enrage: { at: 0, message: "Tekton is enraged!" },
        guard: { damage: 2, stun: 0 },
        retreat: {
            every: 10,
            at: TEKTON_ANVIL_AT,
            walk: "Lumbering back",
            seconds: 8,
            seq: TEKTON_ANVIL,
            heal: 0.012,
            attack: "Anvil sparks",
            interval: 2,
            fury: 5,
            message: "Tekton returns to his anvil to repair his hammer!",
        },
        attacks: TEKTON_ATTACKS,
    },
};

export const CHAMBERS_ENEMIES: EnemyDef[] = [SCAVENGER_BEAST, TEKTON];

// ---- Its rooms ----

// A floor's hall of scavengers: waves only, this long
const HALL_SECONDS = 240;

function room(id: CoxRoomId, name: string, at: number, rest: Partial<RaidRoomDef>): RaidRoomDef {
    const place = COX_PLACES.rooms.find((p) => p.id === id)!;
    return {
        name,
        start: place.arrive,
        arrive: place.arrive,
        bossAt: place.boss,
        chamber: place.chamber,
        at,
        waves: [],
        events: [],
        par: 60,
        ...rest,
    };
}

function hall(floor: number, at: number, rest: Partial<RaidRoomDef>): RaidRoomDef {
    const place = COX_PLACES.halls[floor];
    return {
        name: `Floor ${floor + 1}: the scavengers`,
        start: place.start,
        arrive: place.start,
        bossAt: place.start,
        chamber: place.chamber,
        at,
        waves: [],
        events: [],
        par: 60,
        ...rest,
    };
}

const COX_ROOMS: RaidRoomDef[] = [
    hall(0, HALL_SECONDS, {
        waves: roomWaves(0, [
            [{ id: "scavenger_beast", weight: 3 }],
            [
                { id: "scavenger_beast", weight: 3 },
                { id: "lizardman", weight: 1 },
            ],
            [
                { id: "scavenger_beast", weight: 2 },
                { id: "lizardman", weight: 2 },
                { id: "deathly_ranger", weight: 1 },
            ],
        ]),
        events: roomEvents("lizardman_brute", "scavenger_beast", 24),
    }),
    room("tekton", "Tekton", HALL_SECONDS, { boss: "tekton", bossHp: 15000, par: 60 }),
];

export const CHAMBERS_OF_XERIC_MAP: MapDef = {
    id: "chambers_of_xeric",
    name: "Chambers of Xeric",
    description:
        "**A raid under Mount Quidamortem.** Fight through each floor's scavengers, then its " +
        "rooms: bosses, and puzzles to solve under fire. The Great Olm waits at the bottom.\n\n" +
        "**Normal** rolls which rooms each floor has. **Challenge Mode** (hard) has them all, " +
        "tougher, with more of each boss's tricks.",
    // Olmlet
    iconObjId: 20851,
    arena: getRecipeArena(CHAMBERS_OF_XERIC),
    spawn: COX_ROOMS[0].start,
    difficulty: { hp: 3.75, damage: 2.7 },
    // Challenge Mode
    hard: { hp: 1.5, damage: 1.3, bullets: 1.5 },
    ...allOf(COX_ROOMS),
    raid: { rooms: COX_ROOMS, minWaveSeconds: 0, rolls: { combat: 2, puzzle: 1 } },
    finalBossWarning: "The chambers fall silent...",
    victoryText: "The Chambers of Xeric are complete!",
    music: "Massacre",
    scaperune: true,
    brightness: 1.1,
};
