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
}

export interface Province {
  id: string
  name: string
  category: ProvinceCategory
}

export interface SpecialRegion {
  id: string
  name: string
  provinceId: string
  kind: '省级单元' | '省直管县级单元'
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
}

export type StudyLevel = 'province' | 'prefecture'

export type PracticeMode =
  | 'map-city'
  | 'shape-name'
  | 'city-plate'
  | 'plate-city'
  | 'triple'

export interface StudyItem {
  id: string
  name: string
  level: StudyLevel
  provinceId: string
  province: string
  primaryPlate?: string
  supplementaryPlates?: string[]
  note?: string
  sourceUrl?: string
  verifiedAt?: string | null
  confidence?: Region['confidence']
  plateAssignments?: PlateAssignment[]
  plateTrainingEligible?: boolean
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
  mode: PracticeMode
}

export interface AppProgress {
  schemaVersion: 2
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
