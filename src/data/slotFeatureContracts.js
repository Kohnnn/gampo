// slotFeatureContracts.js — Wave 32 deeper per-template explanations.
//
// Each entry maps a slot template id to a structured contract that the
// SlotsGame "Feature contract" panel renders. The shape is:
//   {
//     summary:    short 1-line pitch
//     mechanics:  array of { name, detail } describing each feature
//     bonusEntry: how the bonus is triggered (or null)
//     bonusFlow:  array of bullets describing the bonus
//     volatility: math note (per-template hint)
//     buyBonus:   note on bonus buy if applicable
//   }
//
// Math terms mirror `slotFactory.js`. The contracts here surface the rules in
// plain English so the player knows what to expect.

export const SLOT_FEATURE_CONTRACTS = {
    'vault-rush': {
        summary: 'Bank-themed coin meter slot. Collect coins to fill the vault, then unlock free spins.',
        mechanics: [
            { name: 'Coin meter', detail: 'Each coin symbol that lands counts toward a 30-coin meter. Each coin pays 0.32x bet on the spot. Filling the meter triggers the Hold & Spin board.' },
            { name: 'Scatter free spins', detail: '3+ bonus scatters across the reels award 6 free spins.' },
            { name: 'Anticipation', detail: 'Reels 4 and 5 slow down dramatically when 2+ scatters land in earlier reels.' },
            { name: 'Wins', detail: 'Pays both ways across 5 reels using ways-pays evaluation. Vault symbol pays the headline 8x.' },
        ],
        bonusEntry: 'Land 3+ bonus scatters or fill the coin meter.',
        bonusFlow: [
            '6 free spins triggered.',
            'Scatter respin pulses + persistent coin counts.',
            'Coin meter resets at the end of the bonus.',
        ],
        volatility: 'High volatility — small wins frequent, headline wins rare.',
        buyBonus: 'Buy options: 5.2x (lite, 2 scatters), 5.4x (standard, 3 scatters), 5.5x (super, 4 scatters).',
    },
    'river-catcher': {
        summary: 'Fishing-themed line pays with hook bonuses and shell free spins.',
        mechanics: [
            { name: '20 paylines', detail: 'Wins are evaluated left-to-right across 20 fixed paylines.' },
            { name: 'Hook hero', detail: 'The catcher symbol pays the headline 9x and substitutes nothing — line pay only.' },
            { name: 'Wild', detail: 'Substitutes for any non-scatter symbol on a payline.' },
            { name: 'Wild multiplier', detail: 'Any line win that uses a wild substitute pays double (x2).' },
            { name: 'Anticipation', detail: 'Reels slow on 2+ scatters in a single spin.' },
        ],
        bonusEntry: '3+ shell scatters anywhere on the reels.',
        bonusFlow: [
            '7 free spins triggered.',
            'Scatter retrigger keeps the bonus rolling.',
            'Side character animations on big hits.',
        ],
        volatility: 'High volatility.',
        buyBonus: 'Buy options: 11.9x (3 scatters), 12.4x (super, 4 scatters).',
    },
    'dust-rail': {
        summary: 'Western-themed expanding-wild slot with sheriff badges.',
        mechanics: [
            { name: 'Expanding wilds', detail: 'When a wild lands on reel 2-5 it expands to cover the full reel for the spin.' },
            { name: 'Wild multiplier', detail: 'Any line win using an expanded wild badge pays double (x2).' },
            { name: 'Lines', detail: '20 paylines, left-to-right.' },
            { name: 'Bonus badges', detail: '3+ badges trigger 5 free spins. Expanding wilds stay active during the bonus.' },
        ],
        bonusEntry: '3+ sheriff badge scatters.',
        bonusFlow: [
            '5 free spins.',
            'Wilds keep expanding to fill their reel during the bonus.',
        ],
        volatility: 'Medium-high volatility.',
        buyBonus: 'Buy options: 7.8x (standard), 8.6x (super).',
    },
    'storm-banner': {
        summary: 'Mythic ways-pays with total-win banner reveals.',
        mechanics: [
            { name: 'Ways pays', detail: 'No paylines — pays anywhere a matching symbol appears in 3+ adjacent reels left-to-right.' },
            { name: 'Total win banner', detail: 'When a win lands, a centered banner draws in showing the total credits.' },
            { name: 'Expanding wilds', detail: 'Wilds expand to fill the reel they land on.' },
            { name: 'Wild multiplier', detail: 'Any ways win carried by an expanded wild reel pays triple (x3).' },
        ],
        bonusEntry: '3+ rune scatters.',
        bonusFlow: [
            '8 free spins.',
            'Expanding wilds remain expanded.',
            'Persistent multiplier seeds at 1x.',
        ],
        volatility: 'High volatility.',
        buyBonus: null,
    },
    'bassline-bonus': {
        summary: 'Neon rock theme with cluster pays and a tumble multiplier ladder.',
        mechanics: [
            { name: 'Cluster pays', detail: '5+ matching symbols touching orthogonally form a cluster. Larger clusters = bigger pay.' },
            { name: 'Cascade', detail: 'Winning symbols disappear and new ones tumble in. Each cascade bumps the multiplier ladder: 1x → 2x → 3x → 5x → 10x.' },
            { name: 'Multiplier orbs', detail: 'Orb symbols carry a random 2x–100x value. On any winning tumble the orb values are summed and multiply the whole win.' },
            { name: 'Intro overlay', detail: 'First spin shows a neon intro card with the volatility cue.' },
        ],
        bonusEntry: '3+ ticket scatters.',
        bonusFlow: [
            '6 free spins.',
            'Cascade ladder resets every spin.',
            'Big-energy result pulses on every cluster.',
        ],
        volatility: 'High volatility — wide variance from cascade chains.',
        buyBonus: null,
    },
    'scarab-spin': {
        summary: 'Egyptian respin slot. Scarabs trigger a guaranteed-win respin.',
        mechanics: [
            { name: 'Scarab respin', detail: 'Six or more scarabs, coins, orbs, or collectors trigger a Hold & Spin sequence with three respins. Every new special cell locks in place.' },
            { name: 'Lock boost', detail: 'Each locked wild applies a 1.4x multiplier to any winning line that crosses it.' },
            { name: 'Total win banner', detail: 'Big wins replace the reel with a centered total-win celebration.' },
        ],
        bonusEntry: 'Land 3+ scarab symbols anywhere on the reels.',
        bonusFlow: [
            'Three respins begin with every triggered special cell locked.',
            'A new coin, collector, doubler, or jackpot cell locks and resets the counter to three.',
            'Total win banner if the respin produces a stake-sized win.',
        ],
        volatility: 'High volatility.',
        buyBonus: null,
    },
    'bars': {
        summary: 'Classic 3-reel single-line slot. Sevens pay the jackpot.',
        mechanics: [
            { name: 'Single line', detail: 'One payline, three reels.' },
            { name: 'Jackpot', detail: 'Triple sevens pay the 30x headline jackpot.' },
            { name: 'Bar tiers', detail: 'BBB / BB / B and bell + cherry symbols form a classic ladder.' },
        ],
        bonusEntry: null,
        bonusFlow: [],
        volatility: 'Low volatility — small wins frequent.',
        buyBonus: null,
    },
    'blue-samurai': {
        summary: 'Stacked-wild reel slot. A full samurai stack turns the reel wild.',
        mechanics: [
            { name: 'Stacked wild reel', detail: 'When a samurai stack of 4+ lands on a single reel, the entire reel turns wild for the spin.' },
            { name: 'Lines', detail: '20 paylines with a 1.3x boost when a stacked-wild reel is part of the win.' },
        ],
        bonusEntry: 'Stacked wilds — feature trigger is automatic when a 4+ stack lands.',
        bonusFlow: [
            'Reel wilds in for the rest of the spin.',
            'Wins that cross the wild reel get a 1.3x boost.',
        ],
        volatility: 'High volatility.',
        buyBonus: null,
    },
    'wanted-revelation': {
        summary: 'Mystery-symbol slot. Each spin a paying symbol is randomly revealed.',
        mechanics: [
            { name: 'Mystery reveal', detail: 'Wanted symbols on the reels morph into the same paying symbol before evaluation. The "wanted-poster" overlay shows which symbol won.' },
            { name: 'Lines', detail: '20 paylines, left-to-right.' },
            { name: 'Dark win overlay', detail: 'Big wins fade the backdrop so the reveal pops.' },
        ],
        bonusEntry: '3+ star scatters.',
        bonusFlow: [
            '6 free spins.',
            'Wanted reveal still applies during free spins.',
        ],
        volatility: 'High volatility.',
        buyBonus: 'Lite (21.3x), Standard (24.2x), Super (20.7x).',
    },
    'gates-ascent': {
        summary: 'Pay-anywhere 6×6 grid. Persistent multiplier ratchets up across free spins.',
        mechanics: [
            { name: 'Pay anywhere', detail: '8+ matching symbols anywhere on the grid form a win.' },
            { name: 'Persistent multiplier', detail: 'During free spins the multiplier increments each scatter retrigger.' },
            { name: 'Anticipation', detail: '4+ scatters cue the trigger animation.' },
        ],
        bonusEntry: '4+ gate scatters.',
        bonusFlow: [
            '8 free spins.',
            'Persistent multiplier seeds at 1x.',
            'Each retrigger adds another multiplier step.',
        ],
        volatility: 'High volatility — designed for big-multiplier hits.',
        buyBonus: 'Standard (12.6x, 4 scatters), Olympus (20.5x, 5 scatters + 2x persistent).',
    },
    'bass-bayou': {
        summary: 'Bayou money-symbol collect. Prize multipliers contribute to each spin, including free spins.',
        mechanics: [
            { name: 'Money symbols', detail: 'Each prize carries a raw bet multiplier, not GC. Raw prizes and line wins are combined, then payout scaling and rounding determine the credited return on that spin.' },
            { name: 'Lines', detail: '20 paylines, left-to-right.' },
            { name: 'Collect overlay', detail: 'Raw collection is shown separately from the total paid return; it is not an additional credit.' },
        ],
        bonusEntry: '3+ tag scatters.',
        bonusFlow: [
            '8 free spins.',
            'Every money symbol that lands is added to the angler collect.',
            'Each spin credits its own scaled return; the bonus total summarizes those credits, not another payout.',
        ],
        volatility: 'Medium-high.',
        buyBonus: 'Bayou (9.3x), Trophy (9.4x).',
    },
    'mummy-cascade': {
        summary: 'Mummy cluster pays with a cascading multiplier ladder.',
        mechanics: [
            { name: 'Cluster pays', detail: '5+ touching symbols form a cluster.' },
            { name: 'Cascade ladder', detail: 'Each cascade bumps the multiplier: 1x → 2x → 3x → 5x → 10x.' },
            { name: '6×6 grid', detail: 'Larger grid means more cluster shapes.' },
        ],
        bonusEntry: '4+ flame scatters.',
        bonusFlow: [
            '10 free spins.',
            'Cascade ladder persists across the bonus, not just per spin.',
        ],
        volatility: 'High volatility.',
        buyBonus: 'Tomb (99.5x), Pharaoh (107x).',
    },
    'phoenix-megaways': {
        summary: 'Megaways slot with variable rows per reel and re-igniting phoenix wilds.',
        mechanics: [
            { name: 'Megaways', detail: 'Each spin shows a different number of rows per reel (4-6). Total ways = product of rows across reels.' },
            { name: 'Cascade', detail: 'Winning symbols vanish and new ones tumble; multiplier ladder applies.' },
            { name: 'Persistent multiplier', detail: 'Free spins bonus seeds the multiplier at 1x and grows it on cascades.' },
        ],
        bonusEntry: '4+ egg scatters.',
        bonusFlow: [
            '10 free spins.',
            'Phoenix wilds reignite the cascade ladder.',
        ],
        volatility: 'Very high volatility.',
        buyBonus: null,
    },
    'mansion-megaways': {
        summary: 'Gothic megaways with a persistent free-spin multiplier and retrigger steps.',
        mechanics: [
            { name: 'Megaways', detail: '7-row max with a 3/5/7/7/5/3 column shape (49 to 1944 ways).' },
            { name: 'Cascade', detail: 'Multiplier ladder 1x → 2x → 3x → 4x → 6x.' },
            { name: 'Persistent multiplier', detail: 'Free spins keep a multiplier that climbs on every retrigger.' },
        ],
        bonusEntry: '4+ candle scatters.',
        bonusFlow: [
            '12 free spins.',
            'Each retrigger adds +1 to the persistent multiplier.',
        ],
        volatility: 'High volatility.',
        buyBonus: 'Mansion (3.3x), Crypt (5.8x + 2x persistent).',
    },
    'ghostblade-strike': {
        summary: 'Stacked ronin wilds + a 3-reel multiplier zone in the middle of the grid.',
        mechanics: [
            { name: 'Stacked wild reel', detail: 'A 3+ stack of ghosts on any reel turns the entire reel wild for the spin (1.6x line boost).' },
            { name: 'Multiplier zones', detail: 'Reels 2, 3, 4 carry a 3x multiplier zone — wins that cross any of those columns are tripled.' },
            { name: 'Lines', detail: '20 paylines.' },
        ],
        bonusEntry: '3+ amulet scatters.',
        bonusFlow: [
            '8 free spins.',
            'Stacked wild reels trigger more often during the bonus.',
        ],
        volatility: 'High volatility.',
        buyBonus: 'Spirit (28x), Ronin (26.4x + 2x persistent).',
    },
    'iron-fist': {
        summary: 'Multiplier wheel slot. Trigger 3+ gongs to spin for 2x to 20x.',
        mechanics: [
            { name: 'Multiplier wheel', detail: '3+ gongs spin a 2/3/5/10/20x wheel. Wheel weights bias toward 2x and 3x; 20x is rare. The wheel multiplier applies across the free-spin session.' },
            { name: 'Ways pays', detail: 'Pays anywhere a matching symbol appears in 3+ adjacent columns left-to-right across the 5×4 grid.' },
            { name: 'Dark win overlay', detail: 'Big wins fade the reels so the wheel value pops.' },
        ],
        bonusEntry: '3+ gong scatters trigger the wheel + 6 free spins.',
        bonusFlow: [
            'Wheel spin reveals the session multiplier (2x–20x).',
            'Multiplier applies to all 6 free spins.',
            'Re-triggering during the session re-spins the wheel.',
        ],
        volatility: 'Very high volatility — the wheel multiplier drives rare but large sessions.',
        buyBonus: 'Bell (16.5x), Knockout (17.4x + 3x persistent).',
    },
    'coop-cluck': {
        summary: 'Farm cluster pays with a flock-collect meter. 30 chicks fill the barn.',
        mechanics: [
            { name: 'Cluster pays', detail: '5+ touching symbols form a cluster on a 6×6 grid.' },
            { name: 'Coin meter', detail: 'Each egg counts toward a 30-egg meter. 30 eggs trigger the barn bonus.' },
            { name: 'Anticipation', detail: 'Reels slow on 3+ scatters.' },
        ],
        bonusEntry: '4+ basket scatters or fill the egg meter.',
        bonusFlow: [
            '8 free spins.',
            'Egg meter progress carries over across spins.',
        ],
        volatility: 'Medium-high volatility.',
        buyBonus: 'Coop (60.8x), Barn (65.3x).',
    },
    'miko-spirit': {
        summary: 'Sticky-wild lantern collect respin with persistent multiplier.',
        mechanics: [
            { name: 'Stacked wild reel', detail: '3+ lanterns stack on a reel and lock as sticky wilds for the bonus.' },
            { name: 'Sticky wild', detail: 'Locked lanterns persist across spins until the bonus ends.' },
            { name: 'Persistent multiplier', detail: 'Bonus seeds the multiplier at 1x and grows on retriggers.' },
        ],
        bonusEntry: '3+ torii scatters.',
        bonusFlow: [
            '7 free spins.',
            'Lanterns that land lock as wilds for the rest of the bonus.',
            '★ badges show on locked positions.',
        ],
        volatility: 'High volatility.',
        buyBonus: 'Lantern (4.8x), Spirit (8.9x + 2x persistent).',
    },
    'forge-anvil': {
        summary: 'Hold-and-respin coin board. Fill the anvil for jackpot tiers.',
        mechanics: [
            { name: 'Hold and respin', detail: '6+ molten coins trigger the Hold & Spin board. Each respin can fill empty slots; the counter resets when a slot fills.' },
            { name: 'Jackpot tiers', detail: 'Mini (15x), Minor (40x), Major (150x), Grand (1,000x). Filling the whole board awards Grand.' },
            { name: 'Lines', detail: '20 paylines on a 3-row 5-reel grid.' },
        ],
        bonusEntry: '6+ molten coin symbols on a single spin.',
        bonusFlow: [
            'Triggered coins lock on the board.',
            '3 respins. Respin counter resets when a new coin lands.',
            'Final fill count maps to a jackpot tier.',
        ],
        volatility: 'High volatility.',
        buyBonus: 'Anvil (20.6x), Grand (28.4x + 2x persistent).',
    },
    'gummy-drops': {
        summary: 'Sweet 8×8 cluster slot with an explosive multiplier orb.',
        mechanics: [
            { name: 'Cluster pays', detail: '8+ matching symbols anywhere on the 8×8 grid form a win; bigger groups pay more.' },
            { name: 'Cascade ladder', detail: 'Winning symbols clear and new candy tumbles in. The per-spin ladder is 1x → 2x → 3x → 4x → 6x → 8x. Tumble subtotals are raw bet multipliers, not credited GC.' },
            { name: 'Multiplier orbs', detail: 'Orb symbols carry 2x–100x. On a winning spin, orbs on the final board multiply the raw win total. Persistent multipliers, payout scaling, the 2000x cap and rounding then determine the total paid return.' },
            { name: 'Persistent multiplier', detail: 'During free spins a separate persistent multiplier grows on retriggers and cascades; the tumble ladder resets each spin.' },
        ],
        bonusEntry: '5+ lollipop scatters award 12 free spins.',
        bonusFlow: [
            '12 free spins, each crediting its own final scaled return.',
            'The session total summarizes credited returns; raw tumble subtotals are not extra credits.',
        ],
        volatility: 'Very high volatility — long dry spells then big cascade chains.',
        buyBonus: 'Sweet (122.2x), Sugar Rush (143x + 2x persistent).',
    },
}

// Shared education for the deterministic mechanics introduced in the G1 math
// engine. Keeping these notes beside the per-template contracts makes every
// affected title explain the same rules in the same plain language.
const ANTE_DETAIL = 'An optional ante setting costs 1.25× the selected stake and doubles scatter weighting for that spin. Awards are balanced so the configured return target stays the same.'
const BONUS_PICKER_DETAIL = 'Before free spins begin, choose Steady (12 spins, 2× wilds), Balanced (8 spins, 3× sticky wilds), or Extreme (5 spins, 5× mega sticky wilds). Each preset is calibrated to the same configured return target.'
const DUST_BONUS_PICKER_DETAIL = 'Before free spins begin, choose Steady (12 spins, 2× wilds), Balanced (8 spins, 3× locked wilds), or Extreme (5 spins, 5× mega wilds). Each preset is calibrated to the same configured return target.'
const HOLD_AND_SPIN_DETAIL = 'Hold & Spin starts with 3 respins. Coin cells hold 1×–25×, collector cells sum the held values, doubler cells double 2–4 held coins, and jackpot cells use Mini 15×, Minor 40×, Major 150×, or Grand 1,000× when the full board is filled. Every new lock resets the counter to 3.'
const DUEL_REELS_DETAIL = 'A landed VS symbol expands its whole column as wild. Two deterministic multipliers (2×, 3×, 5×, 10×, 25×, 50×, or 100×) duel, and the winner multiplies wins crossing that column. Multiple duel columns multiply together.'
const CASCADE_FRAMES_DETAIL = 'Gravity tumble frames record each clear, the exact drop map, spawned cells, the step multiplier, and the running multiplier so every tumble can be replayed.'
const PERSISTENT_MULTIPLIER_DETAIL = 'The free-spin multiplier carries from one free spin to the next and climbs on qualifying cascades or retriggers. It does not reset in the middle of a bonus.'

const BONUS_PICKER_IDS = [
    'vault-rush', 'river-catcher', 'dust-rail', 'storm-banner', 'bassline-bonus',
    'scarab-spin', 'wanted-revelation', 'gates-ascent', 'bass-bayou', 'mummy-cascade',
    'phoenix-megaways', 'mansion-megaways', 'ghostblade-strike', 'iron-fist',
    'coop-cluck', 'miko-spirit', 'forge-anvil', 'gummy-drops',
]
const HOLD_AND_SPIN_IDS = ['vault-rush', 'scarab-spin', 'bass-bayou', 'mummy-cascade']
const DUEL_REEL_IDS = ['wanted-revelation', 'dust-rail', 'ghostblade-strike', 'iron-fist', 'blue-samurai']
const CASCADE_FRAME_IDS = ['gates-ascent', 'bassline-bonus', 'gummy-drops', 'phoenix-megaways', 'mansion-megaways', 'forge-anvil']
const PERSISTENT_MULTIPLIER_IDS = ['gates-ascent', 'bassline-bonus', 'gummy-drops', 'phoenix-megaways', 'mansion-megaways', 'forge-anvil']

for (const [templateId, contract] of Object.entries(SLOT_FEATURE_CONTRACTS)) {
    const addMechanic = (name, detail) => {
        if (!contract.mechanics.some((mechanic) => mechanic.name === name)) {
            contract.mechanics.push({ name, detail })
        }
    }
    if (BONUS_PICKER_IDS.includes(templateId)) addMechanic('Bonus choice', templateId === 'dust-rail' ? DUST_BONUS_PICKER_DETAIL : BONUS_PICKER_DETAIL)
    if (BONUS_PICKER_IDS.includes(templateId)) addMechanic('Ante setting', ANTE_DETAIL)
    if (HOLD_AND_SPIN_IDS.includes(templateId)) addMechanic('Hold & Spin board', HOLD_AND_SPIN_DETAIL)
    if (DUEL_REEL_IDS.includes(templateId)) addMechanic('VS duel reels', DUEL_REELS_DETAIL)
    if (CASCADE_FRAME_IDS.includes(templateId)) addMechanic('Gravity tumble frames', CASCADE_FRAMES_DETAIL)
    if (PERSISTENT_MULTIPLIER_IDS.includes(templateId)) addMechanic('Persistent free-spin multiplier', PERSISTENT_MULTIPLIER_DETAIL)
}

export function getFeatureContract(templateId) {
    return SLOT_FEATURE_CONTRACTS[templateId] || null
}
