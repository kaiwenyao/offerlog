import { useEffect, useState, type FormEvent } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  BarChart3,
  Bell,
  Bookmark,
  CalendarDays,
  FileText,
  Home,
  LogOut,
  Menu,
  MessageSquareText,
  Search,
  Settings,
  SquareStack,
  X,
} from 'lucide-react'
import { Button } from '../ds'
import { Crest } from '../components/Crest'
import { api, pageUrl } from '../lib/api'
import { qk } from '../lib/keys'
import type { Notification, Page } from '../lib/types'
import { useAuth } from './auth'

const MAIN_NAV = [
  { to: '/', label: '首页概览', icon: Home, end: true },
  { to: '/applications', label: '申请库', icon: SquareStack, end: false },
  { to: '/calendar', label: '日历与提醒', icon: CalendarDays, end: false },
  { to: '/files', label: '文件库', icon: FileText, end: false },
  { to: '/analytics', label: '统计分析', icon: BarChart3, end: false },
  { to: '/notifications', label: '通知', icon: Bell, end: false },
]

const SECONDARY_NAV = [
  { to: '/views', label: '保存视图', icon: Bookmark, end: false },
  { to: '/snippets', label: '片段库', icon: MessageSquareText, end: false },
  { to: '/settings', label: '偏好与导入导出', icon: Settings, end: false },
]

export function AppLayout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const [q, setQ] = useState('')

  useEffect(() => {
    setMenuOpen(false)
  }, [location.pathname, location.search])

  const { data: unreadData } = useQuery({
    queryKey: [...qk.notifications, 'unread-badge'],
    queryFn: () => api.get<Page<Notification>>(pageUrl('/api/notifications', { limit: 200, query: { unread: true } })),
    staleTime: 15_000,
  })
  const unreadCount = unreadData ? unreadData.items.length : 0

  const renderLink = (item: (typeof MAIN_NAV)[number]) => {
    const Icon = item.icon
    const isNotif = item.to === '/notifications'
    return (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end}
        className={({ isActive }) => 'nav-item' + (isActive ? ' active' : '')}
      >
        <Icon size={16} aria-hidden="true" />
        <span>{item.label}</span>
        {isNotif && unreadCount > 0 && (
          <span className="nav-badge" aria-label={`${unreadCount} 条未读通知`}>
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </NavLink>
    )
  }

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    const term = q.trim()
    navigate(term ? `/applications?q=${encodeURIComponent(term)}` : '/applications')
  }

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        跳到主要内容
      </a>
      <aside className="app-sidebar">
        <div className="app-sidebar-inner">
          <NavLink to="/" className="brand" aria-label="OfferLog 首页">
            <Crest variant="brand" size={40} />
            <span>
              <div className="brand-name">OfferLog</div>
              <div className="brand-sub">大状态与小事件台账</div>
            </span>
          </NavLink>
          <nav aria-label="主导航">
            <div className="nav-group">{MAIN_NAV.map(renderLink)}</div>
            <div className="nav-group">
              <div className="nav-section-label">工具与设置</div>
              {SECONDARY_NAV.map(renderLink)}
            </div>
          </nav>
          <div className="sidebar-footer">
            <div style={{ fontWeight: 600, fontSize: 13, overflowWrap: 'anywhere', color: 'var(--paper)' }}>{user?.name || '用户'}</div>
            <div className="muted tiny break-word" style={{ marginBottom: 10, color: 'var(--on-lake-muted)' }}>
              {user?.email}
            </div>
            <Button variant="on-dark" size="sm" fullWidth iconLeft={<LogOut size={14} aria-hidden="true" />} onClick={() => void logout()}>
              退出登录
            </Button>
          </div>
        </div>
      </aside>

      <div className="app-body">
        <header className="app-topbar">
          <div className="row grow" style={{ minWidth: 0 }}>
            <span className="mobile-menu-slot">
              <Button
                variant="secondary"
                size="sm"
                className="mobile-menu-btn"
                aria-expanded={menuOpen}
                aria-controls="mobile-nav"
                aria-label={menuOpen ? '收起导航菜单' : '打开导航菜单'}
                onClick={() => setMenuOpen((v) => !v)}
                iconLeft={menuOpen ? <X size={16} aria-hidden="true" /> : <Menu size={16} aria-hidden="true" />}
              >
                菜单
              </Button>
            </span>
            <form role="search" onSubmit={onSearch} className="topbar-search">
              <label htmlFor="global-search" className="sr-only">
                全局搜索申请
              </label>
              <input
                id="global-search"
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索公司、职位、备注或事件备注…"
                maxLength={200}
              />
              <Button type="submit" size="sm" variant="secondary" iconLeft={<Search size={14} aria-hidden="true" />}>
                搜索
              </Button>
            </form>
          </div>
          <div className="topbar-user">
            <span className="muted">{user?.name}</span>
            <Button variant="ghost" size="sm" onClick={() => void logout()}>
              退出
            </Button>
          </div>
        </header>

        {menuOpen && (
          <nav id="mobile-nav" className="mobile-nav" aria-label="移动端导航">
            <div className="mobile-nav-grid">
              {[...MAIN_NAV, ...SECONDARY_NAV].map(renderLink)}
            </div>
          </nav>
        )}

        <main id="main-content" className="app-main" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  )
}
