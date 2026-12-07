import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Cloud,
  CloudDownload,
  CloudUpload,
  Download,
  FileDown,
  FileUp,
  ChevronRight,
  FolderHeart,
  FolderOpen,
  Github,
  Info,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  Music2,
  Palette,
  PanelBottom,
  RefreshCw,
  Settings as SettingsIcon,
  SlidersHorizontal,
  Sun,
  UserRound,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { MOBILE_TABS, normalizeMobileTabs } from '@/utils/mobileTabs'
import { useDownloads } from '@/hooks/useDownloads'
import { webdavConfigure, webdavGetConfig, webdavTest } from '@/utils/webdavWeb'
import { useTheme } from '@/hooks/useTheme'
import { useAppSettings } from '@/hooks/useAppSettings'
import { useAuth } from '@/contexts/AuthContext'
import { usePlayer } from '@/contexts/PlayerContext'
import {
  createPlaylistsExport,
  FAVORITES_CHANGED_EVENT,
  importPlaylistsFromText,
  loadFavoriteTracks,
  loadPlaylists,
  PLAYLISTS_CHANGED_EVENT,
} from '@/utils/storage'
import {
  forceDownload,
  forceUpload,
  getLastSync,
  runSync,
  SYNC_STATE_EVENT,
  WEBDAV_CONFIGURED_EVENT,
  type SyncResult,
} from '@/utils/sync'
import { Accordion, Btn, Page, Range, Spinner } from '@/components/bili/ui'
import { isMobilePlatform } from '@/hooks/useIsMobile'
import { cacheAvailable, cacheStats, clearCache, formatBytes, trimCache } from '@/services/autoCache'
import { clearPlaybackErrors, loadPlaybackErrors, type PlaybackError } from '@/utils/playbackLog'
import { BOOST_RANGE, EQ_BANDS, EQ_GAIN_RANGE, EQ_PRESETS, flatGains } from '@/services/audioFx'
import type { AppSettings, ThemeMode } from '@/types'

type GroupId = 'tabs' | 'look' | 'play' | 'fx' | 'download' | 'transfer' | 'sync' | 'about'

export default function Settings() {
  const { showToast } = usePlayer()
  const { mode, setMode } = useTheme()
  const { settings, setAppSettings } = useAppSettings()
  const { isLoggedIn, username, avatar, logout, setShowLogin } = useAuth()
  const navigate = useNavigate()
  const downloads = useDownloads()
  const importInputRef = useRef<HTMLInputElement | null>(null)

  const [openGroups, setOpenGroups] = useState<Record<GroupId, boolean>>({
    tabs: false, look: true, play: false, fx: false, download: false, transfer: false, sync: false, about: false,
  })
  const toggleGroup = (id: GroupId) => setOpenGroups(prev => ({ ...prev, [id]: !prev[id] }))

  const [playlistTransferMessage, setPlaylistTransferMessage] = useState('')
  const [appVersion, setAppVersion] = useState('1.0.9')
  const [updateStatus, setUpdateStatus] = useState('')
  const [updateAction, setUpdateAction] = useState<'restart' | 'reload' | null>(null)
  const [counts, setCounts] = useState({ favorites: 0, playlists: 0 })
  const [cacheUsage, setCacheUsage] = useState({ total: 0, count: 0 })
  const [cacheBusy, setCacheBusy] = useState(false)
  const [playbackErrors, setPlaybackErrors] = useState<PlaybackError[]>([])

  // ===== 统计（喜欢 / 歌单 / 已下载）=====
  useEffect(() => {
    const sync = () => setCounts({ favorites: loadFavoriteTracks().length, playlists: loadPlaylists().length })
    sync()
    window.addEventListener(FAVORITES_CHANGED_EVENT, sync)
    window.addEventListener(PLAYLISTS_CHANGED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(FAVORITES_CHANGED_EVENT, sync)
      window.removeEventListener(PLAYLISTS_CHANGED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  // ===== 播放错误记录：后台换歌失败时提示看不到，这里留档 =====
  useEffect(() => {
    if (!openGroups.about) return
    setPlaybackErrors(loadPlaybackErrors())
  }, [openGroups.about])

  // ===== 自动缓存占用 =====
  useEffect(() => {
    if (!cacheAvailable()) return
    let cancelled = false
    void cacheStats().then((stat) => { if (!cancelled) setCacheUsage(stat) })
    return () => { cancelled = true }
  }, [settings.autoCache, settings.cacheLimitMb])

  const changeCacheLimit = async (limitMb: number) => {
    setAppSettings({ cacheLimitMb: limitMb })
    if (!cacheAvailable()) return
    await trimCache(limitMb)
    setCacheUsage(await cacheStats())
  }

  const clearAutoCache = async () => {
    setCacheBusy(true)
    await clearCache()
    setCacheUsage(await cacheStats())
    setCacheBusy(false)
  }

  // ===== 版本与更新 =====
  useEffect(() => {
    window.electronAPI?.getAppVersion?.()?.then((v) => {
      if (v) setAppVersion(v)
    })
    return window.electronAPI?.onUpdaterEvent?.((event) => {
      switch (event.type) {
        case 'checking':
          setUpdateStatus('正在检查更新…'); setUpdateAction(null); break
        case 'up-to-date':
          setUpdateStatus(`已是最新版本（v${event.version}）`); setUpdateAction(null); break
        case 'available':
          setUpdateStatus(`发现新版本 v${event.version}，正在下载…`); setUpdateAction(null); break
        case 'progress':
          setUpdateStatus(`正在下载更新… ${event.percent}%`); break
        case 'downloaded':
          setUpdateStatus(`新版本 v${event.version} 已下载`); setUpdateAction('restart'); break
        case 'manual':
          setUpdateStatus('已打开下载页，请手动下载最新版本'); setUpdateAction(null); break
        case 'renderer-available':
          setUpdateStatus(`发现界面更新 v${event.version}，正在下载…`); setUpdateAction(null); break
        case 'renderer-progress':
          setUpdateStatus(`正在下载界面更新… ${event.percent}%`); break
        case 'renderer-ready-to-apply':
          setUpdateStatus(`界面更新 v${event.version} 已就绪`); setUpdateAction('reload'); break
        case 'error':
          setUpdateStatus(`检查更新失败：${event.message}`); setUpdateAction(null); break
      }
    })
  }, [])

  const checkUpdate = () => {
    setUpdateStatus('正在检查更新…')
    setUpdateAction(null)
    window.electronAPI?.checkForUpdate?.()
  }
  const runUpdateAction = () => {
    if (updateAction === 'restart') window.electronAPI?.quitAndInstall?.()
    else if (updateAction === 'reload') window.electronAPI?.applyRendererUpdate?.()
  }

  // ===== 云同步（WebDAV）=====
  const [davUrl, setDavUrl] = useState('')
  const [davUser, setDavUser] = useState('')
  const [davPass, setDavPass] = useState('')
  const [davConfigured, setDavConfigured] = useState(false)
  const [syncMessage, setSyncMessage] = useState('')
  const [syncBusy, setSyncBusy] = useState(false)
  const [lastSync, setLastSync] = useState(getLastSync())

  useEffect(() => {
    const api = window.electronAPI
    if (api?.getWebdavConfig) {
      api.getWebdavConfig().then((c) => {
        if (c?.configured) {
          setDavUrl(c.url)
          setDavUser(c.username)
          setDavConfigured(true)
        }
      })
    } else {
      const c = webdavGetConfig()
      if (c.configured) {
        setDavUrl(c.url)
        setDavUser(c.username)
        setDavConfigured(true)
      }
    }
    const onSyncState = () => setLastSync(getLastSync())
    window.addEventListener(SYNC_STATE_EVENT, onSyncState)
    return () => window.removeEventListener(SYNC_STATE_EVENT, onSyncState)
  }, [])

  const persistWebdav = async (): Promise<boolean> => {
    if (!davUrl.trim() || !davUser.trim()) {
      setSyncMessage('请填写 WebDAV 地址和账号')
      return false
    }
    const api = window.electronAPI
    if (api?.configureWebdav) {
      await api.configureWebdav({ url: davUrl.trim(), username: davUser.trim(), password: davPass })
    } else {
      await webdavConfigure({ url: davUrl.trim(), username: davUser.trim(), password: davPass })
    }
    setDavConfigured(true)
    setDavPass('')
    window.dispatchEvent(new CustomEvent(WEBDAV_CONFIGURED_EVENT))
    return true
  }
  const handleSaveWebdav = async () => {
    if (await persistWebdav()) setSyncMessage('配置已保存')
  }
  const handleTestWebdav = async () => {
    if (!(await persistWebdav())) return
    setSyncMessage('正在测试连接…')
    const api = window.electronAPI
    const r = api?.testWebdav ? await api.testWebdav() : await webdavTest()
    setSyncMessage(r?.message || '测试失败')
  }
  const runSyncTask = async (task: () => Promise<SyncResult>, busyText: string) => {
    if (!davConfigured) {
      setSyncMessage('请先配置并保存 WebDAV')
      return
    }
    setSyncBusy(true)
    setSyncMessage(busyText)
    const r = await task()
    setSyncMessage(r.message)
    setSyncBusy(false)
  }

  const changeDownloadDir = async () => {
    try {
      const picker = window.electronAPI?.downloads?.chooseDirectory
      const next = picker
        ? (await picker({ directory: settings.downloadDir })).directory
        : window.prompt('请输入下载目录', settings.downloadDir)
      if (next?.trim()) setAppSettings({ downloadDir: next.trim() })
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法选择下载目录')
    }
  }

  const exportPlaylists = () => {
    const payload = createPlaylistsExport()
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `bilimusic-playlists-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
    setPlaylistTransferMessage(`已导出 ${payload.playlists.length} 个歌单`)
  }

  const importPlaylists = async (file?: File) => {
    if (!file) return
    try {
      const result = importPlaylistsFromText(await file.text())
      setPlaylistTransferMessage(`已导入 ${result.imported} 个歌单${result.skipped ? `，跳过 ${result.skipped} 个无效项目` : ''}`)
    } catch (error) {
      setPlaylistTransferMessage(error instanceof Error ? error.message : '导入失败，请检查文件格式')
    } finally {
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  const selectedTabs = normalizeMobileTabs(settings.mobileTabs)
  const completedDownloads = downloads.filter(record => record.state === 'completed').length

  return (
    <Page>
      <div className="bl-me-hd">
        <div className="bl-me-hd__av">
          {isLoggedIn && avatar ? <img src={avatar} alt="" /> : <UserRound size={26} />}
        </div>
        <div className="bl-me-hd__main">
          <div className="bl-me-hd__nm">{isLoggedIn ? username : '未登录'}</div>
          <div className="bl-me-hd__sub">{isLoggedIn ? '已登录 B站账号' : '扫码登录 B站账号'}</div>
        </div>
        <Btn primary={!isLoggedIn} small onClick={isLoggedIn ? logout : () => setShowLogin(true)}>
          {isLoggedIn ? <LogOut size={13} /> : <LogIn size={13} />}
          {isLoggedIn ? '退出' : '登录'}
        </Btn>
      </div>

      <div className="bl-me-stats">
        <div><b>{counts.favorites}</b><span>喜欢</span></div>
        <div><b>{counts.playlists}</b><span>歌单</span></div>
        <div><b>{completedDownloads}</b><span>已下载</span></div>
      </div>

      <button
        type="button"
        className="bl-me-entry"
        onClick={() => (isLoggedIn ? navigate('/favs') : setShowLogin(true))}
      >
        <span className="bl-me-entry__ic"><FolderHeart size={20} /></span>
        <span className="bl-me-entry__t">
          我的收藏夹
          <small>{isLoggedIn ? '播放 B站账号里收藏的视频' : '登录后可播放 B站收藏夹'}</small>
        </span>
        <ChevronRight size={16} className="bl-me-entry__go" />
      </button>

      <Accordion title="底部栏设置" icon={<PanelBottom size={18} />} open={openGroups.tabs} onToggle={() => toggleGroup('tabs')}>
        <p className="bl-hint">选择显示的功能（{selectedTabs.length}/7），设置始终保留。</p>
        {MOBILE_TABS.map(tab => (
          <div key={tab.id} className="bl-cell">
            <span className="bl-cell__lb">
              {tab.label}
              {tab.id === 'settings' && <small>必选</small>}
            </span>
            <button
              type="button"
              className={`bl-sw ${selectedTabs.includes(tab.id) ? 'is-on' : ''}`}
              role="switch"
              aria-checked={selectedTabs.includes(tab.id)}
              aria-label={`显示${tab.label}`}
              disabled={tab.id === 'settings'}
              onClick={() => setAppSettings({
                mobileTabs: normalizeMobileTabs(
                  selectedTabs.includes(tab.id)
                    ? settings.mobileTabs.filter(id => id !== tab.id)
                    : [...settings.mobileTabs, tab.id],
                ),
              })}
            />
          </div>
        ))}
      </Accordion>

      <Accordion title="外观" icon={<Palette size={18} />} open={openGroups.look} onToggle={() => toggleGroup('look')}>
        <div className="bl-cell">
          <span className="bl-cell__lb">
            主题模式
            <small>深色主题下自动使用深色底与低亮度卡片</small>
          </span>
          <div className="bl-seg">
            {([['light', '浅色', <Sun key="s" size={13} />], ['dark', '深色', <Moon key="m" size={13} />], ['system', '系统', <Monitor key="y" size={13} />]] as [ThemeMode, string, ReactNode][]).map(([value, label, icon]) => (
              <button key={value} type="button" className={mode === value ? 'is-on' : ''} onClick={() => setMode(value)}>
                {icon}{label}
              </button>
            ))}
          </div>
        </div>
      </Accordion>

      <Accordion title="播放" icon={<Music2 size={18} />} open={openGroups.play} onToggle={() => toggleGroup('play')}>
        <div className="bl-cell">
          <span className="bl-cell__lb">
            音质
            <small>以音源实际提供的音质为准</small>
          </span>
          <select
            className="bl-sel"
            value={settings.playQuality}
            aria-label="音质"
            onChange={(event) => setAppSettings({ playQuality: event.target.value as AppSettings['playQuality'] })}
          >
            {['标准', '高品质', '无损'].map(option => <option key={option}>{option}</option>)}
          </select>
        </div>
        <div className="bl-cell">
          <span className="bl-cell__lb">
            自动播放
            <small>播放结束时自动播放推荐</small>
          </span>
          <button
            type="button"
            className={`bl-sw ${settings.autoPlay ? 'is-on' : ''}`}
            role="switch"
            aria-checked={settings.autoPlay}
            aria-label="自动播放"
            onClick={() => setAppSettings({ autoPlay: !settings.autoPlay })}
          />
        </div>
        <div className="bl-cell">
          <span className="bl-cell__lb">
            歌曲过渡
            <small>上一首结束前音量逐渐减小，下一首开始时逐渐增大</small>
          </span>
          <button
            type="button"
            className={`bl-sw ${settings.transitionFade ? 'is-on' : ''}`}
            role="switch"
            aria-checked={settings.transitionFade}
            aria-label="歌曲过渡"
            onClick={() => setAppSettings({ transitionFade: !settings.transitionFade })}
          />
        </div>
        {settings.transitionFade && (
          <div className="bl-cell">
            <span className="bl-cell__lb">
              过渡时长
              <small>渐弱与渐强各占用的时间</small>
            </span>
            <select
              className="bl-sel"
              value={settings.transitionSeconds}
              aria-label="过渡时长"
              onChange={(event) => setAppSettings({ transitionSeconds: Number(event.target.value) })}
            >
              {[2, 3, 5, 8].map(option => <option key={option} value={option}>{option} 秒</option>)}
            </select>
          </div>
        )}
        <div className="bl-cell">
          <span className="bl-cell__lb">
            歌词显示
            <small>打开播放页时自动显示歌词</small>
          </span>
          <button
            type="button"
            className={`bl-sw ${settings.showLyrics ? 'is-on' : ''}`}
            role="switch"
            aria-checked={settings.showLyrics}
            aria-label="歌词显示"
            onClick={() => setAppSettings({ showLyrics: !settings.showLyrics })}
          />
        </div>
      </Accordion>

      <Accordion title="音效" icon={<SlidersHorizontal size={18} />} open={openGroups.fx} onToggle={() => toggleGroup('fx')}>
        <div className="bl-cell">
          <span className="bl-cell__lb">
            音效
            <small>接入 Web Audio 均衡器；开启后音源需要支持跨域</small>
          </span>
          <button
            type="button"
            className={`bl-sw ${settings.fxEnabled ? 'is-on' : ''}`}
            role="switch"
            aria-checked={settings.fxEnabled}
            aria-label="音效"
            onClick={() => setAppSettings({ fxEnabled: !settings.fxEnabled })}
          />
        </div>
        {settings.fxEnabled && (
          <>
            <div className="bl-cell">
              <span className="bl-cell__lb">
                音量增强
                <small>补偿音量偏小的音源；输出端有限幅器，不会削波</small>
              </span>
              <span className="bl-cell__val">{settings.boostDb > 0 ? `+${settings.boostDb} dB` : '关闭'}</span>
            </div>
            <div className="bl-fx">
              <div className="bl-fx__row">
                <span className="bl-fx__lb">0–10 dB</span>
                <Range
                  value={settings.boostDb}
                  min={0}
                  max={BOOST_RANGE}
                  label="音量增强"
                  onChange={(value) => setAppSettings({ boostDb: value })}
                />
                <span className="bl-fx__val">{settings.boostDb > 0 ? `+${settings.boostDb}` : '0'}</span>
              </div>
            </div>
            <div className="bl-cell">
              <span className="bl-cell__lb">
                均衡器预设
                <small>选择预设会覆盖下面 10 段的手动调节</small>
              </span>
              <select
                className="bl-sel"
                value={settings.eqPreset}
                aria-label="均衡器预设"
                onChange={(event) => {
                  const preset = event.target.value
                  setAppSettings({
                    eqPreset: preset,
                    eqBands: preset === 'custom' ? settings.eqBands : [...(EQ_PRESETS[preset]?.gains || flatGains())],
                  })
                }}
              >
                {Object.entries(EQ_PRESETS).map(([key, preset]) => (
                  <option key={key} value={key}>{preset.label}</option>
                ))}
                {settings.eqPreset === 'custom' && <option value="custom">自定义</option>}
              </select>
            </div>
            <div className="bl-fx">
              {EQ_BANDS.map((frequency, index) => (
                <div className="bl-fx__row" key={frequency}>
                  <span className="bl-fx__lb">{frequency < 1000 ? `${frequency}Hz` : `${frequency / 1000}kHz`}</span>
                  <Range
                    value={settings.eqBands[index] ?? 0}
                    min={-EQ_GAIN_RANGE}
                    max={EQ_GAIN_RANGE}
                    label={`${frequency} 赫兹增益`}
                    onChange={(value) => {
                      const next = [...settings.eqBands]
                      next[index] = value
                      setAppSettings({ eqBands: next, eqPreset: 'custom' })
                    }}
                  />
                  <span className="bl-fx__val">{settings.eqBands[index] > 0 ? `+${settings.eqBands[index]}` : `${settings.eqBands[index] ?? 0}`}</span>
                </div>
              ))}
              <button
                type="button"
                className="bl-btn bl-btn--ghost bl-fx__reset"
                onClick={() => setAppSettings({ eqBands: flatGains(), eqPreset: 'flat' })}
              >
                全部归零
              </button>
            </div>
          </>
        )}
      </Accordion>

      <Accordion title="下载" icon={<Download size={18} />} open={openGroups.download} onToggle={() => toggleGroup('download')}>
        {!isMobilePlatform() ? (
          <div className="bl-cell">
            <span className="bl-cell__lb">下载目录</span>
            <span className="bl-cell__val" title={settings.downloadDir}>{settings.downloadDir || '系统音乐目录 / BiliMusic'}</span>
            <button type="button" className="bl-btn bl-btn--sm" onClick={changeDownloadDir}>
              <FolderOpen size={13} />更改
            </button>
          </div>
        ) : (
          <div className="bl-cell">
            <span className="bl-cell__lb">
              保存位置
              <small>自动保存到系统音乐目录</small>
            </span>
            <span className="bl-cell__val">Music/BiliMusic/</span>
          </div>
        )}
        <div className="bl-cell">
          <span className="bl-cell__lb">
            下载音质
            <small>以音源实际提供的音质为准</small>
          </span>
          <select
            className="bl-sel"
            value={settings.downloadQuality}
            aria-label="下载音质"
            onChange={(event) => setAppSettings({ downloadQuality: event.target.value as AppSettings['downloadQuality'] })}
          >
            {['标准', '高品质', '无损'].map(option => <option key={option}>{option}</option>)}
          </select>
        </div>
        {cacheAvailable() && (
          <>
            <div className="bl-cell">
              <span className="bl-cell__lb">
                自动缓存
                <small>边听边存到 App 私有缓存，超上限删最久未播放的</small>
              </span>
              <button
                type="button"
                className={`bl-sw ${settings.autoCache ? 'is-on' : ''}`}
                role="switch"
                aria-checked={settings.autoCache}
                aria-label="自动缓存"
                onClick={() => setAppSettings({ autoCache: !settings.autoCache })}
              />
            </div>
            {settings.autoCache && (
              <>
                <div className="bl-cell">
                  <span className="bl-cell__lb">缓存上限</span>
                  <select
                    className="bl-sel"
                    value={settings.cacheLimitMb}
                    aria-label="缓存上限"
                    onChange={(event) => { void changeCacheLimit(Number(event.target.value)) }}
                  >
                    <option value={300}>300 MB</option>
                    <option value={1024}>1 GB</option>
                    <option value={2048}>2 GB</option>
                  </select>
                </div>
                <div className="bl-cell">
                  <span className="bl-cell__lb">
                    已用缓存
                    <small>共 {cacheUsage.count} 首</small>
                  </span>
                  <span className="bl-cell__val">{formatBytes(cacheUsage.total)}</span>
                  <button type="button" className="bl-btn bl-btn--sm" disabled={cacheBusy} onClick={() => { void clearAutoCache() }}>
                    清除
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </Accordion>

      <Accordion title="歌单迁移" icon={<FileDown size={18} />} open={openGroups.transfer} onToggle={() => toggleGroup('transfer')}>
        <div className="bl-cell bl-cell--stack">
          <div className="bl-cell__btns">
            <Btn small onClick={exportPlaylists}><FileDown size={13} />导出歌单</Btn>
            <Btn small onClick={() => importInputRef.current?.click()}><FileUp size={13} />导入歌单</Btn>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(event) => void importPlaylists(event.target.files?.[0])}
            />
          </div>
          <p className="bl-hint">导出为 JSON 文件，导入时会跳过同名或无效项目。</p>
          {playlistTransferMessage && <span className="bl-msg">{playlistTransferMessage}</span>}
        </div>
      </Accordion>

      <Accordion title="歌单云同步" icon={<Cloud size={18} />} open={openGroups.sync} onToggle={() => toggleGroup('sync')}>
        <div className="bl-fld">
          <span>WebDAV 地址</span>
          <input
            type="url"
            value={davUrl}
            onChange={(event) => setDavUrl(event.target.value)}
            placeholder="https://dav.jianguoyun.com/dav/"
            autoComplete="off"
            spellCheck={false}
            aria-label="WebDAV 地址"
          />
        </div>
        <div className="bl-fld">
          <span>账号</span>
          <input
            type="text"
            value={davUser}
            onChange={(event) => setDavUser(event.target.value)}
            placeholder="WebDAV 账号"
            autoComplete="off"
            spellCheck={false}
            aria-label="WebDAV 账号"
          />
        </div>
        <div className="bl-fld">
          <span>密码</span>
          <input
            type="password"
            value={davPass}
            onChange={(event) => setDavPass(event.target.value)}
            placeholder={davConfigured ? '已保存（修改请重新输入）' : '应用专用密码'}
            autoComplete="off"
            aria-label="WebDAV 密码"
          />
        </div>
        <p className="bl-hint">坚果云等建议使用应用专用密码。</p>
        <div className="bl-cell">
          <div className="bl-cell__btns">
            <Btn small onClick={handleTestWebdav}><RefreshCw size={13} />测试连接</Btn>
            <Btn small primary onClick={handleSaveWebdav}>保存配置</Btn>
          </div>
        </div>
        <div className="bl-cell">
          <div className="bl-cell__btns">
            <Btn small primary disabled={!davConfigured || syncBusy} onClick={() => runSyncTask(runSync, '正在同步…')}>
              <RefreshCw size={13} />立即同步
            </Btn>
            <Btn small disabled={!davConfigured || syncBusy} onClick={() => runSyncTask(forceUpload, '正在上传…')}>
              <CloudUpload size={13} />上传到云端
            </Btn>
            <Btn small disabled={!davConfigured || syncBusy} onClick={() => runSyncTask(forceDownload, '正在下载…')}>
              <CloudDownload size={13} />从云端下载
            </Btn>
          </div>
        </div>
        {(syncMessage || lastSync) && (
          <p className="bl-hint">
            {syncMessage || (davConfigured ? '已配置' : '尚未配置 WebDAV')}
            {lastSync ? ` · 上次同步：${new Date(lastSync).toLocaleString()}` : ''}
          </p>
        )}
      </Accordion>

      <Accordion title="关于" icon={<Info size={18} />} open={openGroups.about} onToggle={() => toggleGroup('about')}>
        <div className="bl-cell">
          <span className="bl-cell__lb">版本</span>
          <span className="bl-cell__val">BiliMusic v{appVersion}</span>
        </div>
        <div className="bl-cell">
          <div className="bl-cell__btns">
            <Btn small onClick={checkUpdate}><SettingsIcon size={13} />检查更新</Btn>
            {updateAction && (
              <Btn small primary onClick={runUpdateAction}>
                <RefreshCw size={13} />{updateAction === 'restart' ? '重启并安装' : '立即重载'}
              </Btn>
            )}
            <Btn small onClick={() => window.electronAPI?.openExternal?.('https://github.com/Van-Echo/BiliMusic-Android')}>
              <Github size={13} />关于项目
            </Btn>
          </div>
        </div>
        {updateStatus && (
          <p className="bl-hint" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {updateStatus.startsWith('正在') && <Spinner size={12} />}
            {updateStatus}
          </p>
        )}
        <div className="bl-cell bl-cell--stack">
          <div className="bl-cell__btns">
            <Btn small onClick={() => setPlaybackErrors(loadPlaybackErrors())}>
              <RefreshCw size={13} />刷新播放错误
            </Btn>
            {playbackErrors.length > 0 && (
              <Btn small onClick={() => { clearPlaybackErrors(); setPlaybackErrors([]) }}>清空</Btn>
            )}
          </div>
          {playbackErrors.length === 0 ? (
            <small className="bl-hint">暂无播放错误记录</small>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
              {playbackErrors.slice(0, 8).map((item, index) => (
                <small key={`${item.at}-${index}`} className="bl-hint" style={{ lineHeight: 1.5, wordBreak: 'break-all' }}>
                  {new Date(item.at).toLocaleTimeString('zh-CN', { hour12: false })}
                  {item.hidden ? ' 后台' : ' 前台'} · {item.stage} · {item.track || '未知曲目'}
                  <br />{item.message}
                </small>
              ))}
            </div>
          )}
        </div>
      </Accordion>

      <p className="bl-note">音源来自 B站视频 · 设置保存在本机</p>
    </Page>
  )
}
