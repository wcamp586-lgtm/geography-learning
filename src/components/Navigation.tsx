import type { ChangeEvent, RefObject } from 'react'
import { NAV_ITEMS, type AppView } from '../data/ui'
import { Icon } from './Icon'

interface NavigationProps {
  view: AppView
  onViewChange: (view: AppView) => void
  onExport: () => void
  onImportFile: (event: ChangeEvent<HTMLInputElement>) => void
  importRef: RefObject<HTMLInputElement | null>
}

export function Navigation({
  view,
  onViewChange,
  onExport,
  onImportFile,
  importRef,
}: NavigationProps) {
  return (
    <>
      <header className="topbar">
        <button className="brand" type="button" onClick={() => onViewChange('today')}>
          <span className="brand__mark"><Icon name="compass" /></span>
          <span>经纬记</span>
        </button>
        <nav className="topnav" aria-label="主要导航">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={view === item.id ? 'is-active' : ''}
              aria-current={view === item.id ? 'page' : undefined}
              onClick={() => onViewChange(item.id)}
            >
              <Icon name={item.icon} />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="topbar__actions">
          <button type="button" onClick={onExport}>
            <Icon name="upload" />
            导出进度
          </button>
          <button type="button" onClick={() => importRef.current?.click()}>
            <Icon name="download" />
            导入进度
          </button>
          <input
            ref={importRef}
            type="file"
            accept="application/json,.json"
            onChange={onImportFile}
            hidden
          />
        </div>
      </header>

      <aside className="sidebar" aria-label="快捷导航">
        <div className="sidebar__compass"><Icon name="compass" /></div>
        <nav>
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={view === item.id ? 'is-active' : ''}
              onClick={() => onViewChange(item.id)}
              aria-label={item.label}
              aria-current={view === item.id ? 'page' : undefined}
            >
              <Icon name={item.icon} />
              <span>{item.label.replace('今日', '').replace('全国', '')}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar__foot"><Icon name="settings" /><span>设置</span></div>
      </aside>

      <nav className="mobile-nav" aria-label="移动端导航">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={view === item.id ? 'is-active' : ''}
            aria-current={view === item.id ? 'page' : undefined}
            onClick={() => onViewChange(item.id)}
          >
            <Icon name={item.icon} />
            <span>{item.label.replace('今日', '').replace('全国', '')}</span>
          </button>
        ))}
      </nav>
    </>
  )
}
