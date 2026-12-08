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
import { useRouteActive } from '@/contexts/RouteActiveContext'
import { Page, PageHeader } from '@/components/bili/ui'
import { formatCount } from '@/utils/format'

const UNDO_WINDOW = 8000

export default function Subscriptions() {
  const [subs, setSubs] = useState<Subscription[]>(() => loadSubscriptions())
  const active = useRouteActive()
  const [cat, setCat] = useState<UpCategory | '全部'>('全部')
  const [undoLabel, setUndoLabel] = useState<string | null>(null)
  const snapshotRef = useRef<Subscription[]>(subs)
  const timerRef = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  // 页面保活后不会重新挂载：回到这个页时重新读一次，首页改过的订阅也要同步
  useEffect(() => {
    if (!active) return
    setSubs(loadSubscriptions())
  }, [active])

  const list = useMemo(
    () => (cat === '全部' ? FEATURED_UPS : FEATURED_UPS.filter((u) => u.category === cat)),
    [cat],
  )
  const subscribed = useMemo(() => new Set(subs.map((s) => s.mid)), [subs])
  // 已订阅置顶，避免摘要显示 N 位却在首屏看不到一个勾
  const orderedList = useMemo(
    () => [...list].sort((a, b) => Number(subscribed.has(b.mid)) - Number(subscribed.has(a.mid))),
    [list, subscribed],
  )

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
      <PageHeader title="订阅管理" backTo="/mine" />

      <div className="am-subsum">
        <div className="am-subsum__num">
          <b>{subs.length}</b>
          <span>位 UP 主</span>
        </div>
        <button type="button" className="am-subsum__act" disabled={missingCount === 0} onClick={() => void handleSubscribeAll()}>
          {missingCount === 0 ? '已全部订阅' : '订阅全部'}
        </button>
      </div>

      <div className="am-subcats" role="tablist" aria-label="UP 主分类">
        {(['全部', ...UP_CATEGORIES] as const).map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={cat === item}
            className={`am-subcat${cat === item ? ' is-on' : ''}`}
            onClick={() => setCat(item as UpCategory | '全部')}
          >
            {item}<span aria-hidden="true">{countByCat.get(item) ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="am-sec-head">
        <h3>{cat === '全部' ? '全部 UP' : `${cat} UP`}</h3>
        <span>{list.length} 位</span>
      </div>

      <div className="am-sublist">
        {orderedList.map((up) => {
          const on = subscribed.has(up.mid)
          return (
            <div key={up.mid} className={`am-subrow${on ? ' is-on' : ''}`}>
              <img src={up.avatar} alt="" loading="lazy" />
              <div className="am-subrow__meta">
                <b>{up.name}</b>
                <span>{up.category} · {formatCount(up.fans)} 粉丝</span>
              </div>
              <button
                type="button"
                aria-pressed={on}
                aria-label={on ? `取消订阅 ${up.name}` : `订阅 ${up.name}`}
                className={`am-subrow__btn${on ? ' is-on' : ''}`}
                onClick={() => toggle(up.mid)}
              >
                {on ? <Check size={16} strokeWidth={2.6} /> : <Plus size={16} />}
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

      <div className="am-subfoot">
        <button type="button" className="am-subfoot__link" onClick={() => void handleRestoreDefault()}>
          恢复默认订阅
        </button>
      </div>

      {list.length === 0 && <div className="bl-tlmore__hint">这个分类暂时没有预置 UP。</div>}
    </Page>
  )
}
