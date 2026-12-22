import { useState, useEffect } from 'react'
import { Check, Copy, Link2, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import QrCode from '@/components/QrCode'
import { copyText } from '@/lib/utils'

const ipv4 = /^\d{1,3}(\.\d{1,3}){3}$/
const privateLan = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/

function pairingOrigin(primaryIp: string | null): string {
  const { hostname, protocol, port } = window.location
  const loopback =
    hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]'
  const offLan = ipv4.test(hostname) && !privateLan.test(hostname)
  if (!primaryIp || (!loopback && !offLan)) return window.location.origin
  return `${protocol}//${primaryIp}${port ? `:${port}` : ''}`
}

export default function QrPairingModal({
  pin,
  primaryIp,
  peers,
  onClose,
  onRefreshToken,
}: {
  pin: string
  primaryIp: string | null
  peers: number
  onClose: () => void
  onRefreshToken: () => Promise<string>
}) {
  const [copied, setCopied] = useState(false)
  const [pairUrl, setPairUrl] = useState('')
  const [pairToken, setPairToken] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const loadToken = async () => {
      const token = await onRefreshToken()
      setPairToken(token)
      setPairUrl(`${pairingOrigin(primaryIp)}/?pair=${token}`)
      setLoading(false)
    }
    loadToken()
  }, [onRefreshToken, primaryIp])

  const copyUrl = async () => {
    if (!(await copyText(pairUrl))) {
      toast.error('Could not copy the link. Select it and copy manually.')
      return
    }
    setCopied(true)
    toast.success('Pairing link copied to clipboard')
    setTimeout(() => setCopied(false), 2000)
  }

  const refreshToken = async () => {
    setLoading(true)
    const token = await onRefreshToken()
    setPairToken(token)
    setPairUrl(`${pairingOrigin(primaryIp)}/?pair=${token}`)
    setLoading(false)
    toast.success('New pairing token generated')
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-[420px] overflow-y-auto overflow-x-hidden rounded-[18px] border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 shadow-xl">
        <DialogHeader className="text-left space-y-1">
          <div className="flex items-center gap-2 text-[var(--accent)]">
            <Link2 className="size-4" />
            <span className="text-[11px] font-mono tracking-wider uppercase">Pair New Device</span>
          </div>
          <DialogTitle className="text-[17px] font-semibold text-[var(--primary)]">
            Join this room
          </DialogTitle>
          <DialogDescription className="text-[12px] text-[var(--secondary)]">
            Scan the code with a phone camera, or enter the room PIN on any device on the same Wi-Fi.
            The pairing link is one-time only and expires in 5 minutes.
          </DialogDescription>
        </DialogHeader>

        <div className="flex justify-center">
          <div className="rounded-[14px] border border-[var(--border)] bg-white p-2 shadow-sm">
            {pairUrl ? (
              <QrCode value={pairUrl} size={176} label={`QR code to join room (one-time token)`} />
            ) : (
              <div className="flex size-[176px] items-center justify-center text-[var(--muted)]">
                Generating…
              </div>
            )}
          </div>
        </div>

        <div
          aria-live="polite"
          className="flex items-center justify-center gap-2 text-[11px] font-mono text-[var(--muted)]"
        >
          <span
            className={`size-2 rounded-full ${peers > 0 ? 'bg-[var(--success)]' : 'bg-[var(--accent)] animate-pulse'}`}
          />
          {peers > 0 ? `${peers} device${peers === 1 ? '' : 's'} in this room` : 'Waiting for a device to scan…'}
        </div>

        {/* Room PIN Display in Monospace Boxes */}
        <div className="space-y-1.5">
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

        {/* One-time Pairing Token Display */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
            <span>One-time token (5 min)</span>
            <span>Single use</span>
          </div>
          <div className="flex justify-center gap-1">
            {pairToken.match(/.{1,8}/g)?.map((chunk, i) => (
              <div
                key={i}
                className="flex h-9 min-w-0 flex-1 max-w-[30%] items-center justify-center rounded-[8px] border border-[var(--border)] bg-[var(--raised)] font-mono text-[11px] font-medium text-[var(--primary)]"
              >
                {chunk}
              </div>
            ))}
          </div>
        </div>

        {/* Pairing URL Bar */}
        <div className="flex items-center gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--canvas)] p-1.5 pl-3">
          <span className="truncate font-mono text-[11px] text-[var(--secondary)]">{pairUrl || 'Generating…'}</span>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            onClick={copyUrl}
            disabled={loading || !pairUrl}
            className="h-9 flex-1 rounded-[10px] border border-[var(--border)] text-[12px] font-medium text-[var(--primary)] hover:bg-[var(--raised)]"
          >
            {copied ? <Check className="size-3.5 text-[var(--success)]" /> : <Copy className="size-3.5" />}
            <span className="ml-1.5">{copied ? 'Copied link' : 'Copy pairing link'}</span>
          </Button>
          <Button
            variant="ghost"
            onClick={refreshToken}
            disabled={loading}
            className="h-9 size-9 rounded-[10px] border border-[var(--border)] text-[var(--secondary)] hover:bg-[var(--raised)] hover:text-[var(--primary)]"
            aria-label="Generate new pairing token"
          >
            <RotateCcw className="size-4" />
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