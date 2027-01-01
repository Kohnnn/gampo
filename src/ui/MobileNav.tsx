import { Link, useLocation } from 'react-router-dom'
import { Gamepad2, Home, Layers3, Radio, Trophy } from 'lucide-react'

const items = [
  { label: 'Lobby', to: '/', icon: Home },
  { label: 'Originals', to: '/originals', icon: Gamepad2 },
  { label: 'Slots', to: '/slots-lobby', icon: Layers3 },
  { label: 'Tables', to: '/live', icon: Radio },
  { label: 'Sports', to: '/sportsbook', icon: Trophy },
]

export function MobileNav() {
  const location = useLocation()
  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[var(--border)] bg-[var(--bg-panel)]/95 px-2 py-2 backdrop-blur-lg md:hidden"
    >
      {items.map(({ label, to, icon: Icon }) => {
        const active = to === '/'
          ? location.pathname === '/'
          : location.pathname.startsWith(to)
        return (
          <Link
            key={to}
            to={to}
            className={`flex flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-[10px] font-bold transition ${
              active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Icon className="h-4 w-4" />
            <span>{label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
