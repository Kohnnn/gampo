import { useEffect, useMemo, useRef, useState } from 'react'
import confetti from 'canvas-confetti'
import { GameWorkspace } from '../../ui'
import { CaseArt, PixiCaseReel } from '../../engines/showcase'
import { nextFloat, nextInt, nextRange } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
import type { BetResult, CaseDrop, GameSlug } from '../../core/types'

type ManifestItem = { id: string; name: string; image?: string; rarity?: string; color?: string; multiplier?: number; valueGc?: number }
type ManifestCase = { id: string; name: string; image?: string; description?: string | null; tier?: string; items?: ManifestItem[]; openPriceGc?: number }
const fallbackCases: ManifestCase[] = [
  { id: 'practice-spectrum', name: 'Spectrum Practice Case', tier: 'rare', openPriceGc: 12, items: [{ id: 'spectrum-common', name: 'Spectrum Scout', rarity: 'Mil-Spec Grade', multiplier: 1.3 }, { id: 'spectrum-rare', name: 'Spectrum Phantom', rarity: 'Restricted', multiplier: 3.4 }, { id: 'spectrum-epic', name: 'Spectrum Nova', rarity: 'Classified', multiplier: 8 }] },
  { id: 'practice-neon', name: 'Neon Circuit Case', tier: 'classified', openPriceGc: 20, items: [{ id: 'neon-common', name: 'Neon MP9', rarity: 'Mil-Spec Grade', multiplier: 1.5 }, { id: 'neon-rare', name: 'Neon AK', rarity: 'Restricted', multiplier: 4 }, { id: 'neon-epic', name: 'Neon Dragon', rarity: 'Covert', multiplier: 12 }] },
]
const game: GameSlug = 'cases'
const rarityName = (value?: string) => {
  const text = String(value ?? 'common').toLowerCase()
  if (text.includes('covert') || text.includes('extraordinary') || text.includes('contraband')) return 'mythic'
  if (text.includes('classified')) return 'legendary'
  if (text.includes('restricted')) return 'epic'
  if (text.includes('industrial')) return 'uncommon'
  if (text.includes('mil-spec')) return 'rare'
  return 'common'
}
const rarityTier = (value?: string) => ({ common: 1, uncommon: 2, rare: 3, epic: 4, legendary: 5, mythic: 6 }[rarityName(value)] ?? 1)

export function CasesGame() {
  const [manifest, setManifest] = useState<ManifestCase[]>(fallbackCases)
  const [selectedCase, setSelectedCase] = useState(fallbackCases[0].id)
  const [tab, setTab] = useState<'open' | 'inventory' | 'trade'>('open')
  const [quantity, setQuantity] = useState<1 | 3 | 5>(1)
  const [quick, setQuick] = useState(false)
  const [spinning, setSpinning] = useState(false)
  const [reveal, setReveal] = useState<CaseDrop[]>([])
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [catalogPage, setCatalogPage] = useState(0)
  const [tradeSelected, setTradeSelected] = useState<string[]>([])
  const [tradeReveal, setTradeReveal] = useState<CaseDrop | null>(null)
  const [results, setResults] = useState<BetResult[]>([])
  const spinTimerRef = useRef<number | null>(null)
  const inventory = useWalletStore((state) => state.caseInventory)
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const addCaseDrop = useWalletStore((state) => state.addCaseDrop)
  const updateCaseInventory = useWalletStore((state) => state.updateCaseInventory)

  useEffect(() => {
    let cancelled = false
    fetch('/data/cs-cases.json').then((response) => response.ok ? response.json() as Promise<ManifestCase[]> : []).then((items) => { if (!cancelled && Array.isArray(items) && items.length) { setManifest(items); const preferred = items.find((c) => (c.items?.length ?? 0) >= 10) ?? items[0]; setSelectedCase(preferred.id) } }).catch(() => undefined)
    return () => {
      cancelled = true
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current)
        spinTimerRef.current = null
      }
    }
  }, [])
  const activeCase = manifest.find((item) => item.id === selectedCase) ?? manifest[0]
  const caseItems = activeCase?.items?.length ? activeCase.items : fallbackCases[0].items ?? []
  const reelItems = caseItems.map((item) => ({ id: item.id, label: item.name, rarity: rarityName(item.rarity), color: Number.parseInt(String(item.color ?? '#64748b').replace('#', ''), 16) || 0x64748b }))
  const visibleInventory = useMemo(() => inventory.filter((drop) => {
    const rarity = rarityName(String(drop.rarity))
    const matchesFilter = filter === 'all' || rarity === filter || (filter === 'favorite' && Boolean(drop.meta?.favorite)) || (filter === 'archived' && Boolean(drop.meta?.archived))
    const matchesSearch = !search || `${drop.label ?? ''} ${drop.caseId} ${drop.rarity ?? ''}`.toLowerCase().includes(search.toLowerCase())
    return matchesFilter && matchesSearch
  }), [inventory, filter, search])
  const makeDrop = (item: ManifestItem, index: number, sourceCase: ManifestCase): CaseDrop => {
    const wear = nextRange(`cases:wear:${sourceCase.id}:${index}`, 0.01, 0.98)
    const label = item.name || 'Mystery finish'
    const value = Number(item.valueGc ?? item.multiplier ?? 1)
    return { id: `drop-${Date.now()}-${index}-${nextInt('cases:id', 9999)}`, caseId: sourceCase.id, rarity: item.rarity ?? 'Consumer Grade', label, value, opened: true, createdAt: Date.now(), meta: { image: item.image, wear: Number(wear.toFixed(4)), color: item.color, rarityTier: rarityTier(item.rarity) } }
  }
  const openCases = (stake: number) => {
    const totalStake = stake * quantity
    if (spinning || !activeCase || !placeStake(totalStake, game)) return
    const drops = Array.from({ length: quantity }, (_, index) => {
      const item = caseItems[nextInt(`cases:item:${index}`, caseItems.length)] ?? caseItems[0]
      return makeDrop(item, index, activeCase)
    })
    drops.forEach(addCaseDrop)
    const totalValue = drops.reduce((sum, item) => sum + Number(item.value ?? 0), 0)
    const payout = Math.min(totalStake * 3, totalValue)
    if (payout > 0) creditReturn(payout, game, { quantity, caseId: activeCase.id })
    setReveal(drops); setSpinning(true); playSound('spin')
    if (spinTimerRef.current !== null) window.clearTimeout(spinTimerRef.current)
    spinTimerRef.current = window.setTimeout(() => { spinTimerRef.current = null; setSpinning(false) }, quick ? 180 : 2700)
    if (drops.some((item) => rarityTier(item.rarity) >= 5)) confetti({ particleCount: 90, spread: 70, origin: { y: 0.55 } })
    const result: BetResult = { id: `cases-${Date.now()}`, game, stake: totalStake, payout, net: payout - totalStake, multiplier: totalStake ? payout / totalStake : 0, won: payout >= totalStake, createdAt: Date.now(), meta: { quantity, caseId: activeCase.id, drops: drops.map((item) => item.label) } }
    setResults((items) => [result, ...items].slice(0, 8))
  }
  const toggleTrade = (id: string) => setTradeSelected((items) => items.includes(id) ? items.filter((item) => item !== id) : items.length < 10 ? [...items, id] : items)
  const forge = () => {
    if (tradeSelected.length !== 10) return
    const chosen = inventory.filter((item) => tradeSelected.includes(item.id))
    const bestTier = Math.min(6, Math.max(...chosen.map((item) => Number(item.meta?.rarityTier ?? rarityTier(item.rarity)))) + 1)
    const source = chosen[0]
    const forged: CaseDrop = { id: `trade-${Date.now()}`, caseId: 'trade-up-contract', rarity: ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'][bestTier - 1], label: `${source?.label ?? 'Forged finish'} · Contract`, value: Math.max(2, chosen.reduce((sum, item) => sum + Number(item.value ?? 1), 0) * 1.25), opened: true, createdAt: Date.now(), meta: { wear: Number(nextRange('cases:trade:wear', 0.02, 0.35).toFixed(4)), rarityTier: bestTier } }
    updateCaseInventory((items) => [...items.filter((item) => !tradeSelected.includes(item.id)), forged])
    setTradeSelected([]); setTradeReveal(forged); playSound('bigwin'); confetti({ particleCount: 120, spread: 80, origin: { y: 0.5 } })
  }
  const exportInventory = () => { const payload = JSON.stringify(visibleInventory, null, 2); const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'practice-case-inventory.json'; anchor.click(); URL.revokeObjectURL(url) }
  const toggleMeta = (drop: CaseDrop, key: 'favorite' | 'archived') => updateCaseInventory((items) => items.map((item) => item.id === drop.id ? { ...item, meta: { ...item.meta, [key]: !Boolean(item.meta?.[key]) } } : item))
  return <GameWorkspace game={game} onPlay={openCases} activeRound={spinning} results={results} betDockChildren={<div className="space-y-2"><label className="flex items-center justify-between text-xs text-slate-400">Case<select value={selectedCase} onChange={(event) => setSelectedCase(event.target.value)} className="max-w-[170px] rounded-lg border border-white/10 bg-obsidian-950 px-2 py-2 text-xs text-white">{manifest.slice(0, 24).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><div className="grid grid-cols-3 gap-1">{([1, 3, 5] as const).map((value) => <button type="button" key={value} onClick={() => setQuantity(value)} className={`rounded-lg border py-2 text-xs ${quantity === value ? 'border-emerald-300 bg-emerald-400/15 text-white' : 'border-white/10 text-slate-400'}`}>{value === 1 ? 'Single' : `×${value}`}</button>)}</div><label className="flex items-center gap-2 text-xs text-slate-400"><input type="checkbox" checked={quick} onChange={(event) => setQuick(event.target.checked)} /> Quick mode</label></div>}>
    <div className="space-y-4">
      <div className="flex gap-2 overflow-x-auto">{(['open', 'inventory', 'trade'] as const).map((item) => <button type="button" key={item} onClick={() => setTab(item)} className={`rounded-xl px-4 py-2 text-xs font-bold uppercase tracking-wider ${tab === item ? 'bg-emerald-400 text-obsidian-950' : 'border border-white/10 text-slate-400'}`}>{item === 'trade' ? 'Trade-Up Contract' : item}</button>)}</div>
      {tab === 'open' && <div className="space-y-4"><div className="grid gap-4 md:grid-cols-[160px_1fr]"><CaseArt src={activeCase?.image} rarity={rarityName(activeCase?.tier)} size={150} loading="eager"/><div><p className="text-xs uppercase tracking-[.25em] text-slate-500">Selected case</p><h2 className="mt-2 text-2xl font-black text-white">{activeCase?.name}</h2><p className="mt-2 text-sm text-slate-400">{activeCase?.description ?? 'Reveal a finish from the curated drop table.'}</p><p className="mt-3 text-sm text-gold-300">Open guide · {Number(activeCase?.openPriceGc ?? 10).toFixed(2)} GC</p></div></div><PixiCaseReel key={`${activeCase?.id}-${reveal[0]?.id ?? 'idle'}`} items={reelItems} spinning={spinning} selectedIndex={reveal.length ? Math.min(reelItems.length - 1, caseItems.findIndex((item) => item.name === reveal[0].label)) : undefined} onDrop={() => { if (!spinning) playSound('drop') }} /><div className="grid gap-3 sm:grid-cols-2">{reveal.map((drop) => <div key={drop.id} className="rounded-2xl border border-gold-300/30 bg-gradient-to-br from-gold-400/10 to-transparent p-3"><div className="flex items-center gap-3"><CaseArt src={String(drop.meta?.image ?? '')} rarity={rarityName(drop.rarity)} size={64} loading="eager"/><div><p className="text-sm font-bold text-white">{drop.label}</p><p className="text-xs uppercase text-gold-300">{drop.rarity}</p><p className="text-xs text-slate-400">Float wear · {Number(drop.meta?.wear ?? 0).toFixed(4)}</p></div></div></div>)}</div></div>}
      {tab === 'inventory' && <div className="space-y-4"><div className="flex flex-wrap gap-2"><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search inventory" className="min-w-[180px] flex-1 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white"/><select value={filter} onChange={(event) => setFilter(event.target.value)} className="rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-sm text-white"><option value="all">All rarities</option><option value="favorite">Favorites</option><option value="archived">Archived</option>{['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'].map((item) => <option key={item} value={item}>{item}</option>)}</select><button type="button" onClick={exportInventory} className="rounded-xl border border-white/10 px-3 py-2 text-sm text-slate-300">Export</button></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{visibleInventory.map((drop) => <div key={drop.id} className="rounded-2xl border border-white/10 bg-black/20 p-3"><CaseArt src={String(drop.meta?.image ?? '')} rarity={rarityName(drop.rarity)} size={100} loading="eager"/><p className="mt-2 truncate text-sm font-bold text-white">{drop.label}</p><p className="text-xs text-slate-400">{drop.rarity} · wear {Number(drop.meta?.wear ?? 0).toFixed(4)}</p><div className="mt-3 flex gap-2"><button type="button" onClick={() => toggleMeta(drop, 'favorite')} className="rounded-lg border border-white/10 px-2 py-1 text-xs text-slate-300">{drop.meta?.favorite ? '★ Favorite' : '☆ Favorite'}</button><button type="button" onClick={() => toggleMeta(drop, 'archived')} className="rounded-lg border border-white/10 px-2 py-1 text-xs text-slate-300">{drop.meta?.archived ? 'Unarchive' : 'Archive'}</button></div></div>)}</div><p className="text-sm text-slate-500">{visibleInventory.length} stored drops</p><details onToggle={(event) => setCatalogOpen(event.currentTarget.open)} className="rounded-2xl border border-white/10 bg-black/20 p-4"><summary className="cursor-pointer text-sm font-semibold text-slate-200">Locked catalog · {catalogOpen ? 'hide' : 'open to browse'}</summary>{catalogOpen && <><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{manifest.slice(catalogPage * 12, catalogPage * 12 + 12).map((item) => <div key={item.id} className="rounded-xl border border-white/10 p-2"><CaseArt src={item.image} alt={item.name} rarity={rarityName(item.tier)} size={72} loading="eager"/><p className="mt-1 truncate text-xs text-slate-300">{item.name}</p></div>)}</div><div className="mt-4 flex items-center justify-between"><button type="button" disabled={catalogPage === 0} onClick={() => setCatalogPage((page) => Math.max(0, page - 1))} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 disabled:opacity-40">Previous</button><span className="text-xs text-slate-500">Page {catalogPage + 1} / {Math.max(1, Math.ceil(manifest.length / 12))}</span><button type="button" disabled={(catalogPage + 1) * 12 >= manifest.length} onClick={() => setCatalogPage((page) => page + 1)} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 disabled:opacity-40">Next</button></div></>}</details></div>}
      {tab === 'trade' && <div className="space-y-4"><div className="rounded-2xl border border-violet-300/20 bg-violet-400/10 p-4"><p className="text-sm font-bold text-white">Trade-Up Contract</p><p className="mt-1 text-xs text-slate-400">Select ten stored drops. A contract forges one finish from the next rarity tier.</p><p className="mt-2 text-sm text-violet-200">{tradeSelected.length}/10 selected</p></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{inventory.filter((drop) => !drop.meta?.archived).map((drop) => <button type="button" key={drop.id} onClick={() => toggleTrade(drop.id)} className={`rounded-2xl border p-3 text-left ${tradeSelected.includes(drop.id) ? 'border-violet-300 bg-violet-400/15' : 'border-white/10 bg-black/20'}`}><div className="flex items-center gap-3"><CaseArt src={String(drop.meta?.image ?? '')} rarity={rarityName(drop.rarity)} size={64} loading="eager"/><div><p className="truncate text-sm font-bold text-white">{drop.label}</p><p className="text-xs text-slate-400">{drop.rarity}</p></div></div></button>)}</div><button type="button" disabled={tradeSelected.length !== 10} onClick={forge} className="rounded-xl bg-violet-400 px-4 py-3 text-sm font-bold text-obsidian-950 disabled:opacity-40">Forge contract</button>{tradeReveal && <div className="rounded-2xl border border-gold-300/40 bg-gold-400/10 p-4"><p className="text-xs uppercase tracking-wider text-gold-300">Forged reveal</p><div className="mt-2 flex items-center gap-3"><CaseArt src={String(tradeReveal.meta?.image ?? '')} rarity={rarityName(tradeReveal.rarity)} size={96} loading="eager"/><div><p className="text-lg font-black text-white">{tradeReveal.label}</p><p className="text-sm text-gold-300">{tradeReveal.rarity} · wear {Number(tradeReveal.meta?.wear ?? 0).toFixed(4)}</p></div></div></div>}</div>}
    </div>
  </GameWorkspace>
}
