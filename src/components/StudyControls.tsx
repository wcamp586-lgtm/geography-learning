import { AVAILABLE_LEVELS, LEVEL_LABELS, LEVEL_MODES, MODE_LABELS } from '../data/ui'
import { prefectureProvinceIds, provincesById } from '../data/catalog'
import type { PracticeMode, StudyLevel } from '../data/types'

interface StudyControlsProps {
  level: StudyLevel
  mode: PracticeMode
  selectedProvinceId: string
  onLevelChange: (level: StudyLevel) => void
  onModeChange: (mode: PracticeMode) => void
  onProvinceChange: (provinceId: string) => void
}

const LEVELS: StudyLevel[] = AVAILABLE_LEVELS

export function StudyControls({
  level,
  mode,
  selectedProvinceId,
  onLevelChange,
  onModeChange,
  onProvinceChange,
}: StudyControlsProps) {
  const availableModes = LEVEL_MODES[level]
  const summary = `${LEVEL_LABELS[level]} · ${MODE_LABELS[mode]}`

  return (
    <div className="study-controls">
      <details className="study-controls__mobile" aria-label="训练设置">
        <summary>
          <span>训练设置</span>
          <strong>{summary}</strong>
        </summary>
        <div className="study-controls__mobile-fields">
          <label>
            <span>学习阶段</span>
            <select
              aria-label="学习阶段"
              value={level}
              onChange={(event) => onLevelChange(event.target.value as StudyLevel)}
            >
              {LEVELS.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {LEVEL_LABELS[candidate]}
                </option>
              ))}
            </select>
          </label>

          {level !== 'province' ? (
            <label>
              <span>当前省份</span>
              <select
                aria-label="当前省份"
                value={selectedProvinceId}
                onChange={(event) => onProvinceChange(event.target.value)}
              >
                {prefectureProvinceIds.map((provinceId) => (
                  <option key={provinceId} value={provinceId}>
                    {provincesById.get(provinceId)?.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label>
            <span>训练模式</span>
            <select
              aria-label="训练模式"
              value={mode}
              onChange={(event) => onModeChange(event.target.value as PracticeMode)}
            >
              {availableModes.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {MODE_LABELS[candidate]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </details>

      <div className="study-controls__desktop">
        <div className="level-switch" role="group" aria-label="学习阶段">
          {LEVELS.map((candidate) => (
            <button
              key={candidate}
              type="button"
              className={level === candidate ? 'is-active' : ''}
              aria-pressed={level === candidate}
              onClick={() => onLevelChange(candidate)}
            >
              {LEVEL_LABELS[candidate]}
            </button>
          ))}
        </div>

        {level !== 'province' ? (
          <label className="province-select">
            <span>当前省份</span>
            <select
              aria-label="当前省份"
              value={selectedProvinceId}
              onChange={(event) => onProvinceChange(event.target.value)}
            >
              {prefectureProvinceIds.map((provinceId) => (
                <option key={provinceId} value={provinceId}>
                  {provincesById.get(provinceId)?.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="mode-tabs" role="group" aria-label="训练模式">
          {availableModes.map((candidate) => (
            <button
              key={candidate}
              type="button"
              className={mode === candidate ? 'is-active' : ''}
              aria-pressed={mode === candidate}
              onClick={() => onModeChange(candidate)}
            >
              {MODE_LABELS[candidate]}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
