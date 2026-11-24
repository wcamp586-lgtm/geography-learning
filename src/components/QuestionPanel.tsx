import { useEffect } from 'react'
import type { Question } from '../lib/questions'
import { Icon } from './Icon'

interface QuestionPanelProps {
  question: Question
  selectedValue: string | null
  correct: boolean | null
  currentNumber: number
  total: number
  streakDays: number
  onAnswer: (value: string) => void
  onContinue: () => void
}

export function QuestionPanel({
  question,
  selectedValue,
  correct,
  currentNumber,
  total,
  streakDays,
  onAnswer,
  onContinue,
}: QuestionPanelProps) {
  const answered = correct !== null

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName))
      ) {
        return
      }

      if (answered && event.key === 'Enter') {
        if (
          target instanceof HTMLElement &&
          target !== document.body &&
          !target.closest('.answer-feedback button')
        ) {
          return
        }
        event.preventDefault()
        onContinue()
        return
      }

      const optionIndex = Number(event.key) - 1
      const option = question.options[optionIndex]
      if (!answered && optionIndex >= 0 && optionIndex < 4 && option) {
        event.preventDefault()
        onAnswer(option)
      }
    }

    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [answered, onAnswer, onContinue, question.options])

  return (
    <aside className="question-panel">
      <div className="question-panel__progress">
        <span>
          今日 <strong>{Math.min(currentNumber, total)}</strong> / {total}
        </span>
        <span>
          连续学习 <strong>{streakDays}</strong> 天
        </span>
      </div>
      <div className="progress-track" aria-hidden="true">
        <span style={{ width: `${total ? (currentNumber / total) * 100 : 0}%` }} />
      </div>

      <div className="question-panel__body">
        {question.stepLabel ? <span className="question-step">{question.stepLabel}</span> : null}
        <h2>{question.title}</h2>
        <p className="question-prompt" id="current-question-prompt">{question.prompt}</p>

        {question.options.length ? (
          <div className="answer-block">
            <p className="answer-shortcut-hint" aria-hidden="true">按数字键 1—4 作答</p>
            <div className="answer-list" role="group" aria-label="答案选项">
              {question.options.map((option, index) => {
                const isSelected = option === selectedValue
                const isAnswer = option === question.answer
                const state = !answered
                  ? 'idle'
                  : isAnswer
                    ? 'correct'
                    : isSelected
                      ? 'wrong'
                      : 'idle'
                return (
                  <button
                    key={option}
                    type="button"
                    className="answer-option"
                    data-state={state}
                    onClick={() => onAnswer(option)}
                    disabled={answered}
                    aria-keyshortcuts={`${index + 1}`}
                  >
                    <kbd aria-hidden="true">{index + 1}</kbd>
                    <span>{option}</span>
                    {isSelected && answered ? (
                      <span className={`answer-stamp ${correct ? 'is-correct' : 'is-wrong'}`}>
                        {correct ? '命中' : '再看'}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>
        ) : (
          <div className={`map-answer-hint ${answered ? (correct ? 'is-correct' : 'is-wrong') : ''}`}>
            <Icon name={answered ? (correct ? 'check' : 'close') : 'target'} />
            <span>
              {answered
                ? correct
                  ? '位置正确，地图已经记住这一笔。'
                  : `正确位置已用绿色标出：${question.title}`
                : '直接点击地图中的轮廓作答'}
            </span>
          </div>
        )}

        {answered ? (
          <div
            className={`answer-feedback ${correct ? 'is-correct' : 'is-wrong'}`}
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <strong>{correct ? '答对了' : `正确答案：${question.answer === question.targetId ? question.title : question.answer}`}</strong>
            <button type="button" onClick={onContinue} autoFocus aria-keyshortcuts="Enter">
              {question.stepLabel ? '下一环' : '下一题'}
              <Icon name="chevron" />
            </button>
          </div>
        ) : null}

        {question.note ? (
          <div className="question-note">
            <Icon name="info" />
            <span>{question.note}</span>
          </div>
        ) : null}
      </div>
    </aside>
  )
}
