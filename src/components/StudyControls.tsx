import { MODES, MODE_LABELS } from '../data/ui'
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

export function StudyControls({
  level,
  mode,
  selectedProvinceId,
  onLevelChange,
  onModeChange,
  onProvinceChange,
}: StudyControlsProps) {
  const availableModes = MODES.filter(
    (candidate) => level === 'prefecture' || candidate === 'map-city' || candidate === 'shape-name',
  )
  const provinceName = provincesById.get(selectedProvinceId)?.name ?? '未选省份'

  return (
    <div className="study-controls">
      <details className="study-controls__mobile" aria-label="训练设置">
        <summary>
          <span>训练设置</span>
          <strong>
            {level === 'province' ? '省级骨架' : `${provinceName} · 地级进阶`} · {MODE_LABELS[mode]}
          </strong>
        </summary>
        <div className="study-controls__mobile-fields">
          <label>
            <span>学习阶段</span>
            <select
              aria-label="学习阶段"
              value={level}
              onChange={(event) => onLevelChange(event.target.value as StudyLevel)}
            >
              <option value="province">省级骨架</option>
              <option value="prefecture">地级进阶</option>
            </select>
          </label>

          {level === 'prefecture' ? (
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
          <button
            type="button"
            className={level === 'province' ? 'is-active' : ''}
            aria-pressed={level === 'province'}
            onClick={() => onLevelChange('province')}
          >
            省级骨架
          </button>
          <button
            type="button"
            className={level === 'prefecture' ? 'is-active' : ''}
            aria-pressed={level === 'prefecture'}
            onClick={() => onLevelChange('prefecture')}
          >
            地级进阶
          </button>
        </div>

        {level === 'prefecture' ? (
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
          {MODES.map((candidate) => {
            const disabled = level === 'province' && candidate !== 'map-city' && candidate !== 'shape-name'
            return (
              <button
                key={candidate}
                type="button"
                disabled={disabled}
                className={mode === candidate ? 'is-active' : ''}
                aria-pressed={mode === candidate}
                onClick={() => onModeChange(candidate)}
              >
                {MODE_LABELS[candidate]}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
