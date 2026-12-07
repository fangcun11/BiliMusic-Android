import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Plus } from 'lucide-react'
import { DEFAULT_SUBSCRIBED_MIDS, FEATURED_UPS, UP_CATEGORIES, type UpCategory } from '@/data/musicUps'
import {
  loadSubscriptions,
  saveSubscriptions,
  subscribeAll,
  toggleSubscription,
  type Subscription,
} from '@/services/subscriptions'
import { confirmAction } from '@/components/bili/Confirm'
import { Page, PageHeader } from '@/components/bili/ui'
import { formatCount } from '@/utils/format'

const UNDO_WINDOW = 8000

export default function Subscriptions() {
  const [subs, setSubs] = useState<Subscription[]>(() => loadSubscriptions())
  const [cat, setCat] = useState<UpCategory | '全部'>('全部')
  const [undoLabel, setUndoLabel] = useState<string | null>(null)
  const snapshotRef = useRef<Subscription[]>(subs)
  const timerRef = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  const list = useMemo(
    () => (cat === '全部' ? FEATURED_UPS : FEATURED_UPS.filter((u) => u.category === cat)),
    [cat],
  )
  const subscribed = useMemo(() => new Set(subs.map((s) => s.mid)), [subs])

  // 分类计数一次算好，避免每次渲染在 filter 里重复统计
  const countByCat = useMemo(() => {
    const map = new Map<string, number>([['全部', FEATURED_UPS.length]])
    for (const up of FEATURED_UPS) {
      map.set(up.category, (map.get(up.category) ?? 0) + 1)
    }
    return map
  }, [])

  const toggle = (mid: number) => setSubs((prev) => toggleSubscription(prev, mid))

  const applyWithUndo = (next: Subscription[], label: string) => {
    window.clearTimeout(timerRef.current)
    snapshotRef.current = subs
    setSubs(next)
    setUndoLabel(label)
    timerRef.current = window.setTimeout(() => setUndoLabel(null), UNDO_WINDOW)
  }

  const undo = () => {
    window.clearTimeout(timerRef.current)
    setSubs(snapshotRef.current)
    saveSubscriptions(snapshotRef.current)
    setUndoLabel(null)
  }

  const missingCount = FEATURED_UPS.filter((u) => !subs.some((s) => s.mid === u.mid)).length

  const handleSubscribeAll = async () => {
    if (missingCount === 0) return
    const ok = await confirmAction({
      title: `订阅全部 ${FEATURED_UPS.length} 位 UP 主？`,
      desc: `当前已订阅 ${subs.length} 位，本次将新增 ${missingCount} 位；操作后 8 秒内可撤销。`,
      confirmLabel: '全部订阅',
    })
    if (!ok) return
    applyWithUndo(subscribeAll(subs, FEATURED_UPS.map((u) => u.mid)), `已订阅全部 ${FEATURED_UPS.length} 位`)
  }

  const handleRestoreDefault = async () => {
    const ok = await confirmAction({
      title: '恢复默认订阅？',
      desc: `将覆盖当前订阅列表（现有 ${subs.length} 位），恢复为预置的 ${DEFAULT_SUBSCRIBED_MIDS.length} 位；操作后 8 秒内可撤销。`,
      confirmLabel: '恢复默认',
      danger: true,
    })
    if (!ok) return
    applyWithUndo(subscribeAll([], DEFAULT_SUBSCRIBED_MIDS), '已恢复默认订阅')
  }

  return (
    <Page>
      <PageHeader
        title="订阅管理"
        subtitle={`已订阅 ${subs.length} 位 UP 主`}
        backTo="/mine"
      />

      <div className="bl-fchips">
        {(['全部', ...UP_CATEGORIES] as const).map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={cat === item}
            className={`bl-fchip${cat === item ? ' is-on' : ''}`}
            onClick={() => setCat(item as UpCategory | '全部')}
          >
            <span>{item}</span>
            <span aria-hidden="true">{countByCat.get(item) ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="bl-upgrid">
        {list.map((up) => {
          const on = subscribed.has(up.mid)
          return (
            <div key={up.mid} className={`bl-upcard${on ? ' is-on' : ''}`}>
              <div className="bl-upcard__hd">
                <img src={up.avatar} alt="" loading="lazy" />
                <div className="bl-upcard__meta">
                  <b>{up.name}</b>
                  <span>{formatCount(up.fans)} 粉丝 · {up.category}</span>
                </div>
              </div>
              <p>{up.note}</p>
              <button
                type="button"
                aria-pressed={on}
                aria-label={on ? `取消订阅 ${up.name}` : `订阅 ${up.name}`}
                className={`bl-upcard__sub${on ? ' is-on' : ''}`}
                onClick={() => toggle(up.mid)}
              >
                {on ? <><Check size={13} />已订阅</> : <><Plus size={13} />订阅</>}
              </button>
            </div>
          )
        })}
      </div>

      {undoLabel && (
        <div className="bl-undo-bar" role="status">
          <span className="bl-undo-bar__msg">{undoLabel}</span>
          <button type="button" className="bl-undo-bar__btn" onClick={undo}>撤销</button>
        </div>
      )}

      <div className="bl-subpage__acts">
        <button
          type="button"
          className="bl-btn"
          disabled={missingCount === 0}
          onClick={() => void handleSubscribeAll()}
        >
          全部订阅（{FEATURED_UPS.length} 位）
        </button>
        <button
          type="button"
          className="bl-btn bl-btn--ghost"
          onClick={() => void handleRestoreDefault()}
        >
          恢复默认
        </button>
      </div>

      {list.length === 0 && <div className="bl-tlmore__hint">这个分类暂时没有预置 UP。</div>}
    </Page>
  )
}
