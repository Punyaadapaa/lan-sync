import { useState } from 'react'
import { Card } from '@/components/ui/card'

export interface Device {
  id: string
  name: string
  type: 'desktop' | 'mobile' | 'browser' | 'tv'
  addr?: string
  transport: 'P2P' | 'browser'
  // The browser this page is running in: always the center anchor.
  self?: boolean
  // The machine running the engine, shown only to devices that are not it.
  host?: boolean
}

const ICONS: Record<Device['type'], string> = {
  desktop: 'M4 4h12v8H4z M2 16h16',
  mobile: 'M6 2h8v16H6z M8 15h4',
  browser: 'M2 3h16v12H2z M2 7h16',
  tv: 'M2 3h16v10H2z M7 17h6 M10 13v4',
}

// Eight slots on the three discs. More peers than slots wrap and overlap, which
// is acceptable: a home LAN rooms far fewer devices than that.
// shortcut: fixed slots, move to a computed spiral if rooms grow past 8 peers.
const SLOTS = [
  { x: 110, y: -105 },
  { x: -140, y: 105 },
  { x: 140, y: 110 },
  { x: -130, y: -115 },
  { x: 0, y: 155 },
  { x: 0, y: -160 },
  { x: 165, y: 0 },
  { x: -165, y: 0 },
]

export default function DeviceRadar({
  devices,
  activeId,
  activeLabel,
  selectedId,
  onSelectDevice,
}: {
  devices: Device[]
  activeId?: string
  activeLabel?: string
  selectedId?: string
  onSelectDevice?: (device: Device) => void
}) {
  const [filter, setFilter] = useState<'all' | 'direct' | 'browser'>('all')

  const you = devices.find((d) => d.self)
  const peers = devices.filter((d) => !d.self)
  const filteredPeers = peers.filter((p) => {
    if (filter === 'direct') return p.transport === 'P2P'
    if (filter === 'browser') return p.transport === 'browser'
    return true
  })

  const directCount = peers.filter((p) => p.transport === 'P2P').length
  const browserCount = peers.filter((p) => p.transport === 'browser').length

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
            {you && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--success)] opacity-75" />
            )}
            <span
              className={`relative inline-flex rounded-full h-2 w-2 ${
                you ? 'bg-[var(--success)]' : 'bg-[var(--border-strong)]'
              }`}
            />
          </span>
          <span className="font-mono text-[11px] text-[var(--muted)]">
            {you ? 'Room connected' : 'Engine offline'}
          </span>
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
          All {peers.length}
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

      {/* Balanced Radar Canvas with 3 Concentric Discs (Responsive Scale on Mobile) */}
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

        {/* This Browser (Center Anchor at 0, 0) */}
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
                d={ICONS[you?.type ?? 'desktop']}
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span className="mt-2 text-[12px] font-semibold text-[var(--primary)]">
            {you?.name ?? 'This device'}
          </span>
          <span className="font-mono text-[11px] text-[var(--muted)]">
            {you ? `${you.addr ?? 'local'} · you` : 'connecting…'}
          </span>
        </div>

        {/* Peer Device Chips */}
        {filteredPeers.map((peer) => {
          const pos = SLOTS[peers.findIndex((p) => p.id === peer.id) % SLOTS.length] ?? SLOTS[0]
          const isSelected = selectedId === peer.id
          const isActive = activeId === peer.id

          return (
            <div
              key={peer.id}
              onClick={() => onSelectDevice?.(peer)}
              className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center z-10 cursor-pointer group"
              style={{ left: `calc(50% + ${pos.x}px)`, top: `calc(50% + ${pos.y}px)` }}
            >
              <div className="relative">
                {/* Selected Ring */}
                {isSelected && !isActive && (
                  <span className="absolute -inset-1 rounded-full border border-[var(--primary)]" />
                )}

                {/* Active transfer ring */}
                {isActive && (
                  <span className="absolute -inset-[5px] rounded-full border-2 border-[var(--accent)]" aria-hidden="true" />
                )}

                {/* Device 48px Chip */}
                <div
                  className={`relative flex h-[48px] w-[48px] items-center justify-center rounded-full border transition-all shadow-sm ${
                    isActive
                      ? 'border-[var(--accent)] bg-[var(--raised)] text-[var(--accent-text)]'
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
                  isActive ? 'text-[var(--accent-text)]' : 'text-[var(--muted)]'
                }`}
              >
                {isActive && activeLabel
                  ? activeLabel
                  : peer.addr
                  ? `${peer.addr} · ${peer.transport}`
                  : peer.host
                  ? 'room host'
                  : peer.transport}
              </span>
            </div>
          )
        })}
        </div>
      </div>

      {/* Radar Dial Legend / Micro-indicator */}
      <div className="mt-auto pt-2 flex items-center justify-between text-[10px] sm:text-[11px] text-[var(--muted)] border-t border-[var(--border)] z-20 gap-2">
        <span className="truncate">
          {peers.length === 0 ? 'No peers yet · share the pairing link' : 'Tracks: 90px · 150px · 210px'}
        </span>
        <span className="hidden sm:inline shrink-0">
          {peers.length > 0 ? 'Click any node to inspect peer' : 'Pair a device from the left rail'}
        </span>
      </div>
    </Card>
  )
}
