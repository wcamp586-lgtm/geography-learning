import type { PracticeMode } from './types'
import type { IconName } from '../components/Icon'

export type AppView = 'today' | 'atlas' | 'mistakes' | 'progress'

export const NAV_ITEMS: { id: AppView; label: string; icon: IconName }[] = [
  { id: 'today', label: '今日训练', icon: 'target' },
  { id: 'atlas', label: '全国图谱', icon: 'map' },
  { id: 'mistakes', label: '错题', icon: 'clipboard' },
  { id: 'progress', label: '进度', icon: 'trend' },
]

export const MODE_LABELS: Record<PracticeMode, string> = {
  'map-city': '地图点城市',
  'shape-name': '看轮廓答名称',
  'city-plate': '城市答车牌',
  'plate-city': '车牌答城市',
  triple: '三连问',
}

export const MODES = Object.keys(MODE_LABELS) as PracticeMode[]
