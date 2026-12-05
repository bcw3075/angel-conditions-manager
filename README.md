# Conditions Manager (Foundry VTT, PF2e)

Automation for what conditions and effects leave behind, built release by release:

1. **Buffs (0.1.0):** when a player or the GM casts a spell that does no damage, asks no save and makes no attack, and whose text links one spell effect (Shield, Heroism, Haste, Bless, Courageous Anthem and the like), the effect goes on by itself: on the target, on the caster, or on the caster and the allies its emanation catches. The cast card says who got it, and the GM has an Undo.
2. **Flat checks (0.2.0), after-effects (0.3.0), remembered DCs (0.4.0), timers (0.5.0) and afflictions (0.6.0).** Since 0.12.1, a buff that lasts one Strike (Weapon Surge) comes off once that Strike is done.
3. **Turn start and end (0.7.0):** stunned, frightened, persistent damage and fast healing.
4. **Dying, wounded and unconscious (0.8.0):** knocked out at 0 HP (dying 1, 2 on a critical, plus wounded; unconscious from nonlethal damage), damage while dying, recovery checks at the start of the turn, death at dying 4 less doomed, back up at 1 HP, wounded when dying ends, held items dropped, the initiative move, and wounded ending on Treat Wounds.

Needs only the PF2e system. Other modules (PF2e Toolbelt, PF2e Visioner, PF2e Workbench) are used when present. It does the condition jobs PF2e Workbench did (stunned, frightened, persistent damage, dying, wounded and unconscious) and switches those Workbench settings off, leaving the rest of Workbench as it was.

**Working with the Encounter Builder's Runner:** whoever made a card owns what it causes. A card carrying `flags.angel-conditions-manager.handled` is skipped, and before putting an effect on, the module checks the creature for the same effect from the same caster, so nothing is applied twice.

Install with the manifest URL: `https://raw.githubusercontent.com/bcw3075/angel-conditions-manager/main/module.json`

How the code works: `docs/DEVELOPING.md`.
