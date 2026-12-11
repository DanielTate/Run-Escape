import { MapDef, RaidRoomDef, RunEventDef, WaveDef } from "./types";
import { LUMBRIDGE_WAVES } from "./waves";

// What a raid's rooms are made of, the Theatre's and the Chambers of Xeric's

// A room's waves: a new one every WAVE_STEP seconds, WAVES_A_ROOM of them
const WAVE_STEP = 60;
const WAVES_A_ROOM = 5;

// A room's waves keep Lumbridge's pace for how far into the raid it is, over a run twice its
// length (room n starts at Lumbridge's wave 2.5n). Its three lists of who comes are spread over
// its five waves. `crowd` scales how many come (spawnRate, minAlive and maxAlive) for a hall whose
// enemies hurt more than the pace allows for.
export function roomWaves(room: number, enemies: WaveDef["enemies"][], crowd = 1): WaveDef[] {
    const first = Math.round(room * 2.5);
    return Array.from({ length: WAVES_A_ROOM }, (_, i) => {
        const pace = LUMBRIDGE_WAVES[Math.min(first + i, LUMBRIDGE_WAVES.length - 1)];
        const who =
            enemies[Math.min(Math.floor((i * enemies.length) / WAVES_A_ROOM), enemies.length - 1)];
        return {
            ...pace,
            start: i * WAVE_STEP,
            enemies: who,
            spawnRate: pace.spawnRate * crowd,
            minAlive: Math.round(pace.minAlive * crowd),
            maxAlive: Math.round(pace.maxAlive * crowd),
        };
    });
}

// Elites through the room, and a ring of its commonest enemy late on
export function roomEvents(elite: string, ring: string, count: number): RunEventDef[] {
    return [
        { at: 60, kind: "elite", enemyId: elite },
        { at: 150, kind: "elite", enemyId: elite },
        { at: 200, kind: "ring", enemyId: ring, count },
        { at: 240, kind: "elite", enemyId: elite },
    ];
}

// Every room's waves and events (and bosses), for what bakes a map's enemies and checks them
export function allOf(rooms: RaidRoomDef[]): Pick<MapDef, "waves" | "events"> {
    return {
        waves: rooms.flatMap((room) => room.waves),
        events: rooms.flatMap((room, i): RunEventDef[] => [
            ...room.events,
            ...(room.boss
                ? [
                      {
                          at: room.at,
                          kind: i === rooms.length - 1 ? ("finalBoss" as const) : ("boss" as const),
                          enemyId: room.boss,
                          hp: room.bossHp,
                      },
                  ]
                : []),
        ]),
    };
}
