import { ArrowDownLeft, ArrowRightLeft, ArrowUpRight, Check, Clock, Laptop, Link2, Smartphone, Tv } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { formatBytes } from '@/lib/format'
import { isActive, transferPercent, type Transfer } from '@/lib/transfer'
import type { Device } from './DeviceRadar'

export default function DeviceRail({
  devices,
  transfers,
  selectedId,
  onSelectDevice,
  onPair,
}: {
  devices: Device[]
  transfers: Transfer[]
  selectedId?: string
  onSelectDevice?: (device: Device) => void
  onPair: () => void
}) {
  const you = devices.find((d) => d.self)
  const peers = devices.filter((d) => !d.self)
  const active = transfers.find((t) => isActive(t.state))
  const recent = transfers.filter((t) => !isActive(t.state)).reverse().slice(0, 3)

  const getDeviceIcon = (type: Device['type']) => {
    switch (type) {
      case 'desktop':
        return <Laptop className="size-4" />
      case 'mobile':
      case 'browser':
        return <Smartphone className="size-4" />
      case 'tv':
        return <Tv className="size-4" />
      default:
        return <Smartphone className="size-4" />
    }
  }

  return (
    <Card
      role="complementary"
      aria-label="Devices"
      className="flex flex-col h-full rounded-[16px] border-[var(--border)] bg-[var(--surface)] shadow-sm overflow-hidden"
    >
      <CardHeader className="flex-row items-center justify-between space-y-0 p-5 pb-3">
        <div className="flex items-center gap-2">
          <CardTitle className="text-[14px] font-semibold text-[var(--primary)]">Devices</CardTitle>
          <span className="flex items-center justify-center h-5 px-2 rounded-full bg-[var(--raised)] font-mono text-[11px] text-[var(--muted)] font-medium">
            {devices.length}
          </span>
        </div>
        <span className="text-[11px] font-mono text-[var(--muted)]">LAN Peers</span>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col p-5 pt-0 overflow-hidden">
        {/* Peer List */}
        <ul className="space-y-1.5">
          {peers.map((p) => {
            const isSelected = selectedId === p.id
            const live = active && active.peerId === p.id ? active : undefined

            return (
              <li
                key={p.id}
                onClick={() => onSelectDevice?.(p)}
                className={`flex items-center justify-between rounded-[12px] px-3.5 py-2.5 transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-[var(--raised)] border border-[var(--border)]'
                    : 'hover:bg-[var(--raised)]/60 border border-transparent'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--canvas)] text-[var(--secondary)]">
                    {getDeviceIcon(p.type)}
                  </div>
                  <div className="truncate">
                    <div className="flex items-center gap-1.5">
                      <p className="text-[13px] font-medium text-[var(--primary)] truncate">{p.name}</p>
                      {p.host && (
                        <span className="text-[10px] font-mono px-1 rounded bg-[var(--raised)] text-[var(--muted)]">
                          HOST
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-mono text-[var(--muted)] truncate">
                      {p.addr ?? 'LAN'} · {p.transport}
                    </p>
                  </div>
                </div>

                {live ? (
                  <span className="shrink-0 ml-2 font-mono text-[11px] font-medium text-[var(--accent-text)]">
                    {transferPercent(live)}%
                  </span>
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--border-strong)] shrink-0 ml-2" />
                )}
              </li>
            )
          })}

          {peers.length === 0 && (
            <li className="rounded-[12px] border border-dashed border-[var(--border)] px-3.5 py-3 text-[11px] leading-relaxed text-[var(--muted)]">
              No peers in the room yet. Open the pairing link on another device.
            </li>
          )}

          {/* This Browser */}
          {you && (
            <li
              className="flex items-center justify-between rounded-[12px] px-3.5 py-2.5 border border-transparent hover:bg-[var(--raised)]/60 transition-colors cursor-pointer"
              onClick={() => onSelectDevice?.(you)}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--canvas)] text-[var(--secondary)]">
                  <Laptop className="size-4" />
                </div>
                <div className="truncate">
                  <div className="flex items-center gap-1.5">
                    <p className="text-[13px] font-medium text-[var(--primary)] truncate">{you.name}</p>
                    <span className="text-[10px] font-mono px-1 rounded bg-[var(--raised)] text-[var(--muted)]">
                      YOU
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-[var(--muted)] truncate">
                    {you.addr ?? 'local'} · browser
                  </p>
                </div>
              </div>
              <span className="h-2 w-2 rounded-full bg-[var(--success)] shrink-0 ml-2" title="Connected" />
            </li>
          )}
        </ul>

        {/* Pair Button Tile */}
        <Button
          variant="outline"
          onClick={onPair}
          className="mt-3.5 h-auto flex items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--border)] py-3 text-[12px] font-medium text-[var(--secondary)] hover:border-[var(--accent)] hover:bg-[var(--raised)]/40 hover:text-[var(--primary)] transition-all shadow-xs"
        >
          <Link2 className="size-4 text-[var(--accent)]" />
          Pair a device (PIN / link)
        </Button>

        <Separator className="my-4 bg-[var(--border)]" />

        {/* Recent Transfers Activity (Stretches down to fill height) */}
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex items-center justify-between pb-2">
            <span className="text-[11px] font-semibold text-[var(--muted)] uppercase tracking-wider">Recent Transfers</span>
            <Clock className="size-3 text-[var(--muted)]" />
          </div>

          <div className="flex-1 mt-1 flex flex-col min-h-0 rounded-[10px] border border-dashed border-[var(--border)] p-2 text-left">
            {active && (
              <div className="rounded-[8px] px-2 py-1.5">
                <div className="flex items-center gap-2">
                  {active.direction === 'send' ? (
                    <ArrowUpRight className="size-3.5 shrink-0 text-[var(--accent)]" />
                  ) : (
                    <ArrowDownLeft className="size-3.5 shrink-0 text-[var(--accent)]" />
                  )}
                  <p className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--primary)]">{active.name}</p>
                  <span className="shrink-0 font-mono text-[11px] text-[var(--accent-text)]">
                    {transferPercent(active)}%
                  </span>
                </div>
                <div className="mt-1.5 h-1 w-full overflow-hidden rounded-[2px] bg-[var(--track)]">
                  <div
                    className="h-full rounded-[2px] bg-[var(--accent)]"
                    style={{ width: `${transferPercent(active)}%` }}
                  />
                </div>
                <p className="mt-1 truncate font-mono text-[10px] text-[var(--muted)]">
                  {active.direction === 'send' ? `to ${active.peerName}` : `from ${active.peerName}`} ·{' '}
                  {formatBytes(active.bytes)} / {formatBytes(active.size)}
                </p>
              </div>
            )}

            {recent.map((t) => (
              <div key={t.id} className="flex items-center gap-2 rounded-[8px] px-2 py-1.5">
                {t.direction === 'send' ? (
                  <ArrowUpRight className="size-3.5 shrink-0 text-[var(--muted)]" />
                ) : (
                  <ArrowDownLeft className="size-3.5 shrink-0 text-[var(--muted)]" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-medium text-[var(--primary)]">{t.name}</p>
                  <p className="truncate font-mono text-[10px] text-[var(--muted)]">
                    {formatBytes(t.size)} ·{' '}
                    {t.state === 'verified' ? 'verified' : t.state === 'failed' ? 'failed' : 'canceled'}
                  </p>
                </div>
                {t.state === 'verified' && <Check className="size-3 shrink-0 text-[var(--success)]" aria-hidden="true" />}
              </div>
            ))}

            {!active && recent.length === 0 && (
              <div className="flex flex-1 flex-col items-center justify-center p-3 text-center">
                <ArrowRightLeft className="size-4 text-[var(--muted)]" />
                <p className="mt-2 text-[12px] font-medium text-[var(--secondary)]">No transfers yet</p>
                <p className="mt-0.5 text-[11px] text-[var(--muted)]">Files you send will appear here.</p>
              </div>
            )}
          </div>
        </div>

        {/* Device Rail Footer */}
        <div className="pt-3 mt-auto text-center border-t border-[var(--border)] text-[11px] text-[var(--muted)] font-mono">
          This network only · no cloud
        </div>
      </CardContent>
    </Card>
  )
}
