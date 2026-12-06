import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'

export type PlayerTab = 'lyrics' | 'queue' | 'comments'

interface NowPlayingContextValue {
  expanded: boolean
  tab: PlayerTab
  open: (tab?: PlayerTab) => void
  close: () => void
  setTab: (tab: PlayerTab) => void
}

const NowPlayingContext = createContext<NowPlayingContextValue | null>(null)

/** 播放页（全屏覆盖层）的展开开关与当前面板。播放条触发，NowPlaying 消费。 */
export function NowPlayingProvider({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false)
  const [tab, setTab] = useState<PlayerTab>('lyrics')
  const open = useCallback((next?: PlayerTab) => {
    if (next) setTab(next)
    setExpanded(true)
  }, [])
  const close = useCallback(() => setExpanded(false), [])
  return (
    <NowPlayingContext.Provider value={{ expanded, tab, open, close, setTab }}>
      {children}
    </NowPlayingContext.Provider>
  )
}

export function useNowPlaying(): NowPlayingContextValue {
  const ctx = useContext(NowPlayingContext)
  if (!ctx) throw new Error('useNowPlaying must be used within NowPlayingProvider')
  return ctx
}
