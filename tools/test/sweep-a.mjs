/* What the sweep of 0.14.4 put right in save results, spell damage, remembered DCs and immunities, run in the stand-in world on PF2e's own
   texts: each expected answer is worked out from the rules and the text, not from the code. `node tools/test/sweep-a.mjs <repo>` runs them
   against another copy of the module (to see a check fail without its fix). */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { world } from "./world.mjs";

const ID = "angel-conditions-manager";
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/* the texts as PF2e 8.7.2 has them, without their heightened, trigger and craft lines */
const TEXTS = {
  "Vomit Swarm": { type: "spell", system: {"defense":{"save":{"basic":true,"statistic":"reflex"}},"damage":{"0":{"category":null,"formula":"2d8","kinds":["damage"],"materials":[],"type":"piercing"}},"duration":{"sustained":false,"value":""},"traits":{"value":["concentrate","manipulate"]}}, html: "<p>You belch forth a swarm of magical vermin. You evoke and shape the creatures from your own imagination, allowing you to change the appearance of the creatures (typically a mix of centipedes, roaches, wasps, and worms), but this doesn't change the effect of the spell. The vermin swarm over anyone in the area, their bites and stings dealing @Damage[2d8[piercing]] damage (basic Reflex save). A creature that fails its saving throw also becomes @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 1}. Once the spell ends, the swarm disappears.</p>" },
  "Chill Touch": { type: "spell", system: {"defense":{"save":{"basic":true,"statistic":"fortitude"}},"damage":{"0":{"applyMod":true,"category":null,"formula":"1d4","kinds":["damage"],"materials":[],"type":"void"}},"duration":{"sustained":false,"value":""},"traits":{"value":["cantrip","concentrate","manipulate","void"]}}, html: "<p>Siphoning void energy into yourself, your hand radiates a pale darkness. Your touch weakens the living and disorients undead, possibly even causing them to flee. The effect depends on whether the target is living or undead.</p><ul><li><strong>Living Creature</strong> The spell deals void damage equal to 1d4 plus your spellcasting modifier. The target attempts a basic Fortitude save, but is also @UUID[Compendium.pf2e.conditionitems.Item.Enfeebled]{Enfeebled 1} for 1 round on a critical failure.</li><li><strong>Undead Creature</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.Off-Guard] for 1 round on a failed Fortitude save. On a critical failure, the target is also @UUID[Compendium.pf2e.conditionitems.Item.Fleeing] for 1 round unless it succeeds at a Will save.</li></ul>" },
  "Rip the Spirit": { type: "spell", system: {"defense":{"save":{"basic":true,"statistic":"fortitude"}},"damage":{"0":{"applyMod":false,"category":null,"formula":"5d6","kinds":["damage"],"type":"void"}},"duration":{"sustained":false,"value":""},"traits":{"value":["death","void"]}}, html: "<p>You supernaturally rip the spirit from a living creature's body, dooming the target to pain and death. The target takes 5d6 void damage, depending on its basic Fortitude save, and is @UUID[Compendium.pf2e.conditionitems.Item.Drained]{Drained 1} if it fails its save. The spell's effect is based on how many actions you spend when Casting the Spell.</p><p><span class=\"action-glyph\">1</span> <strong>(somatic)</strong> The spell targets one living creature in range.</p><p><span class=\"action-glyph\">2</span> <strong>(somatic, verbal)</strong> The spell targets one living creature in range and the damage is @Damage[10d6[void]] damage instead of 5d6.</p><p><span class=\"action-glyph\">3</span> <strong>(material, somatic, verbal)</strong> The spell targets all living creatures in a 30-foot emanation.</p>" },
  "Soul Shriek": { type: "action", system: {"traits":{"value":["arcane","auditory","mental","sonic"]}}, html: "<p>The aluum enforcer emits a keening wail in a @Template[cone|distance:15] that deals @Damage[9d6[sonic]|options:area-damage] damage (@Check[fortitude|dc:27|basic|options:area-effect,inflicts:stunned] save). A creature that fails its save is @UUID[Compendium.pf2e.conditionitems.Item.Stunned]{Stunned 1}, or @UUID[Compendium.pf2e.conditionitems.Item.Stunned]{Stunned 3} on a critical failure.</p><p>The aluum can't use Soul Shriek again for [[/gmr 1d4 #Recharge Soul Shriek]]{1d4 rounds}.</p>" },
  "Howl": { type: "action", system: {"traits":{"value":["auditory","concentrate","fear","incapacitation","mental","primal"]}}, html: "<p><strong>Frequency</strong> Three times per day</p><p><strong>Effect</strong> The wendigo unleashes a forlorn howl that can be heard up to 1 mile away. Any creature that hears the howl must succeed at a @Check[will|dc:38|options:area-effect,inflicts:frightened,inflicts:fleeing] save or be @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 1}. Any creature that critically fails and is within 120 feet of the wendigo is instead @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 3}, and is also @UUID[Compendium.pf2e.conditionitems.Item.Fleeing] for [[/gmr 1d4 #rounds]]{1d4 rounds} (or until it's no longer frightened, whichever comes first).</p><p>A creature frightened by a wendigo's howl still naturally recovers from its fright but can't reduce it below frightened 1 in this way until 1 hour has passed or magic is used. Whether it succeeds or fails its save, a creature is then temporarily immune to that wendigo's Howl for 24 hours.</p>" },
  "Breathe Death": { type: "action", system: {"traits":{"value":["divine","poison"]}}, html: "<p>The Daemonic Infector exhales a @Template[line|distance:30] of concentrated fumes.</p><p>Each creature in the area takes @Damage[12d10[poison]|options:area-damage] damage (@Check[fortitude|dc:44|basic|options:area-effect,inflicts:drained] save; on a critical failure the creature is also @UUID[Compendium.pf2e.conditionitems.Item.Drained]{Drained 1}).</p><p>The Infector can't Breathe Death again for [[/gmr 1d4 #Recharge Breathe Death]]{1d4 rounds}.</p>" },
  "Noxious Breath": { type: "action", system: {"traits":{"value":[]}}, html: "<p>The grauladon hisses and unleashes a nauseating cloud of halitosis in a @Template[cone|distance:15]. Each creature in the area must succeed at a @Check[fortitude|dc:18] saving throw or be @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 1} (@UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 2} on a critical failure).</p><p>The grauladon can't use Noxious Breath or Reactive Breath again for [[/gmr 1d4 #Recharge Noxious Breath]]{1d4 rounds}.</p>" },
  "Burning Badger Guts Snare": { type: "consumable", system: {"traits":{"value":["consumable","fire","mechanical","snare","trap"]}}, html: "<p>When a creature enters the trapped square, putrefied badger guts coated in hyper-flammable oil and several other incendiary reactants catch fire and are dumped in the snare's square, as well as up to two adjacent squares that you choose when you set the snare. The burning oil deals @Damage[5d8[fire]] damage to any creatures in the affected squares. Those creatures must attempt a @Check[fortitude|dc:27|options:damaging-effect|showDC:all] save.</p><p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Success</strong> The creature takes half damage and @Damage[1d8[persistent,fire]] damage.</p><p><strong>Failure</strong> The creature takes full damage and @Damage[2d8[persistent,fire]] damage, and is @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 1}.</p><p><strong>Critical Failure</strong> As failure, but the creature is @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 2}.</p>" },
  "Phantasmal Killer": { type: "spell", system: {"defense":{"save":{"basic":false,"statistic":"will"}},"duration":{"sustained":false,"value":""},"traits":{"value":["concentrate","death","emotion","fear","illusion","manipulate","mental"]}}, html: "<p>You create a phantasmal image of the most fearsome creature imaginable to the target. Only the spell's target can see the killer, though you can see the vague shape of the illusion as it races forth to attack. The effect of the killer is based on the outcome of the target's Will save.</p><p><strong>Critical Success</strong> The target is unaffected.</p><p><strong>Success</strong> The target takes @Damage[4d6[mental]] damage and is @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 1}.</p><p><strong>Failure</strong> The target takes @Damage[(max(8,@item.rank*2))d6[mental]] damage and is @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 2}.</p><p><strong>Critical Failure</strong> The target is so afraid it might die. It must attempt a @Check[fortitude|against:spell|options:damaging-effect,inflicts:fleeing,inflicts:frightened|traits:incapacitation] save; if the target fails, it dies. On a successful Fortitude save, the target takes @Damage[(max(12,@item.rank*3))d6[mental]] damage, is @UUID[Compendium.pf2e.conditionitems.Item.Fleeing]{Fleeing} until the end of its next turn, and is @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 4}. This effect has the incapacitation trait.</p>" },
  "Phantasmal Calamity": { type: "spell", system: {"defense":{"save":{"basic":true,"statistic":"will"}},"damage":{"0":{"formula":"11d6","type":"mental","kinds":["damage"],"category":null}},"duration":{"sustained":false,"value":""},"traits":{"value":["concentrate","illusion","manipulate","mental"]}}, html: "<p>A vision of apocalyptic destruction fills the mind of each creature in the area. The vision deals 11d6 mental damage (basic Will save). On a critical failure, the creature must also succeed at a @Check[reflex] save or believe it's trapped (stuck in a fissure, adrift at sea, or some other fate in keeping with its vision). If it fails the second save, it's also @UUID[Compendium.pf2e.conditionitems.Item.Stunned]{Stunned} for 1 minute. It can attempt a new Will save at the end of each of its turns, and on a success, it disbelieves the illusion and recovers from the stunned condition.</p>" },
  "Shadow Raid": { type: "spell", system: {"defense":{"save":{"basic":true,"statistic":"reflex"}},"damage":{"0":{"formula":"6d8","type":"bludgeoning","kinds":["damage"],"category":null}},"duration":{"sustained":false,"value":"1 minute"},"traits":{"value":["concentrate","illusion","manipulate","shadow"]}}, html: "<p><strong>Defense</strong> basic Reflex or Will (target's choice)</p><p>You spin illusions of flying shadows throughout the area. The shadows strike and cavort, harming your foes and blocking their vision with twisting shadow. Enemies in the area when you Cast the Spell take 6d8 bludgeoning, piercing, or slashing damage, with a @Check[reflex|basic|traits:illusion] or @Check[will|basic|traits:illusion] save, as shadows explode into being. You choose the damage type when you Cast the Spell, and each creature chooses the type of save it attempts before it rolls the save. The shadows then persist in the area for 1 minute, dealing [[/r 3d8]] damage of the type you chose to any enemy that ends its turn in the area. All creatures are @UUID[Compendium.pf2e.conditionitems.Item.Concealed]{Concealed} to enemies in the area, as the illusory shadows swarm over them and block light.</p><p>A creature that spends an action to Seek or otherwise interact with the shadow raid can attempt a Perception check to disbelieve it. On a success, the creature halves the damage it takes from the shadows, and the shadows no longer impede its vision. These benefits last until the spell ends.</p>" },
  "Entropic Feedback": { type: "action", system: {"traits":{"value":[]}}, html: "<p><strong>Effect</strong> The triggering creature is subject to the utter chaos of the hundun's mind and must attempt a @Check[will|dc:40|traits:damaging-effect] save.</p><p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Success</strong> The creature takes @Damage[10d6[mental]] damage.</p><p><strong>Failure</strong> The creature takes @Damage[10d6[mental]] damage, is @UUID[Compendium.pf2e.conditionitems.Item.Drained]{Drained 1}, and is @UUID[Compendium.pf2e.conditionitems.Item.Stupefied]{Stupefied 1} for 1 minute.</p><p><strong>Critical Failure</strong> As failure, but the creature is @UUID[Compendium.pf2e.conditionitems.Item.Drained]{Drained 2} and @UUID[Compendium.pf2e.conditionitems.Item.Stupefied]{Stupefied 2}.</p>" },
  "Wind Strike": { type: "action", system: {"traits":{"value":["air","primal"]}}, html: "<p>The cloud giant Strikes a creature with their ranseur, surrounded in a roar of rushing air. On a hit, the target takes an additional 4d8 bludgeoning damage and is @UUID[Compendium.pf2e.conditionitems.Item.Deafened]{Deafened} for 1 minute. Whether or not the Strike hits, each non-cloud giant within a @Template[emanation|distance:20], including the target of the Strike, is buffeted by roaring winds and must attempt a @Check[fortitude|dc:30|options:area-effect,damaging-effect,inflicts:deafened,inflicts:prone] saving throw.</p><p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Success</strong> The creature takes @Damage[2d8[sonic]|options:area-damage] damage.</p><p><strong>Failure</strong> The creature takes @Damage[4d8[sonic]|options:area-damage] damage and is deafened until the end of its next turn.</p><p><strong>Critical Failure</strong> As failure, but double damage and also knocked @UUID[Compendium.pf2e.conditionitems.Item.Prone]{Prone}.</p>" },
  "Reactive Slime": { type: "action", system: {"traits":{"value":[]}}, html: "<p><strong>Effect</strong> The babau excretes a gout of acidic, bloodlike slime against the attacker and its weapon. The attacker must attempt a @Check[reflex|dc:26|traits:damaging-effect] save.</p><p><strong>Critical Success</strong> The attacker avoids the reactive slime.</p><p><strong>Success</strong> The attacker takes @Damage[1d6[acid]] damage.</p><p><strong>Failure</strong> The attacker takes @Damage[2d6[acid]] damage.</p><p><strong>Critical Failure</strong> As failure, except the weapon used to Strike the babau automatically becomes @UUID[Compendium.pf2e.conditionitems.Item.Broken]{Broken} unless the weapon is made of a material that is immune to acid.</p>" },
  "Live Wire": { type: "spell", system: {"damage":{"0":{"formula":"1d4","type":"slashing","kinds":["damage"],"category":null},"1":{"formula":"1d4","type":"electricity","kinds":["damage"],"category":null}},"duration":{"sustained":false,"value":""},"traits":{"value":["attack","cantrip","concentrate","electricity","manipulate","metal"]}}, html: "<p>You conjure up a length of sharp copper filament humming with electrical current that strikes out at your foe. The wire deals 1d4 slashing damage and 1d4 electricity damage, depending on your spell attack roll against the target's AC.</p><p><strong>Critical Success</strong> The target takes double damage and @Damage[(ceil(@item.rank / 2))d4[persistent,electricity]] damage.</p><p><strong>Success</strong> The target takes full damage.</p><p><strong>Failure</strong> The target takes the electricity damage, but not the slashing damage.</p><p><strong>Critical Failure</strong> The target is unaffected.</p>" },
  "Horizon Thunder Sphere": { type: "spell", system: {"damage":{"0":{"formula":"3d6","type":"electricity","kinds":["damage"],"category":null}},"duration":{"sustained":false,"value":""},"traits":{"value":["attack","concentrate","electricity","manipulate"]}}, html: "<p>You gather magical energy into your palm, forming a concentrated ball of electricity that crackles and rumbles like impossibly distant thunder. Make a ranged spell attack roll against your target's AC. On a success, you deal 3d6 electricity damage. On a critical success, the target takes double damage and is @UUID[Compendium.pf2e.conditionitems.Item.Dazzled]{Dazzled} for 1 round. The number of actions you spend when Casting this Spell determines its range as well as other parameters.</p><p><span class=\"action-glyph\">2</span> This spell has a range of 30 feet.</p><p><span class=\"action-glyph\">3</span> This spell has a range of 60 feet and deals half damage on a failure (but not a critical failure) as the electricity lashes out and jolts the target.</p><p><strong>Two Rounds</strong> If you spend 3 actions Casting the Spell, you can avoid finishing the spell and spend another 2 actions on your next turn to empower the spell even further. You can take other actions before finishing this spell, but the spell is lost if you Cast another Spell in between. After attacking the target, whether you hit or miss, the ball of lightning explodes, dealing @Damage[(@item.rank*2)d6[electricity]] damage to all other creatures in a @Template[type:emanation|distance:10] around the target (basic Reflex save). Additionally, you spark with electricity for 1 minute, dealing @Damage[(@item.rank)[electricity]] damage to creatures that [[/act grapple]] you or that hit you with an unarmed Strike or a non-reach melee weapon.</p>" },
  "Snowball": { type: "spell", system: {"damage":{"0":{"formula":"2d4","type":"cold","kinds":["damage"],"category":null}},"duration":{"sustained":false,"value":""},"traits":{"value":["attack","cold","concentrate","manipulate","water"]}}, html: "<p>You throw a magically propelled and chilled ball of dense snow. The target takes 2d4 cold damage and potentially other effects, depending on the result of your spell attack roll.</p><p><strong>Critical Success</strong> The target takes double damage and a –10-foot status penalty to its Speeds for 1 round.</p><p><strong>Success</strong> The target takes full damage and a –5-foot status penalty to its Speeds for 1 round.</p><p><strong>Failure</strong> No effect.</p>" },
  "Life Sap": { type: "action", system: {"traits":{"value":[]}}, html: "<p>A creature damaged by the gray death's hand Strike must succeed at a @Check[fortitude|dc:42|options:inflicts:drained,inflicts:paralyzed] save or become @UUID[Compendium.pf2e.conditionitems.Item.Drained]{Drained 1}, and @UUID[Compendium.pf2e.conditionitems.Item.Paralyzed]{Paralyzed} for 1 round on a critical failure.</p>" },
  "Painful Vibrations": { type: "spell", system: {"defense":{"save":{"basic":false,"statistic":"fortitude"}},"damage":{"0":{"formula":"8d6","type":"sonic","kinds":["damage"],"category":null}},"duration":{"sustained":false,"value":""},"traits":{"value":["concentrate","manipulate","sonic"]}}, html: "<p>You send powerful sound waves through an opponent's body, vibrating its bones and internal organs painfully. The creature takes 8d6 sonic damage and must attempt a Fortitude save.</p><p><strong>Critical Success</strong> The target is unaffected.</p><p><strong>Success</strong> The target takes half damage.</p><p><strong>Failure</strong> The target takes full damage, is @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 1}, and is @UUID[Compendium.pf2e.conditionitems.Item.Deafened]{Deafened} for 1 round.</p><p><strong>Critical Failure</strong> The target takes double damage, is @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 2}, and is deafened for 1 minute.</p>" },
  "Live a Thousand Lives": { type: "action", system: {"traits":{"value":["mental","occult"]}}, html: "<p>The haunt causes a living creature in the room to experience a full elven life, weathering every wound, misfortune, loss, and consequence of aging centuries in a matter of seconds. The target must attempt a @Check[fortitude|dc:38] save.</p><p><strong>Critical Success</strong> The target is unaffected.</p><p><strong>Success</strong> The target becomes @UUID[Compendium.pf2e.conditionitems.Item.Fatigued]{Fatigued}.</p><p><strong>Failure</strong> The target becomes @UUID[Compendium.pf2e.conditionitems.Item.Drained]{Drained 1} (or its drained value increases by 1, to a maximum of drained 3), and it is @UUID[Compendium.pf2e.conditionitems.Item.Paralyzed]{Paralyzed} until the end of its next turn.</p><p><strong>Critical Failure</strong> As failure, but the target also becomes @UUID[Compendium.pf2e.conditionitems.Item.Doomed]{Doomed 1} (or its doomed value increases by 1).</p>" },
  "Inflict Misery": { type: "action", system: {"traits":{"value":["emotion","mental","occult"]}}, html: "<p><strong>Effect</strong> The misery siktempora fills the target's thoughts with abject despair. The target must attempt a @Check[will|dc:32|options:inflicts:clumsy,inflicts:enfeebled,inflicts:stupefied] save. Regardless of outcome, the target is then immune to Inflict Misery for 1 minute.</p><p><strong>Success</strong> The target is unaffected.</p><p><strong>Failure</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.Clumsy]{Clumsy 2}, @UUID[Compendium.pf2e.conditionitems.Item.Enfeebled]{Enfeebled 2} and @UUID[Compendium.pf2e.conditionitems.Item.Stupefied]{Stupefied 2} for 1 round.</p><p><strong>Critical Failure</strong> As failure, but for 1 minute.</p>" },
  "Touch of Ages": { type: "action", system: {"traits":{"value":["curse","divine"]}}, html: "<p>A toshigami's attacks bestow a curse that alters the very flow of time in those they attack. When a toshigami hits a creature with a melee Strike, the creature must attempt a @Check[fortitude|dc:38] save as its perspective shifts rapidly between that of advanced age and an infantile state. Regardless of the outcome, the creature is temporarily immune for 1 minute.</p><p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Success</strong> The creature becomes @UUID[Compendium.pf2e.conditionitems.Item.Clumsy]{Clumsy 1}, @UUID[Compendium.pf2e.conditionitems.Item.Enfeebled]{Enfeebled 1}, and @UUID[Compendium.pf2e.conditionitems.Item.Stupefied]{Stupefied 1} for 1 round.</p><p><strong>Failure</strong> The creature becomes @UUID[Compendium.pf2e.conditionitems.Item.Clumsy]{Clumsy 2}, @UUID[Compendium.pf2e.conditionitems.Item.Enfeebled]{Enfeebled 2}, and @UUID[Compendium.pf2e.conditionitems.Item.Stupefied]{Stupefied 2} for 1 minute.</p><p><strong>Critical Failure</strong> As failure, but the conditions are permanent.</p>" },
  "Blinding Spittle": { type: "action", system: {"traits":{"value":[]}}, html: "<p>A creature hit by a pagulin's spit must attempt a @Check[fortitude|dc:22] save.</p><p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Success</strong> The creature is @UUID[Compendium.pf2e.conditionitems.Item.Dazzled]{Dazzled} for 1 round. It can use an Interact action to wipe away the spittle and remove the dazzled condition.</p><p><strong>Failure</strong> As success, except the creature is @UUID[Compendium.pf2e.conditionitems.Item.Blinded]{Blinded} for 1 round instead of dazzled.</p><p><strong>Critical Failure</strong> As failure, but the creature is blinded for 1 minute. The creature needs 2 total Interact actions to wipe away the spittle.</p>" },
  "Trio's Torment": { type: "action", system: {"traits":{"value":["auditory","emotion","fear","mental"]}}, html: "<p>The Ghostlight Sister begins playing a catchy song that compels others to dance. If other Ghostlight Sisters within 30 feet of her want to join the Trio's Torment, the Ghostlight Sister can delay to begin the torment. In this case, the effect occurs after the last Ghostlight Sister uses Trio's Torment or when one of them chooses to complete that round of the torment. Each non–Ghostlight Sister in a @Template[type:emanation|distance:50] must attempt a @Check[will|dc:24|options:inflicts:frightened] save; for each additional Ghostlight Sister involved, the save DC increases by 1 (to a maximum of DC 26). The effect lasts until the end of the next round, but if all of the Ghostlight Sisters choose to Sustain the effect on all affected creatures that remain within the emanation, the effect persists for one additional round.</p><p><strong>Critical Success</strong> The creature is unaffected and is temporarily immune for 1 hour.</p><p><strong>Success</strong> The creature can't use actions with the move trait except to dance, which uses the Stride action to move up to half the creature's Speed. If the creature has other Speeds, it can also dance using those modes of travel. If it's after dark, the creature becomes @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 1}.</p><p><strong>Failure</strong> As success, and the creature must spend at least 1 action each turn dancing; the creature becomes @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 2}.</p><p><strong>Critical Failure</strong> As failure, but the creature becomes @UUID[Compendium.pf2e.conditionitems.Item.Frightened]{Frightened 3}.</p>" },
  "Agonizing Overload": { type: "action", system: {"traits":{"value":["divine"]}}, html: "<p><strong>Effect</strong> The pain milker emits a shrill whine and exudes a blast of violet light. All creatures in area B2 must attempt a @Check[fortitude|dc:30] save. This DC is reduced by 2 if the machine is broken.</p><p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Success</strong> The creature takes @Damage[4d10[vitality]] or @Damage[4d10[void]] damage (whichever is more harmful).</p><p><strong>Failure</strong> The creature takes @Damage[8d10[vitality]] or @Damage[8d10[void]] damage (whichever is more harmful) and is @UUID[Compendium.pf2e.conditionitems.Item.Enfeebled]{Enfeebled 1}.</p><p><strong>Critical Failure</strong> As failure but @Damage[16d10[vitality]] or @Damage[16d10[void]] damage and @UUID[Compendium.pf2e.conditionitems.Item.Enfeebled]{Enfeebled 2}.</p>" },
  "Wasting Gaze": { type: "action", system: {"traits":{"value":["occult"]}}, html: "<p>The weykoward glances at an item of 4 Bulk or less it can see within 30 feet. A creature holding or wearing the object must attempt a @Check[will|dc:26] save. An unattended item always critically fails this save.</p><p><strong>Critical Success</strong> The targeted item is unaffected. All of the creature's equipment is immune to Wasting Gaze for 24 hours.</p><p><strong>Success</strong> The item is unaffected.</p><p><strong>Failure</strong> The item loses @Damage[10d6[untyped]] Hit Points; this can make the item broken, but it can't reduce the target's Hit Points beyond its Broken Threshold.</p><p><strong>Critical Failure</strong> The target item loses @Damage[20d6[untyped]] Hit Points. This can't reduce the item below 1 Hit Point.</p>" },
  "Tainted Taste": { type: "action", system: {"traits":{"value":["divine","healing","poison"]}}, html: "<p><strong>Effect</strong> The creature must attempt a @Check[fortitude|dc:22] save with the following effects; the drinker is then temporarily immune to the water's Tainted Taste for 24 hours.</p><p><strong>Critical Success</strong> The target is healed @Damage[4d8[healing]] Hit Points, and any wounded condition it has is removed.</p><p><strong>Success</strong> The target regains @Damage[2d8[healing]] Hit Points, and its wounded condition is removed.</p><p><strong>Failure</strong> The target regains @Damage[1d8[healing]] Hit Points and gains the @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 1} condition.</p><p><strong>Critical Failure</strong> The target takes @Damage[1d8[poison]] damage and gains the @UUID[Compendium.pf2e.conditionitems.Item.Drained]{Drained 1} condition.</p>" },
  "Synesthesia": { type: "spell", system: {"defense":{"save":{"basic":false,"statistic":"will"}},"duration":{"sustained":false,"value":"varies"},"traits":{"value":["concentrate","manipulate","mental"]}}, html: "<p>The target's senses are suddenly rewired in unexpected ways, causing them to process noises as bursts of color, smells as sounds, and so on. This has three effects, and the target must attempt a Will save.</p><ul><li><p>Due to the distraction, the target must succeed at a @Check[flat|dc:5|showDC:all] each time it uses a concentrate action, or the action fails and is wasted.</p></li><li><p>The target's difficulty processing visual input makes all creatures and objects @UUID[Compendium.pf2e.conditionitems.Item.Concealed]{Concealed} from it.</p></li><li><p>The creature has trouble moving, making it @UUID[Compendium.pf2e.conditionitems.Item.Clumsy]{Clumsy 3} and giving it a –10-foot status penalty to its Speeds.</p></li></ul><p><strong>Critical Success</strong> The target is unaffected.</p><p><strong>Success</strong> The target is affected for 1 round.</p><p>@UUID[Compendium.pf2e.spell-effects.Item.Spell Effect: Synesthesia (Success)]{Spell Effect: Synesthesia (Success)}</p><p><strong>Failure</strong> The target is affected for 1 minute.</p><p>@UUID[Compendium.pf2e.spell-effects.Item.Spell Effect: Synesthesia (Failure)]{Spell Effect: Synesthesia (Failure)}</p><p><strong>Critical Failure</strong> As failure, and the target is @UUID[Compendium.pf2e.conditionitems.Item.Stunned]{Stunned 2} as it attempts to process the sensory shifts.</p>" },
  "Whispered Revelation": { type: "action", system: {"traits":{"value":["incapacitation","mental","occult"]}}, html: "<p>Simandu whispers an overwhelming secret to an adjacent creature—the nature of the secret is so staggering that the creature's mind immediately recoils from the truth and forgets it; the creature must then attempt a @Check[will|dc:41] save.</p><p><strong>Critical Success</strong> The creature is @UUID[Compendium.pf2e.conditionitems.Item.Off-Guard]{Off-Guard} until the end of Simandu's turn.</p><p><strong>Success</strong> The creature is @UUID[Compendium.pf2e.conditionitems.Item.Slowed]{Slowed 1} for 1 round.</p><p><strong>Failure</strong> The creature is @UUID[Compendium.pf2e.conditionitems.Item.Stunned]{Stunned 3}.</p><p><strong>Critical Failure</strong> The creature becomes @UUID[Compendium.pf2e.conditionitems.Item.Paralyzed]{Paralyzed} for 1 minute. At the end of each of its turns, it can attempt a new @Check[will|dc:41] save to end this effect early.</p>" },
  "Sagebane": { type: "action", system: {"traits":{"value":["occult"]}}, html: "<p>When the kurobozu damages a living creature with an unarmed Strike, the target must succeed at a @Check[fortitude|dc:24|options:inflicts:stupefied] save or become @UUID[Compendium.pf2e.conditionitems.Item.Stupefied]{Stupefied 1} for 1 minute.</p><p>Further damage dealt by the kurobozu resets the duration to 1 minute and increases the stupefied value by 1 on a failed save, to a maximum of stupefied 4.</p>" },
  "Splatter Viscera": { type: "action", system: {"traits":{"value":[]}}, html: "<p>Targets hit by a decaying flesh Strike must succeed at a @Check[fortitude|dc:40] save or be @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 1} (@UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 2} on a critical failure). This condition is cumulative with itself and with the sickened condition from the mosquito aura, up to a maximum value of @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 4}. If the Strike critically hits, the target also takes @Damage[2d6[persistent,acid]] damage.</p>" },
  "Captivating Dance": { type: "action", system: {"traits":{"value":["incapacitation","mental","primal","visual"]}}, html: "<p>The baobhan sith sways rhythmically and Strides up to their Speed. Each creature within 30 feet of the baobhan sith at the end of their movement must attempt a @Check[will|dc:25] save.</p><p><strong>Critical Success</strong> The creature is unaffected and is temporarily immune to Captivating Dance for 24 hours.</p><p><strong>Success</strong> The creature is @UUID[Compendium.pf2e.conditionitems.Item.Slowed]{Slowed 1} for 1 round and is temporarily immune to Captivating Dance for 24 hours.</p><p><strong>Failure</strong> The creature is @UUID[Compendium.pf2e.conditionitems.Item.Fascinated]{Fascinated}, and it must spend at least 1 of its actions on each of its turns to move closer to the baobhan sith as expediently as possible, while avoiding obvious dangers. If the creature ends its movement or turn adjacent to the fey, it is @UUID[Compendium.pf2e.conditionitems.Item.Slowed]{Slowed 1} until the end of its next turn.</p><p><strong>Critical Failure</strong> As failure, but the creature must spend each of its actions moving closer to the baobhan sith, and if it ends its movement or turn adjacent to the fey, it is @UUID[Compendium.pf2e.conditionitems.Item.Paralyzed]{Paralyzed} until the end of its next turn.</p>" },
};

export async function sweepTests(root = new URL("../../", import.meta.url).href) {
  const from = f => import(new URL(`scripts/${f}`, root).href);
  const w = world();
  const { later } = await from("shared.mjs");
  const [SS, SL, SD, DC, IM] = [await from("spellsaves.mjs"), await from("spellsavelogic.mjs"), await from("spelldamage.mjs"), await from("dcs.mjs"), await from("immunitylogic.mjs")];
  DC.dcHooks();
  SD.spellDamageHooks();
  /* PF2e's enricher and the page, as far as this reads them; every roll comes to 10 a damage formula */
  foundry.applications = { ...foundry.applications, ux: { TextEditor: { implementation: { enrichHTML: async t => t } } } };
  const formulas = s => [...s.matchAll(/@Damage\[((?:[^[\]]|\[[^\]]*\])*)\]/g)].map(m => m[1].split("|")[0]);
  globalThis.document = {
    createElement: () => ({
      querySelectorAll() {
        return formulas(this.innerHTML).map(formula => ({ dataset: { formula } }));
      },
    }),
  };
  const Roll = CONFIG.Dice.rolls[0];
  Roll.prototype.evaluate = async function () {
    Object.defineProperty(this, "total", { value: 10, configurable: true, writable: true });
    return this;
  };
  const idle = async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise(r => setTimeout(r, 1));
      await later(() => null, "idle");
    }
  };
  const failed = [];
  let n = 0;
  const check = async (name, fn) => {
    try {
      await fn();
      n++;
    } catch (e) {
      failed.push(`${name}: ${String(e.message).split("\n").slice(0, 12).join("\n  ")}`);
    }
  };
  const goblin = (o = {}) => w.actor({ type: "npc", name: "Goblin", hp: 200, max: 200, ...o });
  const caster = goblin({ name: "Ogre" });
  let made = 0;
  const item = (name, more = {}) => {
    const t = TEXTS[name];
    return w.know({ uuid: `Item.sweep${++made}`, type: t.type, name, rank: 4, actor: caster, system: { ...structuredClone(t.system), description: { value: t.html } }, ...more });
  };
  const written = (html, name = "Test Hex") =>
    w.know({ uuid: `Item.sweep${++made}`, type: "action", name, actor: caster, system: { traits: { value: [] }, description: { value: `<p>The target attempts a @Check[fortitude|dc:20] save.</p>${html}` } } });
  /* PF2e's own save card, through the module's hook */
  const save = async (who, it, degree, { stat = "fortitude", dc = 20, reroll = false } = {}) => {
    const m = await ChatMessage.implementation.create({
      actor: who,
      token: who.token,
      speaker: { token: who.token.id, actor: who.id },
      author: game.user,
      flags: {
        pf2e: {
          origin: { type: it.type, uuid: it.uuid },
          context: { type: "saving-throw", outcome: DEGREES[degree], dc: { value: dc }, domains: [stat, "saving-throw"], statistic: stat, options: [], isReroll: reroll },
        },
      },
    });
    await idle();
    return m;
  };
  const conds = a =>
    a.itemTypes.condition
      .map(c => {
        const d = a.items.get(c.flags.pf2e?.grantedBy?.id)?.system.duration;
        return `${c.slug}${c.value == null ? "" : ` ${c.value}`}${!d ? "" : d.unit === "unlimited" ? " (unlimited)" : ` (${d.value} ${d.unit})`}`;
      })
      .sort()
      .join(", ");
  const rows = m => Object.values(m.flags[ID]?.spellSaves ?? {}).flatMap(s => s.rows ?? []);
  const states = m => rows(m).map(r => r.state);
  const hurt = a => 200 - a.system.attributes.hp.value;
  const dcOf = (a, slug) => a.itemTypes.condition.find(c => c.slug === slug)?.flags[ID]?.dc;
  const warned = async fn => {
    const old = ui.notifications,
      said = [];
    ui.notifications = { ...old, warn: t => void said.push(t), info: () => {}, error: () => {} };
    try {
      await fn();
    } finally {
      ui.notifications = old;
    }
    return said;
  };
  const reads = (name, degree) => SL.readResults(TEXTS[name].html, {})[degree];

  /* ---------- sickened and its Retch ---------- */
  await check("A1: sickened from a failed save remembers Retch against that save's DC, says so, and reminds at the turn's start", async () => {
    const [a, b] = [w.actor({ name: "Hero" }), goblin()],
      fight = w.fight(a, b);
    await save(a, item("Burning Badger Guts Snare"), 1, { dc: 27 });
    const rec = dcOf(a, "sickened");
    assert.deepEqual([rec.dc, rec.stat, rec.how], [27, "fortitude", "retch"]);
    const kinds = () => w.cards("dcCard").filter(m => m.flags[ID].dcCard.actor === a.uuid).map(m => m.flags[ID].dcCard.kind);
    assert.deepEqual(kinds(), ["remembered"]);
    w.call("pf2e.startTurn", fight.turns[0]);
    await idle();
    assert.equal(kinds().length, 2);
    w.peace();
  });
  await check("A15: the Undo of a save that raised sickened gives the first save's DC back", async () => {
    const a = goblin();
    await save(a, written("<p><strong>Failure</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 1}.</p>"), 1, { dc: 15 });
    const m = await save(a, written("<p><strong>Failure</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 3}.</p>", "Test Bile"), 1, { dc: 30 });
    assert.deepEqual([conds(a), dcOf(a, "sickened").dc], ["sickened 3", 30]);
    await SS.undoSpellSaves(m, "save");
    await idle();
    assert.deepEqual([conds(a), dcOf(a, "sickened").dc, dcOf(a, "sickened").how], ["sickened 1", 15, "retch"]);
  });
  await check("A15: a Retch's Undo with sickened from two sources leaves each its own DC", async () => {
    const a = goblin({ player: true });
    await save(a, written("<p><strong>Failure</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 2} for 1 minute.</p>"), 1, { dc: 30 });
    await save(a, written("<p><strong>Failure</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 1}.</p>", "Test Bile"), 1, { dc: 15 });
    const dcs = () => a.itemTypes.condition.map(c => [c.value, c.flags[ID].dc.dc]).sort();
    assert.deepEqual(dcs(), [[1, 15], [2, 30]]);
    await DC.rollReduce(a, a.getCondition("sickened"), "retch");
    const r = a.rolled.pop();
    const m = await ChatMessage.implementation.create({
      actor: a,
      token: a.token,
      speaker: { token: a.token.id, actor: a.id },
      author: game.user,
      flags: { pf2e: { context: { type: "saving-throw", outcome: "success", dc: r.dc ?? r.opts?.dc, domains: ["fortitude"], options: r.extra ?? r.opts.extraRollOptions } } },
    });
    await idle();
    await DC.undoReduce(m);
    await idle();
    assert.deepEqual(dcs(), [[1, 15], [2, 30]]);
  });

  /* ---------- a second save of another kind ---------- */
  await check("A2: Phantasmal Killer's Fortitude save isn't answered with its Will save's results: a line for the GM", async () => {
    for (const degree of [0, 1, 2]) {
      const a = goblin();
      const m = await save(a, item("Phantasmal Killer"), degree);
      assert.deepEqual([conds(a), hurt(a), states(m)], ["", 0, ["gm"]]);
      assert.ok(rows(m)[0].hidden);
    }
  });
  await check("A2: the second save leaves what the first one gave, and its reroll still takes the first result back", async () => {
    const a = goblin(),
      s = item("Phantasmal Killer");
    const first = await save(a, s, 1, { stat: "will" });
    assert.deepEqual([conds(a), hurt(a)], ["frightened 2", 10]);
    await save(a, s, 2);
    assert.deepEqual([conds(a), hurt(a)], ["frightened 2", 10]);
    await first.delete(); /* as PF2e does, before the new card */
    await save(a, s, 2, { stat: "will", reroll: true });
    assert.deepEqual([conds(a), hurt(a)], ["frightened 1", 10]);
  });
  await check("A2: a save the creature may choose is its own", () => {
    assert.equal(SL.otherSave("will", TEXTS["Shadow Raid"].html, "reflex"), null);
    assert.equal(SL.otherSave("reflex", TEXTS["Shadow Raid"].html, "reflex"), null);
  });
  const post = async (it, context, more = {}) => {
    const { flags, ...rest } = more;
    const m = await ChatMessage.implementation.create({
      actor: caster,
      item: it,
      token: caster.token,
      speaker: { token: caster.token.id, actor: caster.id },
      author: game.user,
      timestamp: Date.now(),
      ...rest,
      flags: { pf2e: { origin: { type: "spell", uuid: it.uuid, rollOptions: context ? [] : ["origin:action:slug:cast-a-spell"] }, ...(context ? { context } : { casting: true }) }, ...flags },
    });
    await idle();
    return m;
  };
  const cast = (it, ...targets) => post(it, null, { flags: { [ID]: { targets: targets.map(a => a.token.uuid) } } });
  const damage = async (it, total) => {
    const m = await post(it, { type: "damage-roll", options: [] }, { rolls: [Object.assign(new w.DamageRoll("4d6", total))] });
    return m;
  };
  await check("A3: a spell's damage goes by its own save, not a later save of another kind (Phantasmal Calamity)", async () => {
    const a = goblin(),
      s = item("Phantasmal Calamity");
    await cast(s, a);
    await save(a, s, 0, { stat: "will" });
    await save(a, s, 2, { stat: "reflex" });
    await damage(s, 40);
    assert.equal(hurt(a), 80);
  });
  await check("A3: the save the creature chose counts for the damage (Shadow Raid)", async () => {
    const a = goblin(),
      s = item("Shadow Raid");
    await cast(s, a);
    await save(a, s, 2, { stat: "will" });
    await damage(s, 40);
    assert.equal(hurt(a), 20);
  });

  /* ---------- a troop: four tokens, one creature (PF2e 8.7, found by placing one live) ---------- */
  const troop = (n = 4) => {
    const parts = Array.from({ length: n }, () => goblin()),
      byId = id => parts.find(a => a.token.id === id)?.token;
    for (const a of parts) Object.assign(a.token, { flags: { pf2e: { troop: { id: `troop${parts[0].id}` } } }, parent: { tokens: { get: byId } } });
    return parts;
  };
  await check("a fireball's damage hits a troop once, by the first of its tokens whose save is known; the Undo and a later save change nothing", async () => {
    const parts = troop(),
      s = item("Shadow Raid");
    await cast(s, ...parts);
    await save(parts[1], s, 1, { stat: "reflex" });
    const m = await damage(s, 40);
    assert.deepEqual(parts.map(hurt), [0, 40, 0, 0]);
    await save(parts[0], s, 0, { stat: "reflex" });
    assert.deepEqual(parts.map(hurt), [0, 40, 0, 0]);
    const row = Object.values(game.messages.get(m.id).flags[ID].spellDamage.rows);
    assert.deepEqual(row.map(r => r.state).sort(), ["applied", "none", "none", "none"]);
  });
  await check("a troop's saves on one cast card count once", async () => {
    const [x, y] = troop(2),
      s = item("Phantasmal Killer"),
      m = await cast(s, x, y),
      row = a => SS.onSpellSave(a.token, { dc: 20, stat: "will", degree: 1, origin: s.uuid, card: m.id, key: `${m.id}:${a.token.id}`, value: 12, basic: false }, m, a.token.id);
    await row(x);
    await row(y);
    assert.deepEqual([conds(x), conds(y)], ["frightened 2", ""]);
  });

  /* ---------- the result told of whoever fails (Vomit Swarm put nothing on, seen live) ---------- */
  await check("'A creature that fails its saving throw also becomes Sickened 1' gives the condition; a success gives nothing", async () => {
    const [a, b, c] = [goblin(), goblin(), goblin()],
      s = item("Vomit Swarm");
    await save(a, s, 1, { stat: "reflex" });
    await save(b, s, 0, { stat: "reflex" });
    await save(c, s, 2, { stat: "reflex" });
    assert.deepEqual([conds(a), conds(b), conds(c)], ["sickened 1", "sickened 1", ""]);
  });
  await check("the same said other ways: at the sentence's end, in brackets after the save, with 'or be', and a critical failure of its own", async () => {
    const both = async (name, stat) => {
      const [a, b] = [goblin(), goblin()];
      await save(a, item(name), 1, { stat });
      await save(b, item(name), 0, { stat });
      return [conds(a), conds(b)];
    };
    assert.deepEqual(await both("Rip the Spirit", "fortitude"), ["drained 1", "drained 1"]);
    assert.deepEqual(await both("Soul Shriek", "will"), ["stunned 1", "stunned 3"]);
    assert.deepEqual(await both("Breathe Death", "fortitude"), ["", "drained 1"]);
    assert.deepEqual(await both("Noxious Breath", "fortitude"), ["sickened 1", "sickened 2"]);
  });
  await check("a result for some creatures only is told to the GM, not put on (Chill Touch's undead, a howl's 120 feet)", async () => {
    const a = goblin(),
      m = await save(a, item("Chill Touch"), 1, { stat: "fortitude" });
    assert.equal(conds(a), "");
    assert.ok(rows(m).some(r => r.state === "gm" && /Off-Guard/.test(r.text)));
    const b = goblin(),
      n = await save(b, item("Howl"), 0, { stat: "will" });
    assert.ok(!b.hasCondition("fleeing"));
    assert.ok(rows(n).some(r => /If it applies: Any creature .*120 feet/.test(r.text)));
  });

  /* ---------- "As failure, but" ---------- */
  const plan = (name, degree) => {
    const p = SL.damagePlan(TEXTS[name].html, degree);
    return p?.gm ? "gm" : (p?.html.flatMap(formulas) ?? null);
  };
  await check("A4: 'As failure, but' deals the failure's damage too; a changed amount is the GM's", async () => {
    const a = goblin();
    await save(a, item("Entropic Feedback"), 0, { stat: "will" });
    assert.deepEqual([conds(a), hurt(a)], ["drained 2, stupefied 2 (1 minutes)", 10]);
    const b = goblin();
    const m = await save(b, item("Wind Strike"), 0);
    assert.deepEqual([hurt(b), states(m).includes("gm"), b.hasCondition("prone")], [0, true, true]);
    assert.deepEqual([plan("Entropic Feedback", 0), plan("Wind Strike", 0), plan("Wind Strike", 1)], [["10d6[mental]"], "gm", ["4d8[sonic]"]]);
  });
  await check("A4: the rest of 'As failure, except' is told to the GM with no condition in it (Reactive Slime)", async () => {
    const a = goblin();
    const m = await save(a, item("Reactive Slime"), 0, { stat: "reflex" });
    assert.equal(hurt(a), 10);
    assert.ok(rows(m).some(r => r.state === "rest" && r.hidden && /Broken/.test(r.text)));
  });
  await check("the Undo gives back the hit points drained took, as well as the damage", async () => {
    const a = goblin({ level: 5 }),
      hp = a.system.attributes.hp,
      make = a.createEmbeddedDocuments;
    /* PF2e takes its level for each step of a new drained a moment after the condition is made */
    a.createEmbeddedDocuments = async function (...args) {
      const out = await make.apply(this, args);
      for (const c of out) if (c?.slug === "drained") setTimeout(() => (hp.value -= 5 * c.value), 30);
      return out;
    };
    const m = await save(a, item("Entropic Feedback"), 0, { stat: "will" });
    assert.equal(hurt(a), 20); /* 10 for drained 2, 10 damage */
    await SS.undoSpellSaves(m, "save");
    assert.deepEqual([conds(a), hurt(a)], ["", 0]);
  });
  await check("A9: 'As failure, but for 1 minute' and 'but the conditions are permanent' change the times", async () => {
    const [a, b] = [goblin(), goblin()];
    await save(a, item("Inflict Misery"), 0, { stat: "will" });
    assert.equal(conds(a), "clumsy 2 (1 minutes), enfeebled 2 (1 minutes), stupefied 2 (1 minutes)");
    await save(b, item("Touch of Ages"), 0);
    assert.equal(conds(b), "clumsy 2 (unlimited), enfeebled 2 (unlimited), stupefied 2 (unlimited)");
  });
  await check("A10: 'As success, except blinded instead of dazzled' is blinded only", async () => {
    const a = goblin();
    await save(a, item("Blinding Spittle"), 1);
    assert.equal(conds(a), "blinded (1 rounds)");
    const b = goblin();
    await save(b, item("Blinding Spittle"), 0);
    assert.equal(conds(b), "blinded (1 minutes)");
  });
  await check("'On a failure, ... On a critical failure, ...' in a row: the second sentence is read too", async () => {
    const m = await save(
      goblin(),
      w.know({ uuid: "Item.sweepfight", type: "action", name: "Dirty Trick", actor: caster, system: { traits: { value: [] }, description: { value: "<p>The target must attempt a @Check[fortitude|dc:20] save. On a failure, the target is @UUID[Compendium.pf2e.conditionitems.Item.Dazzled]{Dazzled} for 1 round. On a critical failure, the duration increases to 2 rounds.</p>" } } }),
      0
    );
    assert.deepEqual(rows(m).map(r => [r.state, r.text]), [["rest", "the duration increases to 2 rounds."]]);
  });
  await check("A11: 'On a critical failure, the creature is also ...' keeps the failure's conditions", () => {
    const html = `<p>Each creature must attempt a @Check[will|dc:20] save. On a failure, the creature is @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 1}. On a critical failure, the creature is also @UUID[Compendium.pf2e.conditionitems.Item.Slowed]{Slowed 1} for 1 round.</p>`;
    assert.deepEqual(SL.readResults(html, {})[0].conds.map(c => c.slug), ["sickened", "slowed"]);
  });

  /* ---------- whose words, whose time ---------- */
  await check("A5: an attack spell that still deals damage on a miss is the GM's, others are not", async () => {
    for (const [name, degree, state] of [
      ["Live Wire", 1, "gm"],
      ["Horizon Thunder Sphere", 1, "gm"],
      ["Live Wire", 0, "none"],
      ["Horizon Thunder Sphere", 0, "none"],
      ["Snowball", 1, "none"],
    ]) {
      const a = goblin(),
        s = item(name);
      await cast(s, a);
      await post(s, { type: "attack-roll", outcome: DEGREES[degree], target: { token: a.token.uuid }, options: [] });
      const m = await damage(s, 20);
      assert.deepEqual([name, degree, hurt(a), m.flags[ID].spellDamage.rows[a.token.id].state], [name, degree, 0, state]);
    }
  });
  await check("A6: 'and paralyzed on a critical failure' isn't put on by a failure (Life Sap)", async () => {
    const [a, b] = [goblin(), goblin()];
    await save(a, item("Life Sap"), 1);
    assert.equal(conds(a), "drained 1");
    await save(b, item("Life Sap"), 0);
    assert.equal(conds(b), "drained 1, paralyzed (1 rounds)");
  });
  await check("A7: an immunity's time is the one said with it, not the condition's (Captivating Dance)", () => {
    const i = IM.immunityFor(IM.readImmunity(TEXTS["Captivating Dance"].html), 2);
    assert.deepEqual([i.duration.value, i.duration.unit], [24, "hours"]);
  });
  await check("A8: a condition doesn't take the time of the one after it (Painful Vibrations, Live a Thousand Lives)", async () => {
    const [a, b] = [goblin(), goblin()];
    await save(a, item("Painful Vibrations"), 1);
    assert.equal(conds(a), "deafened (1 rounds), sickened 1");
    await save(b, item("Live a Thousand Lives"), 1);
    assert.equal(conds(b), "drained 1, paralyzed (1 rounds)");
  });
  await check("A12: a choice of damage, healing and an item's Hit Points are never dealt", async () => {
    for (const [name, degree] of [["Agonizing Overload", 2], ["Agonizing Overload", 1], ["Agonizing Overload", 0], ["Tainted Taste", 2], ["Wasting Gaze", 1], ["Wasting Gaze", 0]]) {
      const a = goblin();
      const m = await save(a, item(name), degree, { stat: name === "Wasting Gaze" ? "will" : "fortitude" });
      assert.deepEqual([name, degree, hurt(a), states(m).includes("gm")], [name, degree, 0, true]);
    }
  });
  await check("A13: an effect named '(Failure)' that asks failure or critical failure goes on at both (Synesthesia)", async () => {
    const s = item("Synesthesia"),
      uuid = "Compendium.pf2e.spell-effects.Item.Spell Effect: Synesthesia (Failure)";
    const system = {
      duration: { value: 1, unit: "minutes", expiry: "turn-start" },
      rules: [{ key: "ChoiceSet", flag: "degree", choices: [{ label: "PF2E.Check.Result.Degree.Check.failure", value: "failure" }, { label: "PF2E.Check.Result.Degree.Check.criticalFailure", value: "critical-failure" }] }, { key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.stunned" }],
    };
    const src = { type: "effect", name: "Spell Effect: Synesthesia (Failure)", system, flags: {} };
    w.know({ uuid, ...src, toObject: () => structuredClone(src) });
    for (const [degree, on] of [[1, 1], [0, 1], [2, 0]]) {
      const a = goblin();
      const m = await save(a, s, degree, { stat: "will" });
      /* seen live: the critical failure's "Stunned 2" is the effect's, so nothing is "left to you" */
      assert.deepEqual([degree, a.itemTypes.effect.filter(e => e.name === src.name).length, states(m).includes("gm")], [degree, on, false]);
    }
  });
  await check("A14: 'it can attempt a new DC 41 Will save to end this effect early' is a new save (Whispered Revelation)", async () => {
    const a = goblin();
    await save(a, item("Whispered Revelation"), 0, { stat: "will" });
    assert.deepEqual([conds(a), dcOf(a, "paralyzed")?.how], ["paralyzed (1 minutes)", "end"]);
  });
  await check("A16: a build-up with a time rises and starts its time again, up to its maximum; its Undo steps back (Sagebane)", async () => {
    const a = goblin(),
      s = item("Sagebane");
    const top = () => Math.max(...a.itemTypes.condition.map(c => c.value));
    const seen = [];
    let m;
    for (let i = 0; i < 5; i++) {
      m = await save(a, s, 1);
      seen.push(top());
      await w.pass(12);
    }
    assert.deepEqual(seen, [1, 2, 3, 4, 4]);
    await w.pass(40);
    assert.equal(top(), 4); /* the last one's minute isn't over */
    await SS.undoSpellSaves(m, "save");
    const b = goblin(),
      splatter = item("Splatter Viscera");
    for (let i = 0; i < 6; i++) await save(b, splatter, 1);
    assert.equal(conds(b), "sickened 4");
  });

  /* ---------- a card that is gone, an Undo that can't ---------- */
  await check("A17: with the save's card gone, the GMs get the line and the Undo, and a reroll still takes the result back", async () => {
    const a = goblin(),
      s = item("Phantasmal Killer"),
      at = Object.getPrototypeOf([...w.messages].at(-1)),
      update = at.update,
      { error, warn } = console;
    console.error = console.warn = () => {};
    at.update = async () => {
      throw new Error("the card is gone");
    };
    try {
      await save(a, s, 1, { stat: "will" });
    } finally {
      at.update = update;
      Object.assign(console, { error, warn });
    }
    assert.equal(conds(a), "frightened 2");
    const own = [...w.messages].at(-1);
    assert.ok(own.whisper?.length);
    assert.deepEqual(states(own).includes("on"), true);
    assert.equal(a.flags[ID].lastSpellSave.card, own.id);
    await save(a, s, 2, { stat: "will", reroll: true });
    assert.equal(conds(a), "frightened 1");
  });
  await check("an Undo of a condition that changed since says so, and changes nothing", async () => {
    const a = goblin();
    const m = await save(a, item("Phantasmal Killer"), 1, { stat: "will" });
    await a.decreaseCondition("frightened");
    await idle();
    const said = await warned(() => SS.undoSpellSaves(m, "save"));
    assert.equal(conds(a), "frightened 1");
    assert.equal(said.length, 1);
    assert.match(said[0], /frightened.*by hand/);
    const b = goblin();
    const m2 = await save(b, item("Phantasmal Killer"), 1, { stat: "will" });
    assert.deepEqual(await warned(() => SS.undoSpellSaves(m2, "save")), []);
    assert.equal(conds(b), "");
  });
  await check("the Undo of a fade, and of a condition an ability gave, say so when the condition changed since", async () => {
    const AB = await from("abilityconds.mjs"),
      a = goblin();
    await a.increaseCondition("enfeebled", { value: 3 });
    const c = a.getCondition("enfeebled");
    for (const [key, undo] of [["faded", AB.undoFade], ["abilityCond", AB.undoAbility]]) {
      const m = await ChatMessage.implementation.create({ flags: { [ID]: { [key]: { actor: a.uuid, item: c.id, slug: "enfeebled", from: 2, to: 1, undone: false } } } });
      const said = await warned(() => undo(m));
      assert.deepEqual([key, conds(a), said.length, m.flags[ID][key].undone], [key, "enfeebled 3", 1, false]);
    }
  });
  /* ---------- what the review of 0.14.4 found ---------- */
  const COND = x => `@UUID[Compendium.pf2e.conditionitems.Item.${x}]`;
  const hex = (html, { save: stat = "fortitude", basic = false, damage = {} } = {}) =>
    w.know({
      uuid: `Item.sweep${++made}`,
      type: "spell",
      name: "Test Spell",
      rank: 5,
      actor: caster,
      system: { traits: { value: [] }, duration: { value: "", sustained: false }, damage, defense: { save: { statistic: stat, basic } }, description: { value: html } },
    });
  const GRISLY =
    `<p>The target takes 10d6 piercing damage (basic Fortitude save) as the new features erupt.</p><p>In addition, creatures within 30 feet must attempt @Check[will|against:spell] saves, after which they're temporarily immune for 1 hour.</p><hr /><p><strong>Success</strong> The creature is unaffected.</p><p><strong>Failure</strong> The creature is ${COND("Sickened")}{Sickened 1}.</p><p><strong>Critical Failure</strong> The creature is ${COND("Sickened")}{Sickened 2}.</p>`;
  const TEMPEST =
    `<p><strong>Arrive</strong> Each enemy must attempt a Fortitude save.</p><hr /><p><strong>Failure</strong> The creature is ${COND("Drained")}{Drained 2}.</p><p><strong>Critical Failure</strong> The creature is ${COND("Drained")}{Drained 3}.</p><hr /><p><strong>Depart</strong> All your enemies must attempt @Check[will|name:Depart] saves.</p><hr /><p><strong>Failure</strong> The creature is ${COND("Frightened")}{Frightened 3}.</p><p><strong>Critical Failure</strong> The creature is ${COND("Frightened")}{Frightened 4}.</p>`;
  await check("review: results that belong to a spell's second save go on by that save, and not by its damage's (Grisly Growths)", async () => {
    const [a, b] = [goblin(), goblin()],
      s = hex(GRISLY, { basic: true, damage: { 0: { formula: "10d6", type: "piercing", kinds: ["damage"] } } });
    const m = await save(a, s, 1, { stat: "will" });
    assert.deepEqual([conds(a), states(m).includes("gm")], ["sickened 1", false]);
    const f = await save(b, s, 0, { stat: "fortitude" });
    assert.deepEqual([conds(b), states(f)], ["", []]);
  });
  await check("review: two saves with results of their own each get their own (Incarnate Tempest of Shades); two of one kind are the GM's", async () => {
    const [a, b, c] = [goblin(), goblin(), goblin()],
      s = hex(TEMPEST);
    await save(a, s, 1, { stat: "fortitude" });
    await save(b, s, 1, { stat: "will" });
    assert.deepEqual([conds(a), conds(b)], ["drained 2", "frightened 3"]);
    const m = await save(c, hex(TEMPEST.replace("@Check[will|name:Depart]", "@Check[fortitude|name:Depart]")), 1);
    assert.deepEqual([conds(c), states(m)], ["", ["gm"]]);
  });
  await check("review: two saves of one spell on one cast card keep their own lines and Undo, and are read once", async () => {
    const g = goblin(),
      s = hex(TEMPEST),
      m = await ChatMessage.implementation.create({ actor: caster, token: caster.token, speaker: { token: caster.token?.id }, item: s, flags: { pf2e: { origin: { type: "spell", uuid: s.uuid }, casting: {} } } }),
      { onSpellSave, undoSpellSaves } = await from("spellsaves.mjs"),
      row = stat => onSpellSave(g.token, { dc: 20, stat, degree: 1, origin: s.uuid, card: m.id, key: `${m.id}:${stat}:${g.token.id}`, value: 12, basic: false }, m, g.token.id);
    for (const stat of ["fortitude", "will", "fortitude", "will"]) await row(stat); /* the second round: the page was reloaded */
    assert.equal(conds(g), "drained 2, frightened 3");
    const slots = Object.keys(m.flags[ID].spellSaves);
    assert.equal(slots.length, 2);
    for (const slot of slots) await undoSpellSaves(m, slot);
    assert.equal(conds(g), "");
  });
  await check("review: a save with an 'or' of its own before the results isn't theirs (Possession)", async () => {
    const a = goblin(),
      s = hex(
        `<p>The target must attempt a Will save. If the possessed body dies, you must succeed at a Fortitude save or be ${COND("Paralyzed")} for 1 hour.</p><p><strong>Failure</strong> The target is ${COND("Slowed")}{Slowed 1} for 1 round.</p>`,
        { save: "will" }
      );
    await save(a, s, 1, { stat: "will" });
    assert.equal(conds(a), "slowed 1 (1 rounds)");
  });
  await check("review: damage in a result with no roll in its text is told to the GM", async () => {
    const m = await save(goblin(), hex(`<p><strong>Failure</strong> The creature falls ${COND("Prone")}.</p><p><strong>Critical Failure</strong> The creature falls ${COND("Prone")} and takes 1d6 bludgeoning damage.</p>`), 0);
    assert.ok(rows(m).some(r => r.hidden && /1d6 bludgeoning/.test(r.text)));
    const calm = await save(goblin(), hex(`<p><strong>Failure</strong> The creature falls ${COND("Prone")}.</p>`), 1);
    assert.deepEqual(states(calm), ["on"]);
  });
  await check("review: a text with no results brings no line about another save (a kobold's breath)", async () => {
    const m = await save(goblin(), hex("<p>Each creature must attempt a basic Fortitude save.</p><p>@Check[fortitude|against:class-spell] @Check[reflex|against:class-spell]</p>"), 1, { stat: "reflex" });
    assert.deepEqual(rows(m), []);
  });
  await check("review: a text's own basic save is the damage's, whatever the spell's data says (Searing Rain)", async () => {
    const a = goblin(),
      s = hex("<p>Boiling water deals 6d6 bludgeoning damage, with a basic Reflex save to each creature in the area.</p>", { basic: true, damage: { 0: { formula: "6d6", type: "bludgeoning", kinds: ["damage"] } } });
    await cast(s, a);
    await save(a, s, 2, { stat: "reflex" });
    await damage(s, 40);
    assert.equal(hurt(a), 20);
  });

  await check("no error reached the GM", () => assert.deepEqual(w.errors, []));
  if (failed.length) throw new Error(`${failed.length} of ${n + failed.length} sweep checks (saves and spell damage) failed:\n- ${failed.join("\n- ")}`);
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const other = process.argv[2] ? pathToFileURL(`${process.argv[2].replace(/\/$/, "")}/`).href : undefined;
  sweepTests(other).then(
    n => {
      console.log(`sweep-a: ${n} checks passed`);
      process.exit(0);
    },
    e => {
      console.error(e.message);
      process.exit(1);
    }
  );
}
