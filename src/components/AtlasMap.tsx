import { memo, useMemo, useState } from 'react'
import { geoMercator, geoPath } from 'd3-geo'
import type { Feature, FeatureCollection, GeoJsonProperties, Geometry } from 'geojson'
import { countyFeaturesOf, prefectureFeatures, provinceFeatures } from '../data/map'
import {
  prefectureProvinceIds,
  provincesById,
  specialRegions,
} from '../data/catalog'
import type { StudyLevel } from '../data/types'
import { Icon } from './Icon'

type MapFeature = Feature<Geometry, GeoJsonProperties>

interface MapSvgProps {
  features: MapFeature[]
  width: number
  height: number
  targetId: string | null
  selectedValue: string | null
  revealTarget: boolean
  showLabels: boolean
  zoom: number
  interactive: boolean
  specialIds?: ReadonlySet<string>
  interactiveIds?: ReadonlySet<string>
  callouts?: ReadonlyMap<string, { dx: number; dy: number }>
  onSelect?: (id: string) => void
  className?: string
}

const emptyIds = new Set<string>()

const microProvinceCallouts = new Map<string, { dx: number; dy: number }>([
  ['110000', { dx: -42, dy: -38 }],
  ['120000', { dx: 46, dy: 18 }],
  ['310000', { dx: 48, dy: 10 }],
  ['810000', { dx: 42, dy: 42 }],
  ['820000', { dx: -48, dy: 42 }],
])

function featureId(feature: MapFeature): string {
  return String(feature.properties?.id ?? feature.properties?.区划码 ?? '')
}

function featureName(feature: MapFeature): string {
  return String(feature.properties?.地名 ?? feature.properties?.name ?? '')
}

const MapSvg = memo(function MapSvg({
  features,
  width,
  height,
  targetId,
  selectedValue,
  revealTarget,
  showLabels,
  zoom,
  interactive,
  specialIds = emptyIds,
  interactiveIds,
  callouts,
  onSelect,
  className = '',
}: MapSvgProps) {
  const featureCollection = useMemo<FeatureCollection<Geometry, GeoJsonProperties>>(
    () => ({ type: 'FeatureCollection', features }),
    [features],
  )
  const projection = useMemo(
    () => geoMercator().fitExtent([[24, 24], [width - 24, height - 24]], featureCollection),
    [featureCollection, height, width],
  )
  const path = useMemo(() => geoPath(projection), [projection])
  const centerX = width / 2
  const centerY = height / 2

  return (
    <svg
      className={`map-svg ${className}`}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="行政区划轮廓地图"
    >
      <g transform={`translate(${centerX} ${centerY}) scale(${zoom}) translate(${-centerX} ${-centerY})`}>
        {features.map((mapFeature) => {
          const id = featureId(mapFeature)
          const name = featureName(mapFeature)
          const hasCallout = callouts?.has(id) ?? false
          const canInteract =
            interactive &&
            !hasCallout &&
            (!interactiveIds || interactiveIds.has(id))
          const isTarget = id === targetId
          const isSelected = id === selectedValue
          const answeredCorrectly = isSelected && selectedValue === targetId
          const answeredIncorrectly = isSelected && selectedValue !== targetId
          const showCorrectAfterError = !!selectedValue && isTarget && selectedValue !== targetId
          const classes = [
            'map-region',
            specialIds.has(id) ? 'map-region--special' : '',
            revealTarget && isTarget ? 'map-region--target' : '',
            answeredCorrectly ? 'map-region--correct' : '',
            answeredIncorrectly ? 'map-region--wrong' : '',
            showCorrectAfterError ? 'map-region--correct-answer' : '',
            canInteract ? 'map-region--interactive' : '',
          ]
            .filter(Boolean)
            .join(' ')

          return (
            <path
              key={id}
              d={path(mapFeature) ?? undefined}
              className={classes}
              role={canInteract ? 'button' : undefined}
              tabIndex={canInteract ? 0 : undefined}
              aria-label={name}
              onClick={() => (canInteract ? onSelect?.(id) : undefined)}
              onKeyDown={(event) => {
                if (canInteract && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault()
                  onSelect?.(id)
                }
              }}
            >
              <title>{specialIds.has(id) ? `${name}（特殊区域，不进入地级题库）` : name}</title>
            </path>
          )
        })}
        {features.map((mapFeature) => {
          const id = featureId(mapFeature)
          const name = featureName(mapFeature)
          const isTarget = id === targetId
          if (!showLabels && !(revealTarget && isTarget) && !(selectedValue && isTarget)) return null
          const [x, y] = path.centroid(mapFeature)
          if (!Number.isFinite(x) || !Number.isFinite(y)) return null
          return (
            <text
              key={`label-${id}`}
              x={x}
              y={y}
              className={`map-label ${isTarget ? 'map-label--target' : ''}`}
              aria-hidden="true"
            >
              {name.replace(/市$|地区$|自治州$|特别行政区$|省$|自治区$/, '')}
            </text>
          )
        })}
        {callouts
          ? features.map((mapFeature) => {
              const id = featureId(mapFeature)
              const callout = callouts.get(id)
              if (!callout) return null
              const name = featureName(mapFeature)
              const [anchorX, anchorY] = path.centroid(mapFeature)
              if (!Number.isFinite(anchorX) || !Number.isFinite(anchorY)) return null
              const x = anchorX + callout.dx
              const y = anchorY + callout.dy
              const canInteract = interactive && (!interactiveIds || interactiveIds.has(id))
              const isTarget = id === targetId
              const isSelected = id === selectedValue
              const classes = [
                'map-callout',
                revealTarget && isTarget ? 'map-callout--target' : '',
                isSelected && selectedValue === targetId ? 'map-callout--correct' : '',
                isSelected && selectedValue !== targetId ? 'map-callout--wrong' : '',
                !!selectedValue && isTarget && selectedValue !== targetId
                  ? 'map-callout--correct'
                  : '',
                canInteract ? 'map-callout--interactive' : '',
              ]
                .filter(Boolean)
                .join(' ')

              return (
                <g
                  key={`callout-${id}`}
                  className={classes}
                  role={canInteract ? 'button' : undefined}
                  tabIndex={canInteract ? 0 : undefined}
                  aria-label={canInteract ? name : undefined}
                  onClick={() => (canInteract ? onSelect?.(id) : undefined)}
                  onKeyDown={(event) => {
                    if (canInteract && (event.key === 'Enter' || event.key === ' ')) {
                      event.preventDefault()
                      onSelect?.(id)
                    }
                  }}
                >
                  <title>{name}</title>
                  <line x1={anchorX} y1={anchorY} x2={x} y2={y} aria-hidden="true" />
                  <circle className="map-callout__hit" cx={x} cy={y} r="8" aria-hidden="true" />
                  <circle className="map-callout__marker" cx={x} cy={y} r="8" aria-hidden="true" />
                </g>
              )
            })
          : null}
      </g>
    </svg>
  )
})

interface AtlasMapProps {
  level: StudyLevel
  selectedProvinceId: string
  /** 县级训练时聚焦的地级市。 */
  selectedCityId?: string | null
  targetId: string | null
  selectedValue: string | null
  revealTarget: boolean
  interactive: boolean
  onSelect: (id: string) => void
  onProvinceChange?: (id: string) => void
  forceLabels?: boolean
  interactionItemIds?: ReadonlySet<string>
}

const specialIds = new Set(specialRegions.map((region) => region.id))
const prefectureProvinceIdSet = new Set(prefectureProvinceIds)

export const AtlasMap = memo(function AtlasMap({
  level,
  selectedProvinceId,
  selectedCityId,
  targetId,
  selectedValue,
  revealTarget,
  interactive,
  onSelect,
  onProvinceChange,
  forceLabels,
  interactionItemIds,
}: AtlasMapProps) {
  const [zoom, setZoom] = useState(1)
  const [showLabels, setShowLabels] = useState(forceLabels ?? false)
  const provinceName = provincesById.get(selectedProvinceId)?.name ?? '全国'
  const provinceMapFeatures = useMemo(
    () => provinceFeatures.features as MapFeature[],
    [],
  )
  const detailFeatures = useMemo(
    () =>
      (prefectureFeatures.features as MapFeature[]).filter((mapFeature) =>
        featureId(mapFeature).startsWith(selectedProvinceId.slice(0, 2)),
      ),
    [selectedProvinceId],
  )

  /**
   * 县级轮廓。
   *
   * 县级几何按地级市分组存储，地图只取当前聚焦的那一组，
   * 避免一次性解析全部 7.4 MB。
   */
  const countyMapFeatures = useMemo(() => {
    if (level !== 'county' || !selectedCityId) return []
    return countyFeaturesOf(selectedCityId).features as MapFeature[]
  }, [level, selectedCityId])

  const isCounty = level === 'county' && countyMapFeatures.length > 0
  const mapTitle = level === 'province'
    ? '全国省级轮廓'
    : isCounty
      ? `${provincesById.get(selectedProvinceId)?.name ?? ''}县级轮廓`
      : provinceName
  const mapCaption = level === 'province'
    ? '34 个省级单位'
    : isCounty
      ? `${countyMapFeatures.length} 个县级单位`
      : '省内地级单位与特殊区域'

  const handleZoom = (direction: number) => {
    setZoom((current) => Math.min(1.8, Math.max(0.8, current + direction * 0.2)))
  }

  return (
    <section
      className="atlas-map"
      aria-label="地图训练区"
      aria-describedby={onProvinceChange ? undefined : 'current-question-prompt'}
    >
      <div className="atlas-map__topline">
        <div>
          <strong>{mapTitle}</strong>
          <span>{mapCaption}</span>
        </div>
        <button
          type="button"
          className={`map-text-toggle ${showLabels ? 'is-active' : ''}`}
          onClick={() => setShowLabels((value) => !value)}
          aria-pressed={showLabels}
        >
          <Icon name="labels" />
          {showLabels ? '隐藏名称' : '显示名称'}
        </button>
      </div>

      <div className={`atlas-map__canvas ${level !== 'province' ? 'is-split' : ''}`}>
        {level !== 'province' ? (
          <div className="atlas-map__overview">
            <MapSvg
              features={provinceMapFeatures}
              width={380}
              height={600}
              targetId={selectedProvinceId}
              selectedValue={null}
              revealTarget
              showLabels={false}
              zoom={1}
              interactive={!!onProvinceChange}
              interactiveIds={prefectureProvinceIdSet}
              onSelect={onProvinceChange}
              className="map-svg--overview"
            />
            <div className="overview-caption">全国位置</div>
          </div>
        ) : null}
        <div className="atlas-map__detail">
          <MapSvg
            features={isCounty ? countyMapFeatures : level === 'province' ? provinceMapFeatures : detailFeatures}
            width={level === 'province' ? 1000 : 720}
            height={650}
            targetId={targetId}
            selectedValue={selectedValue}
            revealTarget={revealTarget}
            showLabels={showLabels}
            zoom={zoom}
            interactive={interactive}
            specialIds={level === 'prefecture' ? specialIds : undefined}
            interactiveIds={interactionItemIds}
            callouts={level === 'province' ? microProvinceCallouts : undefined}
            onSelect={onSelect}
            className="map-svg--detail"
          />
        </div>

        <div className="map-zoom-controls" aria-label="地图缩放">
          <button type="button" onClick={() => handleZoom(1)} aria-label="放大地图">
            <Icon name="plus" />
          </button>
          <button type="button" onClick={() => handleZoom(-1)} aria-label="缩小地图">
            <Icon name="minus" />
          </button>
          <button type="button" onClick={() => setZoom(1)} aria-label="恢复地图比例">
            <Icon name="target" />
          </button>
        </div>
      </div>
    </section>
  )
})
