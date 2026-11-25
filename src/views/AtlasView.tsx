import { useDeferredValue, useMemo, useState } from 'react'
import { AtlasMap } from '../components/AtlasMap'
import { Icon } from '../components/Icon'
import { MemoryCard } from '../components/MemoryCard'
import {
  prefectureProvinceIds,
  provinces,
  provincesById,
  regionData,
  regions,
  regionsById,
} from '../data/catalog'
import type { PlateAssignmentRole, PlateConfidence, PlateIssueStatus } from '../data/types'

const regionIds = new Set(regions.map((region) => region.id))
const roleLabels: Record<PlateAssignmentRole, string> = {
  primary: '主代码',
  parallel: '并行代码',
  territorial: '区域代码',
  legacy: '历史代码',
  special: '特殊代码',
}
const statusLabels: Record<PlateIssueStatus, string> = {
  open: '仍可新发',
  stopped: '停止新发',
  unknown: '新发状态待核验',
}
const confidenceLabels: Record<PlateConfidence, string> = {
  official: '官方来源',
  'credible-secondary': '可信二手来源',
  dataset: '基础数据集',
  reference: '仅供参考',
}

export function AtlasView() {
  const [selectedProvinceId, setSelectedProvinceId] = useState('330000')
  const [selectedRegionId, setSelectedRegionId] = useState('330200')
  /**
   * 检查器看的是省还是地级。
   *
   * 省级这一层不是摆设：每个省都有「性格」与「由来」，
   * 不给地方看，内容库就只剩一半。而训练页的抽题顺序由复习算法决定，
   * 想看某个省的内容只能靠碰运气——查阅页才是查得到的地方。
   */
  const [inspectLevel, setInspectLevel] = useState<'province' | 'prefecture'>('prefecture')
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLowerCase()
  const deferredQuery = useDeferredValue(normalizedQuery)
  const selectedRegion = regionsById.get(selectedRegionId)
  const selectedProvince = provincesById.get(selectedProvinceId)

  const searchResults = useMemo(() => {
    if (!deferredQuery) return []
    const provinceHits = provinces
      .filter((province) => province.name.toLowerCase().includes(deferredQuery))
      .slice(0, 3)
      .map((province) => ({
        id: province.id,
        name: province.name,
        badge: province.category,
        note: '省级',
      }))
    const regionHits = regions
      .filter((region) => {
        const haystack = [
          region.name,
          region.province,
          region.primaryPlate,
          ...region.supplementaryPlates,
        ]
          .join(' ')
          .toLowerCase()
        return haystack.includes(deferredQuery)
      })
      .slice(0, 8)
      .map((region) => ({
        id: region.id,
        name: region.name,
        badge: region.primaryPlate,
        note: region.province,
      }))
    return [...provinceHits, ...regionHits].slice(0, 9)
  }, [deferredQuery])

  const selectRegion = (id: string) => {
    const region = regionsById.get(id)
    if (!region) return
    setSelectedRegionId(id)
    setSelectedProvinceId(region.provinceId)
    setInspectLevel('prefecture')
  }

  const selectSearchResult = (id: string) => {
    if (provincesById.has(id)) {
      selectProvince(id)
    } else {
      selectRegion(id)
    }
    setQuery('')
  }

  const selectProvince = (id: string) => {
    if (!prefectureProvinceIds.includes(id)) return
    setSelectedProvinceId(id)
    setInspectLevel('province')
    const first = regions.find((region) => region.provinceId === id)
    if (first) setSelectedRegionId(first.id)
  }

  /** 从省级视图下钻到某个地级市。 */
  const drillIntoRegion = (id: string) => {
    selectRegion(id)
    setInspectLevel('prefecture')
  }

  /** 回到省级视图，看全省内容与下辖清单。 */
  const backToProvince = () => setInspectLevel('province')

  return (
    <main className="content-view atlas-view">
      <header className="view-heading atlas-view__heading">
        <div>
          <h1>全国图谱</h1>
          <p>搜索城市或车牌，随后在省内轮廓中确认它的位置。</p>
        </div>
        <div className="atlas-search">
          <Icon name="search" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="搜索城市或车牌"
            placeholder="试试“宁波”或“浙B”"
          />
          {normalizedQuery && searchResults.length ? (
            <div className="atlas-search__results" aria-label="搜索结果">
              {searchResults.map((region) => (
                <button key={region.id} type="button" onClick={() => selectSearchResult(region.id)}>
                  <span>{region.name}</span>
                  <strong>{region.badge}</strong>
                  <small>{region.note}</small>
                </button>
              ))}
            </div>
          ) : null}
          {normalizedQuery && deferredQuery === normalizedQuery && !searchResults.length ? (
            <div className="atlas-search__empty" role="status">
              没有找到“{query.trim()}”，请检查城市名或车牌代码。
            </div>
          ) : null}
        </div>
      </header>

      <div className="atlas-view__layout">
        <AtlasMap
          level="prefecture"
          selectedProvinceId={selectedProvinceId}
          targetId={selectedRegionId}
          selectedValue={null}
          revealTarget
          interactive
          interactionItemIds={regionIds}
          onSelect={selectRegion}
          onProvinceChange={selectProvince}
          forceLabels
        />
        <aside className="region-inspector">
          {inspectLevel === 'province' && selectedProvince ? (
            <>
              <span className="region-inspector__province">省级视图</span>
              <h2>{selectedProvince.name}</h2>
              <p className="region-inspector__meta">
                {selectedProvince.category} · 行政代码 {selectedProvince.id}
              </p>

              <MemoryCard content={selectedProvince.content} name={selectedProvince.name} />

              <div className="province-members">
                <span className="province-members__label">下辖地级单位</span>
                <ul>
                  {regions
                    .filter((region) => region.provinceId === selectedProvince.id)
                    .map((region) => (
                      <li key={region.id}>
                        <button type="button" onClick={() => drillIntoRegion(region.id)}>
                          <span>{region.name}</span>
                          <strong>{region.primaryPlate}</strong>
                        </button>
                      </li>
                    ))}
                </ul>
              </div>
            </>
          ) : null}

          {inspectLevel === 'prefecture' && selectedRegion ? (
            <>
              <button type="button" className="region-inspector__province" onClick={backToProvince}>
                {selectedRegion.province} · 看全省
              </button>
              <h2>{selectedRegion.name}</h2>
              <p className="region-inspector__meta">
                {selectedRegion.type} · 行政代码 {selectedRegion.id}
              </p>

              <div className="plate-card">
                <div className="plate-card__primary">
                  {selectedRegion.plateAssignments.length > 1 ? (
                    <span className="plate-card__label">主代码</span>
                  ) : null}
                  <strong className="plate-card__code">{selectedRegion.primaryPlate}</strong>
                  {(() => {
                    const primary = selectedRegion.plateAssignments.find(
                      (assignment) => assignment.code === selectedRegion.primaryPlate,
                    )
                    if (!primary) return null
                    return (
                      <span className="plate-card__provenance">
                        {confidenceLabels[primary.confidence]}
                        {primary.newIssueStatus !== 'unknown' ? ` · ${statusLabels[primary.newIssueStatus]}` : ''}
                        {primary.verifiedAt ? ` · 核验于 ${primary.verifiedAt}` : ''}
                      </span>
                    )
                  })()}
                </div>

                {selectedRegion.plateAssignments.length > 1 ? (
                  <ul className="plate-card__others">
                    {selectedRegion.plateAssignments
                      .filter((assignment) => assignment.code !== selectedRegion.primaryPlate)
                      .map((assignment) => (
                        <li key={assignment.code} className={`plate-card__other plate-card__other--${assignment.role}`}>
                          <strong>{assignment.code}</strong>
                          <span className="plate-card__role">{roleLabels[assignment.role]}</span>
                          <span className="plate-card__scope">{assignment.scope}</span>
                          {assignment.note ? (
                            <span className="plate-card__note">{assignment.note}</span>
                          ) : null}
                          <span className="plate-card__provenance">
                            {confidenceLabels[assignment.confidence]}
                            {assignment.newIssueStatus !== 'unknown' ? ` · ${statusLabels[assignment.newIssueStatus]}` : ''}
                            {assignment.verifiedAt ? ` · 核验于 ${assignment.verifiedAt}` : ''}
                          </span>
                        </li>
                      ))}
                  </ul>
                ) : null}

                <footer className="plate-card__foot">
                  {selectedRegion.plateAssignments.map((assignment) => (
                    <a key={assignment.code} href={assignment.sourceUrl} target="_blank" rel="noreferrer">
                      {assignment.code === selectedRegion.primaryPlate ? '主代码来源' : `${assignment.code} 来源`}
                      <Icon name="chevron" />
                    </a>
                  ))}
                </footer>
              </div>

              {!selectedRegion.plateTrainingEligible ? (
                <div className="training-exclusion" role="note">
                  此地代码仅作地图参考，不进入车牌记忆题。
                </div>
              ) : null}

              {selectedRegion.note ? (
                <p className="region-note"><Icon name="info" />{selectedRegion.note}</p>
              ) : null}

              <MemoryCard content={selectedRegion.content} name={selectedRegion.name} />
            </>
          ) : null}
          <div className="data-scope-note">
            <strong>地图口径</strong>
            <p>
              题库包含333个地级行政单位。直辖市、港澳台及32个省直管县级轮廓保留显示，但不混入地级题目。
            </p>
            <p>
              交互轮廓来自行政区划拓扑数据，不冒用其他标准地图的审图号。成品若公开发布，须按标准地图底稿与实际改动重新履行审核。
            </p>
            <a href={regionData.sources.standardMap} target="_blank" rel="noreferrer">自然资源部标准地图服务与审图号查询</a>
          </div>
        </aside>
      </div>
    </main>
  )
}
