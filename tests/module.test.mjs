import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const manifest = JSON.parse(readFileSync(new URL("../module.json", import.meta.url)));

test("module.json keeps the installed id and has the Grainserver title and release URLs", () => {
  // The id must stay legendary-reminder: worlds store this module's settings under it.
  assert.equal(manifest.id, "legendary-reminder");
  assert.equal(manifest.title, "[Grainserver] Legendary Action Reminder");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  for (const f of [...manifest.esmodules, ...(manifest.styles ?? [])]) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
  assert.equal(manifest.url, "https://github.com/graindotpy/foundry-legendary-reminder");
  assert.equal(manifest.manifest, "https://github.com/graindotpy/foundry-legendary-reminder/releases/latest/download/module.json");
  assert.match(manifest.download, /\/legendary-reminder\.zip$/);
});

test("one release installs on both Foundry v13 and v14", () => {
  const { minimum, verified, maximum } = manifest.compatibility;
  assert.equal(minimum, "13");
  assert.equal(maximum, "14");
  assert.match(verified, /^14\./);
  // dnd5e 5.x (Foundry v13) and 6.x (v14): no upper limit on the system.
  const system = manifest.relationships.systems.find((s) => s.id === "dnd5e").compatibility;
  assert.equal(system.minimum, "5.0.0");
  assert.equal(system.maximum, undefined);
});

const once = [], on = [], settings = [];
globalThis.Hooks = { once: (name, fn) => once.push([name, fn]), on: (name) => on.push(name) };
globalThis.game = { settings: { register: (ns, key, data) => settings.push([`${ns}.${key}`, data]) } };
globalThis.foundry = { applications: { api: { ApplicationV2: class {} } }, utils: {} };
const mod = await import("../scripts/legendary-reminder.mjs");

test("the script loads and registers its Foundry hooks and settings", () => {
  assert.deepEqual(once.map(([n]) => n).sort(), ["init", "ready"]);
  assert.deepEqual(on.sort(), ["deleteCombat", "updateCombat"]);
  once.find(([n]) => n === "init")[1]();
  const keys = Object.fromEntries(settings);
  assert.equal(keys["legendary-reminder.enabled"].default, true);
  assert.equal(keys["legendary-reminder.lairEnabled"].default, true);
  assert.equal(keys["legendary-reminder.lairEnabled"].scope, "world");
});

const item = (name, activation) => ({ name, system: { activities: activation ? [{ activation: { type: activation } }] : [] } });
const actor = (items, lair = {}) => ({ items, system: { resources: { lair: { value: false, initiative: null, ...lair } } } });

test("lair action items are found by activation type or by name", () => {
  const items = [item("Bite", "action"), item("Magma Eruption", "lair"), item("Lair Actions"), item("Regional Effects"),
    item("Legendary Resistance (3/Day, or 4/Day in Lair)")];
  assert.deepEqual(mod.lairItems(items).map((i) => i.name), ["Magma Eruption", "Lair Actions"]);
  assert.deepEqual(mod.regionalItems(items).map((i) => i.name), ["Regional Effects"]);
});

test("lair initiative: lair items default to 20, a custom count wins, 2024-style lairs get none", () => {
  assert.equal(mod.lairInitiative(actor([item("Tremor", "lair")])), 20);
  assert.equal(mod.lairInitiative(actor([item("Tremor", "lair")], { value: true, initiative: 15 })), 15);
  assert.equal(mod.lairInitiative(actor([], { value: true, initiative: 20 })), 20);
  // 2024 rules: "Has Lair" (+1 legendary use) and no lair actions.
  assert.equal(mod.lairInitiative(actor([item("Regional Effects")], { value: true, inside: true })), null);
  assert.equal(mod.lairInitiative(actor([item("Bite", "action")])), null);
});

test("count 20 is passed after the last creature at 20 or above (losing ties)", () => {
  const pass = (endedInit, currentInit, newRound = false) => mod.passesCount(20, { endedInit, currentInit, newRound });
  assert.equal(pass(22, 18), true);
  assert.equal(pass(20, 18), true, "ties: the creature on 20 goes first");
  assert.equal(pass(22, 20), false, "a creature on 20 still to act");
  assert.equal(pass(18, 12), false, "already passed this round");
  assert.equal(pass(25, 21), false);
  // New round: the first creature is below 20, so the lair acts before it.
  assert.equal(pass(5, 15, true), true);
  // New round: everyone was at 20 or above, so last round's lair turn came at the end of the round.
  assert.equal(pass(21, 25, true), true);
  assert.equal(pass(10, 25, true), false);
  // Start of combat: nothing ended.
  assert.equal(pass(null, 25, true), false);
  assert.equal(pass(null, 12, true), true);
  // Combatants with no initiative sort last.
  assert.equal(pass(22, null), true);
  assert.equal(pass(-Infinity, null), false, "moving between unrolled combatants passes nothing again");
  assert.equal(pass(-Infinity, 25, true), false, "new round after an unrolled combatant, first above 20");
  assert.equal(pass(-Infinity, 15, true), true);
});
