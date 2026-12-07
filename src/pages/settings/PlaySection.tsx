import { Music2 } from 'lucide-react'
import { Page, PageHeader } from '@/components/bili/ui'
import { useAppSettings } from '@/hooks/useAppSettings'
import type { AppSettings } from '@/types'
import { SettingsCard } from './blocks'

/** 播放与音质：音质、自动播放、歌曲过渡、歌词显示 */
export default function PlaySection() {
  const { settings, setAppSettings } = useAppSettings()

  return (
    <Page>
      <PageHeader title="播放与音质" backTo="/settings" />
      <SettingsCard title={<><Music2 size={14} />播放</>}>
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
      </SettingsCard>
    </Page>
  )
}
