import { useCallback, useMemo, useState } from 'react'
import { PixiCaseReel, type CaseReelItem } from '../../engines/showcase'
import { GameWorkspace } from '../../ui'
import { nextInt, nextRoll } from '../../core/rng'
import { round2 } from '../../core/format'
import { PACK_PAYOUT_MULTIPLIERS, type PackTierKey } from '../../core/gameMath'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult } from '../../core/types'

const packData: Record<PackTierKey, { cost: number; image: string; items: readonly string[]; mults: readonly [number, number, number, number] }> = {
  common: { cost: 20, image: '/assets/games/packs/pack-common.webp', items: ['Sticker Capsule', 'Graffiti Pack', 'Common Charm', 'Field Kit'], mults: PACK_PAYOUT_MULTIPLIERS.common },
  rare: { cost: 45, image: '/assets/games/packs/pack-rare.webp', items: ['Rare Agent', 'Glove Token', 'Weapon Finish', 'Holo Sticker'], mults: PACK_PAYOUT_MULTIPLIERS.rare },
  mythic: { cost: 90, image: '/assets/games/packs/pack-mythic.webp', items: ['Mythic Knife', 'Dragon Lore', 'Champion Agent', 'Gold Souvenir'], mults: PACK_PAYOUT_MULTIPLIERS.mythic },
}

type PackKind = PackTierKey
const rarityColors: Record<string, number> = { common: 0x94a3b8, rare: 0x38bdf8, epic: 0xa855f7, legendary: 0xf5c451, mythic: 0xfb7185 }

export function PacksGame() {
  const [kind, setKind] = useState<PackKind>('common')
  const [spinning, setSpinning] = useState(false)
  const [roundKey, setRoundKey] = useState(0)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [revealed, setRevealed] = useState<string | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const [stake, setStake] = useState(0)
  const pack = packData[kind]
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const reelItems = useMemo<CaseReelItem[]>(() => pack.items.map((label, index) => ({ id: `${kind}-${index}`, label, rarity: index === pack.items.length - 1 ? 'mythic' : kind === 'rare' && index === 2 ? 'epic' : kind, color: rarityColors[index === pack.items.length - 1 ? 'mythic' : kind] })), [kind, pack.items])

  const onPlay = useCallback(() => {
    if (spinning) return
    const amount = pack.cost
    if (!placeStake(amount, 'packs')) return
    const index = nextInt(`packs:${kind}:index`, reelItems.length)
    setStake(amount)
    setSelectedIndex(index)
    setRevealed(null)
    setSpinning(true)
    setRoundKey((value) => value + 1)
    playSound('spin')
  }, [kind, pack.cost, placeStake, reelItems.length, spinning])

  const onDrop = useCallback((item: CaseReelItem) => {
    const rarity = item.rarity ?? kind
    const itemIndex = Math.max(0, pack.items.indexOf(item.label))
    const multiplier = pack.mults[itemIndex] ?? pack.mults[0]
    const payout = round2(stake * multiplier)
    if (payout > 0) creditReturn(payout, 'packs', { pack: kind, rarity, item: item.label, multiplier })
    const receipt = nextRoll('packs')
    const result: BetResult = { id: `pack-${receipt.nonce}`, game: 'packs', stake, payout, net: round2(payout - stake), multiplier, won: payout >= stake, nonce: receipt.nonce, roll: receipt.roll, fairness: receipt, createdAt: Date.now(), meta: { pack: kind, rarity, item: item.label } }
    setResults((current) => [result, ...current].slice(0, 8))
    setRevealed(item.label)
    setSpinning(false)
    playSound(multiplier >= 1.6 ? 'bigwin' : 'drop')
  }, [creditReturn, kind, pack.items, pack.mults, stake])

  return <GameWorkspace game="packs" onPlay={onPlay} activeRound={spinning} results={results}>
    <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs uppercase tracking-[.2em] text-gold-300">Luxury foil collection</p><h2 className="text-xl font-bold">{revealed ?? 'Select a booster pack'}</h2></div><div className="flex gap-2">{(Object.keys(packData) as PackKind[]).map((item) => <button key={item} type="button" onClick={() => !spinning && setKind(item)} className={`rounded-xl border px-3 py-2 text-xs capitalize ${kind === item ? 'border-gold-300/70 bg-gold-300/15 text-gold-100' : 'border-white/10 text-slate-400'}`}>{item} · {packData[item].cost} GC</button>)}</div></div>
      <div className="relative overflow-hidden rounded-2xl border border-gold-300/20 bg-gradient-to-br from-gold-300/10 via-black/30 to-fuchsia-500/10 p-3"><img src={pack.image} alt={`${kind} foil pack`} className="pointer-events-none absolute right-4 top-4 h-24 w-24 object-contain opacity-70" loading="eager"/><PixiCaseReel key={`${roundKey}-${kind}`} items={reelItems} spinning={spinning} selectedIndex={selectedIndex} onDrop={onDrop} /><div className="pointer-events-none absolute inset-0 bg-[linear-gradient(120deg,transparent,rgba(255,255,255,.14),transparent)] opacity-50"/></div>
      {revealed && <div className="rounded-2xl border border-fuchsia-300/40 bg-fuchsia-300/10 p-4 text-center"><p className="text-xs uppercase tracking-[.2em] text-fuchsia-200">Holographic reveal</p><p className="mt-1 text-2xl font-black text-white">{revealed}</p><p className="mt-1 text-sm text-slate-300">Drop confirmed at {(pack.mults[selectedIndex] ?? pack.mults[0]).toFixed(2)}x pack return</p></div>}
    </div>
  </GameWorkspace>
}
