import type { ReactNode } from 'react'

/**
 * 设置子页的分组卡片：标题 + cell 行容器。
 * 子页不再套 Accordion，整块卡片直接展示；样式见 audit-settings.css。
 */
export function SettingsCard({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="bl-set-card">
      {title ? <h2 className="bl-set-card__t">{title}</h2> : null}
      <div className="bl-set-card__b">{children}</div>
    </section>
  )
}
