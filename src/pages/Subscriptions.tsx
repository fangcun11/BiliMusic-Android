import { useMemo, useState } from 'react'
import { Check, Plus } from 'lucide-react'
import { DEFAULT_SUBSCRIBED_MIDS, FEATURED_UPS, UP_CATEGORIES, type UpCategory } from '@/data/musicUps'
import { loadSubscriptions, subscribeAll, toggleSubscription, type Subscription } from '@/services/subscriptions'
import { Page, PageHeader } from '@/components/bili/ui'
import { formatCount } from '@/utils/format'

export default function Subscriptions() {
  const [subs, setSubs] = useState<Subscription[]>(() => loadSubscriptions())
  const [cat, setCat] = useState<UpCategory | '全部'>('全部')

  const list = useMemo(
    () => (cat === '全部' ? FEATURED_UPS : FEATURED_UPS.filter((u) => u.category === cat)),
    [cat],
  )
  const subscribed = useMemo(() => new Set(subs.map((s) => s.mid)), [subs])

  const toggle = (mid: number) => setSubs((prev) => toggleSubscription(prev, mid))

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
            <i>{item === '全部' ? FEATURED_UPS.length : FEATURED_UPS.filter((u) => u.category === item).length}</i>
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

      <div className="bl-subpage__acts">
        <button
          type="button"
          className="bl-btn"
          onClick={() => setSubs(subscribeAll(subs, FEATURED_UPS.map((u) => u.mid)))}
        >
          全部订阅（{FEATURED_UPS.length} 位）
        </button>
        <button
          type="button"
          className="bl-btn bl-btn--ghost"
          onClick={() => setSubs(subscribeAll([], DEFAULT_SUBSCRIBED_MIDS))}
        >
          恢复默认
        </button>
      </div>

      {list.length === 0 && <div className="bl-tlmore__hint">这个分类暂时没有预置 UP。</div>}
    </Page>
  )
}
