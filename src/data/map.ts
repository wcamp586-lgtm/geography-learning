import topologyJson from 'cn-atlas/cn-atlas.json'
import countyGeometryJson from './county-geometry.generated.json'
import type { FeatureCollection, GeoJsonProperties, Geometry } from 'geojson'
import { feature } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'

type ChinaTopologyObjects = Record<string, GeometryCollection<GeoJsonProperties>>

const topology = topologyJson as unknown as Topology<ChinaTopologyObjects>

export const prefectureFeatures = feature(
  topology,
  topology.objects.prefectures,
) as unknown as FeatureCollection<Geometry, GeoJsonProperties>

export const provinceFeatures = feature(
  topology,
  topology.objects.provinces,
) as unknown as FeatureCollection<Geometry, GeoJsonProperties>

export const nationFeatures = feature(
  topology,
  topology.objects.nation,
) as unknown as FeatureCollection<Geometry, GeoJsonProperties>

/**
 * 县级轮廓。
 *
 * 县级几何是「全局弧 + 按市分组索引」的结构（见 build-cn-topology.mjs）：
 * 弧只存一份，各市只引用弧索引，因此总大小与逐市存储持平，
 * 却能检出跨市邻接（嘉善县与上海金山区接壤）。
 *
 * 还原时把全局弧与该市的几何拼成一个临时 Topology，
 * 再用 topojson-client 还原成 GeoJSON 轮廓。
 */
interface CountyGeometryBundle {
  type: string
  arcs: number[][] | number[][][]
  properties: GeoJsonProperties
}

const countyBundle = countyGeometryJson as unknown as {
  quantization: number
  transform?: {
    scale: [number, number]
    translate: [number, number]
  }
  arcs: number[][][]
  cities: Record<string, { geometries: CountyGeometryBundle[] }>
}

const countyFeatureCache = new Map<string, FeatureCollection<Geometry, GeoJsonProperties>>()

/** 取某个地级市下辖各县的轮廓。 */
export function countyFeaturesOf(cityId: string): FeatureCollection<Geometry, GeoJsonProperties> {
  const cached = countyFeatureCache.get(cityId)
  if (cached) return cached

  const bundle = countyBundle.cities[cityId]
  if (!bundle) {
    const empty: FeatureCollection<Geometry, GeoJsonProperties> = {
      type: 'FeatureCollection',
      features: [],
    }
    countyFeatureCache.set(cityId, empty)
    return empty
  }

  const objects = {
    counties: { type: 'GeometryCollection', geometries: bundle.geometries },
  }
  const built = feature(
    {
      type: 'Topology',
      arcs: countyBundle.arcs,
      objects,
      ...(countyBundle.transform ? { transform: countyBundle.transform } : {}),
    } as never,
    objects.counties as never,
  ) as unknown as FeatureCollection<Geometry, GeoJsonProperties>

  countyFeatureCache.set(cityId, built)
  return built
}

/** 哪些地级市有下辖县级（不设区的地级市没有）。 */
export const citiesWithCounties = new Set(Object.keys(countyBundle.cities))
