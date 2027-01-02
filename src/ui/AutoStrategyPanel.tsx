import { useMemo, useState } from 'react'
import { createAutoStrategyState, type StrategyPreset } from '../core/autoStrategy'

export interface AutoStrategyPanelProps { game?: string; onConfigChange?: (config: ReturnType<typeof createAutoStrategyState>) => void }
const PRESETS: Array<[StrategyPreset,string]> = [['flat','Flat'],['martingale','Martingale'],['paroli','Paroli'],['dalembert',"D'Alembert"],['custom','Custom']]
export function AutoStrategyPanel({ game = 'game' }: AutoStrategyPanelProps) {
  const [open, setOpen] = useState(false)
  const [preset, setPreset] = useState<StrategyPreset>('flat')
  const [baseBet, setBaseBet] = useState(10)
  const [stopProfit, setStopProfit] = useState(0)
  const [stopLoss, setStopLoss] = useState(0)
  const [maxBets, setMaxBets] = useState(0)
  const state = useMemo(() => createAutoStrategyState({ preset, baseBet, stopOnProfit: stopProfit || undefined, stopOnLoss: stopLoss || undefined, maxBets: maxBets || undefined }), [preset, baseBet, stopProfit, stopLoss, maxBets])
  const points = state.history.map((v, i) => `${i * 20},${40 - Math.max(-30, Math.min(30, v / 10))}`).join(' ')
  return <section className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-3" data-auto-strategy={game}>
    <button type="button" className="flex w-full items-center justify-between text-xs font-bold" onClick={() => setOpen(v => !v)}><span>Strategy</span><span>{open ? '▴' : '▾'}</span></button>
    {open && <div className="mt-3 space-y-2"><div className="flex flex-wrap gap-1">{PRESETS.map(([id,label]) => <button type="button" key={id} onClick={() => setPreset(id)} className={`rounded px-2 py-1 text-[10px] ${preset===id?'bg-emerald-500 text-black':'bg-[var(--bg-input)]'}`}>{label}</button>)}</div>
      <div className="grid grid-cols-3 gap-2 text-[10px]"><label>Base<input className="w-full rounded bg-[var(--bg-input)] p-1" type="number" value={baseBet} onChange={e=>setBaseBet(Number(e.target.value)||0)}/></label><label>Stop profit<input className="w-full rounded bg-[var(--bg-input)] p-1" type="number" value={stopProfit} onChange={e=>setStopProfit(Number(e.target.value)||0)}/></label><label>Stop loss<input className="w-full rounded bg-[var(--bg-input)] p-1" type="number" value={stopLoss} onChange={e=>setStopLoss(Number(e.target.value)||0)}/></label></div>
      <svg viewBox="0 0 120 45" className="h-10 w-full rounded bg-black/20"><polyline fill="none" stroke="#34d399" strokeWidth="1.5" points={points || '0,40 20,40'}/></svg><div className="text-[10px] text-[var(--text-muted)]">Virtual practice credits • {preset} plan ready</div></div>}
  </section>
}
