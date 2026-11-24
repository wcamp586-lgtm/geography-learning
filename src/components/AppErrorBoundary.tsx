import { Component, type ErrorInfo, type ReactNode } from 'react'

interface AppErrorBoundaryProps {
  children: ReactNode
}

interface AppErrorBoundaryState {
  error: Error | null
  exportMessage: string | null
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null, exportMessage: null }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error, exportMessage: null }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('经纬记界面异常', error, info.componentStack)
  }

  exportRawProgress = () => {
    try {
      const storage = window.localStorage
      const payload = {
        exportedAt: new Date().toISOString(),
        primary: storage.getItem('jingweiji.progress.v2'),
        candidate: storage.getItem('jingweiji.progress.v2.candidate'),
        backup: storage.getItem('jingweiji.progress.v2.backup'),
        legacy: storage.getItem('jingweiji.progress.v1'),
      }
      const href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = href
      link.download = `经纬记-崩溃恢复-${new Date().toISOString().slice(0, 10)}.json`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(href), 0)
      this.setState({ exportMessage: '恢复原件已导出，请妥善保留。' })
    } catch {
      this.setState({ exportMessage: '浏览器拒绝读取本地数据，恢复原件未能导出。' })
    }
  }

  render() {
    if (!this.state.error) return this.props.children

    return (
      <main className="fatal-error" role="alert">
        <span>运行保护已接管</span>
        <h1>页面遇到异常，但学习进度没有被主动清空</h1>
        <p>请先导出恢复原件，再刷新页面。这个动作只读取本地存储，不会清空或覆盖进度。</p>
        <details>
          <summary>技术信息</summary>
          <code>{this.state.error.name}: {this.state.error.message}</code>
        </details>
        {this.state.exportMessage ? <p role="status">{this.state.exportMessage}</p> : null}
        <button type="button" onClick={this.exportRawProgress}>导出恢复原件</button>
        <button type="button" onClick={() => window.location.reload()}>重新载入</button>
      </main>
    )
  }
}
