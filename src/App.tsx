import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { AtlasMap } from './components/AtlasMap'
import { Icon } from './components/Icon'
import { Navigation } from './components/Navigation'
import { QuestionPanel } from './components/QuestionPanel'
import { StudyControls } from './components/StudyControls'
import {
  getItem,
  itemsForLevel,
  provincesById,
} from './data/catalog'
import { MODE_LABELS, type AppView } from './data/ui'
import type {
  AppProgress,
  PracticeMode,
  SessionPlan,
  SessionTask,
  StudyItem,
  StudyLevel,
} from './data/types'
import { useProgress } from './hooks/useProgress'
import {
  elapsedClockMs,
  makeClock,
  observeClockVisibility,
  resolveStudySettings,
  type TaskClock,
} from './lib/app-runtime'
import {
  activeMistakeCount,
  buildSessionPlan,
  cardKey,
  createImportPreview,
  exportProgress,
  importProgress,
  recordAnswer,
  type ImportPreview,
} from './lib/progress'
import { buildQuestion } from './lib/questions'
import { matchesAccepted } from './lib/dictation'
import { AtlasView } from './views/AtlasView'
import { MistakesView } from './views/MistakesView'
import { ProgressView } from './views/ProgressView'

interface ActiveSession extends SessionPlan {
  index: number
}

const PLATE_MODES = new Set<PracticeMode>(['city-plate', 'plate-city', 'triple'])

/**
 * 当前范围内可训练的单元。
 *
 * 省级是全国 34 个；地级是所选省下的地级单位；
 * 县级聚焦到所选市，未选市时退回整省。
 */
function eligibleItems(
  level: StudyLevel,
  provinceId: string,
  cityId: string | null,
  mode: PracticeMode,
): StudyItem[] {
  const items = itemsForLevel(level)
  let scoped = items
  if (level !== 'province') {
    scoped = items.filter((item) => item.provinceId === provinceId)
  }
  if (level === 'county' && cityId) {
    const inCity = scoped.filter((item) => item.prefectureId === cityId)
    // 选中的市若没有县级数据（不设区的地级市），退回整省。
    if (inCity.length) scoped = inCity
  }
  // 车牌题只对有车牌且未被排除的单元开放。
  return PLATE_MODES.has(mode)
    ? scoped.filter((item) => item.plateTrainingEligible !== false && !!item.primaryPlate)
    : scoped
}

function createSession(
  progress: AppProgress,
  level: StudyLevel,
  mode: PracticeMode,
  provinceId: string,
  cityId: string | null,
  focusedItemId?: string,
): ActiveSession {
  if (focusedItemId) {
    return {
      tasks: [{ itemId: focusedItemId, level, mode, reason: 'relearn' }],
      reviewCount: 1,
      newCount: 0,
      newCardsPaused: false,
      dailyNewLimitReached: false,
      dailyProvinceLocked: false,
      reviewAccuracy: null,
      index: 0,
    }
  }
  const plan = buildSessionPlan(
    progress,
    eligibleItems(level, provinceId, cityId, mode),
    level,
    mode,
  )
  return { ...plan, index: 0 }
}

export function App() {
  const {
    ready,
    progress,
    setProgress,
    replaceProgress,
    storageHealth,
    vaultOverview,
    notice,
    clearNotice,
    restoreBackup,
    restoreBackupById,
    refreshVault,
    recordOperation,
    openDataFolder,
    exportRecoveryBundle,
    startFreshAfterFailure,
  } = useProgress()
  const [view, setView] = useState<AppView>('today')
  const [session, setSession] = useState<ActiveSession>(() =>
    createSession(
      progress,
      progress.settings.level,
      progress.settings.mode,
      progress.settings.selectedProvinceId,
      progress.settings.selectedCityId,
    ),
  )
  const [tripleStep, setTripleStep] = useState(0)
  const [tripleHadError, setTripleHadError] = useState(false)
  const [selectedValue, setSelectedValue] = useState<string | null>(null)
  const [answerCorrect, setAnswerCorrect] = useState<boolean | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [pendingImport, setPendingImport] = useState<ImportPreview | null>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const importDialogRef = useRef<HTMLElement>(null)
  const taskClockRef = useRef<TaskClock>(makeClock())
  const sessionHydratedRef = useRef(false)

  const { level, mode, selectedProvinceId, selectedCityId } = progress.settings
  const currentTask = session.tasks[session.index]
  const currentItem = currentTask ? getItem(currentTask.level, currentTask.itemId) : undefined
  const allQuestionItems = useMemo(
    () => eligibleItems(level, selectedProvinceId, selectedCityId, mode),
    [level, mode, selectedProvinceId, selectedCityId],
  )
  const questionVariation = currentTask
    ? progress.cards[cardKey(currentTask.level, currentTask.mode, currentTask.itemId)]?.attempts ?? 0
    : 0
  const question = useMemo(
    () => (currentItem
      ? buildQuestion(currentItem, allQuestionItems, mode, tripleStep, questionVariation)
      : null),
    [allQuestionItems, currentItem, mode, questionVariation, tripleStep],
  )

  useEffect(() => {
    return observeClockVisibility(() => taskClockRef.current)
  }, [])

  useEffect(() => {
    if (!pendingImport) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    importDialogRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setPendingImport(null)
        return
      }
      if (event.key !== 'Tab' || !importDialogRef.current) return
      const focusable = [...importDialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled])')]
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      previousFocus?.focus()
    }
  }, [pendingImport])

  useEffect(() => {
    if (!statusMessage && !notice) return
    if (storageHealth.status === 'blocked' || storageHealth.status === 'error') return
    const timeoutId = window.setTimeout(() => {
      setStatusMessage(null)
      clearNotice()
    }, 8_000)
    return () => window.clearTimeout(timeoutId)
  }, [clearNotice, notice, statusMessage, storageHealth.status])

  useEffect(() => {
    if (!ready || sessionHydratedRef.current) return
    sessionHydratedRef.current = true
    setSession(
      createSession(
        progress,
        progress.settings.level,
        progress.settings.mode,
        progress.settings.selectedProvinceId,
        progress.settings.selectedCityId,
      ),
    )
    setSelectedValue(null)
    setAnswerCorrect(null)
    setTripleStep(0)
    setTripleHadError(false)
    taskClockRef.current = makeClock()
  }, [progress, ready])

  if (!ready) {
    return (
      <main className="vault-loading" role="status" aria-live="polite">
        <Icon name="compass" />
        <h1>正在打开你的学习记忆</h1>
        <p>连接电脑数据文件，核对进度与操作日志……</p>
      </main>
    )
  }

  const resetQuestionState = () => {
    setSelectedValue(null)
    setAnswerCorrect(null)
    setTripleStep(0)
    setTripleHadError(false)
    taskClockRef.current = makeClock()
  }

  const elapsedTaskMs = () => {
    return elapsedClockMs(taskClockRef.current)
  }

  const applyStudySettings = (
    nextLevel: StudyLevel,
    nextMode: PracticeMode,
    nextProvinceId: string,
    nextCityId: string | null = selectedCityId,
  ) => {
    const nextSettings = resolveStudySettings(
      progress.settings,
      nextLevel,
      nextMode,
      nextProvinceId,
      nextCityId,
    )
    if (!nextSettings) return

    const nextProgress: AppProgress = {
      ...progress,
      settings: nextSettings,
    }
    setProgress(nextProgress, {
      kind: 'settings-changed',
      details: {
        level: nextSettings.level,
        mode: nextSettings.mode,
        modeLabel: MODE_LABELS[nextSettings.mode],
        provinceId: nextSettings.selectedProvinceId,
        provinceName: provincesById.get(nextSettings.selectedProvinceId)?.name ?? '全国',
        cityId: nextSettings.selectedCityId ?? '',
      },
    })
    setSession(
      createSession(
        nextProgress,
        nextSettings.level,
        nextSettings.mode,
        nextSettings.selectedProvinceId,
        nextSettings.selectedCityId,
      ),
    )
    resetQuestionState()
  }

  const handleLevelChange = (nextLevel: StudyLevel) => {
    // 切层级时回到该层级的首选模式：省级练位置，地级练车牌，县级练纵深。
    const nextMode: PracticeMode = nextLevel === 'prefecture'
      ? 'city-plate'
      : nextLevel === 'county'
        ? 'map-city'
        : 'map-city'
    applyStudySettings(nextLevel, nextMode, selectedProvinceId)
  }

  const handleAnswer = (value: string) => {
    if (!question || answerCorrect !== null) return
    // 输入题用拼音模糊匹配判定，其余为精确匹配。
    const correct = question.kind === 'input'
      ? matchesAccepted(value, question.acceptedAnswers ?? [question.answer])
      : value === question.answer
    setSelectedValue(value)
    setAnswerCorrect(correct)
    if (!correct) setTripleHadError(true)
  }

  const finishTask = (task: SessionTask, correct: boolean) => {
    const responseMs = elapsedTaskMs()
    const item = getItem(task.level, task.itemId)
    const nextProgress = recordAnswer(progress, task, correct, responseMs)
    setProgress(nextProgress, {
      kind: 'answer-recorded',
      details: {
        itemId: task.itemId,
        itemName: item?.name ?? task.itemId,
        provinceName: item?.province ?? '',
        mode: task.mode,
        modeLabel: MODE_LABELS[task.mode],
        taskReason: task.reason,
        correct,
        responseMs: Math.round(responseMs),
      },
    })
    setSession((current) => {
      const futureTasks = current.tasks.slice(current.index + 1)
      const alreadyQueued = futureTasks.some(
        (candidate) => candidate.itemId === task.itemId && candidate.mode === task.mode,
      )
      const shouldRelearn = !alreadyQueued && (!correct || task.reason === 'new')
      const tasks = shouldRelearn
        ? [...current.tasks, { ...task, reason: 'relearn' as const }]
        : current.tasks
      return { ...current, tasks, index: current.index + 1 }
    })
    resetQuestionState()
  }

  const handleContinue = () => {
    if (!currentTask || answerCorrect === null) return
    if (mode === 'triple' && tripleStep < 2) {
      setTripleStep((step) => step + 1)
      setSelectedValue(null)
      setAnswerCorrect(null)
      return
    }
    finishTask(currentTask, mode === 'triple' ? !tripleHadError && answerCorrect : answerCorrect)
  }

  const restartSession = () => {
    setSession(createSession(progress, level, mode, selectedProvinceId, selectedCityId))
    resetQuestionState()
  }

  const practiceMistake = (
    nextLevel: StudyLevel,
    nextMode: PracticeMode,
    itemId: string,
  ) => {
    const item = getItem(nextLevel, itemId)
    if (!item) return
    const nextProgress = {
      ...progress,
      settings: {
        level: nextLevel,
        mode: nextMode,
        selectedProvinceId: item.provinceId,
        selectedCityId: item.prefectureId ?? null,
      },
    }
    setProgress(nextProgress, {
      kind: 'mistake-practice-started',
      details: {
        itemId,
        itemName: item.name,
        mode: nextMode,
        modeLabel: MODE_LABELS[nextMode],
      },
    })
    setSession(createSession(nextProgress, nextLevel, nextMode, item.provinceId, item.prefectureId ?? null, itemId))
    resetQuestionState()
    setView('today')
  }

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const imported = await importProgress(file)
      setPendingImport(createImportPreview(progress, imported))
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : '进度导入失败。')
      window.setTimeout(() => setStatusMessage(null), 5_000)
    } finally {
      event.target.value = ''
    }
  }

  const confirmImport = () => {
    if (!pendingImport) return
    const imported = pendingImport.progress
    replaceProgress(
      imported,
      '进度已导入；替换前后的状态都已写入电脑操作记录。',
      {
        kind: 'progress-imported',
        details: {
          attempts: Object.values(imported.cards).reduce((sum, card) => sum + card.attempts, 0),
          cards: Object.keys(imported.cards).length,
          lastStudyDate: imported.lastStudyDate,
        },
      },
    )
    setSession(
      createSession(
        imported,
        imported.settings.level,
        imported.settings.mode,
        imported.settings.selectedProvinceId,
        imported.settings.selectedCityId,
      ),
    )
    setPendingImport(null)
    resetQuestionState()
  }

  const handleRestoreBackup = async () => {
    const restored = await restoreBackup()
    if (!restored) return
    setSession(createSession(restored, restored.settings.level, restored.settings.mode, restored.settings.selectedProvinceId, restored.settings.selectedCityId))
    resetQuestionState()
  }

  const handleRestoreBackupById = async (backupId: string) => {
    if (!window.confirm('恢复这个历史版本？当前版本不会删除，也会保留在操作记录中。')) return
    const restored = await restoreBackupById(backupId)
    if (!restored) return
    setSession(createSession(restored, restored.settings.level, restored.settings.mode, restored.settings.selectedProvinceId, restored.settings.selectedCityId))
    resetQuestionState()
  }

  const handleStartFresh = async () => {
    if (!window.confirm('确认放弃当前无法读取的主进度并建立空白进度？建议先导出异常原件。')) return
    const fresh = await startFreshAfterFailure()
    if (!fresh) return
    setSession(createSession(fresh, fresh.settings.level, fresh.settings.mode, fresh.settings.selectedProvinceId, fresh.settings.selectedCityId))
    resetQuestionState()
  }

  const handleExport = () => {
    exportProgress(progress)
    recordOperation({
      kind: 'progress-exported',
      details: {
        attempts: Object.values(progress.cards).reduce((sum, card) => sum + card.attempts, 0),
        cards: Object.keys(progress.cards).length,
      },
    })
  }

  const handleViewChange = (nextView: AppView) => {
    setView(nextView)
    const labels: Record<AppView, string> = {
      today: '今日训练',
      atlas: '全国图谱',
      mistakes: '错题',
      progress: '进度与操作记忆',
    }
    recordOperation({ kind: 'view-opened', details: { view: nextView, viewLabel: labels[nextView] } })
  }

  const todayContent = question && currentItem ? (
    <main className="training-view">
      <section className="training-heading">
        <div>
          <h1>{level === 'province' ? '把省份钉在地图上' : '把城市钉在地图上'}</h1>
          <p>
            {level === 'province'
              ? `今天 ${session.reviewCount} 题到期复习，${session.newCount} 个新省级单位`
              : `${provincesById.get(selectedProvinceId)?.name ?? '当前省份'} · ${session.reviewCount} 题到期复习，${session.newCount} 个新地级单位`}
          </p>
        </div>
        <StudyControls
          level={level}
          mode={mode}
          selectedProvinceId={selectedProvinceId}
          selectedCityId={selectedCityId}
          onLevelChange={handleLevelChange}
          onModeChange={(nextMode) => applyStudySettings(level, nextMode, selectedProvinceId, selectedCityId)}
          onProvinceChange={(provinceId) => applyStudySettings(level, mode, provinceId, null)}
          onCityChange={(cityId) => applyStudySettings(level, mode, selectedProvinceId, cityId)}
        />
      </section>

      {session.newCardsPaused ? (
        <div className="review-pause-note">
          <Icon name="info" />
          最近至少5次到期复习正确率低于80%，今天暂停新增，先把旧坐标钉牢。
        </div>
      ) : null}

      <div className="training-workspace">
        <AtlasMap
          level={level}
          selectedProvinceId={selectedProvinceId}
          selectedCityId={selectedCityId}
          targetId={question.targetId}
          selectedValue={selectedValue}
          revealTarget={question.revealTarget}
          interactive={question.mapInteraction && answerCorrect === null}
          onSelect={handleAnswer}
        />
        <QuestionPanel
          question={question}
          selectedValue={selectedValue}
          correct={answerCorrect}
          currentNumber={session.index + 1}
          total={session.tasks.length}
          streakDays={progress.streakDays}
          onAnswer={handleAnswer}
          onContinue={handleContinue}
        />
      </div>

      <footer className="training-queue">
        <div><Icon name="calendar" /><span>到期复习</span><strong>{session.reviewCount}</strong></div>
        <div><Icon name="book" /><span>新单元</span><strong>{session.newCount}</strong></div>
        <div><Icon name="close" /><span>待回炉</span><strong>{activeMistakeCount(progress)}</strong></div>
      </footer>
    </main>
  ) : (
    <main className="session-complete">
      <Icon name="check" />
      <h1>
        {session.newCardsPaused
          ? '先让旧知识站稳'
          : session.dailyProvinceLocked
            ? '今天先守住一个省'
            : session.dailyNewLimitReached
              ? '今天的新坐标已经够了'
              : '今天这一组已经清空'}
      </h1>
      <p>
        {session.newCardsPaused
          ? '当前没有到期复习可做，也不会用未见题伪装成复习。明天再回来验证。'
          : session.dailyProvinceLocked
            ? '每天只引入一个省的新地级单位。可以回到今天已开始的省，或处理其他省的到期复习。'
            : session.dailyNewLimitReached
              ? '今天最多引入9个新行政单位。可以换题型巩固同一批，新的城市留到明天。'
              : '没有到期任务时不提前推进间隔；可以换一个省份或模式继续。'}
      </p>
      <StudyControls
        level={level}
        mode={mode}
        selectedProvinceId={selectedProvinceId}
        selectedCityId={selectedCityId}
        onLevelChange={handleLevelChange}
        onModeChange={(nextMode) => applyStudySettings(level, nextMode, selectedProvinceId, selectedCityId)}
        onProvinceChange={(provinceId) => applyStudySettings(level, mode, provinceId, null)}
        onCityChange={(cityId) => applyStudySettings(level, mode, selectedProvinceId, cityId)}
      />
      <button type="button" onClick={restartSession}>重新检查今日计划</button>
    </main>
  )

  const visibleMessage = statusMessage ?? notice

  return (
    <div className="app-shell">
      <Navigation
        view={view}
        onViewChange={handleViewChange}
        onExport={handleExport}
        onImportFile={handleImportFile}
        importRef={importRef}
      />

      {storageHealth.mode === 'browser' ? (
        <section className="recovery-banner recovery-banner--warning" role="alert">
          <Icon name="info" />
          <div>
            <strong>当前没有连接电脑数据保险箱</strong>
            <p>这次只会保存在浏览器。请关闭本页，改用桌面“经纬记”快捷方式打开。</p>
          </div>
          <button type="button" onClick={exportRecoveryBundle}>导出当前缓存</button>
        </section>
      ) : storageHealth.writesBlocked ? (
        <section className="recovery-banner" role="alert">
          <Icon name="info" />
          <div>
            <strong>检测到异常进度，自动保存已暂停</strong>
            <p>原始内容没有被空白进度覆盖。请先导出异常原件，或到“进度”页选择恢复与重新开始。</p>
          </div>
          <button type="button" onClick={exportRecoveryBundle}>导出异常原件</button>
          <button type="button" onClick={() => handleViewChange('progress')}>去处理</button>
        </section>
      ) : null}

      <div className="app-content">
        {view === 'today' ? todayContent : null}
        {view === 'atlas' ? <AtlasView /> : null}
        {view === 'mistakes' ? <MistakesView progress={progress} onPractice={practiceMistake} /> : null}
        {view === 'progress' ? (
          <ProgressView
            progress={progress}
            storageHealth={storageHealth}
            vaultOverview={vaultOverview}
            onExport={handleExport}
            onImport={() => importRef.current?.click()}
            onRestoreBackup={handleRestoreBackup}
            onRestoreBackupById={handleRestoreBackupById}
            onRefreshVault={() => { void refreshVault() }}
            onOpenDataFolder={() => { void openDataFolder() }}
            onExportRecovery={exportRecoveryBundle}
            onStartFresh={handleStartFresh}
          />
        ) : null}
      </div>

      {visibleMessage ? (
        <div className={`toast ${storageHealth.status === 'error' || storageHealth.status === 'blocked' ? 'toast--error' : ''}`} role={storageHealth.status === 'error' || storageHealth.status === 'blocked' ? 'alert' : 'status'}>
          <span>{visibleMessage}</span>
          <button type="button" aria-label="关闭提示" onClick={() => { setStatusMessage(null); clearNotice() }}>×</button>
        </div>
      ) : null}

      {pendingImport ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPendingImport(null)
          }}
        >
          <section ref={importDialogRef} className="import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title">
            <span className="eyebrow">导入前预览</span>
            <h2 id="import-title">确认替换当前进度？</h2>
            <p>确认后会先把当前有效状态留在回滚槽，再写入这份文件。</p>
            <dl>
              <div><dt>累计作答</dt><dd>{pendingImport.currentAttempts} → <strong>{pendingImport.incomingAttempts}</strong></dd></div>
              <div><dt>已练卡片</dt><dd>{pendingImport.currentCards} → <strong>{pendingImport.incomingCards}</strong></dd></div>
              <div><dt>跨日掌握</dt><dd>{pendingImport.currentMastered} → <strong>{pendingImport.incomingMastered}</strong></dd></div>
              <div><dt>文件最后学习日</dt><dd>{pendingImport.incomingLastStudyDate ?? '尚未学习'}</dd></div>
            </dl>
            <div className="import-dialog__actions">
              <button type="button" onClick={() => setPendingImport(null)}>取消</button>
              <button type="button" className="primary-button" data-autofocus onClick={confirmImport}>确认并保留回滚</button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  )
}
