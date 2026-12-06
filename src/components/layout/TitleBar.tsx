import { Maximize2, Minimize2, Minus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import appIcon from '@/assets/icon.png'

/**
 * Electron 窗口标题栏：只保留品牌与窗口按钮，视觉并入哔哩哔哩风格顶栏。
 * 移动端 / 浏览器不渲染。
 */
export default function TitleBar() {
  const inElectron = Boolean(window.electronAPI)
  const [maximized, setMaximized] = useState(false)
  const useNativeWindowControls = window.electronAPI?.platform === 'openharmony'

  useEffect(() => {
    const api = window.electronAPI
    if (!api) return
    api.isMaximized?.().then(setMaximized).catch(() => {})
    return api.onMaximizedChange?.(setMaximized)
  }, [])

  if (!inElectron) return null

  return (
    <div className="bl-titlebar">
      <div className="bl-titlebar__brand">
        <img src={appIcon} alt="" className="bl-titlebar__logo" draggable={false} />
        BiliMusic
      </div>
      <div className="bl-titlebar__spacer" />
      {!useNativeWindowControls && (
        <div className="bl-titlebar__controls">
          <button type="button" className="bl-titlebar__btn" aria-label="最小化" title="最小化"
            onClick={() => window.electronAPI?.minimize()}>
            <Minus size={14} />
          </button>
          <button type="button" className="bl-titlebar__btn" aria-label={maximized ? '还原窗口' : '最大化'} title={maximized ? '还原窗口' : '最大化'}
            onClick={() => window.electronAPI?.maximize()}>
            {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button type="button" className="bl-titlebar__btn bl-titlebar__btn--close" aria-label="关闭" title="关闭"
            onClick={() => window.electronAPI?.close()}>
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  )
}
