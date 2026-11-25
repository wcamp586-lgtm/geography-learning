import { useEffect, useRef, useState } from 'react'
import { matchesAccepted } from '../lib/dictation'
import { Icon } from './Icon'

interface DictationInputProps {
  /** 可接受的答案集合（含标准答案）。 */
  acceptedAnswers: string[]
  answered: boolean
  correct: boolean | null
  onAnswer: (value: string) => void
}

/**
 * 输入型作答。
 *
 * 四选一即使蒙对也会被记成答对；这里要求用户凭记忆写出，
 * 判定用拼音模糊匹配，既接受「石家庄」也接受「sjz」与「石家庄市」。
 */
export function DictationInput({
  acceptedAnswers,
  answered,
  correct,
  onAnswer,
}: DictationInputProps) {
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!answered) inputRef.current?.focus()
  }, [answered])

  const submit = () => {
    if (answered) return
    const trimmed = value.trim()
    if (!trimmed) return
    onAnswer(trimmed)
  }

  const matched = answered && correct !== null
    ? matchesAccepted(value, acceptedAnswers)
    : null

  return (
    <div className="dictation">
      <div className={`dictation__field ${answered ? (matched ? 'is-correct' : 'is-wrong') : ''}`}>
        <input
          ref={inputRef}
          type="text"
          className="dictation__input"
          value={value}
          disabled={answered}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              submit()
            }
          }}
          placeholder="写出答案"
          aria-label="输入答案"
          autoComplete="off"
          spellCheck={false}
        />
        {!answered ? (
          <button
            type="button"
            className="dictation__submit"
            onClick={submit}
            disabled={!value.trim()}
          >
            确定
          </button>
        ) : null}
      </div>

      {answered ? (
        <div
          className={`dictation__result ${matched ? 'is-correct' : 'is-wrong'}`}
          role="status"
          aria-live="polite"
        >
          <Icon name={matched ? 'check' : 'close'} />
          <span>{matched ? '答对了' : '不对，看下面的正确答案'}</span>
        </div>
      ) : (
        <p className="dictation__hint">回车提交，可输入拼音或首字母</p>
      )}
    </div>
  )
}
