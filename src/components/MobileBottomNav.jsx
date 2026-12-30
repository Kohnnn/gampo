import { MessageCircle, GraduationCap, Home, Trophy, Gamepad2, Target } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { gameDefinitions } from '../data/gameDefinitions'
import { SLOT_TEMPLATE_ROUTES } from '../data/slotRoutes'

const GAME_PATHS = new Set([
    '/originals',
    '/slots-lobby',
    '/collections',
    ...gameDefinitions.map(({ path }) => path),
    ...SLOT_TEMPLATE_ROUTES.map(({ path }) => path),
])

export const isGamePath = pathname => GAME_PATHS.has(pathname)

export const navItems = [
    { id: 'home', label: 'Home', path: '/', icon: Home, match: pathname => pathname === '/' },
    { id: 'games', label: 'Games', path: '/originals', icon: Gamepad2, match: pathname => GAME_PATHS.has(pathname) },
    { id: 'sportsbook', label: 'Sports', path: '/sportsbook', icon: Trophy, match: pathname => pathname.startsWith('/sportsbook') || pathname.startsWith('/sports') },
    { id: 'learn', label: 'Learn', path: '/learn', icon: GraduationCap, match: pathname => pathname.startsWith('/learn') },
    { id: 'missions', label: 'Missions', path: '/missions', icon: Target, match: pathname => pathname.startsWith('/missions') || pathname.startsWith('/vip') || pathname.startsWith('/sandbox') },
]

function MobileBottomNav() {
    const location = useLocation()

    const openChat = () => {
        document.dispatchEvent(new CustomEvent('gampo:open-chat', { detail: { tab: 'chat' } }))
    }

    return (
        <nav className="mobile-bottom-nav luxury-mobile-nav" data-mobile-bottom-nav data-ux-surface="dock" aria-label="Mobile primary navigation" style={{ background: 'rgba(8,12,19,.96)', borderTopColor: 'rgba(245,196,81,.16)', boxShadow: '0 -10px 30px rgba(0,0,0,.24)' }}>
            {navItems.map(item => {
                const Icon = item.icon
                const active = item.match(location.pathname)
                return (
                    <Link
                        key={item.id}
                        to={item.path}
                        className={active ? 'active' : ''}
                        aria-current={active ? 'page' : undefined}
                    >
                        <Icon size={19} />
                        <span>{item.label}</span>
                    </Link>
                )
            })}
            <button type="button" onClick={openChat}>
                <MessageCircle size={19} />
                <span>Chat</span>
            </button>
        </nav>
    )
}

export default MobileBottomNav
