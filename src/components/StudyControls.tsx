import { AVAILABLE_LEVELS, LEVEL_LABELS, LEVEL_MODES, MODE_LABELS } from '../data/ui'
import { itemsForProvince, prefectureProvinceIds, provincesById } from '../data/catalog'
import { citiesWithCounties } from '../data/map'
import type { PracticeMode, StudyLevel } from '../data/types'

interface StudyControlsProps {
  level: StudyLevel
  mode: PracticeMode
  selectedProvinceId: string
  /** 县级训练时聚焦的地级市。 */
  selectedCityId: string | null
  onLevelChange: (level: StudyLevel) => void
  onModeChange: (mode: PracticeMode) => void
  onProvinceChange: (provinceId: string) => void
  onCityChange: (cityId: string | null) => void
}

const LEVELS: StudyLevel[] = AVAILABLE_LEVELS

export function StudyControls({
  level,
  mode,
  selectedProvinceId,
  selectedCityId,
  onLevelChange,
  onModeChange,
  onProvinceChange,
  onCityChange,
}: StudyControlsProps) {
  const availableModes = LEVEL_MODES[level]
  const summary = `${LEVEL_LABELS[level]} · ${MODE_LABELS[mode]}`

  /**
   * 当前省内可聚焦的地级市。
   *
   * 只列出有下辖县级单位的市——不设区的地级市（东莞、中山、儋州、
   * 嘉峪关）没有县界，选了也没有地图可画。
   */
  const cityOptions = itemsForProvince(selectedProvinceId)
    .filter((item) => citiesWithCounties.has(item.id))
    .map((item) => ({ id: item.id, name: item.name }))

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

          {level === 'county' ? (
            <label>
              <span>聚焦地级市</span>
              <select
                aria-label="聚焦地级市"
                value={selectedCityId ?? ''}
                onChange={(event) => onCityChange(event.target.value || null)}
              >
                <option value="">全省</option>
                {cityOptions.map((city) => (
                  <option key={city.id} value={city.id}>
                    {city.name}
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

        {level === 'county' ? (
          <label className="province-select">
            <span>聚焦地级市</span>
            <select
              aria-label="聚焦地级市"
              value={selectedCityId ?? ''}
              onChange={(event) => onCityChange(event.target.value || null)}
            >
              <option value="">全省</option>
              {cityOptions.map((city) => (
                <option key={city.id} value={city.id}>
                  {city.name}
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
