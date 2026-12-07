import { useEffect, useState } from 'react'
import { Github, Info, RefreshCw, Settings as SettingsIcon } from 'lucide-react'
import { Btn, Page, PageHeader, Spinner } from '@/components/bili/ui'
import { clearPlaybackErrors, loadPlaybackErrors, type PlaybackError } from '@/utils/playbackLog'
import { SettingsCard } from './blocks'

/** 更新与关于：版本号、检查更新 / 重启重载、项目链接、播放错误记录 */
export default function AboutSection() {
  const [appVersion, setAppVersion] = useState('1.0.9')
  const [updateStatus, setUpdateStatus] = useState('')
  const [updateAction, setUpdateAction] = useState<'restart' | 'reload' | null>(null)
  const [playbackErrors, setPlaybackErrors] = useState<PlaybackError[]>([])

  // ===== 播放错误记录：后台换歌失败时提示看不到，这里留档 =====
  useEffect(() => {
    setPlaybackErrors(loadPlaybackErrors())
  }, [])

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

  return (
    <Page>
      <PageHeader title="更新与关于" backTo="/settings" />
      <SettingsCard title={<><Info size={14} />关于</>}>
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
      </SettingsCard>

      <SettingsCard title="播放错误记录">
        <div className="bl-cell bl-cell--stack">
          <div className="bl-cell__btns">
            <Btn small onClick={() => setPlaybackErrors(loadPlaybackErrors())}>
              <RefreshCw size={13} />刷新播放错误
            </Btn>
            {playbackErrors.length > 0 && (
              <Btn small danger onClick={() => { clearPlaybackErrors(); setPlaybackErrors([]) }}>清空</Btn>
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
      </SettingsCard>
    </Page>
  )
}
