import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { login as apiLogin, logout as apiLogout, refreshSession, register as apiRegister, setCsrf } from '../lib/api'
import type { User } from '../lib/types'

interface AuthContextValue {
  user: User | null
  loading: boolean
  login: (input: { email: string; password: string }) => Promise<void>
  register: (input: { email: string; password: string; name: string }) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    refreshSession()
      .then((res) => {
        if (!cancelled) setUser(res?.user ?? null)
      })
      .catch(() => {
        if (!cancelled) {
          setCsrf(null)
          setUser(null)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    const onUnauthorized = () => {
      setCsrf(null)
      qc.clear()
      setUser(null)
    }
    window.addEventListener('offerlog:unauthorized', onUnauthorized)
    return () => {
      cancelled = true
      window.removeEventListener('offerlog:unauthorized', onUnauthorized)
    }
  }, [qc])

  const login = useCallback(
    async (input: { email: string; password: string }) => {
      const res = await apiLogin(input)
      qc.clear()
      setUser(res.user)
    },
    [qc],
  )

  const register = useCallback(
    async (input: { email: string; password: string; name: string }) => {
      const res = await apiRegister(input)
      qc.clear()
      setUser(res.user)
    },
    [qc],
  )

  const logout = useCallback(async () => {
    try {
      await apiLogout()
    } catch {
      // Local session state is cleared regardless so the user isn't stuck.
    } finally {
      setCsrf(null)
      qc.clear()
      setUser(null)
    }
  }, [qc])

  const value = useMemo(() => ({ user, loading, login, register, logout }), [user, loading, login, register, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
