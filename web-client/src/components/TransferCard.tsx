import { useRef, useState } from 'react'
import { Check, FileCode, FileVideo, HardDrive, Pause, Play, UploadCloud } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'

interface TransferItem {
  id: string
  name: string
  size: string
  recipient: string
  progress: number
  speed: string
  status: 'transferring' | 'paused' | 'completed'
}

export default function TransferCard({
  onPickFiles,
}: {
  onPickFiles?: () => void
}) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = useState(false)

  const [activeTransfer, setActiveTransfer] = useState<TransferItem>({
    id: 't-1',
    name: 'family_4k.mp4',
    size: '842 MB',
    recipient: 'Android · 192.168.1.24',
    progress: 64,
    speed: '68.4 MB/s',
    status: 'transferring',
  })

  const [completedItems, setCompletedItems] = useState([
    { id: 'c-1', name: 'design-system.zip', size: '18.2 MB', time: 'Just now' },
  ])

  const togglePause = () => {
    setActiveTransfer((prev) => {
      const nextStatus = prev.status === 'transferring' ? 'paused' : 'transferring'
      toast(nextStatus === 'paused' ? 'Transfer paused' : 'Transfer resumed')
      return { ...prev, status: nextStatus }
    })
  }

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return
    const file = files[0]
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1)

    // Simulate sending new file
    setActiveTransfer({
      id: `t-${Date.now()}`,
      name: file.name,
      size: `${sizeMb} MB`,
      recipient: 'Android · 192.168.1.24',
      progress: 5,
      speed: '72.1 MB/s',
      status: 'transferring',
    })

    toast.info(`Sending ${file.name} to Android...`)

    // Simulate transfer progress over 3 seconds
    let cur = 5
    const interval = setInterval(() => {
      cur += 15
      if (cur >= 100) {
        clearInterval(interval)
        setActiveTransfer((prev) => ({ ...prev, progress: 100, status: 'completed' }))
        setCompletedItems((prev) => [
          { id: `c-${Date.now()}`, name: file.name, size: `${sizeMb} MB`, time: 'Just now' },
          ...prev,
        ])
        toast.success(`Transfer completed: ${file.name}`)
      } else {
        setActiveTransfer((prev) => ({ ...prev, progress: cur }))
      }
    }, 400)
  }

  return (
    <Card
      onDragOver={(e) => {
        e.preventDefault()
        setIsDragging(true)
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setIsDragging(false)
        handleFiles(e.dataTransfer.files)
      }}
      className={`relative flex flex-col rounded-[16px] border bg-[var(--surface)] shadow-sm transition-all overflow-hidden ${
        isDragging
          ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/20 bg-[var(--raised)]/50'
          : 'border-[var(--border)]'
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />

      <CardHeader className="flex-row items-center justify-between space-y-0 p-5 pb-3">
        <div className="flex items-center gap-2.5">
          <CardTitle className="text-[15px] font-semibold tracking-tight text-[var(--primary)]">
            Active Transfer
          </CardTitle>
          <span className="flex items-center justify-center h-5 px-2 rounded-full bg-[var(--raised)] font-mono text-[11px] text-[var(--muted)] font-medium">
            1 of {1 + completedItems.length}
          </span>
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => fileInputRef.current?.click()}
          className="h-7 px-2.5 text-[11px] text-[var(--secondary)] hover:text-[var(--primary)] hover:bg-[var(--raised)] font-medium"
        >
          <UploadCloud className="size-3.5 mr-1 text-[var(--accent)]" />
          Send file
        </Button>
      </CardHeader>

      <CardContent className="p-5 pt-0">
        {/* Recipient Device Chip */}
        <div className="flex items-center justify-between text-[11px] font-mono pb-2">
          <span className="text-[var(--secondary)]">Destination:</span>
          <span className="text-[var(--accent-text)] font-semibold">{activeTransfer.recipient}</span>
        </div>

        {/* Transfer Progress Box */}
        <div className="rounded-[12px] border border-[var(--border)] bg-[var(--canvas)] p-3.5 space-y-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-[var(--accent)]">
                {activeTransfer.name.endsWith('.mp4') ? (
                  <FileVideo className="size-4" />
                ) : (
                  <FileCode className="size-4" />
                )}
              </div>
              <div className="truncate">
                <p className="text-[13px] font-semibold text-[var(--primary)] truncate">
                  {activeTransfer.name}
                </p>
                <p className="text-[11px] font-mono text-[var(--muted)]">
                  {activeTransfer.size} · {activeTransfer.speed}
                </p>
              </div>
            </div>

            <Button
              size="icon"
              variant="ghost"
              onClick={togglePause}
              className="size-7 rounded-[8px] hover:bg-[var(--raised)] text-[var(--secondary)]"
              aria-label={activeTransfer.status === 'paused' ? 'Resume' : 'Pause'}
            >
              {activeTransfer.status === 'paused' ? (
                <Play className="size-3.5 text-[var(--success)]" />
              ) : (
                <Pause className="size-3.5" />
              )}
            </Button>
          </div>

          {/* Progress Bar */}
          <div className="space-y-1">
            <Progress
              value={activeTransfer.progress}
              className="h-2 bg-[var(--track)]"
              indicatorClassName="bg-[var(--accent)] transition-all duration-300"
            />
            <div className="flex items-center justify-between font-mono text-[11px] text-[var(--muted)]">
              <span>{activeTransfer.status === 'paused' ? 'Paused' : 'Streaming WebRTC'}</span>
              <span className="text-[var(--accent-text)] font-semibold">{activeTransfer.progress}%</span>
            </div>
          </div>
        </div>

        {/* Checksum & Status indicator */}
        <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--muted)]">
          <span className="flex items-center gap-1.5 font-mono">
            <HardDrive className="size-3" /> 64 KB chunks
          </span>
          <span className="font-mono">Checksum SHA-256</span>
        </div>
      </CardContent>

      {/* Completed transfers list */}
      <CardFooter className="flex-col items-stretch border-t border-[var(--border)] p-4 bg-[var(--canvas)]/30 space-y-2">
        <div className="flex items-center justify-between text-[11px] font-medium text-[var(--muted)]">
          <span>COMPLETED IN THIS SESSION</span>
          <Check className="size-3 text-[var(--success)]" />
        </div>

        {completedItems.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between p-2 rounded-[8px] bg-[var(--surface)] border border-[var(--border)] text-[12px]"
          >
            <div className="truncate pr-2">
              <span className="font-medium text-[var(--primary)] truncate block">{item.name}</span>
              <span className="text-[10px] font-mono text-[var(--muted)]">{item.size} · verified</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <span className="text-[10px] font-mono text-[var(--success)] font-medium">100%</span>
              <Check className="size-3.5 text-[var(--success)]" />
            </div>
          </div>
        ))}
      </CardFooter>
    </Card>
  )
}
