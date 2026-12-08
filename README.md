# [Grainserver] Legendary Action Reminder

After each combat turn, whispers the GM which creatures still have legendary actions left.

- Foundry VTT v13 (tested on 13.351) and the dnd5e system (5.x, tested on 5.3.3).

## Use

Whenever a turn ends in combat, the GM gets a whispered chat card listing every creature in the combat (other than the one whose turn just ended) that still has legendary action uses: how many are left, and which legendary actions it has. Creatures that are defeated, at 0 HP or incapacitated are left out. Going back a turn sends nothing.

**Configure Settings → Legendary Action Reminder → Remind me about legendary actions** turns it on or off (on by default). Players never see the card, and the module changes nothing in the world.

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
