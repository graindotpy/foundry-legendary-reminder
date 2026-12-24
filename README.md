# [Grainserver] Legendary Action Reminder

After each combat turn, whispers the GM which creatures still have legendary actions left, and on initiative count 20 (losing ties) which creatures have lair actions.

- Foundry VTT v13 or v14, and the dnd5e system 5.x or 6.x. Tested on 13.351 with dnd5e 5.3.3 and on 14.371 with dnd5e 6.1.2. One release serves both.

## Use

Whenever a turn ends in combat, the GM gets a whispered chat card listing every creature in the combat (other than the one whose turn just ended) that still has legendary action uses: how many are left, and which legendary actions it has. Creatures that are defeated, at 0 HP or incapacitated are left out. Going back a turn sends nothing.

Lair actions: when the turn order passes a creature's lair initiative count (20 unless the sheet says otherwise; ties lose), the GM gets a second card listing each creature with lair actions and links to its lair action items, plus its regional effects on the first lair card of the combat. dnd5e stores `system.resources.lair` (value / initiative / inside) but does nothing at that count. A creature counts when it has an item with a `lair` activation (or named "Lair Actions"), or has "Uses Lair Action" ticked with a lair initiative. Regional effects are items named "Regional Effects".

**Configure Settings → Legendary Action Reminder → Remind me about legendary actions** and **Remind me about lair actions** turn each reminder on or off (both on by default). Players never see the card, and the module changes nothing in the world.

## Install

In Foundry's **Add-on Modules → Install Module**, paste this manifest URL:

```
https://github.com/graindotpy/foundry-legendary-reminder/releases/latest/download/module.json
```

If the module is already installed by hand (as `legendary-reminder`), installing from the manifest replaces it and keeps
your world's settings, because the module id is the same.

## Releases

Every merge to `main` publishes a GitHub release (`.github/workflows/release.yml`), so Foundry's
**Check for updates** picks it up. The version is MAJOR.MINOR from `module.json` plus the workflow run
number, so it always goes up. Bump MAJOR.MINOR in `module.json` by hand when you want to.

## Develop

```
npm test
```

`node tests/live/run-live.mjs [instance=lr1]` runs the live test on a private Foundry instance from
FoundryKeeper's `fk-live` tool (see that script's header). It needs no LegendKeeper access.
