import { CHAMBERS_OF_XERIC, COX_PLACES, CoxRoomId } from "../scaperune/maps/chambersOfXeric";
import { getRecipeArena } from "../scaperune/recipe";
import { allOf, roomEvents, roomWaves } from "./raidRooms";
import { RING_REST } from "./theatre";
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
    // The raid's first fodder, as the Theatre's blood spawn are: weak, and many
    hp: 8,
    damage: 2,
    speed: 2.1,
    radius: 0.45,
    xp: 8,
    sounds: { attack: 4787, hit: 4492, death: 4479 },
};

// ---- Tekton ----

// His swings: the wide one, its overhead crush, and enraged the wider, faster one
const TEKTON_SLASH = 7484;
const TEKTON_CRUSH = 7483;
const TEKTON_FURY = 7492;
// At his anvil, hammering
const TEKTON_ANVIL = 7473;
// His hits are the Theatre's first boss's (the Maiden's): the first raid boss, met at about level
// 20. How long a swing that hits nobody leaves him open (BossDef.guard): OSRS's flinch, kept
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
        damage: 4,
        windup: 1.2,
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
        damage: 6,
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
        damage: 6,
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
        damage: 3,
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
        damage: 3,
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
            at: [TEKTON_ANVIL_AT],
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

// ---- Vasa Nistirio ----

// Throwing, his teleport's charge, and sat siphoning a crystal (his crystal form's idle, 7567)
const VASA_THROW = 7410;
const VASA_TELEPORT = 7409;
const VASA_SIPHON = 7413;
// A thrown rock landing, and his crystal's beam
const VASA_ROCK = 1358;
const VASA_BEAM = 1323;
// How long he siphons a crystal for, if it's left standing (OSRS's 40 seconds, halved)
const VASA_SIPHON_SECONDS = 20;

// The four crystals on the pads in his room's corners (north-west, north-east, south-east,
// south-west: across from each is two on), and where he stands to siphon each, in from it on open
// floor, so his beam to it runs over the ways in to the crystal
const vasaRoom = COX_PLACES.rooms.find((room) => room.id === "vasa")!;
const VASA_CRYSTALS = [
    vasaRoom.at(3272, 5305),
    vasaRoom.at(3289, 5305),
    vasaRoom.at(3289, 5287),
    vasaRoom.at(3272, 5287),
];
const VASA_SPOTS = [
    vasaRoom.at(3276, 5298),
    vasaRoom.at(3286, 5297),
    vasaRoom.at(3286, 5293),
    vasaRoom.at(3276, 5293),
];

const VASA_ATTACKS: BossAttackDef[] = [
    {
        // A 3 by 3 rock where you stood
        name: "Boulder",
        kind: "ground",
        seq: VASA_THROW,
        damage: 4,
        windup: 1.4,
        cooldown: 0,
        range: 14,
        weight: 4,
        ground: { spots: [{ shape: "player" }], radius: 1.5, spotAnim: VASA_ROCK },
    },
    {
        name: "Boulder volley",
        kind: "ground",
        seq: VASA_THROW,
        damage: 3,
        windup: 1.6,
        cooldown: 6,
        range: 14,
        weight: 2,
        ground: {
            spots: [{ shape: "player" }, { shape: "scatter", count: 2, spread: 3 }],
            radius: 1.5,
            spotAnim: VASA_ROCK,
        },
    },
    {
        // On waking, and after each crystal he's drained dry: the whole room dragged to his side
        // (BossDef.retreat then), with the rocks to follow
        name: "Teleport",
        kind: "swing",
        seq: VASA_TELEPORT,
        castSpotAnim: VASA_BEAM,
        damage: 1,
        windup: 1.6,
        cooldown: 0,
        range: -1,
        radius: 40,
        weight: 0,
        onHit: { pull: 0, pullSeconds: 0.4, bind: 0.6, attack: "Falling rocks" },
        message: "Vasa Nistirio drags you to him! Get clear before the rocks fall!",
    },
    {
        // Round him, where he's just dragged everyone
        name: "Falling rocks",
        kind: "swing",
        damage: 8,
        windup: 2,
        cooldown: 0,
        range: -1,
        radius: 5.5,
        weight: 0,
        impact: { spots: [{ spotAnim: VASA_ROCK, fit: 4 }], shake: 0.3 },
    },
    {
        // To his crystal, over whoever's in his way
        name: "Stomp",
        kind: "surge",
        damage: 3,
        windup: 0,
        cooldown: 0,
        range: -1,
        weight: 0,
        speed: 4,
        radius: 2,
    },
    {
        // Borrowed from the Scarab Mages: a beam from him to his crystal that hurts to cross, so
        // the way to it is round
        name: "Siphon beam",
        kind: "tether",
        sound: -1,
        spotAnim: VASA_BEAM,
        damage: 3,
        windup: 0,
        cooldown: 0,
        range: 30,
        weight: 0,
        tether: {
            partner: "vasa_crystal",
            width: 0.8,
            seconds: VASA_SIPHON_SECONDS,
            interval: 1,
            warn: 1.2,
        },
    },
];

// What he siphons: ranged does under half, where OSRS's is immune to it (a ranger still has
// to break it)
const VASA_CRYSTAL: EnemyDef = {
    id: "vasa_crystal",
    name: "Glowing crystal",
    npcId: 7568,
    // The NPC's an invisible hitbox: the crystal's the cache's own, a 2 by 2 drawn over its pad
    locLook: { locId: 29757, scale: 1.8 },
    idleSeq: -1,
    walkSeq: -1,
    attackSeq: -1,
    deathSeq: -1,
    hp: 300,
    damage: 0,
    speed: 0,
    radius: 1.8,
    xp: 60,
    sounds: { attack: 3317, hit: 3836, death: 3847 },
    knockbackResist: 1,
    stationary: true,
    healthBar: true,
    protects: { styles: ["ranged"], damage: 0.4 },
};

const VASA: EnemyDef = {
    id: "vasa_nistirio",
    name: "Vasa Nistirio",
    npcId: 7566,
    idleSeq: 7416,
    walkSeq: 7411,
    attackSeq: VASA_THROW,
    deathSeq: 7415,
    hp: 4000,
    damage: 0,
    speed: 1.4,
    radius: 2,
    xp: 1200,
    sounds: { attack: 3317, hit: 3836, death: 3847 },
    knockbackResist: 1,
    spawnMessage: "Vasa Nistirio rises from the rocks!",
    boss: {
        attackInterval: 1.8,
        // His crystals are his trick, not a rage
        enrage: { at: 0, message: "Vasa Nistirio is enraged!" },
        retreat: {
            every: 5,
            at: VASA_SPOTS,
            walk: "Stomp",
            seconds: VASA_SIPHON_SECONDS,
            seq: VASA_SIPHON,
            heal: 0.006,
            attack: "Boulder",
            interval: 3,
            message: "Vasa Nistirio goes to siphon a crystal! Break it before he drains it!",
            summon: {
                enemyId: VASA_CRYSTAL.id,
                at: VASA_CRYSTALS,
                tether: "Siphon beam",
                // Challenge Mode: two at once on his third
                hardEvery: 3,
            },
            then: "Teleport",
        },
        attacks: VASA_ATTACKS,
    },
};

// ---- The Great Olm ----

// His head's attack, and his rise and his sink into the wall (skeleton 1661); his claws' idles
const OLM_ATTACK = 7339;
const OLM_RISE = 7335;
// Crystals falling (1340), acid (1354, as the Kourend's spit), the flame wall's flame (1351)
const CRYSTAL_FALL = 1340;
const ACID = 1354;
const FLAME = 1351;
const OLM_BRIGHT = 0.6;

const OLM_ATTACKS: BossAttackDef[] = [
    // What he does in every phase: what he spits at whoever he's looking at
    {
        name: "Crystal shards",
        kind: "pattern",
        seq: OLM_ATTACK,
        damage: 5,
        windup: 1,
        cooldown: 0,
        range: 60,
        weight: 4,
        pattern: {
            shape: "spread",
            count: 5,
            volleys: 2,
            interval: 0.5,
            speed: 8,
            range: 30,
            radius: 0.35,
            arc: 0.7,
            bright: OLM_BRIGHT,
        },
    },
    {
        name: "Magic orbs",
        kind: "pattern",
        seq: OLM_ATTACK,
        damage: 6,
        windup: 1.2,
        cooldown: 0,
        range: 60,
        weight: 3,
        pattern: {
            shape: "spread",
            count: 3,
            volleys: 3,
            interval: 0.7,
            speed: 4.5,
            range: 30,
            radius: 0.55,
            arc: 0.9,
            bright: OLM_BRIGHT,
        },
    },
    // Fire: a wall of flame round you with one way out, and a fireball
    {
        name: "Flame wall",
        kind: "pattern",
        power: "fire",
        seq: OLM_ATTACK,
        spotAnim: FLAME,
        damage: 9,
        windup: 1.4,
        cooldown: 6,
        range: 60,
        weight: 3,
        message: "Olm walls you in with fire! Get out through the gap!",
        pattern: {
            shape: "closing",
            count: 18,
            volleys: 1,
            // As the Theatre's closing rings: in and rested before another
            interval: 1.2 + 5 / 2.2 + RING_REST,
            speed: 2.2,
            range: 6,
            radius: 0.5,
            distance: 5,
            gap: 2,
            hold: 1.2,
            bright: OLM_BRIGHT,
        },
    },
    {
        name: "Burn with me",
        kind: "projectile",
        power: "fire",
        seq: OLM_ATTACK,
        spotAnim: 1352,
        damage: 7,
        windup: 1,
        cooldown: 4,
        range: 60,
        weight: 2,
        speed: 7,
    },
    // Acid: pools sprayed about the floor, and a trail of it behind whoever's dripping
    {
        name: "Acid spray",
        kind: "ground",
        power: "acid",
        seq: OLM_ATTACK,
        damage: 4,
        windup: 1.2,
        cooldown: 5,
        range: 60,
        weight: 3,
        ground: {
            spots: [{ shape: "scatter", count: 7, spread: 9 }],
            radius: 0.9,
            spotAnim: ACID,
            lingers: { seconds: 8, interval: 0.6, damage: 0.5 },
        },
    },
    {
        name: "Acid drip",
        kind: "ground",
        power: "acid",
        seq: OLM_ATTACK,
        damage: 4,
        windup: 0.6,
        cooldown: 6,
        range: 60,
        weight: 2,
        message: "Acid drips where you've been! Keep moving!",
        ground: {
            spots: [{ shape: "trail", ago: [0.5, 1, 1.5, 2, 2.5] }],
            radius: 0.8,
            spotAnim: ACID,
            lingers: { seconds: 6, interval: 0.6, damage: 0.5 },
        },
    },
    // Crystal: crystals falling on you one after another, and bombs that burst wide
    {
        name: "Falling crystals",
        kind: "ground",
        power: "crystal",
        seq: OLM_ATTACK,
        damage: 6,
        windup: 1,
        cooldown: 6,
        range: 60,
        weight: 3,
        chain: { times: 4, windup: 0.7 },
        message: "Crystals fall on you! Keep moving!",
        ground: { spots: [{ shape: "player" }], radius: 1, spotAnim: CRYSTAL_FALL },
    },
    {
        name: "Crystal bombs",
        kind: "ground",
        power: "crystal",
        seq: OLM_ATTACK,
        damage: 11,
        windup: 2.4,
        cooldown: 7,
        range: 60,
        weight: 2,
        ground: {
            spots: [{ shape: "scatter", count: 3, spread: 7 }],
            radius: 3.2,
            spotAnim: 1357,
        },
    },
    // His specials, in their order (OlmDef.specials), never picked otherwise
    {
        name: "Crystal burst",
        kind: "ground",
        damage: 12,
        windup: 2,
        cooldown: 0,
        range: -1,
        weight: 0,
        message: "Crystals grow under your feet! Step off them!",
        ground: { spots: [{ shape: "player" }], radius: 1.3, spotAnim: CRYSTAL_FALL },
    },
    {
        name: "Lightning",
        kind: "pattern",
        damage: 8,
        windup: 1.2,
        cooldown: 0,
        range: -1,
        weight: 0,
        message: "Lightning crosses the chamber! Find the gaps!",
        pattern: {
            shape: "wall",
            count: 14,
            volleys: 3,
            interval: 1.1,
            speed: 4.5,
            range: 30,
            radius: 0.45,
            gap: 2,
            spacing: 1.2,
            bright: 0.9,
        },
    },
    {
        // Solo, OSRS's portals throw you about unless you're on the one he makes: here, a bolt
        // that follows you and does nothing to whoever's standing in the portal's circle
        name: "Teleport portals",
        kind: "projectile",
        spotAnim: 1320,
        damage: 14,
        windup: 1.6,
        cooldown: 0,
        range: -1,
        weight: 0,
        speed: 3.2,
        homing: 0.08,
        message: "Olm opens a portal! Stand in it before his bolt reaches you!",
        ground: {
            spots: [{ shape: "scatter", count: 1, spread: 6, awayFrom: 3 }],
            radius: 1.6,
            safe: true,
        },
    },
    // While he sinks and swaps sides: crystals shaken down all over the floor
    {
        name: "Crystal rain",
        kind: "ground",
        damage: 7,
        windup: 1.2,
        cooldown: 0,
        range: -1,
        weight: 0,
        ground: {
            spots: [{ shape: "player" }, { shape: "scatter", count: 6, spread: 10 }],
            radius: 1.5,
            spotAnim: CRYSTAL_FALL,
        },
    },
    // The head alone: crystals all the while, and his life siphon to stand on
    {
        name: "Crystals from the ceiling",
        kind: "ground",
        power: "head",
        damage: 7,
        windup: 1.2,
        cooldown: 2,
        range: 60,
        weight: 3,
        ground: {
            spots: [{ shape: "player" }, { shape: "scatter", count: 3, spread: 9 }],
            radius: 1.5,
            spotAnim: CRYSTAL_FALL,
        },
    },
    {
        name: "Life siphon",
        kind: "ground",
        power: "head",
        damage: 3,
        windup: 1,
        cooldown: 8,
        range: 60,
        weight: 3,
        message: "Olm siphons life! Stand on his pools or he heals!",
        ground: {
            spots: [{ shape: "scatter", count: 2, spread: 7 }],
            radius: 1.2,
            spotAnim: 1320,
            smother: { seconds: 6, heal: 0.02 },
        },
    },
];

// His head and claws as the game draws them (GameView.drawOlm): the cache's locs in the wall, with
// him in them (animated) and without
export const OLM_WALL = {
    head: { up: 29881, empty: 29882 },
    left: { up: 29887, empty: 29888 },
    right: { up: 29884, empty: 29885 },
};

const OLM_HAND: Omit<EnemyDef, "id" | "name" | "npcId" | "idleSeq"> = {
    walkSeq: -1,
    attackSeq: -1,
    deathSeq: -1,
    // As it comes, not times the map's (Sim.riseOlm)
    hp: 9000,
    damage: 0,
    speed: 0,
    radius: 2,
    xp: 300,
    sounds: { attack: 3317, hit: 3836, death: 3847 },
    knockbackResist: 1,
    stationary: true,
    healthBar: true,
    unseen: true,
};

const OLM_CLAWS: EnemyDef[] = [
    // The one that clenches (OlmDef.clench)
    {
        ...OLM_HAND,
        id: "great_olm_left_claw",
        name: "Great Olm's left claw",
        npcId: 7555,
        idleSeq: 7351,
    },
    {
        ...OLM_HAND,
        id: "great_olm_right_claw",
        name: "Great Olm's right claw",
        npcId: 7553,
        idleSeq: 7355,
    },
];

const olmSides = COX_PLACES.olm.sides;

const GREAT_OLM: EnemyDef = {
    id: "great_olm",
    name: "Great Olm",
    npcId: 7554,
    idleSeq: 7336,
    walkSeq: 7336,
    attackSeq: OLM_ATTACK,
    deathSeq: 7383,
    hp: 8000,
    damage: 0,
    speed: 0,
    radius: 2.3,
    xp: 3000,
    sounds: { attack: 3317, hit: 3836, death: 3847 },
    knockbackResist: 1,
    stationary: true,
    unseen: true,
    spawnAt: [olmSides[0].head],
    spawnMessage: "The Great Olm rises!",
    boss: {
        attackInterval: 1.5,
        enrage: { message: "The Great Olm is enraged!" },
        olm: {
            left: "great_olm_left_claw",
            right: "great_olm_right_claw",
            sides: olmSides,
            frames: COX_PLACES.olm.frames,
            handPhases: 3,
            powers: ["fire", "acid", "crystal"],
            sink: {
                seconds: 7,
                attack: "Crystal rain",
                every: 1.6,
                message: "The Great Olm sinks into the wall! Crystals shake loose from above!",
            },
            specials: ["Crystal burst", "Lightning", "Teleport portals"],
            specialEvery: 9,
            clench: {
                share: 0.06,
                window: 5,
                seconds: 10,
                message: "The Great Olm clenches his left claw to protect it!",
            },
            riseMessage: "The Great Olm rises with the power of {power}!",
            headMessage: "The Great Olm's head is exposed! Kill it!",
        },
        attacks: OLM_ATTACKS,
    },
};

export const CHAMBERS_ENEMIES: EnemyDef[] = [
    SCAVENGER_BEAST,
    TEKTON,
    VASA,
    VASA_CRYSTAL,
    GREAT_OLM,
    ...OLM_CLAWS,
];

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
        // Its elites are big scavengers: the raid's first hall, as the Theatre's first has Nylocas
        events: roomEvents("scavenger_beast", "scavenger_beast", 24),
    }),
    room("tekton", "Tekton", HALL_SECONDS, { boss: "tekton", bossHp: 15000, par: 60 }),
    room("vasa", "Vasa Nistirio", HALL_SECONDS, {
        boss: "vasa_nistirio",
        bossHp: 20000,
        par: 90,
        roll: { floor: 2, kind: "combat" },
    }),
    {
        name: "The Great Olm",
        start: COX_PLACES.olm.arrive,
        arrive: COX_PLACES.olm.arrive,
        bossAt: olmSides[0].head,
        chamber: COX_PLACES.olm.chamber,
        at: HALL_SECONDS,
        waves: [],
        events: [],
        boss: "great_olm",
        bossHp: 30000,
        par: 240,
    },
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
