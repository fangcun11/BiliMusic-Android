import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import './styles/fonts.css'
import './styles/index.css'
import './styles/bili.css'
// 审计修复的覆盖层必须排在 bili.css 之后，否则同优先级规则会被基础样式盖掉
import './styles/audit-shell.css'
import './styles/audit-pages.css'
import './styles/audit-mine.css'
import './styles/audit-settings.css'
import './styles/audit-search.css'
// 第二轮审计修复的覆盖层同样必须排在 bili.css 之后（组件内 import 会被 Vite 前置）
import './styles/audit2-feed.css'
import './styles/audit2-player.css'
import './styles/audit2-empty.css'
import './styles/audit2-motion.css'
// Apple Music 版式 × B 站配色：最后加载，只做视觉覆盖
import './styles/apple-theme.css'
import './styles/apple-pages.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
)