import type {
  Content,
  PlateAssignment,
  PracticeMode,
  QuestionKind,
  StudyItem,
} from '../data/types'

/**
 * 一道题。
 *
 * 用 kind 判别三种作答形态，取代原先靠 options 是否为空来推断的写法：
 *   choice —— 四选一，从给定选项里挑
 *   map    —— 在地图上点出轮廓
 *   input  —— 凭记忆写出答案，由拼音模糊匹配判定
 *
 * input 形态下 options 恒为空，answer 为标准答案，输入判定在 App 层进行。
 */
export interface Question {
  mode: PracticeMode
  kind: QuestionKind
  title: string
  /**
   * 本题所指单位的名称。
   *
   * 与 title 分开：看轮廓答名称这类题，title 是「这片轮廓是哪里？」，
   * 但记忆卡片的标题必须是地名——卡片讲的是这个单位，不是这道题。
   */
  subject: string
  prompt: string
  answer: string
  options: string[]
  targetId: string
  mapInteraction: boolean
  revealTarget: boolean
  note: string
  stepLabel: string | null
  /** 记忆卡片内容。答完后展示，是这个应用真正的教学价值所在。 */
  content: Content | null
  /** 输入题的可接受答案集合（含标准答案）。 */
  acceptedAnswers?: string[]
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

/**
 * 默写题问什么、答什么。
 *
 * 有车牌的单元考车牌代码，没有车牌的（省级、县级）考地名。
 * 二者不混在一张答案表里——否则「写地名」的题会因为答案表里
 * 也有车牌而放水，「写车牌」的题也会因为答案表里也有地名而误判。
 */
function dictationTarget(item: StudyItem): { prompt: string; answer: string } {
  if (item.primaryPlate && item.plateTrainingEligible !== false) {
    return {
      prompt: `写出${item.province}${item.name}的车牌代码`,
      answer: item.primaryPlate,
    }
  }
  return {
    prompt: `写出${item.province}${item.name}的全名`,
    answer: item.name,
  }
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
  const content = item.content ?? null

  if (mode === 'map-city') {
    return {
      mode,
      kind: 'map',
      title: item.name,
      subject: item.name,
      prompt: item.level === 'province'
        ? `请在全国地图上点出${item.name}`
        : `请在${item.province}内点出${item.name}`,
      answer: item.id,
      options: [],
      targetId: item.id,
      mapInteraction: true,
      revealTarget: false,
      note,
      stepLabel,
      content,
    }
  }

  if (mode === 'shape-name') {
    return {
      mode,
      kind: 'choice',
      title: '这片轮廓是哪里？',
      subject: item.name,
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
      content,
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
      kind: 'choice',
      title: item.name,
      subject: item.name,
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
      content,
    }
  }

  if (mode === 'neighbor-recall') {
    // 邻接题：给出目标，问它接壤的同级单位中哪一个正确。
    // 选项来自拓扑计算的邻接集合，不用手写。
    const neighbors = (item.neighbors ?? [])
      .map((neighborId) => allItems.find((candidate) => candidate.id === neighborId))
      .filter((candidate): candidate is StudyItem => !!candidate)
    const answerName = neighbors[0]?.name ?? ''
    const distractorPool = allItems
      .filter((candidate) => candidate.id !== item.id)
      .filter((candidate) => !neighbors.some((neighbor) => neighbor.id === candidate.id))
      .map((candidate) => candidate.name)
    return {
      mode,
      kind: 'choice',
      title: item.name,
      subject: item.name,
      prompt: '下列哪个与它接壤？',
      answer: answerName,
      options: optionsFor(answerName, [...neighbors.map((n) => n.name), ...distractorPool], `${item.id}:${mode}`, variation),
      targetId: item.id,
      mapInteraction: false,
      revealTarget: true,
      note: note || (neighbors.length ? `它与${neighbors.map((n) => n.name).join('、')}接壤。` : ''),
      stepLabel,
      content,
    }
  }

  if (mode === 'dictation') {
    // 输入题：凭记忆写出答案，没有选项可蒙。
    // 只接受一个明确的目标，不把城市名和车牌码混进同一个答案集——
    // 混在一起会让「写地名」和「写车牌」两种题互相放水。
    const target = dictationTarget(item)
    return {
      mode,
      kind: 'input',
      title: item.name,
      subject: item.name,
      prompt: target.prompt,
      answer: target.answer,
      options: [],
      targetId: item.id,
      mapInteraction: false,
      revealTarget: true,
      note,
      stepLabel,
      content,
      acceptedAnswers: [target.answer],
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
    kind: 'choice',
    title: askedPlate,
    subject: item.name,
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
    content,
  }
}
