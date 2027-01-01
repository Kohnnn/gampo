#!/usr/bin/env node
/**
 * Sync real live CS2 market prices (Buff163 primary, Steam fallback) and
 * ByMykel CSGO-API metadata into compact static JSON files for GamPo:
 *   - public/data/cs-cases.json        (Official CS2 Weapon Cases & Souvenir Packages)
 *   - public/data/cs-custom-cases.json (18 EV-calibrated 95% RTP custom cases)
 *   - public/data/cs-prices.json       (Compact price & metadata index)
 *
 * Usage: node scripts/syncCsPrices.mjs
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.join(__dirname, '..', 'public', 'data')

const BUFF163_URL = 'https://prices.csgotrader.app/latest/buff163.json'
const STEAM_URL = 'https://prices.csgotrader.app/latest/steam.json'
const CRATES_URL = 'https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/crates.json'
const SKINS_URL = 'https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/skins.json'

const WEARS = [
  ['FN', 'Factory New'],
  ['MW', 'Minimal Wear'],
  ['FT', 'Field-Tested'],
  ['WW', 'Well-Worn'],
  ['BS', 'Battle-Scarred'],
]

const WEAR_FULL_BY_SHORT = Object.fromEntries(WEARS)

const DOPPLER_PHASES = [
  'Phase 1',
  'Phase 2',
  'Phase 3',
  'Phase 4',
  'Ruby',
  'Sapphire',
  'Black Pearl',
  'Emerald',
]

const OFFICIAL_CASE_NAMES = [
  'CS:GO Weapon Case',
  'Operation Bravo Case',
  'CS:GO Weapon Case 2',
  'CS:GO Weapon Case 3',
  'eSports 2013 Case',
  'Operation Phoenix Weapon Case',
  'Huntsman Weapon Case',
  'Operation Breakout Weapon Case',
  'Chroma Case',
  'Chroma 2 Case',
  'Chroma 3 Case',
  'Gamma Case',
  'Gamma 2 Case',
  'Glove Case',
  'Spectrum Case',
  'Spectrum 2 Case',
  'Operation Hydra Case',
  'Clutch Case',
  'Prisma Case',
  'Fracture Case',
  'Operation Riptide Case',
  'Dreams & Nightmares Case',
  'Recoil Case',
  'Kilowatt Case',
  'Gallery Case',
  'Revolution Case',
  'ESL One Katowice 2015 Cobblestone Souvenir Package',
]

const RARE_FINISH_PRIORITY = [
  'Gamma Doppler',
  'Doppler',
  'Fade',
  'Marble Fade',
  'Tiger Tooth',
  'Lore',
  'Slaughter',
  'Crimson Web',
  'Case Hardened',
  'Autotronic',
  'Black Laminate',
  'Freehand',
  'Bright Water',
  'Ultraviolet',
  'Damascus Steel',
  'Rust Coat',
  'Blue Steel',
  'Night',
  'Stained',
  'Pandora',
  'Hedge Maze',
  'Vice',
  'Superconductor',
  'Crimson Kimono',
  'Emerald Web',
  'King Snake',
  'Snow Leopard',
  'Cobalt Skulls',
  'Slingshot',
]

const MAX_RARE_ITEMS_PER_CASE = 18

function round2(value) {
  return Math.round(Number(value) * 100) / 100
}

function isPositiveNumber(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0
}

function extractBuffPriceInfo(entry) {
  const ask = entry?.starting_at?.price
  if (isPositiveNumber(ask)) return { price: round2(ask), isAsk: true }
  const bid = entry?.highest_order?.price
  if (isPositiveNumber(bid)) return { price: round2(bid), isAsk: false }
  return { price: null, isAsk: false }
}

function extractSteamPrice(entry) {
  const p = entry?.last_24h ?? entry?.last_7d ?? entry?.last_30d ?? entry?.last_90d
  return isPositiveNumber(p) ? round2(p) : null
}

function extractBuffDoppler(entry) {
  const raw = entry?.starting_at?.doppler ?? entry?.highest_order?.doppler
  if (!raw || typeof raw !== 'object') return null
  const out = {}
  for (const phase of DOPPLER_PHASES) {
    const val = raw[phase]
    if (isPositiveNumber(val)) out[phase] = round2(val)
  }
  return Object.keys(out).length > 0 ? out : null
}

function lookupMarketPrice(marketHashName, buff, steam) {
  const b = extractBuffPriceInfo(buff[marketHashName])
  if (b.price !== null && b.isAsk) return { price: b.price, source: 'buff163', isAsk: true }
  const sp = extractSteamPrice(steam[marketHashName])
  if (sp !== null) return { price: sp, source: 'steam', isAsk: true }
  if (b.price !== null) return { price: b.price, source: 'buff163', isAsk: false }
  return { price: null, source: null, isAsk: false }
}

function pruneLowballOrderOutliers(wearMap, askFlags) {
  const askValues = Object.entries(wearMap)
    .filter(([w]) => askFlags[w])
    .map(([, v]) => v)
  if (askValues.length === 0) return
  const refMedian = computeMedian(askValues)
  if (!(refMedian > 0)) return
  for (const [wear, val] of Object.entries(wearMap)) {
    if (!askFlags[wear] && val < refMedian * 0.08) {
      delete wearMap[wear]
    }
  }
}

function isVanillaKnife(name) {
  return name.startsWith('★ ') && !name.includes('|')
}

function isGloveSkin(name, skinMeta) {
  if (skinMeta?.category?.name === 'Gloves') return true
  return /Gloves|Hand Wraps/i.test(name)
}

function isDopplerSkin(name) {
  return /\b(?:Gamma )?Doppler\b/i.test(name)
}

function buildNormalMarketKey(name, wearFull, souvenir = false) {
  if (isVanillaKnife(name)) return name
  if (souvenir) return `Souvenir ${name} (${wearFull})`
  return `${name} (${wearFull})`
}

function buildStatTrakMarketKey(name, wearFull) {
  if (name.startsWith('★ ')) {
    const inner = name.slice(2)
    if (!name.includes('|')) return `★ StatTrak™ ${inner}`
    return `★ StatTrak™ ${inner} (${wearFull})`
  }
  return `StatTrak™ ${name} (${wearFull})`
}

function computeMedian(values) {
  const sorted = values.filter(isPositiveNumber).sort((a, b) => a - b)
  if (sorted.length === 0) return 0
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return round2(sorted[mid])
  return round2((sorted[mid - 1] + sorted[mid]) / 2)
}

function fallbackPriceByRarity(rarityName, isRare) {
  if (isRare) return 180
  switch (rarityName) {
    case 'Consumer Grade': return 0.08
    case 'Industrial Grade': return 0.25
    case 'Mil-Spec Grade': return 0.45
    case 'Restricted': return 2.2
    case 'Classified': return 12
    case 'Covert': return 45
    case 'Contraband': return 4500
    case 'Extraordinary': return 250
    default: return 1
  }
}

function buildSkinPricing(baseName, skinMeta, buff, steam, options = {}) {
  const { souvenir = false, isRare = false, rarityName = skinMeta?.rarity?.name || 'Mil-Spec Grade' } = options
  const glove = isGloveSkin(baseName, skinMeta)
  const vanilla = isVanillaKnife(baseName)
  const canStatTrak = !souvenir && !glove && (skinMeta ? skinMeta.stattrak !== false : true)

  const wears = {}
  const wearAskFlags = {}
  const st = {}
  const stAskFlags = {}
  const doppler = {}
  let usedBuff = false

  if (vanilla) {
    const normal = lookupMarketPrice(baseName, buff, steam)
    if (normal.price !== null) {
      wears.FT = normal.price
      wearAskFlags.FT = normal.isAsk
      if (normal.source === 'buff163') usedBuff = true
    }
    if (canStatTrak) {
      const stHit = lookupMarketPrice(buildStatTrakMarketKey(baseName, ''), buff, steam)
      if (stHit.price !== null) {
        st.FT = stHit.price
        stAskFlags.FT = stHit.isAsk
        if (stHit.source === 'buff163') usedBuff = true
      }
    }
  } else {
    for (const [wearShort, wearFull] of WEARS) {
      const key = buildNormalMarketKey(baseName, wearFull, souvenir)
      let hit = lookupMarketPrice(key, buff, steam)
      if (hit.price === null && souvenir) {
        // Fallback to non-souvenir market price if souvenir wear is unlisted
        hit = lookupMarketPrice(buildNormalMarketKey(baseName, wearFull, false), buff, steam)
      }
      if (hit.price !== null) {
        wears[wearShort] = hit.price
        wearAskFlags[wearShort] = hit.isAsk
        if (hit.source === 'buff163') usedBuff = true
      }

      if (canStatTrak) {
        const stKey = buildStatTrakMarketKey(baseName, wearFull)
        const stHit = lookupMarketPrice(stKey, buff, steam)
        if (stHit.price !== null) {
          st[wearShort] = stHit.price
          stAskFlags[wearShort] = stHit.isAsk
          if (stHit.source === 'buff163') usedBuff = true
        }
      }

      if (isDopplerSkin(baseName)) {
        const dop = extractBuffDoppler(buff[key])
        if (dop) {
          doppler[wearShort] = dop
          usedBuff = true
        }
      }
    }
  }

  pruneLowballOrderOutliers(wears, wearAskFlags)
  pruneLowballOrderOutliers(st, stAskFlags)

  const wearValues = Object.values(wears)
  const median = wearValues.length > 0
    ? computeMedian(wearValues)
    : fallbackPriceByRarity(rarityName, isRare)

  return {
    wears,
    st,
    doppler,
    median,
    canStatTrak,
    source: usedBuff ? 'buff163' : (wearValues.length > 0 ? 'steam' : 'fallback'),
  }
}

function classifyCaseTier(openPriceGc, isSouvenir) {
  if (isSouvenir) return 'souvenir'
  if (openPriceGc <= 4) return 'budget'
  if (openPriceGc <= 10) return 'mid'
  if (openPriceGc <= 30) return 'high'
  return 'classic'
}

function scoreRareItem(item) {
  const name = item.name || ''
  let score = 0
  if (name.includes('Karambit')) score += 30
  else if (name.includes('Butterfly Knife')) score += 30
  else if (name.includes('M9 Bayonet')) score += 26
  else if (name.includes('Sport Gloves')) score += 28
  else if (name.includes('Specialist Gloves')) score += 24
  else if (name.includes('Skeleton Knife') || name.includes('Talon Knife') || name.includes('Kukri Knife')) score += 22
  else if (name.includes('Bayonet')) score += 18
  else if (name.includes('Driver Gloves') || name.includes('Hand Wraps') || name.includes('Moto Gloves')) score += 18
  else if (isVanillaKnife(name)) score += 16

  for (let i = 0; i < RARE_FINISH_PRIORITY.length; i++) {
    if (name.includes(RARE_FINISH_PRIORITY[i])) {
      score += (RARE_FINISH_PRIORITY.length - i) * 2
      break
    }
  }
  return score
}

function selectRepresentativeRares(rawRares) {
  if (!Array.isArray(rawRares) || rawRares.length === 0) return []
  // Deduplicate by name (Doppler phases appear as separate entries in contains_rare)
  const byName = new Map()
  for (const item of rawRares) {
    const existing = byName.get(item.name)
    if (!existing) {
      byName.set(item.name, item)
    } else if (item.phase === 'Phase 2' || item.phase === 'Ruby' || item.phase === 'Emerald') {
      // Prefer vibrant iconic Doppler image for case preview
      byName.set(item.name, item)
    }
  }
  const unique = Array.from(byName.values())
  unique.sort((a, b) => scoreRareItem(b) - scoreRareItem(a) || a.name.localeCompare(b.name))
  // Ensure knife/glove model diversity while keeping top iconic finishes
  const selected = []
  const weaponCounts = new Map()
  for (const item of unique) {
    if (selected.length >= MAX_RARE_ITEMS_PER_CASE) break
    const model = item.name.split('|')[0].trim()
    const count = weaponCounts.get(model) || 0
    if (count >= 4 && unique.length > MAX_RARE_ITEMS_PER_CASE) continue
    selected.push(item)
    weaponCounts.set(model, count + 1)
  }
  if (selected.length < Math.min(MAX_RARE_ITEMS_PER_CASE, unique.length)) {
    const seen = new Set(selected.map(s => s.name))
    for (const item of unique) {
      if (selected.length >= MAX_RARE_ITEMS_PER_CASE) break
      if (!seen.has(item.name)) {
        selected.push(item)
        seen.add(item.name)
      }
    }
  }
  return selected
}

/**
 * 18 EV-calibrated CSGORoll-style custom cases (95% RTP) built from real skins
 * and real live Buff163/Steam wear/phase/StatTrak prices.
 */
const CUSTOM_CASE_BLUEPRINTS = [
  {
    id: 'budget-1gc',
    name: '1 GC Budget Starter',
    tier: 'budget',
    category: 'starter',
    description: 'Low-stakes starter mix calibrated right around 1 GC with an AK-47 Redline chase.',
    items: [
      { name: 'AK-47 | Redline', wear: 'FT', dropPct: 1.4 },
      { name: 'AWP | Atheris', wear: 'FT', dropPct: 1.6 },
      { name: 'AK-47 | Slate', wear: 'FT', dropPct: 3.0 },
      { name: 'USP-S | Cortex', wear: 'FT', dropPct: 4.5 },
      { name: 'Desert Eagle | Light Rail', wear: 'FT', dropPct: 6.5 },
      { name: 'M4A1-S | Night Terror', wear: 'FT', dropPct: 10.0 },
      { name: 'USP-S | Ticket to Hell', wear: 'FT', dropPct: 14.0 },
      { name: 'Glock-18 | Oxide Blaze', wear: 'FT', dropPct: 20.0 },
      { name: 'AK-47 | Safari Mesh', wear: 'FT', dropPct: 18.0 },
      { name: 'P250 | Sand Dune', wear: 'FT', dropPct: 21.0 },
    ],
  },
  {
    id: 'sidearm-3gc',
    name: '3 GC Sidearm Mix',
    tier: 'budget',
    category: 'pistols',
    description: 'All-pistol sidearm showcase featuring Kill Confirmed, Conspiracy, and Water Elemental.',
    items: [
      { name: 'USP-S | Kill Confirmed', wear: 'FT', dropPct: 1.1 },
      { name: 'Desert Eagle | Conspiracy', wear: 'FN', dropPct: 1.2 },
      { name: 'Glock-18 | Water Elemental', wear: 'FT', dropPct: 2.5 },
      { name: 'Desert Eagle | Mecha Industries', wear: 'MW', dropPct: 4.5 },
      { name: 'USP-S | Cyrex', wear: 'MW', dropPct: 7.0 },
      { name: 'USP-S | Cortex', wear: 'FT', dropPct: 10.0 },
      { name: 'Desert Eagle | Light Rail', wear: 'FT', dropPct: 18.0 },
      { name: 'USP-S | Ticket to Hell', wear: 'FT', dropPct: 24.0 },
      { name: 'Glock-18 | Oxide Blaze', wear: 'FT', dropPct: 31.7 },
    ],
  },
  {
    id: 'fifty-fifty-redline',
    name: '50/50 AK-47 Redline',
    tier: 'fifty-fifty',
    category: '50-50',
    description: 'Coinflip volatility: 50% chance at a real AK-47 | Redline (FT), 50% Safari Mesh.',
    items: [
      { name: 'AK-47 | Redline', wear: 'FT', dropPct: 50.0 },
      { name: 'AK-47 | Safari Mesh', wear: 'FT', dropPct: 50.0 },
    ],
  },
  {
    id: 'fifty-fifty-asiimov',
    name: '50/50 AWP Asiimov',
    tier: 'fifty-fifty',
    category: '50-50',
    description: 'Pure 50/50 showdown between the iconic AWP | Asiimov (FT) and AWP | Atheris.',
    items: [
      { name: 'AWP | Asiimov', wear: 'FT', dropPct: 50.0 },
      { name: 'AWP | Atheris', wear: 'FT', dropPct: 50.0 },
    ],
  },
  {
    id: 'ten-pct-karambit',
    name: '10% Karambit Hunt',
    tier: 'high',
    category: 'knives',
    description: 'Combined 10% Karambit hit rate across Fade, Doppler Phase 2, Vanilla, Tiger Tooth, and Case Hardened.',
    items: [
      { name: '★ Karambit | Fade', wear: 'FN', dropPct: 1.0 },
      { name: '★ Karambit | Doppler', wear: 'FN', phase: 'Phase 2', dropPct: 1.0 },
      { name: '★ Karambit', wear: 'FT', dropPct: 3.0 },
      { name: '★ Karambit | Tiger Tooth', wear: 'FN', dropPct: 3.0 },
      { name: '★ Karambit | Case Hardened', wear: 'FT', dropPct: 2.0 },
      { name: 'AK-47 | Redline', wear: 'FT', dropPct: 15.0 },
      { name: 'AWP | Atheris', wear: 'FT', dropPct: 30.0 },
      { name: 'AK-47 | Slate', wear: 'FT', dropPct: 45.0 },
    ],
  },
  {
    id: 'ten-pct-butterfly',
    name: '10% Butterfly Hunt',
    tier: 'high',
    category: 'knives',
    description: 'Combined 10% Butterfly Knife hit rate headed by Fade, Slaughter, Vanilla, and Tiger Tooth.',
    items: [
      { name: '★ Butterfly Knife | Fade', wear: 'FN', dropPct: 1.5 },
      { name: '★ Butterfly Knife | Slaughter', wear: 'FN', dropPct: 2.5 },
      { name: '★ Butterfly Knife', wear: 'FT', dropPct: 2.5 },
      { name: '★ Butterfly Knife | Tiger Tooth', wear: 'FN', dropPct: 2.0 },
      { name: '★ Butterfly Knife | Case Hardened', wear: 'FT', dropPct: 1.5 },
      { name: 'AK-47 | Redline', wear: 'FT', dropPct: 15.0 },
      { name: 'AWP | Atheris', wear: 'FT', dropPct: 30.0 },
      { name: 'AK-47 | Slate', wear: 'FT', dropPct: 45.0 },
    ],
  },
  {
    id: 'doppler-gem-hunt',
    name: 'Doppler Gem Hunt',
    tier: 'high',
    category: 'gems',
    description: 'Full spectrum Doppler phases (P1–P4) plus ultra-rare Ruby, Sapphire, Black Pearl, and Emerald gems.',
    items: [
      { name: '★ Karambit | Doppler', wear: 'FN', phase: 'Black Pearl', dropPct: 0.15 },
      { name: '★ Butterfly Knife | Gamma Doppler', wear: 'FN', phase: 'Emerald', dropPct: 0.20 },
      { name: '★ Karambit | Doppler', wear: 'FN', phase: 'Ruby', dropPct: 0.25 },
      { name: '★ Karambit | Doppler', wear: 'FN', phase: 'Sapphire', dropPct: 0.40 },
      { name: '★ Karambit | Doppler', wear: 'FN', phase: 'Phase 2', dropPct: 1.00 },
      { name: '★ Bayonet | Doppler', wear: 'FN', phase: 'Sapphire', dropPct: 1.00 },
      { name: '★ M9 Bayonet | Doppler', wear: 'FN', phase: 'Phase 4', dropPct: 1.50 },
      { name: 'Glock-18 | Gamma Doppler', wear: 'FN', phase: 'Emerald', dropPct: 2.50 },
      { name: '★ Flip Knife | Doppler', wear: 'FN', phase: 'Phase 2', dropPct: 3.00 },
      { name: '★ Huntsman Knife | Doppler', wear: 'FN', phase: 'Phase 4', dropPct: 4.00 },
      { name: '★ Shadow Daggers | Doppler', wear: 'FN', phase: 'Phase 2', dropPct: 6.00 },
      { name: '★ Gut Knife | Doppler', wear: 'FN', phase: 'Phase 1', dropPct: 10.00 },
      { name: '★ Navaja Knife | Doppler', wear: 'FN', phase: 'Phase 1', dropPct: 10.00 },
      { name: 'Desert Eagle | Light Rail', wear: 'FT', dropPct: 25.00 },
      { name: 'M4A1-S | Night Terror', wear: 'FT', dropPct: 35.00 },
    ],
  },
  {
    id: 'dragon-lore-dreams',
    name: 'Dragon Lore Dreams',
    tier: 'high',
    category: 'sniper',
    description: 'Chase the legendary AWP | Dragon Lore (FN), M4A1-S | Knight, Medusa, and Desert Hydra.',
    items: [
      { name: 'AWP | Dragon Lore', wear: 'FN', dropPct: 0.25 },
      { name: 'AWP | Dragon Lore', wear: 'FT', dropPct: 0.35 },
      { name: 'M4A1-S | Knight', wear: 'FN', dropPct: 0.60 },
      { name: 'AWP | Medusa', wear: 'FT', dropPct: 0.80 },
      { name: 'AWP | Desert Hydra', wear: 'FN', dropPct: 1.00 },
      { name: 'AWP | Asiimov', wear: 'FT', dropPct: 6.00 },
      { name: 'AWP | Containment Breach', wear: 'FT', dropPct: 9.00 },
      { name: 'AWP | Wildfire', wear: 'FT', dropPct: 12.00 },
      { name: 'AWP | Hyper Beast', wear: 'FT', dropPct: 15.00 },
      { name: 'AWP | Atheris', wear: 'FT', dropPct: 30.00 },
      { name: 'AWP | Worm God', wear: 'FN', dropPct: 25.00 },
    ],
  },
  {
    id: 'glove-vault',
    name: 'Glove Vault',
    tier: 'high',
    category: 'gloves',
    description: '100% Gloves crate starring Sport Gloves Hedge Maze, Pandora\'s Box, Superconductor, and Crimson Kimono.',
    items: [
      { name: '★ Sport Gloves | Hedge Maze', wear: 'FT', dropPct: 0.50 },
      { name: '★ Sport Gloves | Pandora\'s Box', wear: 'FT', dropPct: 0.70 },
      { name: '★ Sport Gloves | Superconductor', wear: 'FT', dropPct: 1.30 },
      { name: '★ Specialist Gloves | Crimson Kimono', wear: 'FT', dropPct: 1.50 },
      { name: '★ Sport Gloves | Vice', wear: 'FT', dropPct: 6.00 },
      { name: '★ Hand Wraps | Cobalt Skulls', wear: 'FT', dropPct: 10.00 },
      { name: '★ Specialist Gloves | Fade', wear: 'FT', dropPct: 10.00 },
      { name: '★ Driver Gloves | Imperial Plaid', wear: 'FT', dropPct: 12.00 },
      { name: '★ Driver Gloves | King Snake', wear: 'FT', dropPct: 13.00 },
      { name: '★ Hand Wraps | Overprint', wear: 'FT', dropPct: 15.00 },
      { name: '★ Moto Gloves | Turtle', wear: 'FT', dropPct: 15.00 },
      { name: '★ Driver Gloves | Racing Green', wear: 'FT', dropPct: 15.00 },
    ],
  },
  {
    id: 'stattrak-fever',
    name: 'StatTrak Fever',
    tier: 'high',
    category: 'stattrak',
    description: 'Every single drop is guaranteed StatTrak™ with authentic StatTrak™ market pricing.',
    items: [
      { name: '★ Karambit | Slaughter', wear: 'FN', statTrak: true, dropPct: 1.00 },
      { name: '★ M9 Bayonet | Tiger Tooth', wear: 'FN', statTrak: true, dropPct: 2.00 },
      { name: 'AK-47 | Vulcan', wear: 'FT', statTrak: true, dropPct: 4.00 },
      { name: 'M4A1-S | Printstream', wear: 'FT', statTrak: true, dropPct: 5.00 },
      { name: 'USP-S | Kill Confirmed', wear: 'FT', statTrak: true, dropPct: 8.00 },
      { name: 'M4A4 | Neo-Noir', wear: 'MW', statTrak: true, dropPct: 14.00 },
      { name: 'AWP | Hyper Beast', wear: 'FT', statTrak: true, dropPct: 15.00 },
      { name: 'Desert Eagle | Printstream', wear: 'FT', statTrak: true, dropPct: 15.00 },
      { name: 'AK-47 | Redline', wear: 'FT', statTrak: true, dropPct: 16.00 },
      { name: 'Glock-18 | Water Elemental', wear: 'FT', statTrak: true, dropPct: 20.00 },
    ],
  },
  {
    id: 'case-hardened-blue',
    name: 'Case Hardened Gems',
    tier: 'high',
    category: 'collection',
    description: 'All Case Hardened finishes from Five-SeveN and AK-47 to Karambit, Butterfly, Talon, and Skeleton knives.',
    items: [
      { name: '★ Karambit | Case Hardened', wear: 'FT', dropPct: 2.00 },
      { name: '★ Butterfly Knife | Case Hardened', wear: 'FT', dropPct: 2.00 },
      { name: 'AK-47 | Case Hardened', wear: 'FN', dropPct: 4.00 },
      { name: '★ Talon Knife | Case Hardened', wear: 'FT', dropPct: 5.00 },
      { name: '★ Skeleton Knife | Case Hardened', wear: 'FT', dropPct: 7.00 },
      { name: 'AK-47 | Case Hardened', wear: 'FT', dropPct: 10.00 },
      { name: '★ Hydra Gloves | Case Hardened', wear: 'FT', dropPct: 18.00 },
      { name: 'MAC-10 | Case Hardened', wear: 'FT', dropPct: 22.00 },
      { name: 'Five-SeveN | Case Hardened', wear: 'FT', dropPct: 30.00 },
    ],
  },
  {
    id: 'knife-only',
    name: 'Knife Only Showcase',
    tier: 'vip',
    category: 'knives',
    description: 'Guaranteed Gold ★ Knife on every single spin — from Gut Tiger Tooth up to Butterfly Doppler P2.',
    items: [
      { name: '★ Butterfly Knife | Doppler', wear: 'FN', phase: 'Phase 2', dropPct: 0.50 },
      { name: '★ Butterfly Knife | Fade', wear: 'FN', dropPct: 1.00 },
      { name: '★ Karambit | Fade', wear: 'FN', dropPct: 1.50 },
      { name: '★ Karambit | Doppler', wear: 'FN', phase: 'Phase 2', dropPct: 2.00 },
      { name: '★ Butterfly Knife | Slaughter', wear: 'FN', dropPct: 3.00 },
      { name: '★ M9 Bayonet | Doppler', wear: 'FN', phase: 'Phase 4', dropPct: 5.00 },
      { name: '★ M9 Bayonet | Fade', wear: 'FN', dropPct: 6.00 },
      { name: '★ Karambit | Tiger Tooth', wear: 'FN', dropPct: 6.00 },
      { name: '★ Flip Knife | Doppler', wear: 'FN', phase: 'Phase 2', dropPct: 10.00 },
      { name: '★ Huntsman Knife | Doppler', wear: 'FN', phase: 'Phase 4', dropPct: 12.00 },
      { name: '★ Shadow Daggers | Doppler', wear: 'FN', phase: 'Phase 2', dropPct: 15.00 },
      { name: '★ Ursus Knife | Tiger Tooth', wear: 'FN', dropPct: 15.00 },
      { name: '★ Navaja Knife | Doppler', wear: 'FN', phase: 'Phase 1', dropPct: 13.00 },
      { name: '★ Gut Knife | Tiger Tooth', wear: 'FN', dropPct: 10.00 },
    ],
  },
  {
    id: 'covert-rush',
    name: 'Covert Rush',
    tier: 'high',
    category: 'rifles',
    description: '100% Red Covert rifles, AWPs, and pistols led by AK-47 Fire Serpent, M4A4 Asiimov, and Vulcan.',
    items: [
      { name: 'AK-47 | Fire Serpent', wear: 'FT', dropPct: 2.00 },
      { name: 'M4A4 | Asiimov', wear: 'FT', dropPct: 4.00 },
      { name: 'AK-47 | Vulcan', wear: 'FT', dropPct: 6.00 },
      { name: 'M4A1-S | Printstream', wear: 'FT', dropPct: 6.00 },
      { name: 'AK-47 | Bloodsport', wear: 'MW', dropPct: 8.00 },
      { name: 'AWP | Asiimov', wear: 'FT', dropPct: 9.00 },
      { name: 'AK-47 | Inheritance', wear: 'FN', dropPct: 10.00 },
      { name: 'USP-S | Kill Confirmed', wear: 'FT', dropPct: 11.00 },
      { name: 'M4A1-S | Golden Coil', wear: 'FT', dropPct: 11.00 },
      { name: 'MP9 | Starlight Protector', wear: 'FT', dropPct: 11.00 },
      { name: 'M4A4 | The Emperor', wear: 'FT', dropPct: 11.00 },
      { name: 'AK-47 | Neon Rider', wear: 'FT', dropPct: 11.00 },
    ],
  },
  {
    id: 'fade-collection',
    name: 'Fade Collection',
    tier: 'vip',
    category: 'collection',
    description: 'Pure gradient Fade lineup: Butterfly Fade, Glock-18 Fade, Karambit Fade, AWP Fade, and Specialist Gloves Fade.',
    items: [
      { name: '★ Butterfly Knife | Fade', wear: 'FN', dropPct: 1.00 },
      { name: 'Glock-18 | Fade', wear: 'FN', dropPct: 1.50 },
      { name: '★ Karambit | Fade', wear: 'FN', dropPct: 1.50 },
      { name: '★ M9 Bayonet | Fade', wear: 'FN', dropPct: 4.00 },
      { name: 'AWP | Fade', wear: 'FN', dropPct: 6.00 },
      { name: 'UMP-45 | Fade', wear: 'FN', dropPct: 12.00 },
      { name: 'M4A1-S | Fade', wear: 'FN', dropPct: 14.00 },
      { name: '★ Specialist Gloves | Fade', wear: 'FT', dropPct: 15.00 },
      { name: 'R8 Revolver | Fade', wear: 'FN', dropPct: 20.00 },
      { name: 'MAC-10 | Amber Fade', wear: 'FN', dropPct: 25.00 },
    ],
  },
  {
    id: 'printstream-lab',
    name: 'Printstream Lab',
    tier: 'mid',
    category: 'collection',
    description: 'Pearlescent white-and-carbon Printstream family paired with Mecha Industries, Whiteout, and Asiimov.',
    items: [
      { name: 'M4A1-S | Printstream', wear: 'FN', dropPct: 3.00 },
      { name: 'M4A4 | Asiimov', wear: 'FT', dropPct: 3.00 },
      { name: 'AWP | Printstream', wear: 'FN', dropPct: 5.00 },
      { name: 'M4A1-S | Printstream', wear: 'FT', dropPct: 6.00 },
      { name: 'M4A1-S | Mecha Industries', wear: 'MW', dropPct: 8.00 },
      { name: 'USP-S | Printstream', wear: 'FN', dropPct: 9.00 },
      { name: 'P250 | Whiteout', wear: 'MW', dropPct: 10.00 },
      { name: 'Desert Eagle | Printstream', wear: 'FN', dropPct: 11.00 },
      { name: 'USP-S | Printstream', wear: 'FT', dropPct: 15.00 },
      { name: 'Desert Eagle | Printstream', wear: 'FT', dropPct: 15.00 },
      { name: 'Desert Eagle | Mecha Industries', wear: 'MW', dropPct: 15.00 },
    ],
  },
  {
    id: 'howl-legends',
    name: 'Howl & Legends',
    tier: 'vip',
    category: 'legends',
    description: 'Contraband M4A4 | Howl headlines alongside Wild Lotus, Medusa, Gold Arabesque, and Blue Phosphor.',
    items: [
      { name: 'AK-47 | Wild Lotus', wear: 'FN', dropPct: 0.15 },
      { name: 'M4A4 | Howl', wear: 'FN', dropPct: 0.35 },
      { name: 'M4A4 | Howl', wear: 'FT', dropPct: 0.50 },
      { name: 'AWP | Medusa', wear: 'FT', dropPct: 1.00 },
      { name: 'AK-47 | Gold Arabesque', wear: 'FN', dropPct: 1.00 },
      { name: 'M4A1-S | Welcome to the Jungle', wear: 'FT', dropPct: 3.00 },
      { name: 'AK-47 | Fire Serpent', wear: 'FT', dropPct: 4.00 },
      { name: 'M4A1-S | Blue Phosphor', wear: 'FN', dropPct: 6.00 },
      { name: 'AK-47 | Vulcan', wear: 'MW', dropPct: 9.00 },
      { name: 'AWP | Asiimov', wear: 'FT', dropPct: 15.00 },
      { name: 'M4A1-S | Hyper Beast', wear: 'FT', dropPct: 15.00 },
      { name: 'AK-47 | Redline', wear: 'FT', dropPct: 25.00 },
      { name: 'Glock-18 | Water Elemental', wear: 'FT', dropPct: 20.00 },
    ],
  },
  {
    id: 'high-roller-250',
    name: 'High-Roller 250 GC',
    tier: 'vip',
    category: 'high-roller',
    description: 'Calibrated near 250 GC per spin with Butterfly Doppler P2, Pandora\'s Box, Karambit Fade, and Fire Serpent.',
    items: [
      { name: '★ Butterfly Knife | Doppler', wear: 'FN', phase: 'Phase 2', dropPct: 1.00 },
      { name: '★ Sport Gloves | Pandora\'s Box', wear: 'FT', dropPct: 1.00 },
      { name: '★ Karambit | Fade', wear: 'FN', dropPct: 2.00 },
      { name: '★ Butterfly Knife', wear: 'FT', dropPct: 3.00 },
      { name: '★ M9 Bayonet | Doppler', wear: 'FN', phase: 'Phase 4', dropPct: 4.00 },
      { name: 'AK-47 | Fire Serpent', wear: 'FT', dropPct: 4.00 },
      { name: 'M4A1-S | Blue Phosphor', wear: 'FN', dropPct: 5.00 },
      { name: '★ Sport Gloves | Vice', wear: 'FT', dropPct: 4.00 },
      { name: 'AK-47 | Redline', wear: 'FT', dropPct: 36.00 },
      { name: 'Glock-18 | Water Elemental', wear: 'FT', dropPct: 40.00 },
    ],
  },
  {
    id: 'apex-vault-1000',
    name: 'Apex Vault 1000 GC',
    tier: 'apex',
    category: 'high-roller',
    description: 'Ultra-tier 1000 GC vault packing Wild Lotus, Gungnir, Dragon Lore, Black Pearl, Ruby, Emerald, and Howl.',
    items: [
      { name: 'AK-47 | Wild Lotus', wear: 'FN', dropPct: 0.80 },
      { name: 'AWP | Gungnir', wear: 'FN', dropPct: 0.90 },
      { name: 'AWP | Dragon Lore', wear: 'FN', dropPct: 1.00 },
      { name: '★ Karambit | Doppler', wear: 'FN', phase: 'Black Pearl', dropPct: 0.80 },
      { name: '★ M9 Bayonet | Doppler', wear: 'FN', phase: 'Ruby', dropPct: 1.00 },
      { name: '★ Butterfly Knife | Gamma Doppler', wear: 'FN', phase: 'Emerald', dropPct: 1.20 },
      { name: 'M4A4 | Howl', wear: 'FN', dropPct: 1.30 },
      { name: '★ Karambit | Doppler', wear: 'FN', phase: 'Sapphire', dropPct: 2.00 },
      { name: '★ Sport Gloves | Hedge Maze', wear: 'FT', dropPct: 2.50 },
      { name: '★ Sport Gloves | Pandora\'s Box', wear: 'FT', dropPct: 2.50 },
      { name: 'AK-47 | Gold Arabesque', wear: 'FN', dropPct: 3.00 },
      { name: 'AWP | Desert Hydra', wear: 'FN', dropPct: 3.00 },
      { name: 'AK-47 | Vulcan', wear: 'FT', dropPct: 15.00 },
      { name: 'AWP | Asiimov', wear: 'FT', dropPct: 20.00 },
      { name: 'AK-47 | Redline', wear: 'FT', dropPct: 45.00 },
    ],
  },
]

async function fetchJson(url, label) {
  console.log(`Fetching ${label}...`)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Failed to fetch ${label} (${url}): HTTP ${res.status}`)
  return res.json()
}

function indexSkins(skinsList) {
  const byName = new Map()
  const byNameAndPhase = new Map()

  for (const skin of skinsList) {
    if (!skin?.name) continue
    if (skin.phase) {
      byNameAndPhase.set(`${skin.name}::${skin.phase}`, skin)
    }
    const existing = byName.get(skin.name)
    if (!existing) {
      byName.set(skin.name, skin)
    } else if (skin.phase === 'Phase 2' || skin.phase === 'Ruby' || skin.phase === 'Emerald') {
      byName.set(skin.name, skin)
    }
  }
  return { byName, byNameAndPhase }
}

function resolveExactPrice(name, wearShort, statTrak, phase, buff, steam, skinMeta) {
  const wearFull = WEAR_FULL_BY_SHORT[wearShort] || 'Field-Tested'
  const vanilla = isVanillaKnife(name)
  const key = statTrak
    ? buildStatTrakMarketKey(name, wearFull)
    : buildNormalMarketKey(name, wearFull, false)

  if (phase) {
    const dop = extractBuffDoppler(buff[key])
    if (dop && isPositiveNumber(dop[phase])) {
      return { price: dop[phase], source: 'buff163' }
    }
    // Fallback to non-ST doppler * 1.15 if ST doppler phase missing
    if (statTrak) {
      const normalKey = buildNormalMarketKey(name, wearFull, false)
      const normalDop = extractBuffDoppler(buff[normalKey])
      if (normalDop && isPositiveNumber(normalDop[phase])) {
        return { price: round2(normalDop[phase] * 1.15), source: 'buff163' }
      }
    }
  }

  const direct = lookupMarketPrice(key, buff, steam)
  if (direct.price !== null) return direct

  // Fallback to any available wear for this skin
  const pricing = buildSkinPricing(name, skinMeta, buff, steam, { isRare: name.startsWith('★ ') })
  if (statTrak && Object.keys(pricing.st).length > 0) {
    return { price: computeMedian(Object.values(pricing.st)), source: pricing.source }
  }
  if (vanilla && pricing.wears.FT) {
    return { price: pricing.wears.FT, source: pricing.source }
  }
  return { price: pricing.median, source: pricing.source }
}

async function main() {
  const [buff, steam, crates, skins] = await Promise.all([
    fetchJson(BUFF163_URL, 'Buff163 prices'),
    fetchJson(STEAM_URL, 'Steam prices'),
    fetchJson(CRATES_URL, 'ByMykel crates'),
    fetchJson(SKINS_URL, 'ByMykel skins'),
  ])

  console.log(
    `Loaded: buff=${Object.keys(buff).length} keys, steam=${Object.keys(steam).length} keys, crates=${crates.length}, skins=${skins.length}`,
  )

  const { byName: skinsByName, byNameAndPhase } = indexSkins(skins)
  const trackedSkinNames = new Set()
  const casesPriceMap = {}

  // ---------------------------------------------------------------------------
  // 1. Build Official Cases (public/data/cs-cases.json)
  // ---------------------------------------------------------------------------
  const crateByName = new Map()
  for (const c of crates) {
    if (c?.name && !crateByName.has(c.name)) crateByName.set(c.name, c)
  }

  const officialCases = []
  for (const targetName of OFFICIAL_CASE_NAMES) {
    let crate = crateByName.get(targetName)
    if (!crate && targetName.includes('Cobblestone Souvenir Package')) {
      crate = crates.find(c => c.name?.includes('Cobblestone Souvenir Package'))
    }
    if (!crate) {
      console.warn(`WARN: Official crate not found: ${targetName}`)
      continue
    }

    const isSouvenir = /Souvenir Package/i.test(crate.name) || crate.type === 'Souvenir'
    const cratePriceHit = lookupMarketPrice(crate.name, buff, steam)
    const casePriceGc = cratePriceHit.price ?? (isSouvenir ? 400 : 1.5)
    const keyPriceGc = isSouvenir ? 0 : 2.5
    const openPriceGc = round2(casePriceGc + keyPriceGc)
    casesPriceMap[crate.name] = casePriceGc

    const rawContains = Array.isArray(crate.contains) ? crate.contains : []
    const rawRares = selectRepresentativeRares(crate.contains_rare || [])

    const mapItem = (entry, isRare) => {
      const skinMeta = skinsByName.get(entry.name)
      trackedSkinNames.add(entry.name)
      const rarityName = entry.rarity?.name || skinMeta?.rarity?.name || (isRare ? 'Extraordinary' : 'Mil-Spec Grade')
      const color = entry.rarity?.color || skinMeta?.rarity?.color || (isRare ? '#ffd700' : '#4b69ff')
      const pricing = buildSkinPricing(entry.name, skinMeta, buff, steam, {
        souvenir: isSouvenir,
        isRare,
        rarityName,
      })
      const item = {
        id: entry.id,
        name: entry.name,
        image: entry.image || skinMeta?.image || '',
        rarity: rarityName,
        color,
        isRare,
        minFloat: typeof skinMeta?.min_float === 'number' ? skinMeta.min_float : 0,
        maxFloat: typeof skinMeta?.max_float === 'number' ? skinMeta.max_float : 1,
        statTrak: pricing.canStatTrak,
        isDoppler: isDopplerSkin(entry.name),
        medianValueGc: pricing.median,
        valueGc: pricing.median,
        wearPrices: pricing.wears,
      }
      if (Object.keys(pricing.st).length > 0) item.stWearPrices = pricing.st
      if (Object.keys(pricing.doppler).length > 0) item.dopplerPrices = pricing.doppler
      return item
    }

    const items = [
      ...rawContains.map(it => mapItem(it, false)),
      ...rawRares.map(it => mapItem(it, true)),
    ]

    officialCases.push({
      id: crate.id,
      name: crate.name,
      image: crate.image,
      description: crate.description || null,
      mode: 'official',
      category: isSouvenir ? 'souvenir' : 'weapon',
      tier: classifyCaseTier(openPriceGc, isSouvenir),
      casePriceGc,
      keyPriceGc,
      openPriceGc,
      priceSource: cratePriceHit.source || 'buff163',
      items,
    })
  }

  // ---------------------------------------------------------------------------
  // 2. Build 18 Custom EV-Calibrated Cases (public/data/cs-custom-cases.json)
  // ---------------------------------------------------------------------------
  const customCases = CUSTOM_CASE_BLUEPRINTS.map(bp => {
    let pctSum = 0
    const builtItems = bp.items.map((spec, idx) => {
      pctSum += spec.dropPct
      trackedSkinNames.add(spec.name)
      const phaseSkin = spec.phase ? byNameAndPhase.get(`${spec.name}::${spec.phase}`) : null
      const skinMeta = phaseSkin || skinsByName.get(spec.name)
      if (!skinMeta) {
        throw new Error(`Custom case "${bp.id}" references unknown skin: ${spec.name}`)
      }
      const { price } = resolveExactPrice(
        spec.name,
        spec.wear,
        Boolean(spec.statTrak),
        spec.phase || null,
        buff,
        steam,
        skinMeta,
      )
      const isRare = spec.name.startsWith('★ ')
      const rarityName = skinMeta.rarity?.name || (isRare ? 'Extraordinary' : 'Covert')
      const color = isRare ? '#e4ae39' : (skinMeta.rarity?.color || '#eb4b4b')

      const item = {
        id: `${bp.id}-${idx}-${skinMeta.id}`,
        name: spec.name,
        image: skinMeta.image,
        rarity: rarityName,
        color,
        isRare,
        minFloat: typeof skinMeta.min_float === 'number' ? skinMeta.min_float : 0,
        maxFloat: typeof skinMeta.max_float === 'number' ? skinMeta.max_float : 1,
        wear: spec.wear,
        dropPct: round2(spec.dropPct),
        valueGc: round2(price),
        medianValueGc: round2(price),
      }
      if (spec.phase) item.phase = spec.phase
      if (spec.statTrak) item.statTrak = true
      if (isDopplerSkin(spec.name)) item.isDoppler = true
      return item
    })

    const roundedSum = round2(pctSum)
    if (Math.abs(roundedSum - 100) > 0.001) {
      throw new Error(`Custom case "${bp.id}" dropPct sum is ${roundedSum}, expected 100.00`)
    }

    const evGc = round2(
      builtItems.reduce((acc, it) => acc + (it.valueGc * it.dropPct) / 100, 0),
    )
    const openPriceGc = round2(evGc / 0.95)
    const heroItem = builtItems[0]

    return {
      id: bp.id,
      name: bp.name,
      image: heroItem.image,
      description: bp.description,
      mode: 'custom',
      category: bp.category,
      tier: bp.tier,
      evGc,
      rtpPct: 95,
      openPriceGc,
      priceSource: 'buff163',
      items: builtItems,
    }
  })

  // ---------------------------------------------------------------------------
  // 3. Build Compact Price Index (public/data/cs-prices.json)
  // ---------------------------------------------------------------------------
  // Keep every skin from official + custom cases, plus top iconic Covert/Knife/Glove
  // skins while keeping total JSON compact (~250-500 KB).
  const candidateExtras = []
  for (const [name, skinMeta] of skinsByName.entries()) {
    if (trackedSkinNames.has(name)) continue
    const rarity = skinMeta.rarity?.name || ''
    const isIconicRarity =
      rarity === 'Covert' ||
      rarity === 'Contraband' ||
      rarity === 'Extraordinary' ||
      name.startsWith('★ ')
    if (!isIconicRarity) continue
    const pricing = buildSkinPricing(name, skinMeta, buff, steam, {
      isRare: name.startsWith('★ '),
      rarityName: rarity,
    })
    if (Object.keys(pricing.wears).length === 0) continue
    candidateExtras.push({ name, skinMeta, pricing })
  }
  candidateExtras.sort((a, b) => b.pricing.median - a.pricing.median)

  const skinsIndex = {}
  const addSkinToIndex = (name, skinMeta, pricing) => {
    if (!skinMeta || skinsIndex[name]) return
    const entry = {
      image: skinMeta.image || '',
      rarity: skinMeta.rarity?.name || 'Mil-Spec Grade',
      color: skinMeta.rarity?.color || '#4b69ff',
      weapon: skinMeta.weapon?.name || name.split('|')[0].replace(/^★\s*/, '').trim(),
      minFloat: typeof skinMeta.min_float === 'number' ? skinMeta.min_float : 0,
      maxFloat: typeof skinMeta.max_float === 'number' ? skinMeta.max_float : 1,
      wears: pricing.wears,
      median: pricing.median,
    }
    if (Object.keys(pricing.st).length > 0) entry.st = pricing.st
    if (Object.keys(pricing.doppler).length > 0) entry.doppler = pricing.doppler
    skinsIndex[name] = entry
  }

  // First add all skins appearing in official & custom cases
  for (const name of trackedSkinNames) {
    const skinMeta = skinsByName.get(name)
    if (!skinMeta) continue
    const pricing = buildSkinPricing(name, skinMeta, buff, steam, {
      isRare: name.startsWith('★ '),
      rarityName: skinMeta.rarity?.name || 'Mil-Spec Grade',
    })
    addSkinToIndex(name, skinMeta, pricing)
  }

  // Add top iconic Covert/Knife/Glove skins up to ~480 KB soft budget (max +220 extras)
  const MAX_EXTRA_SKINS = 220
  let extrasAdded = 0
  for (const extra of candidateExtras) {
    if (extrasAdded >= MAX_EXTRA_SKINS) break
    addSkinToIndex(extra.name, extra.skinMeta, extra.pricing)
    extrasAdded += 1
  }

  const pricesPayload = {
    updatedAt: new Date().toISOString(),
    source: 'buff163+steam',
    cases: casesPriceMap,
    skins: skinsIndex,
  }

  // Ensure cs-prices.json stays compact (under 550 KB)
  let pricesJson = JSON.stringify(pricesPayload)
  if (Buffer.byteLength(pricesJson, 'utf8') > 550_000) {
    const extraNames = candidateExtras.slice(0, extrasAdded).map(e => e.name).reverse()
    for (const dropName of extraNames) {
      delete pricesPayload.skins[dropName]
      pricesJson = JSON.stringify(pricesPayload)
      if (Buffer.byteLength(pricesJson, 'utf8') <= 480_000) break
    }
  }

  await fs.mkdir(DATA_DIR, { recursive: true })
  const casesPath = path.join(DATA_DIR, 'cs-cases.json')
  const customCasesPath = path.join(DATA_DIR, 'cs-custom-cases.json')
  const pricesPath = path.join(DATA_DIR, 'cs-prices.json')

  await Promise.all([
    fs.writeFile(casesPath, JSON.stringify(officialCases)),
    fs.writeFile(customCasesPath, JSON.stringify(customCases)),
    fs.writeFile(pricesPath, pricesJson),
  ])

  const [casesStat, customStat, pricesStat] = await Promise.all([
    fs.stat(casesPath),
    fs.stat(customCasesPath),
    fs.stat(pricesPath),
  ])

  console.log('\n=== CS2 Market Sync Complete ===')
  console.log(`Official cases: ${officialCases.length} -> ${casesPath} (${(casesStat.size / 1024).toFixed(1)} KB)`)
  console.log(`Custom cases:   ${customCases.length} -> ${customCasesPath} (${(customStat.size / 1024).toFixed(1)} KB)`)
  console.log(`Price index:    ${Object.keys(pricesPayload.skins).length} skins, ${Object.keys(pricesPayload.cases).length} cases -> ${pricesPath} (${(pricesStat.size / 1024).toFixed(1)} KB)`)

  console.log('\nSample live Buff163 prices (GC):')
  console.log(`  CS:GO Weapon Case:           ${pricesPayload.cases['CS:GO Weapon Case']} GC`)
  console.log(`  AWP | Dragon Lore (FN):      ${pricesPayload.skins['AWP | Dragon Lore']?.wears?.FN} GC`)
  console.log(`  AK-47 | Redline (FT / ST):   ${pricesPayload.skins['AK-47 | Redline']?.wears?.FT} / ${pricesPayload.skins['AK-47 | Redline']?.st?.FT} GC`)
  console.log(`  Karambit | Doppler (FN):     base=${pricesPayload.skins['★ Karambit | Doppler']?.wears?.FN} | Ruby=${pricesPayload.skins['★ Karambit | Doppler']?.doppler?.FN?.Ruby} | Sapphire=${pricesPayload.skins['★ Karambit | Doppler']?.doppler?.FN?.Sapphire} | BP=${pricesPayload.skins['★ Karambit | Doppler']?.doppler?.FN?.['Black Pearl']} GC`)

  console.log('\nCustom Case EV / Open Price (95% RTP):')
  for (const c of customCases) {
    const actualRtp = round2((c.evGc / c.openPriceGc) * 100)
    console.log(`  ${c.id.padEnd(22)} | open=${String(c.openPriceGc).padStart(8)} GC | ev=${String(c.evGc).padStart(8)} GC | rtp=${actualRtp}% | items=${c.items.length}`)
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
