#!/usr/bin/env node
/**
 * Sync real live CS2 market prices (Buff163 primary, Steam fallback) and
 * ByMykel CSGO-API metadata into compact static JSON files for GamPo:
 *   - public/data/cs-cases.json        (42 Official CS2 Weapon Cases)
 *   - public/data/cs-souvenirs.json    (16 Iconic Major Souvenir Packages)
 *   - public/data/cs-collections.json  (16 Iconic Map & Armory Collections)
 *   - public/data/cs-capsules.json     (18 Iconic Sticker & Autograph Capsules)
 *   - public/data/cs-custom-cases.json (18 EV-calibrated 95% RTP GamPo Custom Cases)
 *   - public/data/cs-prices.json       (Compact unified price & metadata index)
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
const CSFLOAT_URL = 'https://prices.csgotrader.app/latest/csfloat.json'
const CRATES_URL = 'https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/crates.json'
const SKINS_URL = 'https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/skins.json'
const COLLECTIONS_URL = 'https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/collections.json'
const STICKERS_URL = 'https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/stickers.json'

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

// 42 Official CS:GO & CS2 Weapon Cases (chronological iconic roster)
const OFFICIAL_WEAPON_CASE_NAMES = [
  'CS:GO Weapon Case',
  'eSports 2013 Case',
  'Operation Bravo Case',
  'CS:GO Weapon Case 2',
  'eSports 2013 Winter Case',
  'Winter Offensive Weapon Case',
  'CS:GO Weapon Case 3',
  'Operation Phoenix Weapon Case',
  'Huntsman Weapon Case',
  'Operation Breakout Weapon Case',
  'eSports 2014 Summer Case',
  'Operation Vanguard Weapon Case',
  'Chroma Case',
  'Chroma 2 Case',
  'Falchion Case',
  'Shadow Case',
  'Revolver Case',
  'Operation Wildfire Case',
  'Chroma 3 Case',
  'Gamma Case',
  'Gamma 2 Case',
  'Glove Case',
  'Spectrum Case',
  'Operation Hydra Case',
  'Spectrum 2 Case',
  'Clutch Case',
  'Horizon Case',
  'Danger Zone Case',
  'Prisma Case',
  'Shattered Web Case',
  'CS20 Case',
  'Prisma 2 Case',
  'Fracture Case',
  'Operation Broken Fang Case',
  'Snakebite Case',
  'Operation Riptide Case',
  'Dreams & Nightmares Case',
  'Recoil Case',
  'Revolution Case',
  'Kilowatt Case',
  'Gallery Case',
  'Fever Case',
]

// 16 Iconic Major Souvenir Packages
const SOUVENIR_PACKAGE_NAMES = [
  'ESL One Katowice 2015 Cobblestone Souvenir Package',
  'ESL One Cologne 2014 Cobblestone Souvenir Package',
  'Atlanta 2017 Cobblestone Souvenir Package',
  'ESL One Katowice 2015 Overpass Souvenir Package',
  'Atlanta 2017 Train Souvenir Package',
  'Stockholm 2021 Mirage Souvenir Package',
  'Stockholm 2021 Dust II Souvenir Package',
  'Stockholm 2021 Vertigo Souvenir Package',
  'Antwerp 2022 Mirage Souvenir Package',
  'Antwerp 2022 Ancient Souvenir Package',
  'Antwerp 2022 Inferno Souvenir Package',
  'Paris 2023 Anubis Souvenir Package',
  'Paris 2023 Mirage Souvenir Package',
  'Copenhagen 2024 Overpass Souvenir Package',
  'Copenhagen 2024 Nuke Souvenir Package',
  'Shanghai 2024 Dust II Souvenir Package',
]

// 16 Iconic Map & Armory Collections
const COLLECTION_NAMES = [
  'The Cobblestone Collection',
  'The Gods and Monsters Collection',
  'The Norse Collection',
  'The St. Marc Collection',
  'The Canals Collection',
  'The Control Collection',
  'The Havoc Collection',
  'The Ancient Collection',
  'The 2021 Mirage Collection',
  'The 2021 Train Collection',
  'The 2021 Dust 2 Collection',
  'The Overpass 2024 Collection',
  'The Sport & Field Collection',
  'The Graphic Design Collection',
  'The Rising Sun Collection',
  'The Assault Collection',
]

// 18 Iconic Sticker & Autograph Capsules
const CAPSULE_NAMES = [
  'EMS Katowice 2014 Challengers',
  'EMS Katowice 2014 Legends',
  'ESL One Katowice 2015 Legends (Holo/Foil)',
  'ESL One Katowice 2015 Challengers (Holo/Foil)',
  'Community Sticker Capsule 1',
  'Sticker Capsule 2',
  'Stockholm 2021 Legends Sticker Capsule',
  'Stockholm 2021 Challengers Sticker Capsule',
  'Stockholm 2021 Contenders Sticker Capsule',
  'Stockholm 2021 Champions Autograph Capsule',
  'Antwerp 2022 Legends Sticker Capsule',
  'Antwerp 2022 Challengers Sticker Capsule',
  'Paris 2023 Legends Sticker Capsule',
  'Paris 2023 Challengers Sticker Capsule',
  'Copenhagen 2024 Legends Sticker Capsule',
  'Copenhagen 2024 Challengers Sticker Capsule',
  'Shanghai 2024 Legends Sticker Capsule',
  'Shanghai 2024 Challengers Sticker Capsule',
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

// Compact cap per weapon case so 42 cases stay cleanly under ~700 KB raw JSON
const MAX_RARE_ITEMS_PER_CASE = 12

const RARITY_LADDER_ORDER = [
  'consumer',
  'industrial',
  'milSpec',
  'restricted',
  'classified',
  'covert',
  'rare',
]

const VALVE_RARITY_ODDS = {
  milSpec: 79.92,
  restricted: 15.98,
  classified: 3.2,
  covert: 0.64,
  rare: 0.26,
}

const SOUVENIR_RARITY_ODDS = {
  consumer: 79.92,
  industrial: 15.98,
  milSpec: 3.2,
  restricted: 0.64,
  classified: 0.21,
  covert: 0.05,
}

const CAPSULE_RARITY_ODDS = {
  highGrade: 79.92,
  remarkable: 15.98,
  exotic: 3.2,
  extraordinary: 0.64,
}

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

function extractCsfloatAsk(entry) {
  const ask = entry?.starting_at?.price ?? entry?.price
  return isPositiveNumber(ask) ? round2(ask) : null
}

function lookupMarketPrice(marketHashName, buff, steam, csfloat) {
  const b = extractBuffPriceInfo(buff[marketHashName])
  if (b.price !== null && b.isAsk) return { price: b.price, source: 'buff163', isAsk: true }
  const sp = extractSteamPrice(steam[marketHashName])
  if (sp !== null) return { price: sp, source: 'steam', isAsk: true }
  const cf = csfloat ? extractCsfloatAsk(csfloat[marketHashName]) : null
  if (cf !== null) return { price: cf, source: 'csfloat', isAsk: true }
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

function resolveItemKind(name, skinMeta, isRare) {
  if (isGloveSkin(name, skinMeta)) return 'glove'
  if (name.startsWith('★ ') || isRare) return 'knife'
  return 'skin'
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
    case 'High Grade': return 0.12
    case 'Remarkable': return 1.2
    case 'Exotic': return 6.5
    case 'Extraordinary': return 25
    default: return 1
  }
}

function buildSkinPricing(baseName, skinMeta, buff, steam, csfloat, options = {}) {
  const {
    souvenir = false,
    collection = false,
    isRare = false,
    rarityName = skinMeta?.rarity?.name || 'Mil-Spec Grade',
  } = options
  const glove = isGloveSkin(baseName, skinMeta)
  const vanilla = isVanillaKnife(baseName)
  const canStatTrak = !souvenir && !collection && !glove && (skinMeta ? skinMeta.stattrak !== false : true)

  const wears = {}
  const wearAskFlags = {}
  const st = {}
  const stAskFlags = {}
  const doppler = {}
  let usedBuff = false

  if (vanilla) {
    const normal = lookupMarketPrice(baseName, buff, steam, csfloat)
    if (normal.price !== null) {
      wears.FT = normal.price
      wearAskFlags.FT = normal.isAsk
      if (normal.source === 'buff163') usedBuff = true
    }
    if (canStatTrak) {
      const stHit = lookupMarketPrice(buildStatTrakMarketKey(baseName, ''), buff, steam, csfloat)
      if (stHit.price !== null) {
        st.FT = stHit.price
        stAskFlags.FT = stHit.isAsk
        if (stHit.source === 'buff163') usedBuff = true
      }
    }
  } else {
    for (const [wearShort, wearFull] of WEARS) {
      const key = buildNormalMarketKey(baseName, wearFull, souvenir)
      let hit = lookupMarketPrice(key, buff, steam, csfloat)
      if (hit.price === null && souvenir) {
        hit = lookupMarketPrice(buildNormalMarketKey(baseName, wearFull, false), buff, steam, csfloat)
      }
      if (hit.price !== null) {
        wears[wearShort] = hit.price
        wearAskFlags[wearShort] = hit.isAsk
        if (hit.source === 'buff163') usedBuff = true
      }

      if (canStatTrak) {
        const stKey = buildStatTrakMarketKey(baseName, wearFull)
        const stHit = lookupMarketPrice(stKey, buff, steam, csfloat)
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

function classifyCaseTier(openPriceGc, containerCategory) {
  if (containerCategory === 'souvenirs') return 'souvenir'
  if (containerCategory === 'collections') {
    if (openPriceGc >= 100) return 'apex'
    if (openPriceGc >= 25) return 'high'
    if (openPriceGc >= 8) return 'mid'
    return 'budget'
  }
  if (containerCategory === 'capsules') {
    if (openPriceGc >= 100) return 'classic'
    if (openPriceGc >= 10) return 'high'
    if (openPriceGc >= 2) return 'mid'
    return 'budget'
  }
  if (openPriceGc <= 4) return 'budget'
  if (openPriceGc <= 10) return 'mid'
  if (openPriceGc <= 30) return 'high'
  return 'classic'
}

function classifySkinRarityKey(item) {
  if (item.isRare) return 'rare'
  const normalized = (item.rarity || '').toLowerCase()
  if (normalized.includes('consumer')) return 'consumer'
  if (normalized.includes('industrial')) return 'industrial'
  if (normalized.includes('mil-spec')) return 'milSpec'
  if (normalized.includes('restricted')) return 'restricted'
  if (normalized.includes('classified')) return 'classified'
  if (normalized.includes('covert') || normalized.includes('contraband')) return 'covert'
  if (normalized.includes('extraordinary')) return 'rare'
  return 'milSpec'
}

function classifyCapsuleRarityKey(item) {
  const normalized = (item.rarity || '').toLowerCase()
  if (normalized.includes('extraordinary')) return 'extraordinary'
  if (normalized.includes('exotic')) return 'exotic'
  if (normalized.includes('remarkable')) return 'remarkable'
  return 'highGrade'
}

function computeCollectionTierWeights(presentTiers) {
  const ordered = RARITY_LADDER_ORDER.filter(t => presentTiers.includes(t))
  const n = ordered.length
  if (n === 0) return []
  if (n === 6) {
    const preset = [79.92, 15.98, 3.2, 0.64, 0.21, 0.05]
    return ordered.map((tier, idx) => ({ tier, weight: preset[idx] }))
  }
  if (n === 5) {
    const preset = [79.92, 15.98, 3.2, 0.64, 0.26]
    return ordered.map((tier, idx) => ({ tier, weight: preset[idx] }))
  }
  const raw = ordered.map((_, idx) => 5 ** (n - 1 - idx))
  const sum = raw.reduce((a, b) => a + b, 0)
  return ordered.map((tier, idx) => ({ tier, weight: (raw[idx] / sum) * 100 }))
}

function computeOfficialContainerEv(items, containerCategory) {
  if (!items.length) return 0
  if (containerCategory === 'capsules') {
    const buckets = new Map()
    for (const item of items) {
      const k = classifyCapsuleRarityKey(item)
      const list = buckets.get(k) || []
      list.push(item)
      buckets.set(k, list)
    }
    let totalW = 0
    const active = []
    for (const [tier, pool] of buckets.entries()) {
      const w = CAPSULE_RARITY_ODDS[tier] || 0
      if (w > 0 && pool.length > 0) {
        active.push({ pool, w })
        totalW += w
      }
    }
    let ev = 0
    for (const { pool, w } of active) {
      const avg = pool.reduce((s, it) => s + (it.medianValueGc || it.valueGc || 0), 0) / pool.length
      ev += avg * (w / totalW)
    }
    return round2(ev)
  }

  const buckets = new Map()
  for (const item of items) {
    const k = classifySkinRarityKey(item)
    const list = buckets.get(k) || []
    list.push(item)
    buckets.set(k, list)
  }

  let tierWeights
  if (containerCategory === 'collections') {
    tierWeights = computeCollectionTierWeights(Array.from(buckets.keys()))
  } else {
    const table = containerCategory === 'souvenirs' ? SOUVENIR_RARITY_ODDS : VALVE_RARITY_ODDS
    let total = 0
    const active = []
    for (const [tier, pool] of buckets.entries()) {
      const w = table[tier] || 0
      if (w > 0 && pool.length > 0) {
        active.push({ tier, w })
        total += w
      }
    }
    tierWeights = active.map(e => ({ tier: e.tier, weight: (e.w / total) * 100 }))
  }

  let ev = 0
  for (const { tier, weight } of tierWeights) {
    const pool = buckets.get(tier) || []
    if (!pool.length) continue
    let tierAvg = 0
    for (const item of pool) {
      const normalVal = item.medianValueGc || item.valueGc || 1
      const canSt = containerCategory === 'cases' && item.statTrak !== false
      const stValues = item.stWearPrices ? Object.values(item.stWearPrices) : []
      const stVal = canSt
        ? (stValues.length > 0 ? computeMedian(stValues) : round2(normalVal * 1.35))
        : normalVal
      tierAvg += 0.9 * normalVal + 0.1 * stVal
    }
    tierAvg /= pool.length
    ev += (tierAvg * weight) / 100
  }
  return round2(ev)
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
  const byName = new Map()
  for (const item of rawRares) {
    const existing = byName.get(item.name)
    if (!existing) {
      byName.set(item.name, item)
    } else if (item.phase === 'Phase 2' || item.phase === 'Ruby' || item.phase === 'Emerald') {
      byName.set(item.name, item)
    }
  }
  const unique = Array.from(byName.values())
  unique.sort((a, b) => scoreRareItem(b) - scoreRareItem(a) || a.name.localeCompare(b.name))
  const selected = []
  const weaponCounts = new Map()
  for (const item of unique) {
    if (selected.length >= MAX_RARE_ITEMS_PER_CASE) break
    const model = item.name.split('|')[0].trim()
    const count = weaponCounts.get(model) || 0
    if (count >= 3 && unique.length > MAX_RARE_ITEMS_PER_CASE) continue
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
 * 18 EV-calibrated GamPo Custom Cases (95% RTP) built from real CS2 skins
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

function resolveExactPrice(name, wearShort, statTrak, phase, buff, steam, csfloat, skinMeta) {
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
    if (statTrak) {
      const normalKey = buildNormalMarketKey(name, wearFull, false)
      const normalDop = extractBuffDoppler(buff[normalKey])
      if (normalDop && isPositiveNumber(normalDop[phase])) {
        return { price: round2(normalDop[phase] * 1.15), source: 'buff163' }
      }
    }
  }

  const direct = lookupMarketPrice(key, buff, steam, csfloat)
  if (direct.price !== null) return direct

  const pricing = buildSkinPricing(name, skinMeta, buff, steam, csfloat, { isRare: name.startsWith('★ ') })
  if (statTrak && Object.keys(pricing.st).length > 0) {
    return { price: computeMedian(Object.values(pricing.st)), source: pricing.source }
  }
  if (vanilla && pricing.wears.FT) {
    return { price: pricing.wears.FT, source: pricing.source }
  }
  return { price: pricing.median, source: pricing.source }
}

async function main() {
  const [buff, steam, csfloat, crates, skins, collectionsRaw, stickersRaw] = await Promise.all([
    fetchJson(BUFF163_URL, 'Buff163 prices'),
    fetchJson(STEAM_URL, 'Steam prices'),
    fetchJson(CSFLOAT_URL, 'CSFloat fallback prices').catch(() => ({})),
    fetchJson(CRATES_URL, 'ByMykel crates'),
    fetchJson(SKINS_URL, 'ByMykel skins'),
    fetchJson(COLLECTIONS_URL, 'ByMykel collections'),
    fetchJson(STICKERS_URL, 'ByMykel stickers'),
  ])

  console.log(
    `Loaded: buff=${Object.keys(buff).length} keys, steam=${Object.keys(steam).length} keys, ` +
    `crates=${crates.length}, skins=${skins.length}, collections=${collectionsRaw.length}, stickers=${stickersRaw.length}`,
  )

  const { byName: skinsByName, byNameAndPhase } = indexSkins(skins)
  const crateByName = new Map()
  for (const c of crates) {
    if (c?.name && !crateByName.has(c.name)) crateByName.set(c.name, c)
  }
  const collectionByName = new Map()
  for (const col of collectionsRaw) {
    if (col?.name && !collectionByName.has(col.name)) collectionByName.set(col.name, col)
  }
  const stickerById = new Map()
  for (const s of stickersRaw) {
    if (s?.id && !stickerById.has(s.id)) stickerById.set(s.id, s)
  }

  const trackedSkinNames = new Set()
  const trackedStickers = new Map() // marketHashName -> { image, rarity, color, median }
  const casesPriceMap = {}

  const mapSkinContainerItem = (entry, isRare, options = {}) => {
    const { souvenir = false, collection = false, containerId, containerName } = options
    const skinMeta = skinsByName.get(entry.name)
    trackedSkinNames.add(entry.name)
    const rarityName = entry.rarity?.name || skinMeta?.rarity?.name || (isRare ? 'Extraordinary' : 'Mil-Spec Grade')
    const color = entry.rarity?.color || skinMeta?.rarity?.color || (isRare ? '#ffd700' : '#4b69ff')
    const pricing = buildSkinPricing(entry.name, skinMeta, buff, steam, csfloat, {
      souvenir,
      collection,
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
      itemKind: resolveItemKind(entry.name, skinMeta, isRare),
      minFloat: typeof skinMeta?.min_float === 'number' ? skinMeta.min_float : 0,
      maxFloat: typeof skinMeta?.max_float === 'number' ? skinMeta.max_float : 1,
      statTrak: pricing.canStatTrak,
      medianValueGc: pricing.median,
      valueGc: pricing.median,
      wearPrices: pricing.wears,
    }
    if (isDopplerSkin(entry.name)) item.isDoppler = true
    if (Object.keys(pricing.st).length > 0) item.stWearPrices = pricing.st
    if (Object.keys(pricing.doppler).length > 0) item.dopplerPrices = pricing.doppler
    if (containerId) item.collectionId = containerId
    if (containerName) item.collectionName = containerName
    return item
  }

  // ---------------------------------------------------------------------------
  // 1. Official Weapon Cases (public/data/cs-cases.json) — 42 Cases
  // ---------------------------------------------------------------------------
  const officialCases = []
  for (const targetName of OFFICIAL_WEAPON_CASE_NAMES) {
    const crate = crateByName.get(targetName)
    if (!crate) {
      console.warn(`WARN: Official weapon case not found: ${targetName}`)
      continue
    }
    const cratePriceHit = lookupMarketPrice(crate.name, buff, steam, csfloat)
    const casePriceGc = cratePriceHit.price ?? 1.5
    const keyPriceGc = 2.5
    const openPriceGc = round2(casePriceGc + keyPriceGc)
    casesPriceMap[crate.name] = casePriceGc

    const rawContains = Array.isArray(crate.contains) ? crate.contains : []
    const rawRares = selectRepresentativeRares(crate.contains_rare || [])

    const items = [
      ...rawContains.map(it => mapSkinContainerItem(it, false)),
      ...rawRares.map(it => mapSkinContainerItem(it, true)),
    ]
    const evGc = computeOfficialContainerEv(items, 'cases')
    const rtpPct = openPriceGc > 0 ? round2((evGc / openPriceGc) * 100) : 0

    officialCases.push({
      id: crate.id,
      name: crate.name,
      image: crate.image,
      description: crate.description || null,
      mode: 'official',
      category: 'weapon',
      containerCategory: 'cases',
      tier: classifyCaseTier(openPriceGc, 'cases'),
      casePriceGc,
      keyPriceGc,
      evGc,
      rtpPct,
      openPriceGc,
      priceSource: cratePriceHit.source || 'buff163',
      items,
    })
  }

  // ---------------------------------------------------------------------------
  // 2. Iconic Souvenir Packages (public/data/cs-souvenirs.json) — 16 Packages
  // ---------------------------------------------------------------------------
  const souvenirs = []
  for (const targetName of SOUVENIR_PACKAGE_NAMES) {
    const crate = crateByName.get(targetName)
    if (!crate) {
      console.warn(`WARN: Souvenir package not found: ${targetName}`)
      continue
    }
    const cratePriceHit = lookupMarketPrice(crate.name, buff, steam, csfloat)
    const casePriceGc = cratePriceHit.price ?? 12.0
    const keyPriceGc = 0
    const openPriceGc = round2(casePriceGc)
    casesPriceMap[crate.name] = casePriceGc

    const rawContains = Array.isArray(crate.contains) ? crate.contains : []
    const items = rawContains.map(it => mapSkinContainerItem(it, false, { souvenir: true }))
    const evGc = computeOfficialContainerEv(items, 'souvenirs')
    const rtpPct = openPriceGc > 0 ? round2((evGc / openPriceGc) * 100) : 0

    souvenirs.push({
      id: crate.id,
      name: crate.name,
      image: crate.image,
      description: crate.description || null,
      mode: 'official',
      category: 'souvenir',
      containerCategory: 'souvenirs',
      tier: 'souvenir',
      casePriceGc,
      keyPriceGc,
      evGc,
      rtpPct,
      openPriceGc,
      priceSource: cratePriceHit.source || 'buff163',
      items,
    })
  }

  // ---------------------------------------------------------------------------
  // 3. Map & Armory Collections (public/data/cs-collections.json) — 16 Collections
  // ---------------------------------------------------------------------------
  const collections = []
  for (const targetName of COLLECTION_NAMES) {
    const col = collectionByName.get(targetName)
    if (!col) {
      console.warn(`WARN: Collection not found: ${targetName}`)
      continue
    }
    const rawContains = Array.isArray(col.contains) ? col.contains : []
    if (rawContains.length === 0) continue

    const items = rawContains.map(it =>
      mapSkinContainerItem(it, false, {
        collection: true,
        containerId: col.id,
        containerName: col.name,
      }),
    )
    const evGc = computeOfficialContainerEv(items, 'collections')
    const openPriceGc = Math.max(0.5, round2(evGc / 0.92))
    const rtpPct = openPriceGc > 0 ? round2((evGc / openPriceGc) * 100) : 92
    casesPriceMap[col.name] = openPriceGc

    // Use top-rarity skin image if collection emblem missing
    const topItem = [...items].sort((a, b) => b.medianValueGc - a.medianValueGc)[0]

    collections.push({
      id: col.id,
      name: col.name,
      image: col.image || topItem?.image || '',
      description: `Official CS2 ${col.name} (${items.length} finishes) calibrated at 92% collection EV.`,
      mode: 'official',
      category: 'collection',
      containerCategory: 'collections',
      tier: classifyCaseTier(openPriceGc, 'collections'),
      casePriceGc: openPriceGc,
      keyPriceGc: 0,
      evGc,
      rtpPct,
      openPriceGc,
      priceSource: 'buff163',
      items,
    })
  }

  // ---------------------------------------------------------------------------
  // 4. Sticker & Autograph Capsules (public/data/cs-capsules.json) — 18 Capsules
  // ---------------------------------------------------------------------------
  const capsules = []
  for (const targetName of CAPSULE_NAMES) {
    const crate = crateByName.get(targetName)
    if (!crate) {
      console.warn(`WARN: Capsule not found: ${targetName}`)
      continue
    }
    const cratePriceHit = lookupMarketPrice(crate.name, buff, steam, csfloat)
    const casePriceGc = cratePriceHit.price ?? 1.0
    const keyPriceGc = 0
    const openPriceGc = round2(casePriceGc)
    casesPriceMap[crate.name] = casePriceGc

    const rawContains = Array.isArray(crate.contains) ? crate.contains : []
    const items = rawContains.map(entry => {
      const stickerMeta = stickerById.get(entry.id)
      const marketHashName =
        stickerMeta?.market_hash_name ||
        (entry.name.startsWith('Sticker | ') ? entry.name : `Sticker | ${entry.name}`)
      const rarityName = entry.rarity?.name || stickerMeta?.rarity?.name || 'High Grade'
      const color = entry.rarity?.color || stickerMeta?.rarity?.color || '#4b69ff'
      const isRare = rarityName.toLowerCase().includes('extraordinary')
      const hit = lookupMarketPrice(marketHashName, buff, steam, csfloat)
      const priceGc = hit.price ?? fallbackPriceByRarity(rarityName, false)
      const image = entry.image || stickerMeta?.image || ''

      if (!trackedStickers.has(marketHashName)) {
        trackedStickers.set(marketHashName, {
          image,
          rarity: rarityName,
          color,
          median: priceGc,
        })
      }

      return {
        id: entry.id,
        name: marketHashName,
        image,
        rarity: rarityName,
        color,
        isRare,
        itemKind: 'sticker',
        minFloat: 0,
        maxFloat: 0,
        statTrak: false,
        medianValueGc: priceGc,
        valueGc: priceGc,
      }
    })

    const evGc = computeOfficialContainerEv(items, 'capsules')
    const rtpPct = openPriceGc > 0 ? round2((evGc / openPriceGc) * 100) : 0

    capsules.push({
      id: crate.id,
      name: crate.name,
      image: crate.image,
      description: crate.description || null,
      mode: 'official',
      category: 'capsule',
      containerCategory: 'capsules',
      tier: classifyCaseTier(openPriceGc, 'capsules'),
      casePriceGc,
      keyPriceGc,
      evGc,
      rtpPct,
      openPriceGc,
      priceSource: cratePriceHit.source || 'buff163',
      items,
    })
  }

  // ---------------------------------------------------------------------------
  // 5. 18 GamPo Custom EV-Calibrated Cases (public/data/cs-custom-cases.json)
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
        csfloat,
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
        itemKind: resolveItemKind(spec.name, skinMeta, isRare),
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
      containerCategory: 'custom',
      tier: bp.tier,
      evGc,
      rtpPct: 95,
      openPriceGc,
      priceSource: 'buff163',
      items: builtItems,
    }
  })

  // ---------------------------------------------------------------------------
  // 6. Compact Unified Price Index (public/data/cs-prices.json) — under ~850 KB
  // ---------------------------------------------------------------------------
  const skinsIndex = {}
  const addSkinToIndex = (name, skinMeta, pricing) => {
    if (!skinMeta || skinsIndex[name]) return
    const isRare = name.startsWith('★ ')
    const entry = {
      image: skinMeta.image || '',
      rarity: skinMeta.rarity?.name || 'Mil-Spec Grade',
      color: skinMeta.rarity?.color || '#4b69ff',
      weapon: skinMeta.weapon?.name || name.split('|')[0].replace(/^★\s*/, '').trim(),
      itemKind: resolveItemKind(name, skinMeta, isRare),
      minFloat: typeof skinMeta.min_float === 'number' ? skinMeta.min_float : 0,
      maxFloat: typeof skinMeta.max_float === 'number' ? skinMeta.max_float : 1,
      wears: pricing.wears,
      median: pricing.median,
    }
    if (Object.keys(pricing.st).length > 0) entry.st = pricing.st
    if (Object.keys(pricing.doppler).length > 0) entry.doppler = pricing.doppler
    skinsIndex[name] = entry
  }

  // First add every tracked weapon/knife/glove skin across all 5 datasets
  for (const name of trackedSkinNames) {
    const skinMeta = skinsByName.get(name)
    if (!skinMeta) continue
    const pricing = buildSkinPricing(name, skinMeta, buff, steam, csfloat, {
      isRare: name.startsWith('★ '),
      rarityName: skinMeta.rarity?.name || 'Mil-Spec Grade',
    })
    addSkinToIndex(name, skinMeta, pricing)
  }

  // Add stickers sorted by market value descending (ensuring all Katowice & Holo/Gold chases are indexed)
  const sortedStickers = Array.from(trackedStickers.entries()).sort((a, b) => b[1].median - a[1].median)
  const addedStickerNames = []
  for (const [marketHashName, meta] of sortedStickers) {
    if (skinsIndex[marketHashName]) continue
    skinsIndex[marketHashName] = {
      image: meta.image,
      rarity: meta.rarity,
      color: meta.color,
      weapon: 'Sticker',
      itemKind: 'sticker',
      minFloat: 0,
      maxFloat: 0,
      wears: {},
      median: meta.median,
    }
    addedStickerNames.push(marketHashName)
  }

  // Add top iconic Covert/Knife/Glove extras if budget remains
  const candidateExtras = []
  for (const [name, skinMeta] of skinsByName.entries()) {
    if (trackedSkinNames.has(name) || skinsIndex[name]) continue
    const rarity = skinMeta.rarity?.name || ''
    const isIconicRarity =
      rarity === 'Covert' ||
      rarity === 'Contraband' ||
      rarity === 'Extraordinary' ||
      name.startsWith('★ ')
    if (!isIconicRarity) continue
    const pricing = buildSkinPricing(name, skinMeta, buff, steam, csfloat, {
      isRare: name.startsWith('★ '),
      rarityName: rarity,
    })
    if (Object.keys(pricing.wears).length === 0) continue
    candidateExtras.push({ name, skinMeta, pricing })
  }
  candidateExtras.sort((a, b) => b.pricing.median - a.pricing.median)

  const addedExtraNames = []
  for (const extra of candidateExtras.slice(0, 120)) {
    addSkinToIndex(extra.name, extra.skinMeta, extra.pricing)
    addedExtraNames.push(extra.name)
  }

  const pricesPayload = {
    updatedAt: new Date().toISOString(),
    source: 'buff163+steam',
    cases: casesPriceMap,
    skins: skinsIndex,
  }

  // Enforce compact < 800 KB budget (strictly under 850 KB raw JSON)
  const MAX_PRICES_BYTES = 800_000
  let pricesJson = JSON.stringify(pricesPayload)
  if (Buffer.byteLength(pricesJson, 'utf8') > MAX_PRICES_BYTES) {
    // Trim extra skins first, then lowest-value stickers
    const trimOrder = [...addedExtraNames.reverse(), ...addedStickerNames.reverse()]
    for (const dropName of trimOrder) {
      delete pricesPayload.skins[dropName]
      pricesJson = JSON.stringify(pricesPayload)
      if (Buffer.byteLength(pricesJson, 'utf8') <= MAX_PRICES_BYTES) break
    }
  }

  await fs.mkdir(DATA_DIR, { recursive: true })
  const outFiles = {
    cases: path.join(DATA_DIR, 'cs-cases.json'),
    souvenirs: path.join(DATA_DIR, 'cs-souvenirs.json'),
    collections: path.join(DATA_DIR, 'cs-collections.json'),
    capsules: path.join(DATA_DIR, 'cs-capsules.json'),
    custom: path.join(DATA_DIR, 'cs-custom-cases.json'),
    prices: path.join(DATA_DIR, 'cs-prices.json'),
  }

  await Promise.all([
    fs.writeFile(outFiles.cases, JSON.stringify(officialCases)),
    fs.writeFile(outFiles.souvenirs, JSON.stringify(souvenirs)),
    fs.writeFile(outFiles.collections, JSON.stringify(collections)),
    fs.writeFile(outFiles.capsules, JSON.stringify(capsules)),
    fs.writeFile(outFiles.custom, JSON.stringify(customCases)),
    fs.writeFile(outFiles.prices, pricesJson),
  ])

  const stats = Object.fromEntries(
    await Promise.all(
      Object.entries(outFiles).map(async ([k, p]) => [k, (await fs.stat(p)).size]),
    ),
  )

  console.log('\n=== GamPo 5-Category CS2 Market Sync Complete ===')
  console.log(`Official Cases:  ${String(officialCases.length).padStart(3)} -> cs-cases.json        (${(stats.cases / 1024).toFixed(1)} KB)`)
  console.log(`Souvenirs:       ${String(souvenirs.length).padStart(3)} -> cs-souvenirs.json    (${(stats.souvenirs / 1024).toFixed(1)} KB)`)
  console.log(`Collections:     ${String(collections.length).padStart(3)} -> cs-collections.json  (${(stats.collections / 1024).toFixed(1)} KB)`)
  console.log(`Capsules:        ${String(capsules.length).padStart(3)} -> cs-capsules.json     (${(stats.capsules / 1024).toFixed(1)} KB)`)
  console.log(`Custom Cases:    ${String(customCases.length).padStart(3)} -> cs-custom-cases.json (${(stats.custom / 1024).toFixed(1)} KB)`)
  console.log(`Price Index:     ${Object.keys(pricesPayload.skins).length} items, ${Object.keys(pricesPayload.cases).length} containers -> cs-prices.json (${(stats.prices / 1024).toFixed(1)} KB)`)

  console.log('\nSample live Buff163 prices (GC):')
  console.log(`  CS:GO Weapon Case:                       ${pricesPayload.cases['CS:GO Weapon Case']} GC`)
  console.log(`  EMS Katowice 2014 Challengers:           ${pricesPayload.cases['EMS Katowice 2014 Challengers']} GC`)
  console.log(`  Katowice 2015 Cobblestone Souvenir:      ${pricesPayload.cases['ESL One Katowice 2015 Cobblestone Souvenir Package']} GC`)
  console.log(`  AWP | Dragon Lore (FN):                  ${pricesPayload.skins['AWP | Dragon Lore']?.wears?.FN} GC`)
  console.log(`  AWP | Gungnir (FN):                      ${pricesPayload.skins['AWP | Gungnir']?.wears?.FN} GC`)
  console.log(`  Sticker | Titan (Holo) | Katowice 2014:  ${pricesPayload.skins['Sticker | Titan (Holo) | Katowice 2014']?.median} GC`)
  console.log(`  Sticker | iBUYPOWER (Holo) | Kato 2014:  ${pricesPayload.skins['Sticker | iBUYPOWER (Holo) | Katowice 2014']?.median} GC`)
  console.log(`  Karambit | Doppler (FN):                 base=${pricesPayload.skins['★ Karambit | Doppler']?.wears?.FN} | Ruby=${pricesPayload.skins['★ Karambit | Doppler']?.doppler?.FN?.Ruby} | Sapphire=${pricesPayload.skins['★ Karambit | Doppler']?.doppler?.FN?.Sapphire} | BP=${pricesPayload.skins['★ Karambit | Doppler']?.doppler?.FN?.['Black Pearl']} GC`)

  console.log('\nCollection Open Prices (92% EV):')
  for (const col of collections) {
    console.log(`  ${col.name.padEnd(36)} | open=${String(col.openPriceGc).padStart(8)} GC | ev=${String(col.evGc).padStart(8)} GC | items=${col.items.length}`)
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
