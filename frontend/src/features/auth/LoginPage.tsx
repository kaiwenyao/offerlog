import { useState, type FormEvent } from 'react'
import { Button, Input, Tabs } from '../../ds'
import { ErrorBanner } from '../../components/ui'
import { useAuth } from '../../app/auth'
import { STATUS_COLORS, STATUS_LABELS, STATUS_ORDER } from '../../lib/status'
import type { Status } from '../../lib/types'
import './auth.css'

type Mode = 'login' | 'register'

const STATUS_NOTES: Record<Status, string> = {
  APPLIED: '投递起点',
  IN_PROGRESS: 'OA 与面试推进',
  REJECTED: '终态 · 可重开',
  OFFER: '终态 · 可重开',
}

const PRINCIPLES = [
  '大状态只有四种，显式流转或终态显式重开',
  '小事件记录 OA 与面试，不自动改变大状态',
  '只读状态历史完整可追溯',
]

export function LoginPage() {
  const { login, register } = useAuth()
  const [mode, setMode] = useState<Mode>('login')
  // Local demo convenience: prefilled so opening localhost only needs one click on 登录.
  const [email, setEmail] = useState('demo@offerlog.local')
  const [password, setPassword] = useState('offerlog-demo-1234')
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)

  function switchMode(next: Mode) {
    if (saving) return
    setMode(next)
    setError(null)
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      if (mode === 'login') {
        await login({ email: email.trim(), password })
      } else {
        await register({ email: email.trim(), password, name: name.trim() })
      }
    } catch (err) {
      setError(err)
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-shell">
        <section className="auth-intro" aria-labelledby="auth-brand-title">
          <div className="auth-brand-bar">
            <span className="auth-brand-mark" aria-hidden="true" />
            <span className="auth-brand-name">OfferLog</span>
            <span className="auth-brand-tag">求职状态台账</span>
          </div>

          <div className="auth-intro-body">
            <p className="auth-eyebrow">求职记录 · 大状态与小事件</p>
            <h1 id="auth-brand-title" className="auth-hero-title">
              把每一次投递，
              <br />
              记成清晰的账。
            </h1>
            <p className="auth-hero-sub">
              用固定的大状态与细致的小事件记录求职过程，不猜测、不隐式跳变，每一步都有据可查。
            </p>

            <div className="auth-ledger-preview" aria-label="四种大状态预览">
              <div className="auth-ledger-head">
                <span>状态总览</span>
                <span className="auth-ledger-count">共 4 种</span>
              </div>
              <ul className="auth-ledger-list">
                {STATUS_ORDER.map((s) => (
                  <li key={s} className="auth-ledger-row">
                    <span className="auth-status-swatch" style={{ background: STATUS_COLORS[s] }} aria-hidden="true" />
                    <strong style={{ fontFamily: 'var(--font-display)', fontSize: 15, color: 'var(--text)' }}>
                      {STATUS_LABELS[s]}
                    </strong>
                    <span className="auth-ledger-note">{STATUS_NOTES[s]}</span>
                  </li>
                ))}
              </ul>
            </div>

            <ul className="auth-principles">
              {PRINCIPLES.map((text) => (
                <li key={text} className="auth-principle-item">
                  <span className="auth-principle-tick" aria-hidden="true" />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="auth-panel" aria-labelledby="auth-heading">
          <Tabs
            items={[
              { value: 'login', label: '登录' },
              { value: 'register', label: '注册' },
            ]}
            value={mode}
            onChange={(v) => switchMode(v as Mode)}
            fullWidth
            disabled={saving}
            ariaLabel="选择登录或注册"
          />

          <div className="auth-panel-heading">
            <h2 id="auth-heading" className="auth-title">
              {mode === 'login' ? '欢迎回来' : '创建账号'}
            </h2>
            <p id="auth-description" className="auth-desc">
              {mode === 'login'
                ? '登录后进入你的求职台账，继续跟进投递与面试。'
                : '填写姓名、邮箱与密码，注册后将自动登录。'}
            </p>
          </div>

          <form
            className="auth-form form-stack"
            onSubmit={handleSubmit}
            aria-labelledby="auth-heading"
            aria-describedby="auth-description"
          >
            <ErrorBanner error={error} />

            {mode === 'register' && (
              <Input
                label="姓名"
                name="name"
                autoComplete="name"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="你的称呼"
              />
            )}

            <Input
              label="邮箱"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />

            {mode === 'login' ? (
              <Input
                label="密码"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入登录密码"
              />
            ) : (
              <Input
                label="密码"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                maxLength={72}
                hint="密码长度 10–72 字节"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="设置 10–72 字节的密码"
              />
            )}

            <div className="auth-submit-group">
              <Button type="submit" disabled={saving} fullWidth size="lg">
                {mode === 'login' ? (saving ? '登录中…' : '登录') : saving ? '注册中…' : '注册并登录'}
              </Button>
              {mode === 'login' && (
                <Button
                  type="button"
                  variant="ghost"
                  fullWidth
                  disabled={saving}
                  onClick={() => {
                    setEmail('demo@offerlog.local')
                    setPassword('offerlog-demo-1234')
                    setError(null)
                  }}
                >
                  填入本地演示账号
                </Button>
              )}
            </div>
          </form>
        </section>
      </div>
    </main>
  )
}
