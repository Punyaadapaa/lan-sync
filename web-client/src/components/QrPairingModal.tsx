import { useState } from 'react'
import { Check, Copy, Link2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { copyText } from '@/lib/utils'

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

  const copyUrl = async () => {
    if (!(await copyText(url))) {
      toast.error('Could not copy the link. Select it and copy manually.')
      return
    }
    setCopied(true)
    toast.success('Pairing link copied to clipboard')
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[380px] rounded-[18px] border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl">
        <DialogHeader className="text-left space-y-1">
          <div className="flex items-center gap-2 text-[var(--accent)]">
            <Link2 className="size-4" />
            <span className="text-[11px] font-mono tracking-wider uppercase">Pair New Device</span>
          </div>
          <DialogTitle className="text-[17px] font-semibold text-[var(--primary)]">
            Join this room
          </DialogTitle>
          <DialogDescription className="text-[12px] text-[var(--secondary)]">
            Open the link on any device on the same Wi-Fi, or enter the room PIN there.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5 mt-2">
          <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
            <span>Room PIN</span>
            <span>Readable on the host only</span>
          </div>
          <div className="flex justify-center gap-2">
            {pin.split('').map((digit, i) => (
              <div
                key={i}
                className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--raised)] font-mono text-[18px] font-semibold text-[var(--primary)] shadow-sm"
              >
                {digit}
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--canvas)] p-1.5 pl-3">
          <span className="truncate font-mono text-[11px] text-[var(--secondary)]">{url}</span>
        </div>
        <Button
          variant="ghost"
          onClick={copyUrl}
          className="h-9 w-full rounded-[10px] border border-[var(--border)] text-[12px] font-medium text-[var(--primary)] hover:bg-[var(--raised)]"
        >
          {copied ? <Check className="size-3.5 text-[var(--success)]" /> : <Copy className="size-3.5" />}
          <span className="ml-1.5">{copied ? 'Copied link' : 'Copy pairing link'}</span>
        </Button>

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
