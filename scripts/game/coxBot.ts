// The balance bot's Chambers of Xeric puzzle rooms (RaidRoomDef.puzzle), as a person who knows
// them plays: the Ice demon's kindling from the saplings to the braziers, each icefiend headed for
// one caught on its way; the crabs' orb read ahead, and the crab it's to turn off held in the
// colour its crystal wants. It only moves (weapons fire on their own); once the puzzle's done the
// usual steering fights the boss. Nothing here touches the DOM or Node (the dev menu's Auto play
// runs it too).
import { type CrabsRoom, type Sim, TICKS_PER_SECOND } from "../../src/game/core/Sim";
import { findFreeSpot } from "../../src/game/core/world/Collision";
import { walkTo } from "./tombsBot";

type Point = { x: number; y: number };

// Hurt this badly, it leaves the puzzle to the usual steering a while, to fight off what's on it
const HURT = 0.35;
// An icefiend this near the brazier it's after is worth stepping over to
const FIEND_NEAR = 7;

// Each hero's errand: cutting kindling till it's full, or feeding it in till it's gone
const feeding = new WeakMap<Sim, Map<number, boolean>>();

export function coxMove(sim: Sim): Point | undefined {
    const puzzle = sim.raidPuzzle;
    const player = sim.player;
    if (!puzzle || player.hp < player.maxHp * HURT) {
        return undefined;
    }
    if (puzzle.kind === "crabs") {
        return crabsMove(sim, puzzle);
    }
    const cold = sim.cold;
    const info = sim.iceDemonInfo;
    if (!cold || !info) {
        return undefined;
    }
    const tick = sim.tick;
    const { kindling } = puzzle.def;
    const burn = kindling.burn * TICKS_PER_SECOND;
    const most = kindling.most * TICKS_PER_SECOND;
    // An icefiend nearly at its brazier: after it
    for (const enemy of sim.enemies) {
        const goal = enemy.goal;
        if (enemy.dead || !goal || enemy.def.id !== puzzle.def.icefiends.enemyId) {
            continue;
        }
        if (Math.hypot(enemy.x - goal.x, enemy.y - goal.y) < FIEND_NEAR) {
            return near(sim, enemy.x, enemy.y, 1);
        }
    }
    let errands = feeding.get(sim);
    if (!errands) {
        errands = new Map();
        feeding.set(sim, errands);
    }
    const hero = sim.heroes.findIndex((h) => h.player === player);
    let feed = errands.get(hero) ?? false;
    if (info.kindling >= info.carry) {
        feed = true;
    } else if (info.kindling === 0) {
        feed = false;
    }
    errands.set(hero, feed);
    // The brazier to feed: the one that runs out soonest of those with room for more
    const open = cold.braziers.filter((b) => Math.max(b.litUntil, tick) + burn - tick <= most);
    const soonest = (open.length > 0 ? open : cold.braziers).reduce((a, b) =>
        b.litUntil < a.litUntil ? b : a,
    );
    if (feed) {
        return near(sim, soonest.midX, soonest.midY, 1.6);
    }
    // To the sapling nearest the braziers, for the shortest way back
    const midX = cold.braziers.reduce((sum, b) => sum + b.midX, 0) / cold.braziers.length;
    const midY = cold.braziers.reduce((sum, b) => sum + b.midY, 0) / cold.braziers.length;
    const sapling = puzzle.def.saplings.reduce((a, b) =>
        Math.hypot(b.x - midX, b.y - midY) < Math.hypot(a.x - midX, a.y - midY) ? b : a,
    );
    return near(sim, sapling.x, sapling.y, 1.1);
}

// The crabs: by the crab the orb's to turn off first (or once it's past, the next orb's) once it
// shows the colour that crystal wants (standing there holds it), and just out of its reach till
// then, so it cycles on
function crabsMove(sim: Sim, puzzle: CrabsRoom): Point | undefined {
    const path = sim.crabsNextPath;
    if (puzzle.done || path?.crab === undefined) {
        return undefined;
    }
    const crab = puzzle.crabs[path.crab];
    const reach = puzzle.def.crabs.reach;
    if (crab.colour === puzzle.def.crystals[path.crab].wants) {
        return near(sim, crab.x, crab.y, reach * 0.6);
    }
    const player = sim.player;
    const away = Math.hypot(player.x - crab.x, player.y - crab.y);
    if (away > reach + 0.4 && away < reach + 2) {
        return { x: 0, y: 0 };
    }
    return toward(sim, crab.x, crab.y, reach + 1);
}

// To open ground beside x, y (a sapling's or a brazier's tile is solid), on the bot's side of it
function near(sim: Sim, x: number, y: number, off: number): Point {
    const player = sim.player;
    const dx = player.x - x;
    const dy = player.y - y;
    const length = Math.hypot(dx, dy) || 1;
    if (length <= off + 0.3) {
        return { x: 0, y: 0 };
    }
    return toward(sim, x, y, off);
}

// To open ground off tiles from x, y, on the bot's side of it
function toward(sim: Sim, x: number, y: number, off: number): Point {
    const player = sim.player;
    const dx = player.x - x;
    const dy = player.y - y;
    const length = Math.hypot(dx, dy) || 1;
    const spot = findFreeSpot(
        sim.grid,
        x + (dx / length) * off,
        y + (dy / length) * off,
        player.radius,
        (tx, ty) => !sim.grid.isSolid(tx, ty),
    );
    return walkTo(sim, spot.x, spot.y);
}
