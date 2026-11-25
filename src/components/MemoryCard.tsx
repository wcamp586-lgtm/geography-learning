import type { Content } from '../data/types'
import { Icon } from './Icon'

interface MemoryCardProps {
  content: Content | null
  /** 所属单位名称，作为卡片标题。 */
  name: string
  /** 旧版扁平说明（note），有内容卡片时不再单独展示。 */
  fallbackNote?: string
}

const STATUS_LABELS: Record<Content['status'], string> = {
  'verified': '已核验',
  'pending': '待核',
  'draft': '草稿',
}

/**
 * 记忆卡片。
 *
 * 层级靠容器与字重表达，不靠小标签堆：
 *   地名 → 性格 → 由来 → 地标 → 锚点 → 邻接
 * 每一段有自己的字号与间距，读者靠视觉分层就能扫读，
 * 不需要先读懂每个小标签的含义。
 */
export function MemoryCard({ content, name, fallbackNote }: MemoryCardProps) {
  if (!content) {
    if (!fallbackNote) return null
    return (
      <div className="memory-card memory-card--plain">
        <p className="memory-card__note">{fallbackNote}</p>
      </div>
    )
  }

  const hasSections =
    content.character ||
    content.etymology ||
    content.landmarks?.length ||
    content.anchors?.length ||
    content.confusables?.length

  return (
    <section className="memory-card" aria-label={`${name}的记忆卡片`}>
      <header className="memory-card__head">
        <h3 className="memory-card__title">{name}</h3>
        {content.status !== 'verified' ? (
          <span className={`memory-card__status memory-card__status--${content.status}`}>
            {STATUS_LABELS[content.status]}
          </span>
        ) : null}
      </header>

      {content.character ? (
        <p className="memory-card__character">{content.character}</p>
      ) : null}

      {content.etymology ? (
        <div className="memory-card__block">
          <span className="memory-card__label">由来</span>
          <p className="memory-card__text">{content.etymology}</p>
        </div>
      ) : null}

      {content.landmarks?.length ? (
        <div className="memory-card__block">
          <span className="memory-card__label">地标</span>
          <ul className="memory-card__list">
            {content.landmarks.map((landmark) => (
              <li key={landmark}>{landmark}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {content.anchors?.length ? (
        <div className="memory-card__block">
          <span className="memory-card__label">记忆锚点</span>
          <ul className="memory-card__list">
            {content.anchors.map((anchor) => (
              <li key={anchor}>{anchor}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {content.confusables?.length ? (
        <div className="memory-card__block">
          <span className="memory-card__label">易混</span>
          <ul className="memory-card__list memory-card__list--warn">
            {content.confusables.map((confusable) => (
              <li key={confusable}>{confusable}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {!hasSections && fallbackNote ? (
        <p className="memory-card__note">{fallbackNote}</p>
      ) : null}

      {content.sources.length ? (
        <footer className="memory-card__foot">
          <Icon name="info" />
          <span>
            {content.sources.length} 处来源
            {content.verifiedAt ? ` · 核验于 ${content.verifiedAt}` : ''}
          </span>
        </footer>
      ) : null}
    </section>
  )
}
