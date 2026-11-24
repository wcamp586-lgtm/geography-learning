import type { PlateAssignment, PracticeMode, StudyItem } from '../data/types'

export interface Question {
  mode: PracticeMode
  title: string
  prompt: string
  answer: string
  options: string[]
  targetId: string
  mapInteraction: boolean
  revealTarget: boolean
  note: string
  stepLabel: string | null
}

function hash(value: string): number {
  let result = 0
  for (let index = 0; index < value.length; index += 1) {
    result = (result * 31 + value.charCodeAt(index)) >>> 0
  }
  return result
}

function rotate<T>(items: T[], offset: number): T[] {
  if (!items.length) return []
  const normalized = offset % items.length
  return [...items.slice(normalized), ...items.slice(0, normalized)]
}

function optionsFor(answer: string, candidates: string[], seed: string, variation: number): string[] {
  const unique = Array.from(new Set(candidates)).filter((candidate) => candidate !== answer)
  const distractors = rotate(unique, hash(seed) + variation * 3).slice(0, 3)
  const padded = [...distractors]
  while (padded.length < 3 && unique.length) padded.push(unique[padded.length % unique.length])
  return rotate(Array.from(new Set([answer, ...padded])), hash(`${seed}:answer`) + variation)
}

const plateRoleLabels: Record<PlateAssignment['role'], string> = {
  primary: '主代码',
  parallel: '并行代码',
  territorial: '地域代码',
  legacy: '历史代码',
  special: '特殊代码',
}

export function effectiveMode(mode: PracticeMode, tripleStep: number): PracticeMode {
  if (mode !== 'triple') return mode
  return (['plate-city', 'city-plate', 'map-city'] as const)[tripleStep] ?? 'map-city'
}

export function buildQuestion(
  item: StudyItem,
  allItems: StudyItem[],
  selectedMode: PracticeMode,
  tripleStep: number,
  variation = 0,
): Question {
  const mode = effectiveMode(selectedMode, tripleStep)
  const sameProvince = allItems.filter((candidate) => candidate.provinceId === item.provinceId)
  const stepLabel = selectedMode === 'triple' ? `第 ${tripleStep + 1} 环 / 3` : null
  const note = item.note ||
    (item.supplementaryPlates?.length
      ? `${item.primaryPlate}为主代码；${item.supplementaryPlates.join('、')}为补充代码。`
      : '')

  if (mode === 'map-city') {
    return {
      mode,
      title: item.name,
      prompt: item.level === 'province' ? `请在全国地图上点出${item.name}` : `请在${item.province}内点出${item.name}`,
      answer: item.id,
      options: [],
      targetId: item.id,
      mapInteraction: true,
      revealTarget: false,
      note,
      stepLabel,
    }
  }

  if (mode === 'shape-name') {
    return {
      mode,
      title: '这片轮廓是哪里？',
      prompt: item.level === 'province' ? '观察高亮的省级轮廓' : `观察${item.province}内高亮的轮廓`,
      answer: item.name,
      options: optionsFor(
        item.name,
        (item.level === 'province' ? allItems : sameProvince).map((candidate) => candidate.name),
        `${item.id}:${mode}`,
        variation,
      ),
      targetId: item.id,
      mapInteraction: false,
      revealTarget: true,
      note,
      stepLabel,
    }
  }

  if (mode === 'city-plate') {
    const fallbackCandidates = allItems
      .map((candidate) => candidate.primaryPlate)
      .filter((plate): plate is string => !!plate)
    const localCandidates = sameProvince
      .map((candidate) => candidate.primaryPlate)
      .filter((plate): plate is string => !!plate)
    return {
      mode,
      title: item.name,
      prompt: '选择它的主车牌代码',
      answer: item.primaryPlate ?? '',
      options: optionsFor(
        item.primaryPlate ?? '',
        localCandidates.length >= 4 ? localCandidates : fallbackCandidates,
        `${item.id}:${mode}`,
        variation,
      ),
      targetId: item.id,
      mapInteraction: false,
      revealTarget: true,
      note,
      stepLabel,
    }
  }

  const assignments = item.plateAssignments?.length
    ? item.plateAssignments
    : item.primaryPlate
      ? [{
          code: item.primaryPlate,
          role: 'primary' as const,
          scope: item.province,
          newIssueStatus: 'unknown' as const,
          note: '',
          sourceUrl: item.sourceUrl ?? '',
          verifiedAt: item.verifiedAt ?? null,
          confidence: item.confidence ?? 'dataset' as const,
        }]
      : []
  const askedAssignment = assignments[variation % Math.max(1, assignments.length)]
  const askedPlate = askedAssignment?.code ?? item.primaryPlate ?? ''
  const recognitionNote = askedAssignment && askedAssignment.role !== 'primary'
    ? `${askedPlate}为${plateRoleLabels[askedAssignment.role]}：${askedAssignment.scope}。${askedAssignment.note}`.trim()
    : note

  return {
    mode,
    title: askedPlate,
    prompt: '这块车牌来自哪个地级单位？',
    answer: item.name,
    options: optionsFor(
      item.name,
      sameProvince.length >= 4 ? sameProvince.map((candidate) => candidate.name) : allItems.map((candidate) => candidate.name),
      `${item.id}:${mode}`,
      variation,
    ),
    targetId: item.id,
    mapInteraction: false,
    revealTarget: false,
    note: recognitionNote,
    stepLabel,
  }
}
