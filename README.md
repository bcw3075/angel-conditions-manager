# Conditions Manager (Foundry VTT, PF2e)

Automation for what conditions and effects leave behind, built release by release:

1. **Buffs (0.1.0):** when a player or the GM casts a spell that does no damage, asks no save and makes no attack, and whose text links one spell effect (Shield, Heroism, Haste, Bless, Courageous Anthem and the like), the effect goes on by itself: on the target, on the caster, or on the caster and the allies its emanation catches. The cast card says who got it, and the GM has an Undo.
2. Flat checks, after-effects, remembered DCs and timers come in later releases.

Needs only the PF2e system. Other modules (PF2e Toolbelt, PF2e Visioner, PF2e Workbench) are used when present. It does the condition jobs PF2e Workbench did (stunned, frightened, persistent damage) and switches those Workbench settings off, leaving the rest of Workbench as it was.

**Working with the Encounter Builder's Runner:** whoever made a card owns what it causes. A card carrying `flags.angel-conditions-manager.handled` is skipped, and before putting an effect on, the module checks the creature for the same effect from the same caster, so nothing is applied twice.

Install with the manifest URL: `https://raw.githubusercontent.com/bcw3075/angel-conditions-manager/main/module.json`

How the code works: `docs/DEVELOPING.md`.
