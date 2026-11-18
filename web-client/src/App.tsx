import { useEffect, useRef, useState } from 'react'
import {
  ArrowRightLeft,
  Clipboard,
  Laptop,
  Lock,
  Moon,
  Plus,
  QrCode,
  Radio,
  Sun,
  Unlock,
} from 'lucide-react'
import { toast } from 'sonner'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/sonner'
import DeviceRadar, { type Device } from './components/DeviceRadar'
import DeviceRail from './components/DeviceRail'
import Telemetry from './components/Telemetry'
import TransferCard from './components/TransferCard'
import ClipboardBox from './components/ClipboardBox'
import QrPairingModal from './components/QrPairingModal'

const ROOM_PIN = '4829'

const INITIAL_DEVICES: Device[] = [
  { id: '1', name: 'This laptop', type: 'desktop', ip: '192.168.1.10', host: true },
  { id: '2', name: 'Android', type: 'mobile', ip: '192.168.1.24', transport: 'P2P', latency: 3, receiving: 64 },
  { id: '3', name: 'iPhone', type: 'browser', ip: '192.168.1.31', transport: 'browser', latency: 18 },
  { id: '4', name: 'Smart TV', type: 'tv', ip: '192.168.1.42', transport: 'browser', latency: 24 },
]

export default function App() {
  const [showQr, setShowQr] = useState(false)
  const [dark, setDark] = useState(false)
  const [isLocked, setIsLocked] = useState(false)
  const [selectedDevice, setSelectedDevice] = useState<Device | undefined>(INITIAL_DEVICES[1])
  const [mobileTab, setMobileTab] = useState<'radar' | 'devices' | 'transfer' | 'clipboard'>('radar')

  const globalFileInputRef = useRef<HTMLInputElement>(null)
  const pairingUrl = `${window.location.origin}/?pin=${ROOM_PIN}`

  // Apply dark mode class to <html> for root styling and portal dialogs
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])

  const toggleLock = () => {
    setIsLocked((prev) => {
      const next = !prev
      if (next) {
        toast.info('Room locked — New connections blocked')
      } else {
        toast.success(`Room unlocked — PIN ${ROOM_PIN} active`)
      }
      return next
    })
  }

  const handleGlobalUpload = (files: FileList | null) => {
    if (!files || files.length === 0) return
    toast.success(`Staged ${files.length} file(s) for P2P delivery`)
  }

  return (
    <div className={`${dark ? 'dark' : ''} min-h-[100dvh] lg:h-screen w-screen bg-[var(--canvas)] text-[var(--primary)] transition-colors duration-200 overflow-x-hidden lg:overflow-hidden flex flex-col p-3 sm:p-3.5 lg:p-4.5`}>
      <input
        ref={globalFileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => handleGlobalUpload(e.target.files)}
      />

      <div className="w-full h-full flex flex-col flex-1 min-h-0">
        {/* Top Header */}
        <header className="flex-shrink-0 mb-3 sm:mb-3.5 flex items-center justify-between gap-2 sm:gap-4 border-b border-[var(--border)] pb-3 sm:pb-3.5">
          {/* Brand Wordmark & Glyph */}
          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <div className="flex size-9 sm:size-10 items-center justify-center rounded-[10px] sm:rounded-[12px] border border-[var(--border)] bg-[var(--surface)] text-[var(--accent)] shadow-xs shrink-0">
              <svg width="22" height="22" viewBox="0 0 28 28" fill="none" aria-hidden="true" className="sm:w-6 sm:h-6">
                <path
                  d="M3 14h10M7 10l4 4-4 4M25 14H15M21 10l-4 4 4 4"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-1.5 sm:gap-2">
                <h1 className="text-[16px] sm:text-[18px] font-semibold tracking-tight leading-tight">LAN-Sync</h1>
                <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono bg-[var(--raised)] text-[var(--accent-text)]">
                  v3.0 P2P
                </span>
              </div>
              <p className="hidden md:block text-[12px] text-[var(--secondary)]">Local network file transfer & clipboard</p>
            </div>
          </div>

          {/* Header Action Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 lg:gap-3 shrink-0">
            <TooltipProvider delayDuration={150}>
              {/* Signature Room Pill */}
              <button
                type="button"
                onClick={toggleLock}
                title="Click to toggle room PIN lock"
                className="group flex h-9 sm:h-10 items-center gap-2 sm:gap-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 sm:px-5 lg:px-6 shadow-xs hover:border-[var(--secondary)] transition-all cursor-pointer whitespace-nowrap"
              >
                <span
                  className={`size-2 sm:size-2.5 rounded-full shrink-0 transition-colors ${
                    isLocked ? 'bg-[var(--destructive)]' : 'bg-[var(--success)]'
                  }`}
                />
                <span className="text-[12px] sm:text-[13px] font-medium text-[var(--secondary)]">
                  {isLocked ? 'Locked' : <><span className="hidden sm:inline">Room open · </span>PIN {ROOM_PIN}</>}
                </span>
                <span className="h-3 sm:h-3.5 w-px bg-[var(--border)] shrink-0" />
                <span className="text-[12px] sm:text-[13px] font-semibold text-[var(--accent-text)] group-hover:underline flex items-center gap-1 sm:gap-1.5 shrink-0">
                  {isLocked ? <Unlock className="size-3 sm:size-3.5" /> : <Lock className="size-3 sm:size-3.5" />}
                  <span className="hidden sm:inline">{isLocked ? 'Unlock' : 'Lock'}</span>
                </span>
              </button>

              {/* Pair Device Button */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setShowQr(true)}
                    className="h-9 sm:h-10 rounded-[10px] sm:rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-2.5 sm:px-5 lg:px-6 text-[13px] font-semibold text-[var(--primary)] hover:bg-[var(--raised)] shadow-xs transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-2 shrink-0"
                    aria-label="Pair device"
                  >
                    <QrCode className="size-4 text-[var(--accent)] sm:hidden" />
                    <span className="hidden sm:inline">Pair device</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>Pair device (QR / PIN)</TooltipContent>
              </Tooltip>

              {/* Theme Toggle Button */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setDark(!dark)}
                    aria-label="Toggle theme"
                    className="size-9 sm:size-10 rounded-[10px] sm:rounded-[12px] border border-[var(--border)] bg-[var(--surface)] text-[var(--secondary)] hover:bg-[var(--raised)] hover:text-[var(--primary)] inline-flex items-center justify-center shadow-xs transition-all cursor-pointer shrink-0"
                  >
                    {dark ? <Sun className="size-4 sm:size-4.5" /> : <Moon className="size-4 sm:size-4.5" />}
                  </button>
                </TooltipTrigger>
                <TooltipContent>{dark ? 'Light theme' : 'Dark theme'}</TooltipContent>
              </Tooltip>

              {/* Send Files CTA Button */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => globalFileInputRef.current?.click()}
                    className="h-9 sm:h-10 gap-2 rounded-[10px] sm:rounded-[12px] bg-[var(--primary)] px-3 sm:px-5 lg:px-6 text-[13px] font-semibold text-[var(--canvas)] hover:bg-[var(--secondary)] shadow-xs transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center shrink-0 min-w-0 sm:min-w-[136px]"
                    aria-label="Send files"
                  >
                    <Plus className="size-4 shrink-0" />
                    <span className="hidden sm:inline">Send files</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>Send files</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </header>

        {/* Mobile View Switcher (< 1024px) */}
        <div className="flex lg:hidden mb-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-1 flex-shrink-0 grid grid-cols-4 gap-1">
          <button
            onClick={() => setMobileTab('radar')}
            className={`py-1.5 px-1.5 rounded-[8px] text-[12px] font-medium flex items-center justify-center gap-1 sm:gap-1.5 transition-all ${
              mobileTab === 'radar'
                ? 'bg-[var(--raised)] text-[var(--primary)] font-semibold shadow-xs'
                : 'text-[var(--secondary)] hover:text-[var(--primary)]'
            }`}
          >
            <Radio className="size-3.5 shrink-0" />
            <span className="truncate">Radar</span>
          </button>
          <button
            onClick={() => setMobileTab('devices')}
            className={`py-1.5 px-1.5 rounded-[8px] text-[12px] font-medium flex items-center justify-center gap-1 sm:gap-1.5 transition-all ${
              mobileTab === 'devices'
                ? 'bg-[var(--raised)] text-[var(--primary)] font-semibold shadow-xs'
                : 'text-[var(--secondary)] hover:text-[var(--primary)]'
            }`}
          >
            <Laptop className="size-3.5 shrink-0" />
            <span className="truncate">Devices</span>
          </button>
          <button
            onClick={() => setMobileTab('transfer')}
            className={`py-1.5 px-1.5 rounded-[8px] text-[12px] font-medium flex items-center justify-center gap-1 sm:gap-1.5 transition-all ${
              mobileTab === 'transfer'
                ? 'bg-[var(--raised)] text-[var(--primary)] font-semibold shadow-xs'
                : 'text-[var(--secondary)] hover:text-[var(--primary)]'
            }`}
          >
            <ArrowRightLeft className="size-3.5 shrink-0" />
            <span className="truncate">Transfer</span>
          </button>
          <button
            onClick={() => setMobileTab('clipboard')}
            className={`py-1.5 px-1.5 rounded-[8px] text-[12px] font-medium flex items-center justify-center gap-1 sm:gap-1.5 transition-all ${
              mobileTab === 'clipboard'
                ? 'bg-[var(--raised)] text-[var(--primary)] font-semibold shadow-xs'
                : 'text-[var(--secondary)] hover:text-[var(--primary)]'
            }`}
          >
            <Clipboard className="size-3.5 shrink-0" />
            <span className="truncate">Clipboard</span>
          </button>
        </div>

        {/* Fullscreen 3-Column Bento Dashboard (Strict Equal-Height on Desktop, Adaptive on Mobile) */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)_340px] xl:grid-cols-[320px_minmax(0,1fr)_360px] 2xl:grid-cols-[340px_minmax(0,1fr)_380px] gap-3.5 min-h-0 overflow-y-auto lg:overflow-hidden">
          {/* Column 1 (Left): Devices Rail (Full Vertical Height) */}
          <div className={`min-h-0 flex-col ${mobileTab === 'devices' ? 'flex flex-1' : 'hidden lg:flex'}`}>
            <DeviceRail
              devices={INITIAL_DEVICES}
              selectedId={selectedDevice?.id}
              onSelectDevice={(d) => {
                setSelectedDevice(d)
                toast.info(`Selected ${d.name} (${d.ip})`)
              }}
              onPair={() => setShowQr(true)}
            />
          </div>

          {/* Column 2 (Center): Radar Discovery + Telemetry */}
          <div className={`min-h-0 flex-col gap-3.5 ${mobileTab === 'radar' ? 'flex flex-1' : 'hidden lg:flex'}`}>
            {/* Enlarged Radar Card taking primary flexible space */}
            <DeviceRadar
              devices={INITIAL_DEVICES}
              selectedId={selectedDevice?.id}
              onSelectDevice={(d) => {
                setSelectedDevice(d)
                toast.info(`Selected ${d.name} (${d.ip})`)
              }}
            />
            {/* Telemetry Strip neatly anchored at the bottom of the center column */}
            <div className="flex-shrink-0">
              <Telemetry />
            </div>
          </div>

          {/* Column 3 (Right): Active Transfer + Universal Clipboard */}
          <div className={`min-h-0 flex-col gap-3.5 ${(mobileTab === 'transfer' || mobileTab === 'clipboard') ? 'flex flex-1' : 'hidden lg:flex'}`}>
            <div className={`flex-shrink-0 ${mobileTab === 'clipboard' ? 'hidden lg:block' : 'block'}`}>
              <TransferCard
                onPickFiles={() => globalFileInputRef.current?.click()}
              />
            </div>
            {/* ClipboardBox */}
            <div className={`flex-1 min-h-0 flex flex-col ${mobileTab === 'transfer' ? 'hidden lg:flex' : 'flex'}`}>
              <ClipboardBox />
            </div>
          </div>
        </div>

        {/* Minimalist Micro Footer */}
        <footer className="flex-shrink-0 mt-2.5 pt-2 flex flex-col sm:flex-row items-center justify-between gap-2 border-t border-[var(--border)] text-[11px] font-mono text-[var(--muted)]">
          <div className="flex items-center gap-2">
            <span className="size-2 rounded-full bg-[var(--success)]" />
            <span>Zero-cloud · DTLS 1.3 encrypted P2P channels</span>
          </div>
          <span>Wi-Fi Multicast 239.255.77.77:53318</span>
        </footer>
      </div>

      {/* QR Pairing Modal */}
      {showQr && (
        <QrPairingModal
          url={pairingUrl}
          pin={ROOM_PIN}
          onClose={() => setShowQr(false)}
        />
      )}

      {/* Toast Notifier */}
      <Toaster position="bottom-right" richColors />
    </div>
  )

}
