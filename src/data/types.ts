export type RegionType = '地级市' | '地区' | '自治州' | '盟'
export type ProvinceCategory = '省' | '自治区' | '直辖市' | '特别行政区'

export type PlateAssignmentRole = 'primary' | 'parallel' | 'territorial' | 'legacy' | 'special'
export type PlateIssueStatus = 'open' | 'stopped' | 'unknown'
export type PlateConfidence = 'official' | 'credible-secondary' | 'dataset' | 'reference'

export interface PlateAssignment {
  code: string
  role: PlateAssignmentRole
  scope: string
  newIssueStatus: PlateIssueStatus
  note: string
  sourceUrl: string
  verifiedAt: string | null
  confidence: PlateConfidence
}

export interface Region {
  id: string
  name: string
  type: RegionType
  provinceId: string
  province: string
  primaryPlate: string
  supplementaryPlates: string[]
  plateAssignments: PlateAssignment[]
  note: string
  sourceUrl: string
  verifiedAt: string | null
  confidence: PlateConfidence
  plateTrainingEligible: boolean
  /** 邻接的同级单位 id，由拓扑精确计算，不手写。 */
  neighbors?: string[]
  /** 几何中心 [经度, 纬度]，用于校验记忆锚点里的方位。 */
  centroid?: [number, number] | null
  /** 该单位承载的内容，见 Content。 */
  content?: Content
}

export interface Province {
  id: string
  name: string
  category: ProvinceCategory
  /** 地理邻接的省级单位 id，由地级邻接推得。 */
  neighbors?: string[]
  /** 下辖的地级单位 id。 */
  members?: string[]
  /** 几何中心 [经度, 纬度]，用于校验记忆锚点里的方位。 */
  centroid?: [number, number] | null
  /** 该单位承载的内容，见 Content。 */
  content?: Content
}

export interface SpecialRegion {
  id: string
  name: string
  provinceId: string
  kind: '省级单元' | '省直管县级单元'
}

export interface CountyRecord {
  id: string
  name: string
  provinceId: string
  province: string
  prefectureId: string
  prefecture: string
  type: string
  /** 岛屿与飞地型政区没有陆上邻居，属地理事实。 */
  isolated: boolean
  neighbors: string[]
  /** 几何中心 [经度, 纬度]，用于校验记忆锚点里的方位。 */
  centroid?: [number, number] | null
}

export interface RegionData {
  schemaVersion: number
  datasetVersion: string
  generatedAt: string
  sourceRetrievedAt: string
  sources: Record<string, string>
  summary: Record<string, number>
  provinces: Province[]
  regions: Region[]
  specialRegions: SpecialRegion[]
  /** 县级条目。阶段 1 采集后填充。 */
  counties?: CountyRecord[]
}

export type StudyLevel = 'province' | 'prefecture' | 'county'

export type PracticeMode =
  | 'map-city'
  | 'shape-name'
  | 'city-plate'
  | 'plate-city'
  | 'triple'
  | 'neighbor-recall'
  | 'dictation'

/**
 * 题目形态。
 *
 * 选择题与地图题是「从给定选项里挑」，输入题是「凭记忆写出」——
 * 后者才是真正的主动回忆。四选一即使蒙对也会被记成答对，
 * 因此输入题是记忆效率上的质变，不是同一题型的另一种画法。
 */
export type QuestionKind = 'choice' | 'map' | 'input'

export interface StudyItem {
  id: string
  name: string
  level: StudyLevel
  provinceId: string
  province: string
  /** 上级地级单位。县级单元用它确定归属与地图范围。 */
  prefectureId?: string
  prefecture?: string
  primaryPlate?: string
  supplementaryPlates?: string[]
  note?: string
  sourceUrl?: string
  verifiedAt?: string | null
  confidence?: Region['confidence']
  plateAssignments?: PlateAssignment[]
  plateTrainingEligible?: boolean
  /** 邻接的同级单位 id，由拓扑精确计算，不手写。 */
  neighbors?: string[]
  /** 几何中心 [经度, 纬度]，用于校验记忆锚点里的方位。 */
  centroid?: [number, number] | null
  /** 该单位承载的内容，见 Content。 */
  content?: Content
}

export interface ContentSource {
  url: string
  note: string
  /**
   * 来源中支撑本条内容的原文片段。
   *
   * 带着它，来源就不再是一个「看起来像回事的链接」，而是可以逐句核对的
   * 凭据：核验脚本打开页面，确认这些字确实写在页面上。
   * 页面改了、话被删了，门禁就会失败。
   */
  keywords?: string[]
}

/**
 * 记忆锚点的种类。
 *
 *   position —— 它在省内的位置（东南角、北端……）
 *   neighbor  —— 它与谁接壤
 *   shape    —— 它的轮廓特征
 */
export type AnchorKind = 'position' | 'neighbor' | 'shape'

/** 八方位。 */
export type Direction =
  | 'north'
  | 'northeast'
  | 'east'
  | 'southeast'
  | 'south'
  | 'southwest'
  | 'west'
  | 'northwest'

/**
 * 一条记忆锚点。
 *
 * 锚点是内容里最容易被编造的部分——「北邻苏州」听起来合理，
 * 但苏州可能在它西南边。因此锚点带结构化字段：
 * neighbor 指明依赖哪个邻接单位，direction 指明方位，
 * 门禁拿拓扑与形心逐条比对。
 */
export interface ContentAnchor {
  /** 面向记忆的短句。 */
  text: string
  kind: AnchorKind
  /** 依赖的邻接单位 id。门禁会比对拓扑计算结果。 */
  neighbor?: string
  /** 相对方向。门禁会比对形心方位。 */
  direction?: Direction
}

/**
 * 一个行政单位的内容。
 *
 * 事实性字段（etymology、landmarks）必须有来源才可标为已核验；
 * 找不到可靠来源时 status 保持 pending，界面上与已核内容区分显示，
 * 不把未经核验的结论表述为定论。
 */
export type ContentStatus = 'verified' | 'pending' | 'draft'

export interface Content {
  /** 性格：在区域中的角色与气质 */
  character?: string
  /** 名称由来 */
  etymology?: string
  /** 地标：可视觉化的记忆锚 */
  landmarks?: string[]
  /** 记忆锚点：与方位、邻接结合 */
  anchors?: ContentAnchor[]
  /** 易混对象 */
  confusables?: string[]
  /**
   * 正文提到的行政区名。
   *
   * 显式列出，而不是靠正则从散文里猜——猜出来的候选里混着
   * 「城市」「景区」这类普通名词，误报太多反而没人看。
   * 列出来的是承诺：这些名字必须在名录里（或在历史地名白名单里）。
   */
  mentions?: string[]
  sources: ContentSource[]
  verifiedAt: string | null
  status: ContentStatus
}

export interface CardProgress {
  stage: number
  dueAt: string
  attempts: number
  correct: number
  lapses: number
  responseMsTotal: number
  consecutiveSessions: number
  lastCorrectDate: string | null
  lastAnsweredAt: string | null
  lastAnswerCorrect: boolean | null
}

export type TaskReason = 'new' | 'due' | 'relearn' | 'manual'

export interface AnswerHistory {
  cardKey: string
  date: string
  correct: boolean
  reason: TaskReason
  responseMs: number
}

export interface DailyProgress {
  attempts: number
  correct: number
  seconds: number
}

export interface ProgressSettings {
  level: StudyLevel
  selectedProvinceId: string
  /** 县级训练时聚焦的地级市，决定地图渲染哪一组县界。 */
  selectedCityId: string | null
  mode: PracticeMode
}

export interface AppProgress {
  schemaVersion: 3
  appVersion: string
  datasetVersion: string
  contentRevision: string
  cards: Record<string, CardProgress>
  history: AnswerHistory[]
  daily: Record<string, DailyProgress>
  streakDays: number
  lastStudyDate: string | null
  settings: ProgressSettings
}

export interface SessionTask {
  itemId: string
  level: StudyLevel
  mode: PracticeMode
  reason: TaskReason
}

export interface SessionPlan {
  tasks: SessionTask[]
  reviewCount: number
  newCount: number
  newCardsPaused: boolean
  dailyNewLimitReached: boolean
  dailyProvinceLocked: boolean
  reviewAccuracy: number | null
}
