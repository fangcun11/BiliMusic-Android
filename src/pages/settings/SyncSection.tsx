import { useEffect, useState } from 'react'
import { Cloud, CloudDownload, CloudUpload, RefreshCw } from 'lucide-react'
import { Btn, Page, PageHeader } from '@/components/bili/ui'
import { webdavConfigure, webdavGetConfig, webdavTest } from '@/utils/webdavWeb'
import {
  forceDownload,
  forceUpload,
  getLastSync,
  runSync,
  SYNC_STATE_EVENT,
  WEBDAV_CONFIGURED_EVENT,
  type SyncResult,
} from '@/utils/sync'
import { SettingsCard } from './blocks'

/** 歌单云同步：WebDAV 配置、连接测试、双向同步 / 上传 / 下载 */
export default function SyncSection() {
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

  return (
    <Page>
      <PageHeader title="歌单云同步" backTo="/settings" />
      <SettingsCard title={<><Cloud size={14} />WebDAV</>}>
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
      </SettingsCard>
    </Page>
  )
}
