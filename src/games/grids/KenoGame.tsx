import { useEffect, useMemo, useState } from 'react'
import { GameWorkspace } from '../../ui'
import { GridTileBoard, type GridTile } from '../../engines/grid'
import { shuffle } from '../../core/rng'
import { useWalletStore } from '../../core/walletStore'
import { playSound } from '../../core/audio'
import { formatCredits, formatMultiplier, round2 } from '../../core/format'
import type { BetResult } from '../../core/types'

type KenoRisk = 'low' | 'medium' | 'high'
const riskLabels: Record<KenoRisk, string> = { low: 'Low', medium: 'Med', high: 'High' }
const payoutFor = (risk: KenoRisk, picked: number, matches: number) => {
  if (matches === 0) return 0
  const base = risk === 'low' ? 0.35 : risk === 'medium' ? 0.5 : 0.75
  return round2(Math.max(0, (matches * matches * base) / Math.max(1, picked / 2)))
}

export function KenoGame() {
  const placeStake = useWalletStore((state) => state.placeStake)
  const creditReturn = useWalletStore((state) => state.creditReturn)
  const [selected, setSelected] = useState<number[]>([])
  const [risk, setRisk] = useState<KenoRisk>('medium')
  const [inRound, setInRound] = useState(false)
  const [balls, setBalls] = useState<number[]>([])
  const [drawIndex, setDrawIndex] = useState(0)
  const [roundStake, setRoundStake] = useState(0)
  const [results, setResults] = useState<BetResult[]>([])
  const drawn = balls.slice(0, drawIndex)
  const matches = selected.filter((number) => drawn.includes(number)).length
  const liveMultiplier = matches > 0 ? payoutFor(risk, selected.length || 1, matches) : 0

  useEffect(() => {
    if (!inRound || drawIndex >= 10) return undefined
    const timer = window.setInterval(() => {
      setDrawIndex((current) => {
        const next = current + 1
        playSound('tick')
        if (next >= 10) {
          const finalBalls = balls.slice(0, 10)
          const finalMatches = selected.filter((number) => finalBalls.includes(number)).length
          const finalMultiplier = payoutFor(risk, selected.length || 1, finalMatches)
          const payout = round2(roundStake * finalMultiplier)
          if (payout > 0) {
            creditReturn(payout, 'keno', { risk, picked: selected.length, matches: finalMatches })
            playSound(finalMultiplier >= 4 ? 'bigwin' : 'win')
          } else playSound('lose')
          const result: BetResult = { id: `keno-${Date.now()}-${results.length}`, game: 'keno', stake: roundStake, payout, net: round2(payout - roundStake), multiplier: finalMultiplier, won: payout > 0, createdAt: Date.now(), meta: { risk, picked: selected.length, matches: finalMatches } }
          setResults((currentResults) => [result, ...currentResults].slice(0, 8))
          setInRound(false)
        }
        return next
      })
    }, 220)
    return () => window.clearInterval(timer)
  }, [balls, creditReturn, drawIndex, inRound, risk, roundStake, selected, results.length])

  const cells = useMemo<GridTile[]>(() => Array.from({ length: 40 }, (_, index) => {
    const number = index + 1
    const isDrawn = drawn.includes(number)
    const isSelected = selected.includes(number)
    return { id: number, kind: isDrawn ? 'ball' : isSelected ? 'gem' : 'hidden', label: String(number), revealed: isDrawn || isSelected, disabled: inRound }
  }), [drawn, inRound, selected])

  const toggleNumber = (index: number) => {
    if (inRound) return
    const number = index + 1
    setSelected((current) => current.includes(number) ? current.filter((value) => value !== number) : current.length < 10 ? [...current, number] : current)
    playSound('click')
  }

  const quickPick = () => {
    if (inRound) return
    setSelected(shuffle('keno:quick-pick', Array.from({ length: 40 }, (_, index) => index + 1)).slice(0, Math.max(1, selected.length || 5)).sort((a, b) => a - b))
    playSound('spin')
  }

  const clearPick = () => { if (!inRound) { setSelected([]); playSound('click') } }

  const startRound = (stake: number) => {
    if (inRound || selected.length < 1 || !placeStake(stake, 'keno')) return
    setRoundStake(stake)
    setBalls(shuffle('keno:draw', Array.from({ length: 40 }, (_, index) => index + 1)).slice(0, 10))
    setDrawIndex(0)
    setInRound(true)
    playSound('deal')
  }

  return <GameWorkspace game="keno" onPlay={startRound} activeRound={inRound} results={results} betDockChildren={<div className="space-y-2"><div className="flex items-center justify-between text-xs text-slate-400"><span>Crystal picks</span><strong className="text-emerald-200">{selected.length}/10</strong></div><div className="grid grid-cols-3 gap-1">{(Object.keys(riskLabels) as KenoRisk[]).map((key) => <button key={key} type="button" disabled={inRound} onClick={() => setRisk(key)} className={`rounded-lg border px-2 py-2 text-[10px] ${risk === key ? 'border-emerald-300/70 bg-emerald-400/20 text-emerald-100' : 'border-white/10 text-slate-400'}`}>{riskLabels[key]}</button>)}</div><div className="grid grid-cols-2 gap-2"><button type="button" disabled={inRound} onClick={quickPick} className="rounded-lg border border-gold-300/30 px-2 py-2 text-xs text-gold-200">Quick Pick</button><button type="button" disabled={inRound} onClick={clearPick} className="rounded-lg border border-white/10 px-2 py-2 text-xs text-slate-300">Clear</button></div><p className="text-[10px] text-slate-500">Select 1–10 tiles before starting the wave.</p></div>}>
    <div className="relative mx-auto w-full max-w-3xl space-y-3 rounded-2xl border border-emerald-400/20 bg-obsidian-950/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300"><span>10-ball draw wave · {drawIndex}/10 revealed</span><span className="rounded-full border border-emerald-300/30 bg-emerald-400/10 px-3 py-1 text-emerald-200">{matches} matches · {formatMultiplier(liveMultiplier)}</span></div>
      <GridTileBoard rows={5} columns={8} cells={cells} game="keno" onTileClick={toggleNumber} cashOutLabel="" />
      <div className="rounded-xl border border-white/10 bg-black/20 px-3 py-3 text-center text-sm text-slate-300">{inRound ? `Draw in progress · ${drawn.join(' · ') || 'warming up'}` : selected.length ? `${selected.length} tiles ready · ${riskLabels[risk]} ribbon` : 'Choose crystals or use Quick Pick'}</div>
      {selected.length > 0 && <div className="rounded-xl border border-gold-300/30 bg-gold-300/10 px-3 py-2 text-center text-xs text-gold-100">Dynamic return ribbon · {matches} of {selected.length} matched · {formatCredits(round2(roundStake * liveMultiplier))}</div>}
    </div>
  </GameWorkspace>
}
