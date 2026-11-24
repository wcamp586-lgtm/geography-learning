import type { SVGProps } from 'react'

export type IconName =
  | 'target'
  | 'map'
  | 'clipboard'
  | 'trend'
  | 'settings'
  | 'download'
  | 'upload'
  | 'labels'
  | 'plus'
  | 'minus'
  | 'book'
  | 'calendar'
  | 'close'
  | 'check'
  | 'chevron'
  | 'menu'
  | 'search'
  | 'info'
  | 'compass'

interface IconProps extends SVGProps<SVGSVGElement> {
  name: IconName
}

export function Icon({ name, ...props }: IconProps) {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  }

  const content: Record<IconName, React.ReactNode> = {
    target: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2V5M12 19v3M2 12h3M19 12h3" />
      </>
    ),
    map: (
      <>
        <path d="m3 5 5-2 8 3 5-2v15l-5 2-8-3-5 2z" />
        <path d="M8 3v15M16 6v15" />
      </>
    ),
    clipboard: (
      <>
        <rect x="5" y="4" width="14" height="17" rx="2" />
        <path d="M9 4V2h6v2M9 10h6M9 14h6" />
      </>
    ),
    trend: (
      <>
        <path d="M3 20h18M5 16l5-6 4 3 6-8" />
        <path d="M16 5h4v4" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M19 13.5v-3l-2-.7-.7-1.7.9-1.9-2.1-2.1-1.9.9-1.7-.7-.7-2h-3l-.7 2-1.7.7-1.9-.9-2.1 2.1.9 1.9-.7 1.7-2 .7v3l2 .7.7 1.7-.9 1.9 2.1 2.1 1.9-.9 1.7.7.7 2h3l.7-2 1.7-.7 1.9.9 2.1-2.1-.9-1.9.7-1.7z" />
      </>
    ),
    download: (
      <>
        <path d="M12 3v12M8 11l4 4 4-4" />
        <path d="M4 15v5h16v-5" />
      </>
    ),
    upload: (
      <>
        <path d="M12 16V4M8 8l4-4 4 4" />
        <path d="M4 15v5h16v-5" />
      </>
    ),
    labels: (
      <>
        <path d="M4 5h16M4 12h11M4 19h8" />
        <circle cx="19" cy="12" r="2" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    minus: <path d="M5 12h14" />,
    book: (
      <>
        <path d="M3 5.5C6 4 9 4.5 12 7v14c-3-2.5-6-3-9-1.5z" />
        <path d="M21 5.5C18 4 15 4.5 12 7v14c3-2.5 6-3 9-1.5z" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M8 3v4M16 3v4M3 10h18" />
      </>
    ),
    close: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="m9 9 6 6M15 9l-6 6" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    chevron: <path d="m9 5 7 7-7 7" />,
    menu: <path d="M4 6h16M4 12h16M4 18h16" />,
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m16 16 5 5" />
      </>
    ),
    info: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v6M12 7h.01" />
      </>
    ),
    compass: (
      <>
        <circle cx="12" cy="12" r="9.5" />
        <path d="m15.5 8.5-2 5-5 2 2-5z" />
        <path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5" />
      </>
    ),
  }

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" {...common} {...props}>
      {content[name]}
    </svg>
  )
}
