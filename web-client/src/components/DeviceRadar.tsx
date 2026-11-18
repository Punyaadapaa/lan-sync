import { useState } from 'react'
import { Card } from '@/components/ui/card'

export interface Device {
  id: string
  name: string
  type: 'desktop' | 'mobile' | 'browser' | 'tv'
  ip: string
  host?: boolean
  transport?: 'P2P' | 'browser'
  latency?: number
  receiving?: number
}

const ICONS: Record<Device['type'], string> = {
  desktop: 'M4 4h12v8H4z M2 16h16',
  mobile: 'M6 2h8v16H6z M8 15h4',
  browser: 'M2 3h16v12H2z M2 7h16',
  tv: 'M2 3h16v10H2z M7 17h6 M10 13v4',
}

export default function DeviceRadar({
  devices,
  selectedId,
  onSelectDevice,
}: {
  devices: Device[]
  selectedId?: string
  onSelectDevice?: (device: Device) => void
}) {
  const [filter, setFilter] = useState<'all' | 'direct' | 'browser'>('all')

  const host = devices.find((d) => d.host) || devices[0]
  const allPeers = devices.filter((d) => !d.host)

  // Filter peers
  const filteredPeers = allPeers.filter((p) => {
    if (filter === 'direct') return p.transport === 'P2P'
    if (filter === 'browser') return p.transport === 'browser'
    return true
  })

  // Balanced radial tracks fitting the viewport without clipping
  // Radii: Inner: 90px (dia 180), Mid: 150px (dia 300), Outer: 210px (dia 420)
  const coordsMap: Record<string, { x: number; y: number }> = {
    '2': { x: 110, y: -105 }, // Android (upper right, on mid disc ~150px)
    '3': { x: -140, y: 105 },  // iPhone (lower left, on outer disc ~175px)
    '4': { x: 140, y: 110 },   // Smart TV (lower right, on outer disc ~175px)
  }

  const activePeer = allPeers.find((p) => p.receiving)
  const activeCoord = activePeer ? coordsMap[activePeer.id] || { x: 110, y: -105 } : null

  // Counts for connection filter pills
  const directCount = devices.filter((d) => d.transport === 'P2P' || d.host).length
  const browserCount = devices.filter((d) => d.transport === 'browser').length

  return (
    <Card className="relative flex flex-col flex-1 min-h-[440px] rounded-[16px] border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm overflow-hidden">
      {/* Radar Top Header */}
      <div className="flex items-center justify-between pb-2 z-20">
        <div>
          <h2 className="text-[15px] font-semibold text-[var(--primary)] leading-tight">Radar Discovery</h2>
          <p className="text-[12px] text-[var(--secondary)]">Direct local peer-to-peer topology</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="flex h-2 w-2 relative">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--success)] opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-[var(--success)]" />
          </span>
          <span className="font-mono text-[11px] text-[var(--muted)]">UDP Multicast active</span>
        </div>
      </div>

      {/* Connection Filter Pills according to DESIGN.md */}
      <div className="flex items-center gap-2 pt-1 pb-2 z-20">
        <span className="text-[12px] text-[var(--muted)] mr-1">Connection:</span>
        <button
          onClick={() => setFilter('all')}
          className={`h-7 px-3 rounded-full text-[12px] font-medium transition-all ${
            filter === 'all'
              ? 'bg-[var(--primary)] text-[var(--canvas)] shadow-sm'
              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--secondary)] hover:bg-[var(--raised)]'
          }`}
        >
          All {devices.length}
        </button>
        <button
          onClick={() => setFilter('direct')}
          className={`h-7 px-3 rounded-full text-[12px] font-medium transition-all ${
            filter === 'direct'
              ? 'bg-[var(--primary)] text-[var(--canvas)] shadow-sm'
              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--secondary)] hover:bg-[var(--raised)]'
          }`}
        >
          Direct {directCount}
        </button>
        <button
          onClick={() => setFilter('browser')}
          className={`h-7 px-3 rounded-full text-[12px] font-medium transition-all ${
            filter === 'browser'
              ? 'bg-[var(--primary)] text-[var(--canvas)] shadow-sm'
              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--secondary)] hover:bg-[var(--raised)]'
          }`}
        >
          Browser {browserCount}
        </button>
      </div>

      {/* Balanced Radar Canvas with 3 Concentric Discs & Stream Arc (Responsive Scale on Mobile) */}
      <div className="relative flex-1 flex items-center justify-center my-auto overflow-hidden min-h-[320px] sm:min-h-[400px]">
        <div className="relative w-[420px] h-[420px] flex items-center justify-center scale-[0.74] xs:scale-[0.82] sm:scale-90 md:scale-95 lg:scale-100 origin-center transition-transform">
        {/* Outer Disc: 420px (radius 210) */}
        <div
          className="absolute rounded-full border border-[var(--border)] shadow-sm transition-colors duration-300 pointer-events-none"
          style={{
            width: 420,
            height: 420,
            backgroundColor: 'var(--disc-outer)',
          }}
        />

        {/* Middle Disc: 300px (radius 150) */}
        <div
          className="absolute rounded-full border border-[var(--border)] transition-colors duration-300 pointer-events-none"
          style={{
            width: 300,
            height: 300,
            backgroundColor: 'var(--disc-mid)',
          }}
        />

        {/* Inner Disc: 180px (radius 90) */}
        <div
          className="absolute rounded-full border border-[var(--border)] transition-colors duration-300 pointer-events-none"
          style={{
            width: 180,
            height: 180,
            backgroundColor: 'var(--disc-inner)',
          }}
        />

        {/* Animated Data Stream Arc */}
        {activeCoord && filter !== 'browser' && (
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full"
            viewBox="-250 -200 500 400"
            aria-hidden="true"
          >
            {/* Guide Arc */}
            <path
              d={`M0 0 Q${activeCoord.x * 0.4} ${activeCoord.y * 0.8} ${activeCoord.x} ${activeCoord.y}`}
              fill="none"
              stroke="var(--border)"
              strokeWidth="1.5"
            />
            {/* Animated Stream Path */}
            <path
              d={`M0 0 Q${activeCoord.x * 0.4} ${activeCoord.y * 0.8} ${activeCoord.x} ${activeCoord.y}`}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="2"
              className="animate-stream"
            />
          </svg>
        )}

        {/* Host Laptop (Center Anchor at 0, 0) */}
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center z-10">
          <div className="flex h-[72px] w-[72px] items-center justify-center rounded-[20px] border border-[var(--border)] bg-[var(--raised)] shadow-sm hover:border-[var(--accent)] transition-all cursor-pointer">
            <svg
              width="32"
              height="32"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
              className="text-[var(--primary)]"
            >
              <path
                d={ICONS.desktop}
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span className="mt-2 text-[12px] font-semibold text-[var(--primary)]">
            {host?.name}
          </span>
          <span className="font-mono text-[11px] text-[var(--muted)]">
            {host?.ip} · host
          </span>
        </div>

        {/* Peer Device Chips */}
        {filteredPeers.map((peer) => {
          const pos = coordsMap[peer.id] || { x: 100, y: 100 }
          const isActive = !!peer.receiving
          const isSelected = selectedId === peer.id

          const leftOffset = `calc(50% + ${pos.x}px)`
          const topOffset = `calc(50% + ${pos.y}px)`

          return (
            <div
              key={peer.id}
              onClick={() => onSelectDevice?.(peer)}
              className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center z-10 cursor-pointer group"
              style={{ left: leftOffset, top: topOffset }}
            >
              <div className="relative">
                {/* Active Transfer Ring with soft radar pulse */}
                {isActive && (
                  <span className="absolute -inset-1.5 rounded-full border-[1.5px] border-[var(--accent)] animate-radar-pulse" />
                )}

                {/* Selected Ring */}
                {isSelected && !isActive && (
                  <span className="absolute -inset-1 rounded-full border border-[var(--primary)]" />
                )}

                {/* Device 48px Chip */}
                <div
                  className={`relative flex h-[48px] w-[48px] items-center justify-center rounded-full border transition-all shadow-sm ${
                    isActive
                      ? 'border-[var(--accent)] bg-[var(--surface)] text-[var(--accent)] shadow-md'
                      : isSelected
                      ? 'border-[var(--primary)] bg-[var(--raised)] text-[var(--primary)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--secondary)] group-hover:border-[var(--secondary)] group-hover:scale-105'
                  }`}
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 20 20"
                    fill="none"
                    aria-hidden="true"
                    className="currentColor"
                  >
                    <path
                      d={ICONS[peer.type]}
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
              </div>

              {/* Device Labels */}
              <span className="mt-1.5 text-[12px] font-semibold text-[var(--primary)] transition-colors group-hover:text-[var(--accent)] whitespace-nowrap">
                {peer.name}
              </span>
              <span
                className={`font-mono text-[11px] whitespace-nowrap ${
                  isActive ? 'text-[var(--accent-text)] font-semibold' : 'text-[var(--muted)]'
                }`}
              >
                {isActive
                  ? `Receiving · ${peer.receiving}%`
                  : `${peer.transport} · ${peer.latency} ms`}
              </span>
            </div>
          )
        })}
        </div>
      </div>

      {/* Radar Dial Legend / Micro-indicator */}
      <div className="mt-auto pt-2 flex items-center justify-between text-[10px] sm:text-[11px] text-[var(--muted)] border-t border-[var(--border)] z-20 gap-2">
        <span className="truncate">Tracks: 90px · 150px · 210px</span>
        <span className="hidden sm:inline shrink-0">Click any node to inspect peer</span>
      </div>
    </Card>
  )
}
