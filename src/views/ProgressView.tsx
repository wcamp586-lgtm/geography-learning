import { useMemo } from 'react'
import { Icon } from '../components/Icon'
import { provinces, regions, regionsById } from '../data/catalog'
import type { AppProgress } from '../data/types'
import type { StorageHealth } from '../hooks/useProgress'
import type { ComputerVaultState } from '../lib/local-vault'
import { activeMistakeCount, isMastered, localDateKey } from '../lib/progress'

interface ProgressViewProps {
  progress: AppProgress
  storageHealth: StorageHealth
  vaultOverview: ComputerVaultState | null
  onExport: () => void
  onImport: () => void
  onRestoreBackup: () => void | Promise<void>
  onRestoreBackupById: (backupId: string) => void | Promise<void>
  onRefreshVault: () => void
  onOpenDataFolder: () => void
  onExportRecovery: () => void
  onStartFresh: () => void | Promise<void>
}

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

export function ProgressView({
  progress,
  storageHealth,
  vaultOverview,
  onExport,
  onImport,
  onRestoreBackup,
  onRestoreBackupById,
  onRefreshVault,
  onOpenDataFolder,
  onExportRecovery,
  onStartFresh,
}: ProgressViewProps) {
  const stats = useMemo(() => {
    const prefectureEntries = Object.entries(progress.cards).filter(([key]) => {
      const itemId = key.split(':')[2]
      return regionsById.has(itemId)
    })
    const coveredIds = new Set(prefectureEntries.map(([key]) => key.split(':')[2]))
    const masteredIds = new Set(
      prefectureEntries.filter(([, card]) => isMastered(card)).map(([key]) => key.split(':')[2]),
    )
    const recent = progress.history.slice(-30)
    const recentCorrect = recent.filter((entry) => entry.correct).length
    const recentAccuracy = recent.length ? recentCorrect / recent.length : 0
    const medianResponseMs = median(recent.map((entry) => entry.responseMs))
    const today = progress.daily[localDateKey()] ?? { attempts: 0, correct: 0, seconds: 0 }
    return {
      coveredIds,
      masteredIds,
      recent,
      recentAccuracy,
      medianResponseMs,
      today,
      activeMistakes: activeMistakeCount(progress),
    }
  }, [progress])

  const provinceRows = useMemo(
    () =>
      provinces
        .map((province) => {
          const provinceRegions = regions.filter((region) => region.provinceId === province.id)
          if (!provinceRegions.length) return null
          const regionIds = new Set(provinceRegions.map((region) => region.id))
          const covered = provinceRegions.filter((region) => stats.coveredIds.has(region.id)).length
          const mastered = provinceRegions.filter((region) => stats.masteredIds.has(region.id)).length
          const recent = progress.history
            .filter((entry) => regionIds.has(entry.cardKey.split(':')[2]))
            .slice(-30)
          const recentAccuracy = recent.length
            ? recent.filter((entry) => entry.correct).length / recent.length
            : null
          return {
            id: province.id,
            name: province.name,
            total: provinceRegions.length,
            covered,
            mastered,
            coverage: covered / provinceRegions.length,
            mastery: mastered / provinceRegions.length,
            recentAccuracy,
          }
        })
        .filter((row): row is NonNullable<typeof row> => !!row)
        .sort((left, right) => {
          const leftStarted = left.covered > 0 ? 0 : 1
          const rightStarted = right.covered > 0 ? 0 : 1
          return leftStarted - rightStarted || left.mastery - right.mastery || right.coverage - left.coverage
        }),
    [progress.history, stats.coveredIds, stats.masteredIds],
  )

  return (
    <main className="content-view progress-view">
      <header className="view-heading">
        <div>
          <h1>进度</h1>
          <p>覆盖率回答“见过多少”，掌握率回答“跨日记住多少”。</p>
        </div>
      </header>

      <section className="progress-summary" aria-label="学习总览">
        <div>
          <span>地级覆盖</span>
          <strong>{stats.coveredIds.size}<small> / 333</small></strong>
        </div>
        <div>
          <span>跨日掌握</span>
          <strong>{stats.masteredIds.size}<small> 个单位</small></strong>
        </div>
        <div>
          <span>近30题正确率</span>
          <strong>{Math.round(stats.recentAccuracy * 100)}<small> %</small></strong>
        </div>
        <div>
          <span>中位反应</span>
          <strong>{(stats.medianResponseMs / 1000).toFixed(1)}<small> 秒</small></strong>
        </div>
      </section>

      <section className="today-line">
        <div>
          <h2>今天</h2>
          <p>{stats.today.attempts} 题 · {Math.round(stats.today.seconds / 60)} 分钟 · {stats.activeMistakes} 张待回炉</p>
        </div>
        <div className="today-line__track"><span style={{ width: `${Math.min(100, (stats.today.seconds / 1200) * 100)}%` }} /></div>
        <strong>{Math.min(20, Math.round(stats.today.seconds / 60))} / 20 分钟</strong>
      </section>

      <section className="data-health" aria-label="本地数据安全">
        <header>
          <div>
            <h2>电脑数据保险箱</h2>
            <p>
              {storageHealth.mode === 'computer'
                ? '权威进度写在电脑文件中；清理浏览器数据或换浏览器，重新打开仍会恢复。'
                : '当前没有连接电脑文件，只剩浏览器缓存；请使用桌面快捷方式打开。'}
            </p>
          </div>
          <span className={`health-badge health-badge--${storageHealth.status}`}>
            {storageHealth.status === 'healthy'
              ? '健康'
              : storageHealth.status === 'recovered'
                ? '已恢复'
                : storageHealth.status === 'saving' || storageHealth.status === 'connecting'
                  ? '写入中'
                  : '需处理'}
          </span>
        </header>

        <dl className="data-health__facts">
          <div>
            <dt>保存状态</dt>
            <dd>{storageHealth.label}</dd>
          </div>
          <div>
            <dt>最后保存</dt>
            <dd>{storageHealth.lastSavedAt ? new Date(storageHealth.lastSavedAt).toLocaleTimeString('zh-CN') : '本次尚未写入'}</dd>
          </div>
          <div>
            <dt>自动备份</dt>
            <dd>{vaultOverview ? `${vaultOverview.backupCount} 份` : storageHealth.hasBackup ? '可用' : '尚未生成'}</dd>
          </div>
        </dl>

        {storageHealth.pendingWrites > 0 ? (
          <p className="data-health__pending">{storageHealth.pendingWrites} 条操作待写入电脑文件</p>
        ) : null}
        <div className="data-health__actions">
          <button type="button" onClick={onExport}><Icon name="upload" />导出进度</button>
          <button type="button" onClick={onImport}><Icon name="download" />导入并预览</button>
          <button type="button" onClick={onRestoreBackup} disabled={!storageHealth.hasBackup}>恢复上一版</button>
          {storageHealth.mode === 'computer' ? (
            <button type="button" onClick={onOpenDataFolder}>打开数据文件夹</button>
          ) : null}
          {storageHealth.writesBlocked ? (
            <>
              <button type="button" onClick={onExportRecovery}>导出异常原件</button>
              <button type="button" className="danger-button" onClick={onStartFresh}>确认后重新开始</button>
            </>
          ) : null}
        </div>

        <p className="data-health__version">数据版本 {progress.datasetVersion}</p>
      </section>

      {vaultOverview && storageHealth.mode === 'computer' ? (
        <section className="memory-ledger" aria-label="操作记忆与历史备份">
          <header>
            <div>
              <span className="eyebrow">每次操作都有来路</span>
              <h2>操作记忆</h2>
              <p>{vaultOverview.operationCount} 条操作记录 · {vaultOverview.backupCount} 份自动快照</p>
            </div>
            <div className="memory-ledger__actions">
              <span className={`integrity-badge ${vaultOverview.auditIntegrity.valid ? 'is-valid' : 'is-invalid'}`}>
                {vaultOverview.auditIntegrity.valid ? '日志链完整' : '日志需检查'}
              </span>
              <button type="button" onClick={onRefreshVault}>刷新记录</button>
            </div>
          </header>
          <p className="memory-ledger__path"><span>数据位置</span><code>{vaultOverview.dataPath}</code></p>

          <div className="memory-ledger__columns">
            <div>
              <h3>最近操作</h3>
              {vaultOverview.recentOperations.length ? (
                <ol className="operation-list">
                  {vaultOverview.recentOperations.slice(0, 10).map((entry) => (
                    <li key={entry.entryHash}>
                      <span className="operation-list__mark" aria-hidden="true" />
                      <div>
                        <strong>{entry.label}</strong>
                        <p>{entry.summary}</p>
                      </div>
                      <time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString('zh-CN', { hour12: false })}</time>
                    </li>
                  ))}
                </ol>
              ) : <p className="memory-ledger__empty">还没有操作记录。</p>}
            </div>

            <div>
              <h3>最近备份</h3>
              {vaultOverview.recentBackups.length ? (
                <ol className="backup-list">
                  {vaultOverview.recentBackups.slice(0, 8).map((backup) => (
                    <li key={backup.backupId}>
                      <div>
                        <strong>第 {backup.sequence} 次</strong>
                        <span>{backup.summary}</span>
                        <small>{backup.stats ? `${backup.stats.attempts} 次作答 · ${backup.stats.cards} 张卡片` : '空白进度'}</small>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRestoreBackupById(backup.backupId)}
                        disabled={backup.stateHash === vaultOverview.stateHash}
                      >
                        {backup.stateHash === vaultOverview.stateHash ? '当前版本' : '恢复'}
                      </button>
                    </li>
                  ))}
                </ol>
              ) : <p className="memory-ledger__empty">第一次保存后会自动出现备份。</p>}
            </div>
          </div>
        </section>
      ) : null}

      <section className="province-progress">
        <header><h2>省份学习面</h2><span>覆盖 / 跨日掌握 / 近30题</span></header>
        <div className="province-progress__list">
          {provinceRows.map((row) => (
            <div key={row.id} className="province-progress__row province-progress__row--dual">
              <strong>{row.name}</strong>
              <span className="province-progress__bars">
                <i className="is-coverage" style={{ width: `${row.coverage * 100}%` }} />
                <i className="is-mastery" style={{ width: `${row.mastery * 100}%` }} />
              </span>
              <span>
                {row.covered}/{row.total} · {row.mastered}掌握
                {row.recentAccuracy === null ? '' : ` · ${Math.round(row.recentAccuracy * 100)}%`}
              </span>
            </div>
          ))}
        </div>
      </section>
    </main>
  )
}
