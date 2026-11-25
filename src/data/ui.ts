import type { PracticeMode, StudyLevel } from './types'
import type { IconName } from '../components/Icon'
import { countyItems } from './catalog'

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
  'triple': '三连问',
  'neighbor-recall': '邻接题',
  'dictation': '默写',
}

export const LEVEL_LABELS: Record<StudyLevel, string> = {
  'province': '省级骨架',
  'prefecture': '地级进阶',
  'county': '县级纵深',
}

/** 各层级可用的训练模式。省级没有车牌题，县级没有车牌。 */
export const LEVEL_MODES: Record<StudyLevel, PracticeMode[]> = {
  'province': ['map-city', 'shape-name'],
  'prefecture': ['map-city', 'shape-name', 'city-plate', 'plate-city', 'triple', 'neighbor-recall', 'dictation'],
  'county': ['map-city', 'shape-name', 'neighbor-recall', 'dictation'],
}

/**
 * 实际可选的层级。
 *
 * 县级几何要到阶段 1 采集后才存在。在那之前不显示县级入口，
 * 否则用户点进去只会得到一个空训练。
 */
export const AVAILABLE_LEVELS: StudyLevel[] = countyItems.length
  ? ['province', 'prefecture', 'county']
  : ['province', 'prefecture']

export const MODES = Object.keys(MODE_LABELS) as PracticeMode[]
