// Compares the balance bot at another commit with the bot in this checkout: both play the same
// maps, adventurers and seeds with simulate-run.ts, and it prints, by map and adventurer, how each
// did and what killed it, flagging what got worse. For changing the bot's play
// (scripts/game/botSteer.ts) without making it worse anywhere.
//
//   bun run tsx scripts/dev/compare-bots.ts --maps morytania --env "META=max ARMOURY=max"
//   bun run tsx scripts/dev/compare-bots.ts --ref release-0.39.0 --maps lumbridge,barrows --seeds 6
//   bun run tsx scripts/dev/compare-bots.ts --maps barrows --json > compare.json
//
// Options:
//   --ref <commit>        the bot to compare with (release-0.39.0 by default)
//   --maps <a,b>          maps, one process each per bot (lumbridge by default)
//   --characters <a,b>    adventurers (warrior,wizard,ranger by default: one of each style)
//   --seeds <n>           seeds each (5 by default; a bot change wants 5 or more, as 3 is noisy)
//   --env "<A=1 B=2>"     simulate-run.ts's settings for both (META=max ARMOURY=max for a later map)
//   --jobs <n>            processes at once (all the machine's cores but two by default): each
//                         adventurer's seed is played on its own, as one process would play it
//   --json                the numbers as JSON on stdout, for agents
//
// Each metric is old → new, marked + when clearly better, ! when clearly worse (by more than twice
// the two bots' standard errors together), ~ when the difference is within the seeds' noise. A
// bot change should leave no !, and more seeds turn ~ into one or the other.
//
// Only scripts/game/ is taken from --ref (into a folder there that's removed after): the game's
// code is this checkout's for both, so what differs is the bot's play, not the game. The old bot's
// runs are kept in caches/bot-compare/ for the same settings: delete it after changing the game.
// To try the new bot with other numbers, --env 'BOT_TUNE={"engagePack":3}' (botSteer.ts tuning).
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";

type Args = {
    ref: string;
    maps: string[];
    characters: string[];
    seeds: number;
    env: Record<string, string>;
    json: boolean;
    jobs: number;
};

function parseArgs(argv: string[]): Args {
    const args: Args = {
        ref: "release-0.39.0",
        maps: ["lumbridge"],
        characters: ["warrior", "wizard", "ranger"],
        seeds: 5,
        env: {},
        json: false,
        // Leaves a couple of cores for the rest of the machine
        jobs: Math.max(1, availableParallelism() - 2),
    };
    for (let i = 0; i < argv.length; i++) {
        const flag = argv[i];
        const value = () => argv[++i] ?? fail(`${flag} needs a value`);
        if (flag === "--ref") {
            args.ref = value();
        } else if (flag === "--maps") {
            args.maps = value().split(",");
        } else if (flag === "--characters") {
            args.characters = value().split(",");
        } else if (flag === "--seeds") {
            args.seeds = Number(value());
            if (!(args.seeds > 0)) {
                fail("--seeds takes a number over 0");
            }
        } else if (flag === "--env") {
            for (const pair of value().split(/\s+/).filter(Boolean)) {
                const [key, ...rest] = pair.split("=");
                args.env[key] = rest.join("=");
            }
        } else if (flag === "--jobs") {
            args.jobs = Number(value());
            if (!(args.jobs >= 1)) {
                fail("--jobs takes a number from 1");
            }
        } else if (flag === "--json") {
            args.json = true;
        } else {
            fail(`Unknown option ${flag} (see the top of scripts/dev/compare-bots.ts)`);
        }
    }
    return args;
}

function fail(message: string): never {
    console.error(message);
    process.exit(2);
}

// One run's line from simulate-run.ts, and what hurt it in its last 30 seconds if it died
type Run = {
    character: string;
    seed: number;
    end: "won" | "died" | "timed out";
    seconds: number;
    level: number;
    kills: number;
    coins: number;
    caskets: number;
    stuck: number;
    killedBy: Record<string, number>;
};

const RUN_LINE =
    /^(\w+) seed (\d+): (VICTORY|died|timed out) at (\d+):(\d+), level (\d+), (\d+) kills, (\d+) coins, (\d+) caskets.*stuck (\d+)s/;
const DEATH_LINE = /^ {2}damage taken in the last 30s: (.*)$/;

function parseRuns(output: string): Run[] {
    const runs: Run[] = [];
    // A death's damage line comes before or after its run's line, depending on the mode: it
    // belongs to the nearest run of that adventurer that died and has none yet
    let pending: Record<string, number> | undefined;
    for (const line of output.split("\n")) {
        const run = RUN_LINE.exec(line);
        const death = DEATH_LINE.exec(line);
        if (death) {
            const hurt: Record<string, number> = {};
            for (const part of death[1].split(", ")) {
                const at = part.lastIndexOf(" ");
                hurt[part.slice(0, at).replace(" (elite)", "")] =
                    (hurt[part.slice(0, at).replace(" (elite)", "")] ?? 0) +
                    Number(part.slice(at + 1));
            }
            const last = runs[runs.length - 1];
            if (last && last.end === "died" && Object.keys(last.killedBy).length === 0) {
                last.killedBy = hurt;
            } else {
                pending = hurt;
            }
        } else if (run) {
            const end = run[3] === "VICTORY" ? "won" : (run[3] as "died" | "timed out");
            runs.push({
                character: run[1],
                seed: Number(run[2]),
                end,
                seconds: Number(run[4]) * 60 + Number(run[5]),
                level: Number(run[6]),
                kills: Number(run[7]),
                coins: Number(run[8]),
                caskets: Number(run[9]),
                stuck: Number(run[10]),
                killedBy: end === "died" && pending ? pending : {},
            });
            pending = undefined;
        }
    }
    return runs;
}

// The ref's scripts/game/, in a folder inside it, so what it imports from outside (the game's
// src/, scripts/cache/) is this checkout's: one level further up, so those imports are rewritten
function exportRef(name: string): { dir: string; ref: string } {
    // A release branch is often only the remote's in a clone
    const ref = [name, `origin/${name}`].find((candidate) => {
        try {
            execFileSync("git", ["rev-parse", "--verify", "--quiet", candidate], {
                stdio: "ignore",
            });
            return true;
        } catch {
            return false;
        }
    });
    if (!ref) {
        fail(`No commit ${name} or origin/${name}: git fetch, or give --ref`);
    }
    const sha = execFileSync("git", ["rev-parse", "--short", ref], { encoding: "utf8" }).trim();
    const dir = join("scripts", "game", `.bot-${sha}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const files = execFileSync("git", ["ls-tree", "--name-only", ref, "scripts/game/"], {
        encoding: "utf8",
    })
        .split("\n")
        .filter((f) => f.endsWith(".ts"));
    for (const file of files) {
        const text = execFileSync("git", ["show", `${ref}:${file}`], { encoding: "utf8" });
        writeFileSync(
            join(dir, file.slice("scripts/game/".length)),
            // Everything it imports from outside scripts/game/ is a level further up
            text.replace(/(from |import\()"\.\.\//g, '$1"../../'),
        );
    }
    return { dir, ref };
}

// simulate-run.ts plays its runs one after another, so they're split: a process for each
// adventurer and seed (FROM= is its first seed), at most --jobs at once over every map and both
// bots. Each run is its own seed's whatever process plays it, so the output, put back in the
// order one process prints it (adventurer by adventurer, seed by seed), is the same.
function play(script: string, map: string, args: Args): Promise<string> {
    const first = Number(args.env.FROM ?? 1);
    const seeds = Array.from({ length: args.seeds }, (_, i) => first + i);
    // The gauntlet's runs are seeds only: it plays its own adventurers
    const characters = args.env.GAUNTLET === "1" ? [args.characters.join(",")] : args.characters;
    const units = characters.flatMap((character) =>
        seeds.map((seed) => () => playOne(script, map, args, character, seed)),
    );
    return Promise.all(units.map((unit) => slot(args.jobs, unit))).then((outs) => outs.join(""));
}

function playOne(
    script: string,
    map: string,
    args: Args,
    characters: string,
    seed: number,
): Promise<string> {
    return new Promise((resolve, reject) => {
        const child = spawn("bun", ["run", "tsx", script, characters, "1"], {
            env: { ...process.env, ...args.env, MAP: map, FROM: String(seed) },
        });
        let out = "";
        child.stdout.on("data", (chunk) => (out += chunk));
        child.stderr.on("data", (chunk) => (out += chunk));
        child.on("error", reject);
        child.on("close", (code) =>
            code === 0
                ? resolve(out)
                : reject(
                      new Error(
                          `${script} on ${map}, ${characters} seed ${seed}: exit ${code}\n${out}`,
                      ),
                  ),
        );
    });
}

// At most `jobs` processes at once, the rest waiting their turn
let running = 0;
const waiting: (() => void)[] = [];
function slot<T>(jobs: number, task: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        const start = () => {
            running++;
            task()
                .then(resolve, reject)
                .finally(() => {
                    running--;
                    waiting.shift()?.();
                });
        };
        if (running < jobs) {
            start();
        } else {
            waiting.push(start);
        }
    });
}

// The old bot's runs only change with its commit and the settings, so they're kept in
// caches/bot-compare/ (gitignored) and played again only for something new. BOT_TUNE is the new
// bot's, so it's left out of the key.
function playOld(dir: string, ref: string, map: string, args: Args): Promise<string> {
    const sha = execFileSync("git", ["rev-parse", ref], { encoding: "utf8" }).trim();
    const env = Object.entries(args.env)
        .filter(([key]) => key !== "BOT_TUNE")
        .map(([k, v]) => `${k}=${v}`)
        .sort()
        .join(" ");
    const key = `${sha}|${map}|${args.characters.join(",")}|${args.seeds}|${env}`;
    const file = join(
        "caches",
        "bot-compare",
        `${createHash("sha1").update(key).digest("hex")}.txt`,
    );
    if (existsSync(file)) {
        return Promise.resolve(readFileSync(file, "utf8"));
    }
    return play(join(dir, "simulate-run.ts"), map, args).then((out) => {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, out);
        return out;
    });
}

type Summary = {
    runs: number;
    won: number;
    timedOut: number;
    seconds: number;
    level: number;
    kills: number;
    coins: number;
    caskets: number;
    stuck: number;
    // Damage in deaths' last 30 seconds, added up, by enemy
    killedBy: Record<string, number>;
    // Each metric's standard error over the runs (wins and full time as shares of the runs), to
    // tell a real change from a seed's luck
    error: Record<string, number>;
};

// A run's value for a metric: wins and full time 1 or 0, so their mean is a share
function value(run: Run, key: string): number {
    return key === "won"
        ? Number(run.end === "won")
        : key === "timedOut"
          ? Number(run.end === "timed out")
          : (run[key as keyof Run] as number);
}

function standardError(values: number[]): number {
    if (values.length < 2) {
        return 0;
    }
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1);
    return Math.sqrt(variance / values.length);
}

function summarise(runs: Run[]): Summary {
    const mean = (key: keyof Run) =>
        runs.length ? runs.reduce((sum, run) => sum + (run[key] as number), 0) / runs.length : 0;
    const killedBy: Record<string, number> = {};
    for (const run of runs) {
        for (const [enemy, amount] of Object.entries(run.killedBy)) {
            killedBy[enemy] = (killedBy[enemy] ?? 0) + amount;
        }
    }
    return {
        runs: runs.length,
        won: runs.filter((r) => r.end === "won").length,
        timedOut: runs.filter((r) => r.end === "timed out").length,
        seconds: Math.round(mean("seconds")),
        level: Math.round(mean("level") * 10) / 10,
        kills: Math.round(mean("kills")),
        coins: Math.round(mean("coins")),
        caskets: Math.round(mean("caskets") * 10) / 10,
        stuck: Math.round(mean("stuck") * 10) / 10,
        killedBy,
        error: Object.fromEntries(
            METRICS.map(({ key }) => [key, standardError(runs.map((run) => value(run, key)))]),
        ),
    };
}

// How a metric moved: clearly better or worse (by more than twice the two runs' spread together,
// counting wins and full time as shares), or within the seeds' noise
type Change = "better" | "worse" | "noise" | "same";
function change(before: Summary, after: Summary, metric: (typeof METRICS)[number]): Change {
    const share = metric.key === "won" || metric.key === "timedOut";
    const a = share
        ? (before[metric.key] as number) / Math.max(1, before.runs)
        : (before[metric.key] as number);
    const b = share
        ? (after[metric.key] as number) / Math.max(1, after.runs)
        : (after[metric.key] as number);
    if (a === b) {
        return "same";
    }
    const noise = 2 * Math.hypot(before.error[metric.key], after.error[metric.key]);
    if (Math.abs(b - a) <= noise) {
        return "noise";
    }
    return (metric.lowerIsBetter ? b < a : b > a) ? "better" : "worse";
}

// After each number: clearly better, clearly worse, or a difference within the seeds' noise
const MARKS: Record<Change, string> = { better: "+", worse: "!", noise: "~", same: " " };

// Higher is better for all but stuck
const METRICS: { key: keyof Summary; label: string; lowerIsBetter?: boolean }[] = [
    { key: "won", label: "wins" },
    { key: "timedOut", label: "full time" },
    { key: "seconds", label: "survived s" },
    { key: "level", label: "level" },
    { key: "kills", label: "kills" },
    { key: "coins", label: "coins" },
    { key: "caskets", label: "caskets" },
    { key: "stuck", label: "stuck s", lowerIsBetter: true },
];

async function main(): Promise<void> {
    const args = parseArgs(process.argv.slice(2));
    const log = args.json ? console.error : console.log;
    const { dir, ref } = exportRef(args.ref);
    log(
        `Old bot: ${ref} (${dir}); new: this checkout. ${args.seeds} seeds each, ${args.jobs} at once.`,
    );
    try {
        const started = performance.now();
        const outputs = await Promise.all(
            args.maps.flatMap((map) => [
                playOld(dir, ref, map, args).then((out) => ({
                    map,
                    bot: "old",
                    out,
                })),
                play("scripts/game/simulate-run.ts", map, args).then((out) => ({
                    map,
                    bot: "new",
                    out,
                })),
            ]),
        );
        const report = args.maps.map((map) => {
            const runsOf = (bot: string) =>
                parseRuns(outputs.find((o) => o.map === map && o.bot === bot)!.out);
            const oldRuns = runsOf("old");
            const newRuns = runsOf("new");
            const rows = ["all", ...args.characters].map((character) => {
                const pick = (runs: Run[]) =>
                    character === "all" ? runs : runs.filter((r) => r.character === character);
                const before = summarise(pick(oldRuns));
                const after = summarise(pick(newRuns));
                const changes = Object.fromEntries(
                    METRICS.map((metric) => [metric.label, change(before, after, metric)]),
                );
                const worse = METRICS.filter((m) => changes[m.label] === "worse").map(
                    (m) => m.label,
                );
                return { character, before, after, changes, worse };
            });
            return { map, env: args.env, rows };
        });
        if (args.json) {
            console.log(JSON.stringify({ ref, seeds: args.seeds, report }, null, 2));
            return;
        }
        console.log(
            "\nEach is old → new: + clearly better, ! clearly worse (more than twice the runs' " +
                "spread), ~ within the seeds' noise.",
        );
        for (const { map, rows } of report) {
            console.log(
                `\n${map} ${Object.entries(args.env)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(" ")}`,
            );
            console.log(
                "  " +
                    "".padEnd(10) +
                    METRICS.map(({ label }) => label.padStart(18)).join("") +
                    "  worse",
            );
            for (const { character, before, after, changes, worse } of rows) {
                console.log(
                    "  " +
                        character.padEnd(10) +
                        METRICS.map(({ key, label }) =>
                            `${before[key]} → ${after[key]} ${MARKS[changes[label]]}`.padStart(20),
                        ).join("") +
                        "  " +
                        (worse.length ? worse.join(", ") : "-"),
                );
            }
            for (const { character, before, after } of rows.filter((r) => r.character !== "all")) {
                const top = (by: Record<string, number>) =>
                    Object.entries(by)
                        .sort((a, b) => b[1] - a[1])
                        .slice(0, 4)
                        .map(([enemy, amount]) => `${enemy} ${amount}`)
                        .join(", ") || "-";
                console.log(
                    `  ${character} killed by: old ${top(before.killedBy)} | new ${top(after.killedBy)}`,
                );
            }
        }
        log(
            `\nDone in ${Math.round((performance.now() - started) / 1000)} s. --json for the data.`,
        );
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
