import { useEffect, useState } from 'react'
import { Check, Clipboard, Copy, Laptop, Send, Smartphone, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { Clip } from '@/lib/room'
import { copyText } from '@/lib/utils'

function formatAge(at: number, now: number) {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 10) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`
  return `${Math.floor(seconds / 3600)} h ago`
}

export default function ClipboardBox({
  clips,
  connected,
  onSend,
  onDismiss,
}: {
  clips: Clip[]
  connected: boolean
  onSend: (text: string) => string | null
  onDismiss: (id: string) => void
}) {
  const [draft, setDraft] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  // Tick every 30s so relative timestamps (e.g. "2 min ago") stay accurate.
  useEffect(() => {
    if (!clips.length) return
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [clips.length])

  const send = () => {
    const content = draft.trim()
    if (!content) return
    const error = onSend(content)
    if (error) {
      toast.error(error)
      return
    }
    setDraft('')
    toast.success('Broadcast to the room')
  }

  const copy = async (id: string, content: string) => {
    if (!(await copyText(content))) {
      toast.error('Could not copy. Select the text and copy manually.')
      return
    }
    setCopiedId(id)
    toast.success('Copied to system clipboard')
    setTimeout(() => setCopiedId(null), 1500)
  }

  const pasteFromSystem = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        setDraft(text)
        toast.info('Pasted from system clipboard')
      }
    } catch {
      toast.error('Clipboard access not granted')
    }
  }

  return (
    <Card className="flex flex-col flex-1 min-h-0 rounded-[16px] border-[var(--border)] bg-[var(--surface)] shadow-sm overflow-hidden">
      <CardHeader className="flex-row items-center justify-between space-y-0 p-5 pb-3">
        <div className="flex items-center gap-2">
          <CardTitle className="text-[15px] font-semibold tracking-tight text-[var(--primary)]">
            Universal Clipboard
          </CardTitle>
          <span className="flex items-center justify-center h-5 px-2 rounded-full bg-[var(--raised)] font-mono text-[11px] text-[var(--muted)] font-medium">
            {clips.length}
          </span>
        </div>
        <Badge
          variant="outline"
          className="border-[var(--border)] px-2 py-0 text-[11px] font-normal text-[var(--muted)]"
        >
          Room Broadcast
        </Badge>
      </CardHeader>

      <CardContent className="flex flex-col flex-1 min-h-0 p-5 pt-0 space-y-3 overflow-hidden">
        <form
          className="relative flex items-center gap-2 flex-shrink-0"
          onSubmit={(e) => {
            e.preventDefault()
            send()
          }}
        >
          <div className="relative flex-1">
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={!connected}
              placeholder={connected ? 'Paste or type text to sync...' : 'Join a room to sync clips'}
              className="h-10 rounded-[10px] border-[var(--border)] bg-[var(--canvas)] px-3 pr-10 text-[12px] text-[var(--primary)] placeholder:text-[var(--muted)] focus-visible:ring-1 focus-visible:ring-[var(--accent)] disabled:opacity-60"
            />
            {navigator.clipboard && !draft && connected && (
              <button
                type="button"
                onClick={pasteFromSystem}
                title="Paste from clipboard"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--primary)] transition-colors"
              >
                <Clipboard className="size-4" />
              </button>
            )}
          </div>
          <Button
            type="submit"
            size="icon"
            disabled={!draft.trim() || !connected}
            className="size-10 shrink-0 rounded-[10px] bg-[var(--primary)] text-[var(--canvas)] hover:bg-[var(--secondary)] disabled:opacity-40"
            aria-label="Send clip"
          >
            <Send className="size-4" />
          </Button>
        </form>

        <ul className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-1">
          {clips.length === 0 && (
            <li className="flex h-full flex-col items-center justify-center rounded-[10px] border border-dashed border-[var(--border)] p-4 text-center">
              <Clipboard className="size-4 text-[var(--muted)]" />
              <p className="mt-2 text-[12px] font-medium text-[var(--secondary)]">No clips yet</p>
              <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                Send text from any device in this room.
              </p>
            </li>
          )}

          {clips.map((item) => (
            <li
              key={item.id}
              className="group flex items-center justify-between rounded-[10px] p-2.5 hover:bg-[var(--raised)]/60 border border-transparent hover:border-[var(--border)] transition-all"
            >
              <div className="min-w-0 pr-3">
                <p className="text-[12px] font-mono text-[var(--primary)] truncate select-all">
                  {item.text}
                </p>
                <div className="flex items-center gap-2 mt-0.5 text-[11px] text-[var(--muted)] font-mono">
                  <span className="flex items-center gap-1">
                    {item.self ? <Laptop className="size-3" /> : <Smartphone className="size-3" />}
                    {item.device}
                  </span>
                  <span>·</span>
                  <span title={new Date(item.at).toLocaleTimeString()}>{formatAge(item.at, now)}</span>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100 transition-opacity">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 rounded-[6px] text-[var(--secondary)] hover:text-[var(--primary)] hover:bg-[var(--surface)]"
                  onClick={() => copy(item.id, item.text)}
                  aria-label={`Copy ${item.text}`}
                >
                  {copiedId === item.id ? (
                    <Check className="size-3.5 text-[var(--success)]" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 rounded-[6px] text-[var(--muted)] hover:text-[var(--destructive)] hover:bg-[var(--surface)]"
                  onClick={() => {
                    onDismiss(item.id)
                    toast('Clip removed')
                  }}
                  aria-label="Delete clip"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </li>
          ))}
        </ul>

        <div className="flex items-center justify-between text-[11px] text-[var(--muted)] pt-3 border-t border-[var(--border)] font-mono flex-shrink-0 mt-auto">
          <span>Synced over WebSocket</span>
          <span>Zero cloud relay</span>
        </div>
      </CardContent>
    </Card>
  )
}
