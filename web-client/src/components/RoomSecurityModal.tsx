import { useEffect, useState } from 'react'
import { Check, Copy, Eye, EyeOff, KeyRound, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'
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
import { fetchCAFingerprint, fetchPairToken } from '@/lib/api'
import { pairingOrigin } from '@/lib/room'
import { copyText } from '@/lib/utils'

function PinBoxes({ pin }: { pin: string }) {
  return (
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
  )
}

export default function RoomSecurityModal({
  pin,
  primaryIp,
  onClose,
  onRotate,
}: {
  pin: string
  primaryIp: string | null
  onClose: () => void
  onRotate: () => Promise<string>
}) {
  const [reveal, setReveal] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [caFingerprint, setCaFingerprint] = useState<string | null>(null)
  const [phase, setPhase] = useState<'idle' | 'confirm' | 'rotating' | 'done'>('idle')
  const [newPin, setNewPin] = useState<string | null>(null)
  const [newToken, setNewToken] = useState<string | null>(null)
  const [tokenStatus, setTokenStatus] = useState<'loading' | 'ready' | 'failed'>('loading')

  useEffect(() => {
    let cancelled = false
    fetchCAFingerprint()
      .then((fp) => {
        if (!cancelled) setCaFingerprint(fp)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const displayPin = newPin ?? pin
  const pairUrl = newToken ? `${pairingOrigin(primaryIp)}/?pair=${newToken}` : ''

  const copy = async (label: string, value: string) => {
    if (!(await copyText(value))) {
      toast.error('Could not copy. Select the text and copy manually.')
      return
    }
    setCopied(label)
    toast.success(`${label} copied`)
    setTimeout(() => setCopied((cur) => (cur === label ? null : cur)), 2000)
  }

  const rotate = async () => {
    setPhase('rotating')
    try {
      const nextPin = await onRotate()
      setNewPin(nextPin)
      setPhase('done')
      setTokenStatus('loading')
      try {
        setNewToken(await fetchPairToken())
        setTokenStatus('ready')
      } catch {
        setNewToken(null)
        setTokenStatus('failed')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not rotate the PIN')
      setPhase('idle')
    }
  }

  const groupedFingerprint = caFingerprint?.match(/.{1,8}/g)?.join(' ')

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-[460px] overflow-y-auto overflow-x-hidden rounded-[18px] border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 shadow-xl">
        <DialogHeader className="text-left space-y-1">
          <div className="flex items-center gap-2 text-[var(--accent)]">
            <ShieldCheck className="size-4" />
            <span className="text-[11px] font-mono tracking-wider uppercase">Host only</span>
          </div>
          <DialogTitle className="text-[17px] font-semibold text-[var(--primary)]">
            Room security
          </DialogTitle>
          <DialogDescription className="text-[12px] text-[var(--secondary)]">
            This device runs the engine. Rotating the PIN disconnects every peer; they must pair
            again with the new PIN or a fresh QR code.
          </DialogDescription>
        </DialogHeader>

        {phase === 'done' && newPin ? (
          <div className="space-y-4">
            <div className="rounded-[12px] border border-[var(--success)]/40 bg-[var(--success)]/10 p-3 text-[12px] text-[var(--primary)]">
              New PIN is active. Old PIN and old pairing links no longer work.
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                <span>New Room PIN</span>
                <button
                  type="button"
                  onClick={() => copy('PIN', newPin)}
                  className="inline-flex items-center gap-1 text-[var(--secondary)] hover:text-[var(--primary)] cursor-pointer"
                >
                  {copied === 'PIN' ? <Check className="size-3" /> : <Copy className="size-3" />}
                  Copy PIN
                </button>
              </div>
              <PinBoxes pin={newPin} />
            </div>

            {pairUrl ? (
              <>
                <div className="flex justify-center">
                  <div className="rounded-[14px] border border-[var(--border)] bg-white p-2 shadow-sm">
                    <QrCode value={pairUrl} size={168} label="QR code for the new one-time pairing link" />
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-[10px] border border-[var(--border)] bg-[var(--canvas)] p-1.5 pl-3">
                  <span className="truncate font-mono text-[11px] text-[var(--secondary)]">{pairUrl}</span>
                </div>
                <Button
                  variant="ghost"
                  onClick={() => copy('Pairing link', pairUrl)}
                  className="h-9 w-full rounded-[10px] border border-[var(--border)] text-[12px] font-medium text-[var(--primary)] hover:bg-[var(--raised)]"
                >
                  {copied === 'Pairing link' ? (
                    <Check className="size-3.5 text-[var(--success)]" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                  <span className="ml-1.5">Copy pairing link</span>
                </Button>
              </>
            ) : tokenStatus === 'loading' ? (
              <p className="text-[12px] text-[var(--secondary)]" aria-live="polite">
                Generating a fresh pairing link…
              </p>
            ) : tokenStatus === 'failed' ? (
              <p className="text-[12px] text-[var(--secondary)]">
                New PIN is active. The pairing token could not be generated here; use Pair device to
                create a fresh QR code.
              </p>
            ) : null}

            <Button
              onClick={onClose}
              className="w-full rounded-[10px] bg-[var(--primary)] text-[var(--canvas)] hover:bg-[var(--secondary)]"
            >
              Done
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                <span>Current Room PIN</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setReveal((v) => !v)}
                    className="inline-flex items-center gap-1 text-[var(--secondary)] hover:text-[var(--primary)] cursor-pointer"
                    aria-label={reveal ? 'Hide PIN' : 'Show PIN'}
                  >
                    {reveal ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
                    {reveal ? 'Hide' : 'Show'}
                  </button>
                  <button
                    type="button"
                    onClick={() => copy('PIN', displayPin)}
                    className="inline-flex items-center gap-1 text-[var(--secondary)] hover:text-[var(--primary)] cursor-pointer"
                  >
                    {copied === 'PIN' ? <Check className="size-3" /> : <Copy className="size-3" />}
                    Copy
                  </button>
                </div>
              </div>
              {reveal ? (
                <PinBoxes pin={displayPin} />
              ) : (
                <div className="flex h-11 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--raised)] font-mono text-[18px] tracking-[0.35em] text-[var(--muted)]">
                  {'•'.repeat(displayPin.length)}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                <span>CA SHA-256 fingerprint</span>
                {caFingerprint && (
                  <button
                    type="button"
                    onClick={() => copy('Fingerprint', caFingerprint)}
                    className="inline-flex items-center gap-1 text-[var(--secondary)] hover:text-[var(--primary)] cursor-pointer"
                  >
                    {copied === 'Fingerprint' ? <Check className="size-3" /> : <Copy className="size-3" />}
                    Copy
                  </button>
                )}
              </div>
              <div className="break-all rounded-[10px] border border-[var(--border)] bg-[var(--canvas)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--secondary)]">
                {groupedFingerprint ?? 'Unavailable'}
              </div>
              <p className="text-[11px] text-[var(--muted)]">
                Compare this with the certificate warning on another device before trusting it.
              </p>
            </div>

            {phase === 'confirm' || phase === 'rotating' ? (
              <div className="space-y-3 rounded-[12px] border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 p-3">
                <div className="flex items-start gap-2 text-[12px] text-[var(--primary)]">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[var(--destructive)]" />
                  <div>
                    <p className="font-medium">Rotate the PIN and disconnect all devices?</p>
                    <p className="mt-1 text-[11px] text-[var(--secondary)]">
                      Active transfers stop. Every device, including this page's room session, must
                      rejoin with the new PIN or QR code.
                    </p>
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <Button
                    variant="ghost"
                    onClick={() => setPhase('idle')}
                    disabled={phase === 'rotating'}
                    className="h-8 rounded-[8px] border border-[var(--border)] px-3 text-[12px] text-[var(--primary)] hover:bg-[var(--raised)]"
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={rotate}
                    disabled={phase === 'rotating'}
                    className="h-8 rounded-[8px] bg-[var(--destructive)] px-3 text-[12px] font-medium text-white hover:opacity-90"
                  >
                    <RefreshCw className={`size-3.5 ${phase === 'rotating' ? 'animate-spin' : ''}`} />
                    <span className="ml-1.5">{phase === 'rotating' ? 'Rotating…' : 'Rotate PIN'}</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Button
                  onClick={() => setPhase('confirm')}
                  className="h-9 w-full rounded-[10px] border border-[var(--border)] bg-[var(--raised)] text-[12px] font-medium text-[var(--primary)] hover:bg-[var(--surface)]"
                >
                  <KeyRound className="size-3.5" />
                  <span className="ml-1.5">Rotate PIN</span>
                </Button>
                <p className="text-[11px] text-[var(--muted)]">
                  Use this if the PIN or a QR code was shared with someone who should no longer join.
                  The new PIN is saved on this host.
                </p>
              </div>
            )}

            <Button
              variant="ghost"
              onClick={onClose}
              className="w-full rounded-[10px] border border-[var(--border)] text-[12px] text-[var(--primary)] hover:bg-[var(--raised)]"
            >
              Close
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
