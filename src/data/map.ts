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
 * 县级几何按市分组存储（见 build-cn-topology.mjs），
 * 地图进入某个市时只取用那一组，避免一次性解析 7.4 MB。
 * 每组是独立的 TopoJSON，用 topojson-client 还原成 GeoJSON 轮廓。
 */
interface CountyGeometryBundle {
  arcs: number[][][]
  transform?: {
    scale: [number, number]
    translate: [number, number]
  }
  geometries: {
    type: string
    arcs: number[][] | number[][][]
    properties: GeoJsonProperties
  }[]
}

const countyBundle = countyGeometryJson as unknown as {
  quantization: number
  cities: Record<string, CountyGeometryBundle>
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

  const built = feature(
    {
      type: 'Topology',
      arcs: bundle.arcs,
      objects: { counties: { type: 'GeometryCollection', geometries: bundle.geometries } },
      ...(bundle.transform ? { transform: bundle.transform } : {}),
    } as never,
    { type: 'GeometryCollection', geometries: bundle.geometries } as never,
  ) as unknown as FeatureCollection<Geometry, GeoJsonProperties>

  countyFeatureCache.set(cityId, built)
  return built
}

/** 哪些地级市有下辖县级（不设区的地级市没有）。 */
export const citiesWithCounties = new Set(Object.keys(countyBundle.cities))
