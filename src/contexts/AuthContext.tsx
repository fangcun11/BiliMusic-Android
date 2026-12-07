import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react'
import { getLoginStatus, getUserInfo, logout as apiLogout } from '@/services/api'
import { invalidateBiliCookie } from '@/utils/biliRequest'

const STORAGE_KEY = 'bilimusic_user'

interface AuthState {
  isLoggedIn: boolean
  username: string
  avatar: string
  loading: boolean
}

interface AuthActions {
  checkLogin: () => Promise<void>
  logout: () => Promise<void>
  showLogin: boolean
  setShowLogin: (open: boolean) => void
}

type AuthContext = AuthState & AuthActions

const AuthContext = createContext<AuthContext | null>(null)

function loadCachedUser() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return JSON.parse(raw) as { username: string; avatar: string }
  } catch { /* ignore */ }
  return null
}

function saveCachedUser(username: string, avatar: string) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ username, avatar }))
  } catch { /* ignore */ }
}

function clearCachedUser() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch { /* ignore */ }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const cached = loadCachedUser()
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  const [username, setUsername] = useState(cached?.username || '未登录')
  const [avatar, setAvatar] = useState(cached?.avatar || '')
  const [loading, setLoading] = useState(true)
  const [showLogin, setShowLogin] = useState(false)

  /**
   * 冷启动时原生 CookieManager 可能还没从磁盘恢复，首个 nav 会被判成未登录。
   * 因此「未登录」与「请求失败」都会再试两次；只有连续确认未登录才清除本地缓存。
   */
  const checkLogin = useCallback(async () => {
    const delays = [0, 400, 900]
    for (let attempt = 0; attempt < delays.length; attempt += 1) {
      if (delays[attempt]) await new Promise(resolve => setTimeout(resolve, delays[attempt]))
      invalidateBiliCookie()
      try {
        const status = await getLoginStatus()
        if (status.isLoggedIn) {
          const info = await getUserInfo()
          setIsLoggedIn(true)
          setUsername(info.uname)
          setAvatar(info.face)
          saveCachedUser(info.uname, info.face)
          setLoading(false)
          return
        }
        if (attempt < delays.length - 1) continue
        setIsLoggedIn(false)
        setUsername('未登录')
        setAvatar('')
        clearCachedUser()
      } catch {
        // 网络异常：保留本地缓存用户名，避免把「连不上」显示成「登录失效」
        if (attempt < delays.length - 1) continue
        setIsLoggedIn(false)
      }
    }
    setLoading(false)
  }, [])

  const logout = useCallback(async () => {
    try {
      await apiLogout()
    } catch {
      // 网页/原生环境下 apiLogout 不可用，直接清原生 Cookie 与持久层
      try {
        await (window as any).Capacitor?.Plugins?.MediaBridge?.clearBiliCookie?.()
      } catch { /* 忽略：没有原生桥时仅清前端状态 */ }
    }
    invalidateBiliCookie()
    setIsLoggedIn(false)
    setUsername('未登录')
    setAvatar('')
    clearCachedUser()
  }, [])

  useEffect(() => {
    checkLogin()
  }, [checkLogin])

  return (
    <AuthContext.Provider
      value={{
        isLoggedIn,
        username,
        avatar,
        loading,
        checkLogin,
        logout,
        showLogin,
        setShowLogin,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContext {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
