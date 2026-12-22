import { useRef, useState, type DragEvent } from 'react'
import { ArrowDownLeft, ArrowUpRight, Check, HardDrive, UploadCloud, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { formatBytes, formatSpeed } from '@/lib/format'
import { BLOB_MAX_BYTES, isActive, supportsDiskStreaming, transferPercent, type Transfer } from '@/lib/transfer'

export default function TransferCard({
  transfers,
  targetName,
  connected,
  onPick,
  onDrop,
  onCancel,
  onDismiss,
  onAccept,
  onReject,
}: {
  transfers: Transfer[]
  targetName?: string
  connected: boolean
  onPick: () => void
  onDrop: (files: File[]) => void
  onCancel: (id: string) => void
  onDismiss: (id: string) => void
  onAccept: (id: string) => void
  onReject: (id: string) => void
}) {
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)

  const active = transfers.filter((t) => isActive(t.state))
  const current = active[0]
  const done = transfers.filter((t) => !isActive(t.state)).reverse().slice(0, 4)

  const pick = () => {
    if (!connected) {
      toast.info('Join a room before sending files')
      return
    }
    if (!targetName) {
      toast.info('No browser peer in this room yet')
      return
    }
    onPick()
  }

  const drop = (event: DragEvent) => {
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    const files = Array.from(event.dataTransfer.files)
    if (!files.length) return
    if (!targetName) {
      toast.info('No browser peer in this room yet')
      return
    }
    onDrop(files)
  }

  const meta = (t: Transfer) => {
    if (t.state === 'pending') return 'Waiting for your approval'
    if (t.state === 'queued') return 'Waiting for the direct link'
    if (t.state === 'connecting') return 'Opening the direct link'
    if (t.state === 'verifying') return 'Verifying SHA-256 checksum'
    const size = `${formatBytes(t.bytes)} / ${formatBytes(t.size)}`
    const speed = t.speed > 0 ? ` · ${formatSpeed(t.speed)}` : ''
    return `${size}${speed}`
  }

  return (
    <Card className="relative flex flex-col rounded-[16px] border border-[var(--border)] bg-[var(--surface)] shadow-sm overflow-hidden">
      <CardHeader className="flex-row items-center justify-between space-y-0 p-5 pb-3">
        <div className="flex items-center gap-2.5">
          <CardTitle className="text-[15px] font-semibold tracking-tight text-[var(--primary)]">
            Active Transfer
          </CardTitle>
          <span className="flex items-center justify-center h-5 px-2 rounded-full bg-[var(--raised)] font-mono text-[11px] text-[var(--muted)] font-medium">
            {active.length}
          </span>
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={pick}
          disabled={!connected}
          className="h-7 px-2.5 text-[11px] text-[var(--secondary)] hover:text-[var(--primary)] hover:bg-[var(--raised)] font-medium disabled:opacity-50"
        >
          <UploadCloud className="size-3.5 mr-1 text-[var(--accent)]" />
          Send file
        </Button>
      </CardHeader>

      <CardContent className="p-5 pt-0">
        {current ? (
          <div className="rounded-[12px] border border-[var(--border)] bg-[var(--canvas)] p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold text-[var(--primary)]">{current.name}</p>
                <p className="mt-0.5 truncate text-[11px] text-[var(--secondary)]">
                  {current.direction === 'send'
                    ? `Sending to ${current.peerName}`
                    : `Receiving from ${current.peerName}`}{' '}
                  · {current.state === 'verifying' ? 'checksum pending' : 'checksum SHA-256'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-[13px] font-medium text-[var(--accent-text)]">
                  {transferPercent(current)}%
                </span>
                {current.state !== 'pending' && (
                  <button
                    type="button"
                    onClick={() => onCancel(current.id)}
                    aria-label={`Cancel ${current.name}`}
                    className="size-6 inline-flex items-center justify-center rounded-[6px] text-[var(--muted)] hover:bg-[var(--raised)] hover:text-[var(--primary)] transition-colors cursor-pointer"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="mt-2.5 h-1 w-full overflow-hidden rounded-[2px] bg-[var(--track)]">
              <div
                className={`h-full rounded-[2px] transition-[width] duration-150 ${
                  current.state === 'verifying' ? 'bg-[var(--success)]' : 'bg-[var(--accent)]'
                }`}
                style={{ width: `${current.state === 'verifying' ? 100 : transferPercent(current)}%` }}
              />
            </div>

            <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[11px] text-[var(--muted)]">
              <span className="truncate">{meta(current)}</span>
              <span className="shrink-0">{formatBytes(current.size)}</span>
            </div>

            {current.state === 'pending' && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5">
                <p className="text-[11px] text-[var(--secondary)]">
                  {supportsDiskStreaming()
                    ? 'You will choose where to save it.'
                    : `Buffered in browser memory, max ${Math.round(BLOB_MAX_BYTES / (1024 * 1024))} MB.`}
                </p>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onReject(current.id)}
                    className="h-7 rounded-[8px] border border-[var(--border)] px-2.5 text-[11px] font-medium text-[var(--primary)] hover:bg-[var(--raised)]"
                  >
                    Decline
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onAccept(current.id)}
                    className="h-7 rounded-[8px] bg-[var(--primary)] px-2.5 text-[11px] font-medium text-[var(--canvas)] hover:opacity-90"
                  >
                    Accept
                  </Button>
                </div>
              </div>
            )}

            {active.length > 1 && (
              <p className="mt-2 border-t border-[var(--border)] pt-2 text-[11px] text-[var(--muted)]">
                {active.length - 1} more queued
              </p>
            )}
          </div>
        ) : (
          <div
            onDragEnter={(event) => {
              event.preventDefault()
              dragDepth.current += 1
              setDragging(true)
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => {
              dragDepth.current = Math.max(0, dragDepth.current - 1)
              if (dragDepth.current === 0) setDragging(false)
            }}
            onDrop={drop}
            className={`flex flex-col items-center justify-center rounded-[12px] border border-dashed p-6 text-center transition-colors ${
              dragging
                ? 'border-[var(--accent)] bg-[var(--raised)]/40'
                : 'border-[var(--border)] bg-[var(--canvas)]'
            }`}
          >
            <UploadCloud className="size-5 text-[var(--muted)]" />
            <p className="mt-2 text-[13px] font-semibold text-[var(--primary)]">Drop files here</p>
            <p className="mt-0.5 text-[11px] text-[var(--secondary)]">
              {targetName
                ? `or choose files to send to ${targetName}`
                : 'or choose files once a browser peer joins'}
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={pick}
              disabled={!connected || !targetName}
              className="mt-3 h-8 rounded-[8px] border-[var(--border)] px-3 text-[12px] font-medium"
            >
              Choose files
            </Button>
          </div>
        )}

        <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--muted)]">
          <span className="flex items-center gap-1.5 font-mono">
            <HardDrive className="size-3" /> 64 KB chunks
          </span>
          <span className="font-mono">Checksum SHA-256</span>
        </div>
      </CardContent>

      <CardFooter className="flex-col items-stretch border-t border-[var(--border)] p-4 bg-[var(--canvas)]/30 space-y-2">
        <div className="flex items-center justify-between text-[11px] font-medium text-[var(--muted)]">
          <span>COMPLETED IN THIS SESSION</span>
        </div>

        {done.length === 0 ? (
          <p className="text-[11px] text-[var(--muted)] font-mono">Nothing transferred yet.</p>
        ) : (
          <ul className="space-y-1">
            {done.map((t) => (
              <li key={t.id} className="flex items-center gap-2 rounded-[8px] px-1.5 py-1 hover:bg-[var(--raised)]/50">
                {t.direction === 'send' ? (
                  <ArrowUpRight className="size-3.5 shrink-0 text-[var(--muted)]" />
                ) : (
                  <ArrowDownLeft className="size-3.5 shrink-0 text-[var(--muted)]" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium text-[var(--primary)]">{t.name}</p>
                  <p className="truncate font-mono text-[10px] text-[var(--muted)]">
                    {formatBytes(t.size)} ·{' '}
                    {t.state === 'verified' ? (
                      <span className="text-[var(--success)]">verified</span>
                    ) : t.state === 'failed' ? (
                      <span className="text-[var(--destructive)]">{t.error ?? 'failed'}</span>
                    ) : (
                      'canceled'
                    )}
                  </p>
                </div>
                {t.state === 'verified' && t.url && (
                  <a
                    href={t.url}
                    download={t.name}
                    className="shrink-0 rounded-[6px] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-text)] hover:bg-[var(--raised)]"
                  >
                    Save
                  </a>
                )}
                {t.state === 'verified' && <Check className="size-3 shrink-0 text-[var(--success)]" aria-hidden="true" />}
                <button
                  type="button"
                  onClick={() => onDismiss(t.id)}
                  aria-label={`Dismiss ${t.name}`}
                  className="size-5 shrink-0 inline-flex items-center justify-center rounded-[6px] text-[var(--muted)] hover:bg-[var(--raised)] hover:text-[var(--primary)]"
                >
                  <X className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardFooter>
    </Card>
  )
}
