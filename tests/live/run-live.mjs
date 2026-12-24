/**
 * Live test of [Grainserver] Legendary Action Reminder on a private Foundry instance managed by FoundryKeeper's fk-live tool
 * (Adam-PC: ~/Documents/FoundryKeeper/live-test). Needs no LegendKeeper access.
 *
 *   node tests/live/run-live.mjs [instance=lr1]
 *
 * Creates the instance on first use (a copy of the test world, with the FoundryKeeper module removed so
 * nothing talks to LegendKeeper), links this checkout in as the legendary-reminder module, holds the instance's
 * test lock, runs the checks in a headless Chrome as GM user claude2, then stops the server again.
 * For Foundry v14, set FK_LIVE_HOME to the v14 home (live-test-v14).
 *
 * Env: FK_LIVE_HOME, FOUNDRY_USER (default claude2), HEADED=1, KEEP_UP=1 (leave the server running),
 *      EXPECT_FOUNDRY / EXPECT_DND5E (exact versions the instance must be running, e.g. 14.371 / 6.1.2),
 *      SHOTS (screenshot folder, default <FK_LIVE_HOME>/legendary-reminder-shots).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = resolve(HERE, "../..");
const HOME = resolve(process.env.FK_LIVE_HOME ?? join(homedir(), "Documents/FoundryKeeper/live-test"));
const FK = join(HOME, "repo/tools/live/fk-live.mjs");
const NAME = process.argv[2] ?? "lr1";
const INST = join(HOME, "instances", NAME);
const SHOTS = resolve(process.env.SHOTS ?? join(HOME, "legendary-reminder-shots"));
const USER = process.env.FOUNDRY_USER ?? "claude2";
const win = process.platform === "win32";

const fk = (...args) => {
  const r = spawnSync(process.execPath, [FK, ...args], { stdio: "inherit", env: process.env });
  if (r.status !== 0) throw new Error(`fk-live ${args.join(" ")} failed (${r.status})`);
};
function link(target, at) {
  try { if (lstatSync(at)) rmSync(at, { recursive: false, force: true }); } catch {}
  symlinkSync(resolve(target), at, win ? "junction" : "dir");
}

// 1. Instance: create once, swap FoundryKeeper out for this module.
if ( !existsSync(join(INST, "instance.json")) ) fk("init", NAME);
const fkLink = join(INST, "Data/modules/foundrykeeper");
try { if (lstatSync(fkLink)) rmSync(fkLink, { recursive: false, force: true }); } catch {}
link(MODULE_DIR, join(INST, "Data/modules/legendary-reminder"));
const meta = JSON.parse(readFileSync(join(INST, "instance.json"), "utf8"));
const URL_ = `http://127.0.0.1:${meta.port}`;

// 2. Lock (same format as fk-live, so `fk-live down` and the idle timer respect it).
const lockFile = join(INST, "test.lock");
try { writeFileSync(lockFile, `legendary-reminder live test pid ${process.pid} ${new Date().toISOString()}\n`, { flag: "wx" }); }
catch (e) {
  if (e.code !== "EEXIST") throw e;
  const pid = Number(/pid (\d+)/.exec(readFileSync(lockFile, "utf8"))?.[1]);
  let alive = false; try { process.kill(pid, 0); alive = true; } catch {}
  if (alive) { console.error(`instance ${NAME} is in use: ${readFileSync(lockFile, "utf8")}`); process.exit(1); }
  writeFileSync(lockFile, `legendary-reminder live test pid ${process.pid} ${new Date().toISOString()}\n`);
}
let cleaned = false;
const cleanUp = () => {
  if ( cleaned ) return; cleaned = true;
  rmSync(lockFile, { force: true });
  if ( process.env.KEEP_UP ) { console.log("KEEP_UP set: server left running (stop with fk-live down)"); return; }
  // Only our own instance: `fk-live down` would also stop other threads' idle ones.
  try { fk("stop", NAME); } catch (e) { console.error(e.message); }
};
process.on("exit", cleanUp);
process.on("SIGINT", () => process.exit(130));

// 3. Run.
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

let browser;
try {
  fk("start", NAME);
  mkdirSync(SHOTS, { recursive: true });
  const { chromium } = await import(pathToFileURL(join(HOME, "node_modules/playwright-core/index.mjs")).href);
  browser = await chromium.launch({ channel: "chrome", headless: !process.env.HEADED,
    args: ["--enable-gpu", "--ignore-gpu-blocklist"] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const errors = [];
  let phase = "login";
  page.on("pageerror", e => errors.push(`[${phase}] ${e.stack ?? e}`));
  page.on("console", m => { if ( (m.type() === "error") && /legendary-reminder/i.test(m.text()) ) errors.push(m.text()); });
  // Foundry and dnd5e log deprecated API use as warnings whose stack names the calling script.
  const deprecations = [];
  page.on("console", m => {
    if ( m.type() !== "warning" || !/deprecat|backwards-compatible|since version/i.test(m.text()) ) return;
    deprecations.push({ ours: /modules\/legendary-reminder\//i.test(`${m.text()} ${m.location()?.url ?? ""}`), text: `[${phase}] ${m.text()}` });
  });

  const login = async () => {
    await page.goto(`${URL_}/join`);
    // v13 names the field userid, v14 userId.
    await page.selectOption('select[name="userid"], select[name="userId"]', { label: USER });
    await page.click('button[name="join"]');
    await page.waitForFunction(() => window.game?.ready === true, null, { timeout: 120000 });
  };
  await login();

  const MOD = "legendary-reminder";
  const needsReload = await page.evaluate(async MOD => {
    const conf = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration"));
    if ( conf[MOD] === true && !conf.foundrykeeper ) return false;
    await game.settings.set("core", "moduleConfiguration", { ...conf, [MOD]: true, foundrykeeper: false });
    return true;
  }, MOD);
  if ( needsReload ) { await page.waitForTimeout(1000); await login(); }
  const versions = await page.evaluate(MOD => ({
    foundry: game.version, dnd5e: game.system.version, active: game.modules.get(MOD)?.active,
    title: game.modules.get(MOD)?.title,
    settings: [game.settings.get(MOD, "enabled"), game.settings.get(MOD, "lairEnabled")],
  }), MOD);
  console.log("versions", versions);
  if ( process.env.EXPECT_FOUNDRY ) check(`runs on Foundry ${process.env.EXPECT_FOUNDRY}`, versions.foundry === process.env.EXPECT_FOUNDRY, versions.foundry);
  if ( process.env.EXPECT_DND5E ) check(`runs on dnd5e ${process.env.EXPECT_DND5E}`, versions.dnd5e === process.env.EXPECT_DND5E, versions.dnd5e);
  check("title has the [Grainserver] prefix", versions.title === "[Grainserver] Legendary Action Reminder", versions.title);
  const gpu = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "unknown";
  });
  console.log("graphics card:", gpu);
  check("module active", versions.active === true);
  check("both reminders on by default", JSON.stringify(versions.settings) === "[true,true]", JSON.stringify(versions.settings));

  phase = "fixture";
  // A 2014-style dragon (lair actions, regional effects, legendary actions), a 2024-style boss (Has Lair,
  // Inside Lair: extra legendary use, no lair actions), a lair creature with a custom count, and two heroes.
  await page.evaluate(async () => {
    for ( const c of game.combats.filter(c => c.getFlag("world", "lrTest")) ) await c.delete();
    for ( const s of game.scenes.filter(s => s.name === "LR Test") ) await s.delete();
    for ( const a of game.actors.filter(a => a.name.startsWith("LR ")) ) await a.delete();
    for ( const m of game.messages.filter(m => m.getFlag("legendary-reminder", "lairReminder") || m.getFlag("legendary-reminder", "reminder")) ) await m.delete();
    const rid = () => foundry.utils.randomID();
    const feat = (name, type, extra = {}) => {
      const id = rid();
      return { name, type: "feat", system: { description: { value: `<p>${name} text.</p>` },
        activities: type ? { [id]: { _id: id, type: "utility", activation: { type, value: extra.cost ?? null } } } : {} } };
    };
    const npc = (name, resources, items) => ({ name, type: "npc", img: "icons/svg/mystery-man.svg",
      system: { attributes: { hp: { value: 100, max: 100 } }, resources }, items,
      prototypeToken: { actorLink: true } });
    await Actor.create(npc("LR Dragon", { legact: { max: 3, spent: 0 }, lair: { value: true, initiative: 20 } }, [
      feat("Bite", "action"), feat("Tail Attack", "legendary"), feat("Wing Attack", "legendary", { cost: 2 }),
      feat("Magma Eruption", "lair"), feat("Tremor", "lair"), feat("Regional Effects", null)
    ]));
    await Actor.create(npc("LR Modern Boss", { legact: { max: 3, spent: 0 }, lair: { value: true, inside: true } }, [
      feat("Slam", "legendary"), feat("Regional Effects", null)
    ]));
    await Actor.create(npc("LR Hag", { lair: { value: true, initiative: 15 } }, [feat("Lair Actions", null)]));
    for ( const n of ["LR Hero A", "LR Hero B", "LR Hero C"] ) {
      await Actor.create({ name: n, type: "character", img: "icons/svg/mystery-man.svg", prototypeToken: { actorLink: true } });
    }
    const scene = await Scene.create({ name: "LR Test", width: 2000, height: 1000, grid: { size: 100 } });
    const drawn = new Promise(r => Hooks.on("canvasReady", c => { if ( c.scene?.id === scene.id ) r(); }));
    await scene.activate();
    if ( canvas.scene?.id !== scene.id ) await scene.view();
    await Promise.race([drawn, new Promise(r => setTimeout(r, 15000))]);
    const names = ["LR Dragon", "LR Modern Boss", "LR Hag", "LR Hero A", "LR Hero B", "LR Hero C"];
    await scene.createEmbeddedDocuments("Token", names.map((n, i) => {
      const a = game.actors.getName(n);
      return { ...a.prototypeToken.toObject(), actorId: a.id, x: 100 + 200 * i, y: 100, name: n.slice(3) };
    }));
  });
  await page.waitForFunction(() => canvas.ready && canvas.scene?.name === "LR Test" && canvas.tokens.placeables.length === 6,
    null, { timeout: 30000 });

  await page.evaluate(() => {
    window.lr = {
      // A combat with the given { tokenName: initiative } on the test scene.
      async combat(inits) {
        for ( const c of game.combats.filter(c => c.getFlag("world", "lrTest")) ) await c.delete();
        const combat = await Combat.create({ scene: canvas.scene.id, active: true, flags: { world: { lrTest: true } } });
        await combat.createEmbeddedDocuments("Combatant", Object.entries(inits).map(([name, initiative]) => {
          const t = canvas.tokens.placeables.find(p => p.name === name);
          return { tokenId: t.id, sceneId: canvas.scene.id, actorId: t.actor.id, initiative };
        }));
        return combat.id;
      },
      lairCards: () => game.messages.filter(m => m.getFlag("legendary-reminder", "lairReminder")),
      legCards: () => game.messages.filter(m => m.getFlag("legendary-reminder", "reminder")),
      settle: () => new Promise(r => setTimeout(r, 700)),
      // Step the combat and report the new lair cards (as text) and whose turn it is.
      async step(fn) {
        const before = new Set(lr.lairCards().map(m => m.id));
        const legBefore = new Set(lr.legCards().map(m => m.id));
        await fn(game.combat);
        await lr.settle();
        const fresh = lr.lairCards().filter(m => !before.has(m.id));
        return {
          turn: game.combat.combatant?.name, round: game.combat.round,
          lair: fresh.map(m => ({ text: m.content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), whisper: m.whisper, html: m.content })),
          leg: lr.legCards().filter(m => !legBefore.has(m.id)).length,
          legText: lr.legCards().filter(m => !legBefore.has(m.id)).map(m => m.content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).join(" | "),
        };
      },
    };
  });
  const step = (what) => page.evaluate(w => lr.step(c => w === "start" ? c.startCombat() : w === "next" ? c.nextTurn()
    : w === "prev" ? c.previousTurn() : w === "round" ? c.nextRound() : null), what);
  const only = (r, ...names) => r.lair.length === 1 && names.every(n => r.lair[0].text.includes(n));

  phase = "standard order";
  // Hero A 25, Hero B 20, Dragon 15, Hag 12, Modern Boss 11, Hero C 10.
  await page.evaluate(() => lr.combat({ "Hero A": 25, "Hero B": 20, "Dragon": 15, "Hag": 12, "Modern Boss": 11, "Hero C": 10 }));
  let r = await step("start");
  check("no lair card at the start when the first creature is above 20", r.lair.length === 0 && r.turn === "Hero A", JSON.stringify(r));
  r = await step("next");
  check("no lair card while a creature on 20 is still to act (lair loses ties)", r.lair.length === 0 && r.turn === "Hero B", JSON.stringify(r));
  r = await step("next");
  const gmIds = await page.evaluate(() => game.users.filter(u => u.isGM).map(u => u.id).sort());
  check("lair card after the creature on 20, before the one on 15", r.turn === "Dragon" && only(r, "Dragon", "Magma Eruption", "Tremor"), JSON.stringify(r.lair.map(l => l.text)));
  check("first lair card lists regional effects and links each item", r.lair[0]?.text.includes("Regional effects")
    && /@UUID\[Actor\.[^\]]+\.Item\.[^\]]+\]\{Magma Eruption\}/.test(r.lair[0]?.html ?? ""), r.lair[0]?.html);
  check("2024-style lair (no lair actions) and the hag (count 15) are not on the 20 card", r.lair.length === 1 && !r.lair[0].text.includes("Modern Boss") && !r.lair[0].text.includes("Hag"), r.lair[0]?.text);
  check("lair card is whispered to GMs only", JSON.stringify([...(r.lair[0]?.whisper ?? [])].sort()) === JSON.stringify(gmIds), JSON.stringify(r.lair[0]?.whisper));
  check("legendary reminder still sent after Hero B's turn", r.leg === 1, String(r.leg));
  r = await step("next");
  check("hag's custom count 15 fires after the dragon (15) and before the hag (12)", r.turn === "Hag" && only(r, "Hag", "Lair Actions") && r.lair[0].text.includes("count 15"), JSON.stringify(r.lair.map(l => l.text)));
  r = await step("prev");
  check("going back a turn sends no lair card", r.lair.length === 0 && r.turn === "Dragon", JSON.stringify(r));
  await step("next");
  await step("next"); await step("next");
  r = await step("next");
  check("new round with Hero A on 25: no lair card yet", r.round === 2 && r.turn === "Hero A" && r.lair.length === 0, JSON.stringify(r));
  await step("next");
  r = await step("next");
  check("round 2 lair card has no regional effects", r.turn === "Dragon" && only(r, "Dragon") && !r.lair[0].text.includes("Regional effects"), JSON.stringify(r.lair.map(l => l.text)));
  await page.screenshot({ path: join(SHOTS, "1-standard.png") });

  phase = "everyone above 20";
  await page.evaluate(() => lr.combat({ "Hero A": 25, "Hero B": 22, "Dragon": 21 }));
  r = await step("start");
  check("all at 20+: nothing at the start", r.lair.length === 0, JSON.stringify(r));
  await step("next"); await step("next");
  r = await step("next");
  check("all at 20+: lair card at the end of the round", r.round === 2 && r.turn === "Hero A" && only(r, "Dragon"), JSON.stringify(r.lair.map(l => l.text)));

  phase = "everyone below 20";
  await page.evaluate(() => lr.combat({ "Dragon": 18, "Hero C": 10 }));
  r = await step("start");
  check("all below 20: lair card as combat starts, with regional effects", r.turn === "Dragon" && only(r, "Dragon", "Regional effects") && r.leg === 0, JSON.stringify(r));
  await step("next");
  r = await step("next");
  check("all below 20: lair card again as round 2 starts", r.round === 2 && only(r, "Dragon"), JSON.stringify(r.lair.map(l => l.text)));

  phase = "dead and off";
  await page.evaluate(async () => { await game.actors.getName("LR Dragon").update({ "system.attributes.hp.value": 0 }); });
  await step("next");
  r = await step("next");
  check("a dragon at 0 HP gets no lair card", r.lair.length === 0, JSON.stringify(r));
  await page.evaluate(async () => { await game.actors.getName("LR Dragon").update({ "system.attributes.hp.value": 100 });
    await game.settings.set("legendary-reminder", "lairEnabled", false); });
  await step("next");
  r = await step("next");
  check("setting off: no lair card", r.lair.length === 0, JSON.stringify(r));
  await page.evaluate(() => game.settings.set("legendary-reminder", "lairEnabled", true));
  await step("next");
  r = await step("next");
  check("setting back on: lair card again", only(r, "Dragon"), JSON.stringify(r.lair.map(l => l.text)));

  phase = "legendary card";
  // Fresh combat: the dragon's card shows uses, action names and costs, and follows a use spent through dnd5e.
  await page.evaluate(async () => {
    await game.actors.getName("LR Dragon").update({ "system.resources.legact.spent": 0 });
    await lr.combat({ "Hero A": 25, "Hero B": 22, "Dragon": 15, "Hero C": 10 });
  });
  await step("start");
  r = await step("next");
  check("legendary card lists uses, actions and costs", r.leg === 1 && /Hero A's turn just ended/.test(r.legText)
    && r.legText.includes("3 of 3 left") && r.legText.includes("Tail Attack, Wing Attack (costs 2)") && !r.legText.includes("Bite"), r.legText);
  const spent = await page.evaluate(async () => {
    const dragon = game.actors.getName("LR Dragon");
    const activity = [...dragon.items.getName("Wing Attack").system.activities][0];
    await activity.use({ consume: { action: true } }, { configure: false }, { create: false });
    await lr.settle();
    return dragon.system.resources.legact.spent;
  });
  check("using Wing Attack through dnd5e spends 2 uses", spent === 2, String(spent));
  r = await step("next");
  check("the next card shows 1 of 3 left", r.leg === 1 && r.legText.includes("1 of 3 left"), r.legText);
  r = await step("next");
  check("no legendary card after the dragon's own turn", r.leg === 0 && r.turn === "Hero C", JSON.stringify(r));
  r = await step("next");
  check("uses are back to 3 of 3 after the dragon's turn", r.leg === 1 && r.legText.includes("3 of 3 left"), r.legText);
  await page.evaluate(() => game.actors.getName("LR Dragon").toggleStatusEffect("stunned", { active: true }));
  r = await step("next");
  check("a stunned dragon is not on the legendary card", r.turn === "Hero B" && r.leg === 0, JSON.stringify(r));
  r = await step("next");
  check("a stunned dragon gets no lair card when count 20 passes", r.turn === "Dragon" && r.leg === 0 && r.lair.length === 0, JSON.stringify(r));
  await page.evaluate(() => game.actors.getName("LR Dragon").toggleStatusEffect("stunned", { active: false }));
  await step("next");
  await page.evaluate(() => game.settings.set("legendary-reminder", "enabled", false));
  r = await step("next");
  check("setting off: no legendary card", r.round === 3 && r.turn === "Hero A" && r.leg === 0, JSON.stringify(r));
  await page.evaluate(() => game.settings.set("legendary-reminder", "enabled", true));
  r = await step("next");
  check("setting back on: legendary card again", r.turn === "Hero B" && r.leg === 1, JSON.stringify(r));

  phase = "rendered card";
  // The card as Foundry draws it: links resolved, styling kept.
  await page.evaluate(() => ui.sidebar?.changeTab?.("chat", "primary"));
  await page.waitForTimeout(500);
  const drawn = await page.evaluate(() => {
    const look = m => {
      const el = [...document.querySelectorAll(`[data-message-id="${m?.id}"]`)].at(-1);
      const box = el?.querySelector(".message-content > div");
      return { links: el?.querySelectorAll("a.content-link:not(.broken)").length ?? 0, broken: el?.querySelectorAll("a.broken").length ?? 0,
        border: box ? getComputedStyle(box).borderLeftWidth : null, raw: el?.textContent.includes("@UUID") ?? null };
    };
    return { leg: look(lr.legCards().at(-1)), lair: look(lr.lairCards().at(-1)) };
  });
  for ( const [k, d] of Object.entries(drawn) ) check(`${k} card draws its links and border`,
    d.links > 0 && d.broken === 0 && d.border === "4px" && d.raw === false, JSON.stringify(d));

  // Show the chat for a screenshot.
  await page.evaluate(() => ui.sidebar?.changeTab?.("chat", "primary"));
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(SHOTS, "2-chat.png") });

  check("no page errors", errors.length === 0, errors.join("\n"));
  const ours = deprecations.filter(d => d.ours);
  check("the module uses nothing Foundry or dnd5e has deprecated", ours.length === 0, ours.map(d => d.text).join("\n"));
  console.log(`deprecation warnings from anything else: ${deprecations.length - ours.length}`);
  for ( const d of deprecations.filter(d => !d.ours) ) console.log(`  ${d.text.split("\n").slice(0, 3).join(" | ").slice(0, 400)}`);

  await page.evaluate(async () => {
    for ( const c of game.combats.filter(c => c.getFlag("world", "lrTest")) ) await c.delete();
    for ( const s of game.scenes.filter(s => s.name === "LR Test") ) await s.delete();
    for ( const a of game.actors.filter(a => a.name.startsWith("LR ")) ) await a.delete();
  });
  await page.evaluate(() => game.logOut()).catch(() => {});
} catch (e) {
  console.error(e);
  check("run completed", false, e.message);
} finally {
  await browser?.close();
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${SHOTS}`);
process.exitCode = failed.length ? 1 : 0;
