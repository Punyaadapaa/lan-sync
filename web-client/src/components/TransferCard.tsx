import { HardDrive, UploadCloud } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'

const notEnabled = () => toast.info('File transfer is not enabled in this build')

export default function TransferCard() {
  return (
    <Card className="relative flex flex-col rounded-[16px] border border-[var(--border)] bg-[var(--surface)] shadow-sm overflow-hidden">
      <CardHeader className="flex-row items-center justify-between space-y-0 p-5 pb-3">
        <div className="flex items-center gap-2.5">
          <CardTitle className="text-[15px] font-semibold tracking-tight text-[var(--primary)]">
            Active Transfer
          </CardTitle>
          <span className="flex items-center justify-center h-5 px-2 rounded-full bg-[var(--raised)] font-mono text-[11px] text-[var(--muted)] font-medium">
            0 of 0
          </span>
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={notEnabled}
          className="h-7 px-2.5 text-[11px] text-[var(--secondary)] hover:text-[var(--primary)] hover:bg-[var(--raised)] font-medium"
        >
          <UploadCloud className="size-3.5 mr-1 text-[var(--accent)]" />
          Send file
        </Button>
      </CardHeader>

      <CardContent className="p-5 pt-0">
        <div className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-[var(--border)] bg-[var(--canvas)] p-6 text-center">
          <UploadCloud className="size-5 text-[var(--muted)]" />
          <p className="mt-2 text-[13px] font-semibold text-[var(--primary)]">No active transfer</p>
          <p className="mt-0.5 text-[11px] text-[var(--secondary)]">
            File transfer is not enabled in this build.
          </p>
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
        </div>
        <p className="text-[11px] text-[var(--muted)] font-mono">Nothing transferred yet.</p>
      </CardFooter>
    </Card>
  )
}
