import { useDeferredValue, useMemo, useState } from 'react'
import { AtlasMap } from '../components/AtlasMap'
import { Icon } from '../components/Icon'
import {
  prefectureProvinceIds,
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
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLowerCase()
  const deferredQuery = useDeferredValue(normalizedQuery)
  const selectedRegion = regionsById.get(selectedRegionId)

  const searchResults = useMemo(() => {
    if (!deferredQuery) return []
    return regions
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
  }, [deferredQuery])

  const selectRegion = (id: string) => {
    const region = regionsById.get(id)
    if (!region) return
    setSelectedRegionId(id)
    setSelectedProvinceId(region.provinceId)
  }

  const selectSearchResult = (id: string) => {
    selectRegion(id)
    setQuery('')
  }

  const selectProvince = (id: string) => {
    if (!prefectureProvinceIds.includes(id)) return
    setSelectedProvinceId(id)
    const first = regions.find((region) => region.provinceId === id)
    if (first) setSelectedRegionId(first.id)
  }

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
                  <strong>{region.primaryPlate}</strong>
                  <small>{region.province}</small>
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
          {selectedRegion ? (
            <>
              <span className="region-inspector__province">{selectedRegion.province}</span>
              <h2>{selectedRegion.name}</h2>
              <p>{selectedRegion.type} · 行政代码 {selectedRegion.id}</p>
              <div className="plate-display">
                <span>主代码</span>
                <strong>{selectedRegion.primaryPlate}</strong>
              </div>
              <div className="plate-assignments" aria-label="车牌代码口径">
                {selectedRegion.plateAssignments.map((assignment) => (
                  <article className={`plate-assignment plate-assignment--${assignment.role}`} key={assignment.code}>
                    <div className="plate-assignment__heading">
                      <strong>{assignment.code}</strong>
                      <span>{roleLabels[assignment.role]}</span>
                      <span>{statusLabels[assignment.newIssueStatus]}</span>
                    </div>
                    <p>{assignment.scope}</p>
                    {assignment.note ? <p>{assignment.note}</p> : null}
                    <small>
                      {confidenceLabels[assignment.confidence]}
                      {assignment.verifiedAt ? ` · 核验于 ${assignment.verifiedAt}` : ' · 尚无逐条核验日期'}
                    </small>
                    <a href={assignment.sourceUrl} target="_blank" rel="noreferrer">
                      此代码来源 <Icon name="chevron" />
                    </a>
                  </article>
                ))}
              </div>
              {!selectedRegion.plateTrainingEligible ? (
                <div className="training-exclusion" role="note">
                  此地代码仅作地图参考，不进入车牌记忆题。
                </div>
              ) : null}
              {selectedRegion.note ? <p className="region-note"><Icon name="info" />{selectedRegion.note}</p> : null}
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
