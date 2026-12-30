import { useState } from 'react'
import { GameWorkspace } from '../../ui'
import { CardDeckView, ChipStack, PixiTableStage, type PlayingCardProps } from '../../engines/table'
import { shuffle } from '../../core/rng'
import { playSound } from '../../core/audio'
import { useWalletStore } from '../../core/walletStore'
type Card = Pick<PlayingCardProps,'rank'|'suit'> & { value:number }
const suits = ['clubs','diamonds','hearts','spades'] as const
const ranks = ['2','3','4','5','6','7','8','9','10','J','Q','K','A']
const deck = (): Card[] => suits.flatMap((suit) => ranks.map((rank, value) => ({ suit, rank, value:value+2 })))
const pair = (): [Card,Card] => { const d=shuffle('war:deal',deck()); return [d[0],d[1]] }
export function CasinoWarGame() {
  const [cards,setCards]=useState<[Card,Card]>(()=>pair()); const [lastStake,setLastStake]=useState(0); const [tie,setTie]=useState(false); const [war,setWar]=useState(false); const [pendingStake,setPendingStake]=useState(0); const [message,setMessage]=useState('Choose a practice round')
  const placeStake=useWalletStore(s=>s.placeStake), creditReturn=useWalletStore(s=>s.creditReturn)
  const resolve=(stake:number, action:'deal'|'war')=>{ const total=tie&&action==='deal'?stake*2:stake; if(!placeStake(total,'war')) return; setLastStake(stake); const next=pair(); setCards(next); playSound('deal'); if(next[0].value>next[1].value){creditReturn(stake*2,'war',{result:'player'});setMessage('You win the showdown');}else if(next[0].value<next[1].value){setMessage('Opponent wins this round');playSound('lose')}else if(action==='war'){const extra=pair();setCards(extra);playSound('flip');if(extra[0].value>extra[1].value){creditReturn(stake*3,'war',{result:'war-win'});setMessage('War resolved in your favor')}else setMessage('War ends without a return')}else{setPendingStake(stake);setWar(true);setMessage('Tie. Go to War or Surrender');if(tie) creditReturn(stake*11,'war',{result:'tie-side'})}}
  return <GameWorkspace game="war" onPlay={(stake)=>resolve(stake,'deal')} betDockChildren={<label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={tie} onChange={e=>setTie(e.target.checked)}/> Tie side bet (11x)</label>}><PixiTableStage activeSeat={0}><div className="relative z-10 flex min-h-[420px] flex-col items-center justify-center gap-6 p-6"><div className="grid grid-cols-2 gap-14 text-center"><div><p className="mb-2 text-xs uppercase tracking-[.2em] text-emerald-200">You</p><CardDeckView {...cards[0]}/><ChipStack value={25} count={2} className="mx-auto mt-2"/></div><div><p className="mb-2 text-xs uppercase tracking-[.2em] text-gold-200">Opponent</p><CardDeckView {...cards[1]}/></div></div><p className="rounded-full border border-white/10 bg-black/30 px-5 py-2 text-sm text-white">{message}</p>{war&&<div className="flex gap-3"><button className="rounded-xl bg-gold-400 px-4 py-2 text-sm font-bold text-obsidian-950" onClick={()=>{setWar(false);resolve(pendingStake,'war')}}>Go to War</button><button className="rounded-xl border border-white/15 px-4 py-2 text-sm" onClick={()=>{setWar(false);setPendingStake(0);setMessage('You surrendered the tie')}}>Surrender</button></div>}</div></PixiTableStage></GameWorkspace>
}
