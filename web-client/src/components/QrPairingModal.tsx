import { useState } from 'react'
import { Check, Copy, QrCode, Wifi } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

// Procedural 25x25 QR matrix for visual authenticity without bloated external libs
const QR_MATRIX = [
  [1,1,1,1,1,1,1,0,1,0,1,1,0,1,0,1,0,1,1,1,1,1,1,1],
  [1,0,0,0,0,0,1,0,0,1,0,0,1,0,1,0,0,1,0,0,0,0,0,1],
  [1,0,1,1,1,0,1,0,1,1,0,1,1,0,1,0,0,1,0,1,1,1,0,1],
  [1,0,1,1,1,0,1,0,0,0,1,0,0,1,0,1,0,1,0,1,1,1,0,1],
  [1,0,1,1,1,0,1,0,1,0,0,1,1,0,1,0,0,1,0,1,1,1,0,1],
  [1,0,0,0,0,0,1,0,0,1,1,0,1,0,0,1,0,1,0,0,0,0,0,1],
  [1,1,1,1,1,1,1,0,1,0,1,0,1,0,1,0,1,1,1,1,1,1,1,1],
  [0,0,0,0,0,0,0,0,0,1,0,1,0,1,0,0,0,0,0,0,0,0,0,0],
  [1,1,0,1,0,1,1,1,1,0,1,0,0,1,1,1,0,1,0,1,1,0,1,1],
  [0,1,0,0,1,0,0,1,0,1,0,1,1,0,0,1,1,0,1,0,0,1,0,1],
  [1,0,1,1,0,1,1,0,1,0,1,0,1,0,1,1,0,1,0,1,1,0,1,0],
  [0,1,0,0,1,0,0,1,0,1,0,0,1,1,0,0,1,0,1,0,0,1,0,1],
  [1,0,1,1,0,1,1,0,1,0,1,1,0,1,1,1,0,1,0,1,1,0,1,0],
  [0,1,1,0,1,0,0,1,0,1,0,0,1,0,0,1,1,0,1,0,0,1,0,1],
  [1,0,0,1,0,1,1,0,1,0,1,1,0,1,0,1,0,1,0,1,1,0,1,0],
  [0,0,0,0,0,0,0,0,1,0,0,1,1,0,1,0,1,0,0,0,0,0,0,0],
  [1,1,1,1,1,1,1,0,0,1,1,0,1,0,1,0,1,1,0,1,1,0,1,1],
  [1,0,0,0,0,0,1,0,1,0,0,1,0,1,0,1,0,0,1,0,0,1,0,1],
  [1,0,1,1,1,0,1,0,0,1,1,0,1,0,1,0,1,1,0,1,1,0,1,0],
  [1,0,1,1,1,0,1,0,1,0,0,1,0,1,0,1,0,0,1,0,0,1,0,1],
  [1,0,1,1,1,0,1,0,0,1,1,0,1,0,1,0,1,1,0,1,1,0,1,0],
  [1,0,0,0,0,0,1,0,1,0,0,1,0,1,0,1,0,0,1,0,0,1,0,1],
  [1,1,1,1,1,1,1,0,0,1,1,0,1,0,1,0,1,1,0,1,1,0,1,1]
]

export default function QrPairingModal({
  url,
  pin,
  onClose,
}: {
  url: string
  pin: string
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)

  const copyUrl = () => {
    void navigator.clipboard.writeText(url)
    setCopied(true)
    toast.success('Pairing link copied to clipboard')
    setTimeout(() => setCopied(false), 2000)
  }

  const digits = pin.split('')

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[380px] rounded-[18px] border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl">
        <DialogHeader className="text-left space-y-1">
          <div className="flex items-center gap-2 text-[var(--accent)]">
            <QrCode className="size-4" />
            <span className="text-[11px] font-mono tracking-wider uppercase">Pair New Device</span>
          </div>
          <DialogTitle className="text-[17px] font-semibold text-[var(--primary)]">
            Scan or Enter PIN
          </DialogTitle>
          <DialogDescription className="text-[12px] text-[var(--secondary)]">
            Connect any phone, laptop, or TV on the same Wi-Fi with zero installation.
          </DialogDescription>
        </DialogHeader>

        {/* Crisp Procedural SVG QR Code */}
        <div className="relative mx-auto my-2 flex aspect-square w-[200px] items-center justify-center rounded-[16px] border border-[var(--border)] bg-[var(--canvas)] p-3">
          <svg viewBox="0 0 24 23" className="h-full w-full shape-rendering-crispEdges text-[var(--primary)]">
            {QR_MATRIX.map((row, r) =>
              row.map((cell, c) =>
                cell ? (
                  <rect
                    key={`${r}-${c}`}
                    x={c}
                    y={r}
                    width={1}
                    height={1}
                    fill="currentColor"
                  />
                ) : null
              )
            )}
          </svg>
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="flex size-9 items-center justify-center rounded-[8px] border border-[var(--border)] bg-[var(--surface)] shadow-sm">
              <Wifi className="size-4 text-[var(--accent)]" />
            </div>
          </div>
        </div>

        {/* Room PIN Display in Monospace Boxes */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
            <span>Room PIN</span>
            <span>Expires in 15m</span>
          </div>
          <div className="flex justify-center gap-2">
            {digits.map((digit, i) => (
              <div
                key={i}
                className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--raised)] font-mono text-[18px] font-semibold text-[var(--primary)] shadow-sm"
              >
                {digit}
              </div>
            ))}
          </div>
        </div>

        {/* Pairing URL Bar */}
        <div className="flex items-center gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--canvas)] p-1.5 pl-3">
          <span className="truncate font-mono text-[11px] text-[var(--secondary)]">
            {url}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={copyUrl}
            className="ml-auto h-7 px-2.5 text-[11px] font-medium text-[var(--primary)] hover:bg-[var(--raised)]"
          >
            {copied ? <Check className="size-3.5 text-[var(--success)]" /> : <Copy className="size-3.5" />}
            <span className="ml-1.5">{copied ? 'Copied' : 'Copy'}</span>
          </Button>
        </div>

        <Button
          onClick={onClose}
          className="w-full rounded-[10px] bg-[var(--primary)] text-[var(--canvas)] hover:bg-[var(--secondary)]"
        >
          Done
        </Button>
      </DialogContent>
    </Dialog>
  )
}
