/**
 * Legendary Action Reminder (Foundry v13 and v14, dnd5e 5.x and 6.x)
 * Legendary actions are taken immediately after another creature's turn. Whenever a combat turn ends,
 * this whispers the GM a short card listing every creature in the combat (other than the one whose turn
 * just ended) that still has legendary action uses, how many are left, and which actions it can take.
 *
 * Lair actions happen on initiative count 20 (losing ties) each round. dnd5e stores a creature's lair
 * (resources.lair: value / initiative / inside) but does nothing at that count, so when the turn order
 * passes a creature's lair initiative this whispers the GM its lair actions, and its regional effects on
 * the first lair reminder of a combat.
 *
 * Runs only on the active GM's client; players never see it. Changes nothing.
 */
const MOD = "legendary-reminder";
const INCAPACITATING = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious", "dead"];
const DEFAULT_LAIR_INITIATIVE = 20;

Hooks.once("init", () => {
  game.settings.register(MOD, "enabled", {
    name: "Remind me about legendary actions", hint: "Whisper the GM after each turn when a creature has legendary actions left.",
    scope: "world", config: true, type: Boolean, default: true,
  });
  game.settings.register(MOD, "lairEnabled", {
    name: "Remind me about lair actions",
    hint: "Whisper the GM on initiative count 20 (losing ties) each round, listing creatures' lair actions, and their regional effects the first time in a combat.",
    scope: "world", config: true, type: Boolean, default: true,
  });
});

function legendaryActions(actor) {
  const out = [];
  for (const item of actor.items) {
    for (const activity of item.system.activities ?? []) {
      if (activity.activation?.type !== "legendary") continue;
      const cost = Number(activity.activation.value) || 1;
      out.push(`${item.name}${cost > 1 ? ` (costs ${cost})` : ""}`);
      break;
    }
  }
  return out;
}

const LAIR_NAME = /\blair actions?\b/i;
const REGIONAL_NAME = /\bregional effects?\b/i;

/** Items that are lair actions: any activity activated as a lair action, or a feature named "Lair Actions". */
export function lairItems(items) {
  const out = [];
  for (const item of items) {
    const lairActivity = [...(item.system?.activities ?? [])].some((a) => a.activation?.type === "lair");
    if (lairActivity || item.system?.activation?.type === "lair" || LAIR_NAME.test(item.name)) out.push(item);
  }
  return out;
}

/** Items that describe regional effects (by name, which is how imported stat blocks carry them). */
export function regionalItems(items) {
  return [...items].filter((item) => REGIONAL_NAME.test(item.name));
}

/**
 * The initiative count a creature takes lair actions on, or null if it has none.
 * A creature has lair actions if it has lair action items, or the sheet's "Uses Lair Action" box is ticked
 * with a lair initiative count filled in (the 2014 style). A 2024-style lair (extra legendary uses, no
 * lair actions) has neither, so it gets no reminder.
 */
export function lairInitiative(actor) {
  const lair = actor.system?.resources?.lair;
  const init = Number.isFinite(lair?.initiative) ? lair.initiative : null;
  if (lairItems(actor.items ?? []).length) return init ?? DEFAULT_LAIR_INITIATIVE;
  if (lair?.value && init !== null) return init;
  return null;
}

/**
 * Whether a forward move in the turn order passes initiative count `count` (lair actions lose ties).
 * endedInit is the initiative of the combatant whose turn just ended (-Infinity if it has none rolled, null if
 * nobody's turn ended, as at the very start of combat); currentInit is the new combatant's (null if unrolled). A new round also covers a count nobody reached last round
 * (everyone's initiative was at or above it) and a count above the new round's first combatant.
 */
export function passesCount(count, { endedInit, currentInit, newRound }) {
  const ended = endedInit ?? Infinity;
  const current = currentInit ?? -Infinity;
  if (!newRound) return ended >= count && count > current;
  return (endedInit !== null && endedInit !== undefined && ended >= count) || count > current;
}

// Remember whose turn it was, per combat, so we know who just finished (more reliable than combat.previous).
const lastTurn = new Map();
// Combats that have had a lair reminder with regional effects already (once per combat is enough).
const regionalShown = new Set();
Hooks.once("ready", () => { for (const c of game.combats) lastTurn.set(c.id, c.combatant?.id); });

function canAct(c) {
  const actor = c.actor;
  if (!actor || c.defeated) return false;
  if ((actor.system.attributes?.hp?.value ?? 1) <= 0) return false;
  return !INCAPACITATING.some((s) => actor.statuses?.has(s));
}

const whisperGM = () => ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
const link = (doc, name = doc.name) => `@UUID[${doc.uuid}]{${name}}`;

async function remindLegendary(combat, endedId) {
  const ended = combat.combatants.get(endedId);
  const rows = [];
  for (const c of combat.combatants) {
    if (c.id === endedId || !canAct(c)) continue;
    const actor = c.actor;
    const legact = actor.system?.resources?.legact;
    if (!legact?.max || !(legact.value > 0)) continue;
    const actions = legendaryActions(actor);
    rows.push(`<li><strong>${link(actor, c.name)}</strong>: ${legact.value} of ${legact.max} left`
      + (actions.length ? `<br><small>${actions.join(", ")}</small>` : "") + `</li>`);
  }
  if (!rows.length) return;

  await ChatMessage.create({
    content: `<div style="border-left:4px solid #b8860b;padding:2px 8px">`
      + `<p style="margin:0 0 4px"><strong>Legendary actions</strong>: ${ended?.name ?? "A creature"}'s turn just ended.</p>`
      + `<ul style="margin:0;padding-left:18px">${rows.join("")}</ul></div>`,
    whisper: whisperGM(),
    speaker: { alias: "Legendary Actions" },
    flags: { [MOD]: { reminder: true } },
  });
}

/** The move in the turn order an update made, read before any await (the combat can move on meanwhile). */
function turnSpan(combat, endedId, newRound) {
  // Unrolled combatants sort last, so one whose turn ended sits below every count; null means nobody's turn ended.
  const ended = combat.combatants.get(endedId);
  return { endedInit: ended ? (ended.initiative ?? -Infinity) : null, currentInit: combat.combatant?.initiative ?? null, newRound };
}

async function remindLair(combat, span) {
  const firstTime = !regionalShown.has(combat.id);
  const seen = new Set();
  const rows = [];
  const counts = new Set();
  for (const c of combat.combatants) {
    const actor = c.actor;
    if (!actor || seen.has(actor.uuid) || !canAct(c)) continue;
    const count = lairInitiative(actor);
    if (count === null || !passesCount(count, span)) continue;
    seen.add(actor.uuid);
    counts.add(count);
    const actions = lairItems(actor.items).map((i) => link(i));
    const regional = firstTime ? regionalItems(actor.items).map((i) => link(i)) : [];
    rows.push(`<li><strong>${link(actor, c.name)}</strong>`
      + (actions.length ? `<br><small>Lair actions: ${actions.join(", ")}</small>` : `<br><small>Lair actions: see its sheet</small>`)
      + (regional.length ? `<br><small>Regional effects: ${regional.join(", ")}</small>` : "") + `</li>`);
  }
  if (!rows.length) return;
  regionalShown.add(combat.id);

  const at = [...counts].sort((a, b) => b - a).join(" and ");
  await ChatMessage.create({
    content: `<div style="border-left:4px solid #6b3fa0;padding:2px 8px">`
      + `<p style="margin:0 0 4px"><strong>Lair actions</strong>: initiative count ${at} (losing ties).</p>`
      + `<ul style="margin:0;padding-left:18px">${rows.join("")}</ul></div>`,
    whisper: whisperGM(),
    speaker: { alias: "Lair Actions" },
    flags: { [MOD]: { lairReminder: true } },
  });
}

Hooks.on("deleteCombat", (combat) => { lastTurn.delete(combat.id); regionalShown.delete(combat.id); });

Hooks.on("updateCombat", async (combat, changed, options) => {
  if (!("turn" in changed) && !("round" in changed)) return;
  const endedId = lastTurn.get(combat.id) ?? combat.previous?.combatantId;
  lastTurn.set(combat.id, combat.combatant?.id);
  if (game.user !== game.users.activeGM) return;
  if (!combat.started) return;
  if ((options?.direction ?? 1) < 0) return;
  const newRound = "round" in changed;
  // Starting the combat ends nobody's turn, whatever was remembered from before it started.
  const ended = newRound && combat.round <= 1 ? null : endedId;

  const span = turnSpan(combat, ended, newRound);

  // Legendary actions come at the end of the turn that just ended, then the lair acts if its count was passed.
  if (ended && game.settings.get(MOD, "enabled")) await remindLegendary(combat, ended);
  if (game.settings.get(MOD, "lairEnabled")) await remindLair(combat, span);
});
