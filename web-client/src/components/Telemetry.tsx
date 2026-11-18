import { Activity, ShieldCheck, Zap } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'

export default function Telemetry() {
  const stats = [
    {
      label: 'Throughput',
      value: '68.4',
      unit: 'MB/s',
      context: 'Direct WebRTC DataChannel',
      icon: Zap,
      accent: true,
    },
    {
      label: 'Chunks Processed',
      value: '14,820',
      unit: '',
      context: '64 KB binary blocks',
      icon: Activity,
      accent: false,
    },
    {
      label: 'Room Hash (TLS)',
      value: 'A94A…BBD3',
      unit: '',
      context: 'SHA-256 Room Isolation',
      icon: ShieldCheck,
      accent: false,
    },
  ]

  return (
    <Card className="rounded-[16px] border-[var(--border)] bg-[var(--surface)] shadow-sm">
      <CardContent className="grid grid-cols-3 divide-x divide-[var(--border)] p-3 sm:p-5">
        {stats.map((s, i) => {
          const Icon = s.icon
          return (
            <div
              key={s.label}
              className={`flex flex-col justify-between ${
                i === 0
                  ? 'pr-2 sm:pr-4 md:pr-6'
                  : i === 1
                  ? 'px-2 sm:px-4 md:px-6'
                  : 'pl-2 sm:pl-4 md:pl-6'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] sm:text-[12px] text-[var(--muted)] gap-1">
                <span className="truncate">{s.label}</span>
                <Icon className={`size-3 sm:size-3.5 shrink-0 ${s.accent ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}`} />
              </div>

              <div className="my-1 sm:my-1.5 flex items-baseline gap-1 sm:gap-1.5">
                <span
                  className={`font-mono text-[16px] sm:text-[20px] md:text-[24px] font-semibold tracking-tight truncate ${
                    s.accent ? 'text-[var(--accent-text)]' : 'text-[var(--primary)]'
                  }`}
                >
                  {s.value}
                </span>
                {s.unit && (
                  <span className="font-mono text-[10px] sm:text-[12px] font-medium text-[var(--secondary)] shrink-0">
                    {s.unit}
                  </span>
                )}
              </div>

              <span className="text-[10px] sm:text-[11px] font-mono text-[var(--muted)] truncate hidden sm:block">
                {s.context}
              </span>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
