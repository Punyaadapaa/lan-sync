import { Check, Clock, FileCode, FileText, Image, Laptop, QrCode, Smartphone, Tv } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import type { Device } from './DeviceRadar'

export default function DeviceRail({
  devices,
  selectedId,
  onSelectDevice,
  onPair,
}: {
  devices: Device[]
  selectedId?: string
  onSelectDevice?: (device: Device) => void
  onPair: () => void
}) {
  const host = devices.find((d) => d.host)
  const peers = devices.filter((d) => !d.host)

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
            const isActive = !!p.receiving
            const isSelected = selectedId === p.id

            return (
              <li
                key={p.id}
                onClick={() => onSelectDevice?.(p)}
                className={`flex items-center justify-between rounded-[12px] px-3.5 py-2.5 transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[var(--raised)] border border-[var(--accent)]/40 shadow-xs'
                    : isSelected
                    ? 'bg-[var(--raised)] border border-[var(--border)]'
                    : 'hover:bg-[var(--raised)]/60 border border-transparent'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] border transition-colors ${
                      isActive
                        ? 'border-[var(--accent)] bg-[var(--surface)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--canvas)] text-[var(--secondary)]'
                    }`}
                  >
                    {getDeviceIcon(p.type)}
                  </div>
                  <div className="truncate">
                    <p className="text-[13px] font-medium text-[var(--primary)] truncate">{p.name}</p>
                    <p className="text-[11px] font-mono text-[var(--muted)] truncate">
                      {p.ip} · {p.latency ? `${p.latency} ms` : p.transport}
                    </p>
                  </div>
                </div>

                {isActive ? (
                  <span className="font-mono text-[12px] font-semibold text-[var(--accent-text)] pl-2">
                    {p.receiving}%
                  </span>
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--border-strong)] shrink-0 ml-2" />
                )}
              </li>
            )
          })}

          {/* Host Item */}
          {host && (
            <li
              onClick={() => onSelectDevice?.(host)}
              className="flex items-center justify-between rounded-[12px] px-3.5 py-2.5 border border-transparent hover:bg-[var(--raised)]/60 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--canvas)] text-[var(--secondary)]">
                  <Laptop className="size-4" />
                </div>
                <div className="truncate">
                  <div className="flex items-center gap-1.5">
                    <p className="text-[13px] font-medium text-[var(--primary)] truncate">{host.name}</p>
                    <span className="text-[10px] font-mono px-1 rounded bg-[var(--raised)] text-[var(--muted)]">YOU</span>
                  </div>
                  <p className="text-[11px] font-mono text-[var(--muted)] truncate">{host.ip} · host</p>
                </div>
              </div>
              <span className="h-2 w-2 rounded-full bg-[var(--success)] shrink-0 ml-2" title="Host active" />
            </li>
          )}
        </ul>

        {/* Pair Button Tile */}
        <Button
          variant="outline"
          onClick={onPair}
          className="mt-3.5 h-auto flex items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--border)] py-3 text-[12px] font-medium text-[var(--secondary)] hover:border-[var(--accent)] hover:bg-[var(--raised)]/40 hover:text-[var(--primary)] transition-all shadow-xs"
        >
          <QrCode className="size-4 text-[var(--accent)]" />
          Pair a device (QR / PIN)
        </Button>

        <Separator className="my-4 bg-[var(--border)]" />

        {/* Recent Transfers Activity (Stretches down to fill height) */}
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex items-center justify-between pb-2">
            <span className="text-[11px] font-semibold text-[var(--muted)] uppercase tracking-wider">Recent Transfers</span>
            <Clock className="size-3 text-[var(--muted)]" />
          </div>

          <div className="space-y-2 mt-1 overflow-y-auto flex-1 pr-1">
            <div className="flex items-center justify-between p-2.5 rounded-[10px] bg-[var(--canvas)] border border-[var(--border)] hover:border-[var(--secondary)]/30 transition-colors">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--surface)] text-[var(--accent)] border border-[var(--border)]">
                  <FileCode className="size-4" />
                </div>
                <div className="truncate">
                  <p className="text-[12px] font-medium text-[var(--primary)] truncate">design-system.zip</p>
                  <p className="text-[11px] text-[var(--muted)] font-mono">18.2 MB · direct P2P</p>
                </div>
              </div>
              <Check className="size-4 text-[var(--success)] shrink-0 ml-2" />
            </div>

            <div className="flex items-center justify-between p-2.5 rounded-[10px] bg-[var(--canvas)] border border-[var(--border)] hover:border-[var(--secondary)]/30 transition-colors">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--surface)] text-[var(--accent)] border border-[var(--border)]">
                  <Image className="size-4" />
                </div>
                <div className="truncate">
                  <p className="text-[12px] font-medium text-[var(--primary)] truncate">photo_2026.png</p>
                  <p className="text-[11px] text-[var(--muted)] font-mono">4.1 MB · verified</p>
                </div>
              </div>
              <Check className="size-4 text-[var(--success)] shrink-0 ml-2" />
            </div>

            <div className="flex items-center justify-between p-2.5 rounded-[10px] bg-[var(--canvas)] border border-[var(--border)] hover:border-[var(--secondary)]/30 transition-colors">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--surface)] text-[var(--secondary)] border border-[var(--border)]">
                  <FileText className="size-4" />
                </div>
                <div className="truncate">
                  <p className="text-[12px] font-medium text-[var(--primary)] truncate">meeting_notes.txt</p>
                  <p className="text-[11px] text-[var(--muted)] font-mono">24 KB · clipboard sync</p>
                </div>
              </div>
              <Check className="size-4 text-[var(--success)] shrink-0 ml-2" />
            </div>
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
