import { Icon } from '../components/Icon'
import { getItem } from '../data/catalog'
import { MODE_LABELS } from '../data/ui'
import type { AppProgress, PracticeMode, StudyLevel } from '../data/types'
import { isActiveMistake } from '../lib/progress'

interface MistakesViewProps {
  progress: AppProgress
  onPractice: (level: StudyLevel, mode: PracticeMode, itemId: string) => void
}

export function MistakesView({ progress, onPractice }: MistakesViewProps) {
  const mistakes = Object.entries(progress.cards)
    .filter(([, card]) => isActiveMistake(card))
    .sort((left, right) => right[1].lapses - left[1].lapses)

  return (
    <main className="content-view mistakes-view">
      <header className="view-heading">
        <div>
          <h1>错题</h1>
          <p>错题不是污点，是地图上尚未钉牢的坐标。</p>
        </div>
        <span className="view-count">{mistakes.length} 张待加固</span>
      </header>

      {mistakes.length ? (
        <div className="mistake-list">
          {mistakes.map(([key, card]) => {
            const [level, mode, itemId] = key.split(':') as [StudyLevel, PracticeMode, string]
            const item = getItem(level, itemId)
            if (!item) return null
            const accuracy = card.attempts ? Math.round((card.correct / card.attempts) * 100) : 0
            return (
              <article key={key} className="mistake-row">
                <div className="mistake-row__mark"><Icon name="close" /></div>
                <div>
                  <h2>{item.name}</h2>
                  <p>{MODE_LABELS[mode]} · {item.province}</p>
                </div>
                <dl>
                  <div><dt>失误</dt><dd>{card.lapses}</dd></div>
                  <div><dt>正确率</dt><dd>{accuracy}%</dd></div>
                  <div><dt>下次复习</dt><dd>{new Date(card.dueAt).toLocaleDateString('zh-CN')}</dd></div>
                </dl>
                <button type="button" onClick={() => onPractice(level, mode, itemId)}>
                  练这个
                  <Icon name="chevron" />
                </button>
              </article>
            )
          })}
        </div>
      ) : (
        <div className="empty-state">
          <Icon name="check" />
          <h2>还没有错题</h2>
          <p>完成几轮训练后，这里会自动收拢需要加固的城市。</p>
        </div>
      )}
    </main>
  )
}
