import { useState, type FormEvent } from 'react'
import { KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export default function PinGate({
  hostName,
  error,
  onSubmit,
}: {
  hostName?: string
  error: string | null
  onSubmit: (pin: string) => boolean
}) {
  const [digits, setDigits] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setLocalError(null)
    if (!onSubmit(digits)) setLocalError('The PIN is 4 to 8 digits.')
  }

  return (
    <div className="min-h-[100dvh] w-full bg-[var(--canvas)] text-[var(--primary)] flex items-center justify-center p-4">
      <div className="w-full max-w-[400px] rounded-[18px] border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex size-10 items-center justify-center rounded-[12px] border border-[var(--border)] bg-[var(--raised)] text-[var(--accent)]">
            <KeyRound className="size-5" />
          </div>
          <div>
            <h1 className="text-[18px] font-semibold tracking-tight leading-tight">LAN-Sync</h1>
            <p className="text-[11px] font-mono text-[var(--muted)]">Room PIN required</p>
          </div>
        </div>

        <h2 className="mt-6 text-[16px] font-semibold">Join the room</h2>
        <p className="mt-1 text-[12px] leading-relaxed text-[var(--secondary)]">
          Enter the room PIN shown on {hostName ?? 'the host device'}. The PIN is only readable on the
          machine running the engine.
        </p>

        <form onSubmit={submit} className="mt-5 space-y-3">
          <Input
            value={digits}
            onChange={(e) => setDigits(e.target.value.replace(/\D/g, '').slice(0, 8))}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={8}
            aria-label="Room PIN"
            placeholder="••••"
            className="h-14 rounded-[12px] border-[var(--border)] bg-[var(--canvas)] text-center font-mono text-[22px] tracking-[0.4em] text-[var(--primary)] placeholder:text-[var(--muted)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
          />

          {(localError ?? error) && (
            <p className="text-[12px] text-[var(--destructive)]" role="alert">
              {localError ?? error}
            </p>
          )}

          <Button
            type="submit"
            disabled={digits.length < 4}
            className="h-10 w-full rounded-[10px] bg-[var(--primary)] text-[var(--canvas)] hover:bg-[var(--secondary)] disabled:opacity-40"
          >
            Join room
          </Button>
        </form>

        <p className="mt-4 text-[11px] font-mono text-[var(--muted)]">
          Or open the pairing link shared by the host.
        </p>
      </div>
    </div>
  )
}
