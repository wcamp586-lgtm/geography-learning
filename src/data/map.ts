import topologyJson from 'cn-atlas/cn-atlas.json'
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
