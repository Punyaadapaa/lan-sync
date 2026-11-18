import { useState } from 'react'
import { Check, Clipboard, Copy, Laptop, Send, Smartphone, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

interface ClipboardItem {
  id: string
  content: string
  timestamp: string
  device: string
  deviceType: 'laptop' | 'phone'
}

export default function ClipboardBox() {
  const [items, setItems] = useState<ClipboardItem[]>([
    {
      id: '1',
      content: 'https://192.168.1.10:8443',
      timestamp: 'just now',
      device: 'Laptop',
      deviceType: 'laptop',
    },
    {
      id: '2',
      content: 'golang.org/x/net/websocket',
      timestamp: '2 min ago',
      device: 'Android',
      deviceType: 'phone',
    },
    {
      id: '3',
      content: '239.255.77.77:53318',
      timestamp: '4 min ago',
      device: 'Laptop',
      deviceType: 'laptop',
    },
    {
      id: '4',
      content: 'ROOM_LOCK_SECRET_DTLS_2026',
      timestamp: '12 min ago',
      device: 'Laptop',
      deviceType: 'laptop',
    },
  ])

  const [draft, setDraft] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const send = () => {
    const content = draft.trim()
    if (!content) return
    setItems((prev) => [
      {
        id: `${Date.now()}`,
        content,
        timestamp: 'just now',
        device: 'Laptop',
        deviceType: 'laptop',
      },
      ...prev,
    ])
    setDraft('')
    toast.success('Broadcasted to all peers in the room')
  }

  const copy = (id: string, content: string) => {
    void navigator.clipboard.writeText(content)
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

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id))
    toast('Clip removed')
  }

  return (
    <Card className="flex flex-col flex-1 min-h-0 rounded-[16px] border-[var(--border)] bg-[var(--surface)] shadow-sm overflow-hidden">
      <CardHeader className="flex-row items-center justify-between space-y-0 p-5 pb-3">
        <div className="flex items-center gap-2">
          <CardTitle className="text-[15px] font-semibold tracking-tight text-[var(--primary)]">
            Universal Clipboard
          </CardTitle>
          <span className="flex items-center justify-center h-5 px-2 rounded-full bg-[var(--raised)] font-mono text-[11px] text-[var(--muted)] font-medium">
            {items.length}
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
        {/* Input Composer */}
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
              placeholder="Paste or type text to sync..."
              className="h-10 rounded-[10px] border-[var(--border)] bg-[var(--canvas)] px-3 pr-10 text-[12px] text-[var(--primary)] placeholder:text-[var(--muted)] focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
            />
            {navigator.clipboard && !draft && (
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
            disabled={!draft.trim()}
            className="size-10 shrink-0 rounded-[10px] bg-[var(--primary)] text-[var(--canvas)] hover:bg-[var(--secondary)] disabled:opacity-40"
            aria-label="Send clip"
          >
            <Send className="size-4" />
          </Button>
        </form>

        {/* Clipboard Sync List (Fills height down to the bottom) */}
        <ul className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-1">
          {items.map((item) => (
            <li
              key={item.id}
              className="group flex items-center justify-between rounded-[10px] p-2.5 hover:bg-[var(--raised)]/60 border border-transparent hover:border-[var(--border)] transition-all"
            >
              <div className="min-w-0 pr-3">
                <p className="text-[12px] font-mono text-[var(--primary)] truncate select-all">
                  {item.content}
                </p>
                <div className="flex items-center gap-2 mt-0.5 text-[11px] text-[var(--muted)] font-mono">
                  <span className="flex items-center gap-1">
                    {item.deviceType === 'laptop' ? (
                      <Laptop className="size-3" />
                    ) : (
                      <Smartphone className="size-3" />
                    )}
                    {item.device}
                  </span>
                  <span>·</span>
                  <span>{item.timestamp}</span>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100 transition-opacity">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 rounded-[6px] text-[var(--secondary)] hover:text-[var(--primary)] hover:bg-[var(--surface)]"
                  onClick={() => copy(item.id, item.content)}
                  aria-label={`Copy ${item.content}`}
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
                  onClick={() => removeItem(item.id)}
                  aria-label="Delete clip"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </li>
          ))}
        </ul>

        {/* Card Footer matching bottom baseline */}
        <div className="flex items-center justify-between text-[11px] text-[var(--muted)] pt-3 border-t border-[var(--border)] font-mono flex-shrink-0 mt-auto">
          <span>Synced over WebSocket</span>
          <span>Zero cloud relay</span>
        </div>
      </CardContent>
    </Card>
  )
}
