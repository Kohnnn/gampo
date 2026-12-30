import { Link, useLocation } from 'react-router-dom'
import { Home, Gamepad2, Layers3, Radio, Menu } from 'lucide-react'

const items = [
  { label: 'Lobby', to: '/', icon: Home },
  { label: 'Originals', to: '/originals', icon: Gamepad2 },
  { label: 'Slots', to: '/slots-lobby', icon: Layers3 },
  { label: 'Live', to: '/live', icon: Radio },
  { label: 'Menu', to: '/settings', icon: Menu },
]
export function MobileNav() {
  const location = useLocation()
  return <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-white/10 bg-obsidian-950/95 px-2 py-2 backdrop-blur-xl md:hidden">{items.map(({ label, to, icon: Icon }) => { const active = to === '/' ? location.pathname === '/' : location.pathname.startsWith(to); return <Link key={to} to={to} className={`flex flex-col items-center gap-1 rounded-xl px-1 py-1.5 text-[10px] ${active ? 'text-emerald-300' : 'text-slate-500'}`}><Icon className="h-4 w-4" /><span>{label}</span></Link> })}</nav>
}
