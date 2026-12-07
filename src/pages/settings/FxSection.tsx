import { SlidersHorizontal } from 'lucide-react'
import { Page, PageHeader, Range } from '@/components/bili/ui'
import { useAppSettings } from '@/hooks/useAppSettings'
import { BOOST_RANGE, EQ_BANDS, EQ_GAIN_RANGE, EQ_PRESETS, flatGains } from '@/services/audioFx'
import { SettingsCard } from './blocks'

/** 音效与均衡器：总开关、音量增强、10 段 EQ 与预设 */
export default function FxSection() {
  const { settings, setAppSettings } = useAppSettings()

  return (
    <Page>
      <PageHeader title="音效与均衡器" backTo="/settings" />
      <SettingsCard title={<><SlidersHorizontal size={14} />音效</>}>
        <div className="bl-cell">
          <span className="bl-cell__lb">
            开启音效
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
      </SettingsCard>
    </Page>
  )
}
