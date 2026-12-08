/**
 * Legendary Action Reminder (Foundry v13, dnd5e 5.x)
 * Legendary actions are taken immediately after another creature's turn. Whenever a combat turn ends,
 * this whispers the GM a short card listing every creature in the combat (other than the one whose turn
 * just ended) that still has legendary action uses, how many are left, and which actions it can take.
 * Runs only on the active GM's client; players never see it. Changes nothing.
 */
const MOD = "legendary-reminder";
const INCAPACITATING = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious", "dead"];

Hooks.once("init", () => {
  game.settings.register(MOD, "enabled", {
    name: "Remind me about legendary actions", hint: "Whisper the GM after each turn when a creature has legendary actions left.",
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

// Remember whose turn it was, per combat, so we know who just finished (more reliable than combat.previous).
const lastTurn = new Map();
Hooks.once("ready", () => { for (const c of game.combats) lastTurn.set(c.id, c.combatant?.id); });

Hooks.on("updateCombat", async (combat, changed, options) => {
  if (!("turn" in changed) && !("round" in changed)) return;
  const endedId = lastTurn.get(combat.id) ?? combat.previous?.combatantId;
  lastTurn.set(combat.id, combat.combatant?.id);
  if (game.user !== game.users.activeGM || !game.settings.get(MOD, "enabled")) return;
  if (!combat.started) return;
  if ((options?.direction ?? 1) < 0) return;
  if (!endedId) return;
  const ended = combat.combatants.get(endedId);

  const rows = [];
  for (const c of combat.combatants) {
    const actor = c.actor;
    if (!actor || c.id === endedId || c.defeated) continue;
    const legact = actor.system?.resources?.legact;
    if (!legact?.max || !(legact.value > 0)) continue;
    if ((actor.system.attributes?.hp?.value ?? 1) <= 0) continue;
    if (INCAPACITATING.some((s) => actor.statuses?.has(s))) continue;
    const actions = legendaryActions(actor);
    rows.push(`<li><strong>@UUID[${actor.uuid}]{${c.name}}</strong>: ${legact.value} of ${legact.max} left`
      + (actions.length ? `<br><small>${actions.join(", ")}</small>` : "") + `</li>`);
  }
  if (!rows.length) return;

  await ChatMessage.create({
    content: `<div style="border-left:4px solid #b8860b;padding:2px 8px">`
      + `<p style="margin:0 0 4px"><strong>Legendary actions</strong>: ${ended?.name ?? "A creature"}'s turn just ended.</p>`
      + `<ul style="margin:0;padding-left:18px">${rows.join("")}</ul></div>`,
    whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
    speaker: { alias: "Legendary Actions" },
    flags: { [MOD]: { reminder: true } },
  });
});
