import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import {
  ArrowRightLeft,
  Clipboard,
  Laptop,
  Link2,
  Moon,
  Plus,
  Radio,
  Sun,
  ShieldAlert,
  ShieldCheck,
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
import RoomSecurityModal from './components/RoomSecurityModal'
import PinGate from './components/PinGate'
import { useRoom } from './hooks/useRoom'
import { isActive, transferPercent } from './lib/transfer'
import { fetchPairToken } from '@/lib/api'

function kindToType(kind: string): Device['type'] {
  if (kind === 'mobile' || kind === 'browser' || kind === 'tv') return kind
  return 'desktop'
}

// The engine reports loopback sockets as ::1 / 127.0.0.1; "localhost" reads
// better on a device label and is equally true.
function formatAddr(addr?: string): string | undefined {
  return addr === '::1' || addr === '127.0.0.1' ? 'localhost' : addr
}

// Security indicator: shows CA fingerprint status
export function SecurityStatus({
  pinState,
  isLocal,
}: {
  pinState: ReturnType<typeof useRoom>['pinState']
  isLocal: ReturnType<typeof useRoom>['isLocal']
}) {
  if (pinState !== 'ready') return null

  const caFingerprint = localStorage.getItem('lansync:caFingerprint')
  const isSecure = isLocal || caFingerprint !== null

  return (
    <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--muted)]">
      <span
        className={`size-2 rounded-full ${
          isSecure
            ? 'bg-[var(--success)]'
            : 'bg-[var(--accent)] animate-pulse'
        }`}
      />
      {isSecure
        ? isLocal
          ? 'Local connection (trusted)'
          : 'Certificate pinned'
        : 'No CA fingerprint — verify QR'}
    </div>
  )
}

// A pairing link opened on localhost (or a non-LAN address such as Tailscale)
// is useless to a phone: QrPairingModal swaps in the machine's LAN address.

export default function App() {
  const room = useRoom()
  const [showQr, setShowQr] = useState(false)
  const [showSecurity, setShowSecurity] = useState(false)
  const [dark, setDark] = useState(false)
  const [selectedId, setSelectedId] = useState<string>()
  const [mobileTab, setMobileTab] = useState<'radar' | 'devices' | 'transfer' | 'clipboard'>('radar')
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])

  const devices: Device[] = []
  if (room.self) {
    devices.push({
      id: room.self.id,
      name: room.self.name,
      type: kindToType(room.self.kind),
      addr: formatAddr(room.self.addr),
      transport: 'browser',
      self: true,
    })
  }

  const seen = new Set(devices.map((d) => d.id))
  const others = [...room.peers, ...room.lanPeers]
  // A guest device is not the engine's machine, so the host belongs on the
  // radar. On the host itself it would just duplicate this browser.
  if (!room.isLocal && room.host) others.push(room.host)

  for (const peer of others) {
    if (seen.has(peer.id)) continue
    seen.add(peer.id)
    const isHost = !room.isLocal && peer.id === room.host?.id
    devices.push({
      id: peer.id,
      name: peer.name,
      type: kindToType(peer.kind),
      addr: formatAddr(peer.addr),
      transport: isHost || peer.source === 'lan' ? 'P2P' : 'browser',
      host: isHost,
    })
  }

  const online = room.status === 'online'
  // null means "connected": the pill then renders the PIN, which is shorter on
  // mobile than the full sentence.
  const statusText: string | null =
    room.pinState === 'resolving'
      ? 'Connecting…'
      : room.pinState === 'required'
      ? 'PIN required'
      : room.pinState === 'unreachable'
      ? 'Engine offline'
      : room.status === 'online'
      ? null
      : room.status === 'reconnecting'
      ? 'Reconnecting…'
      : room.status === 'offline'
      ? 'Engine offline'
      : 'Connecting…'
  const dotClass = online
    ? 'bg-[var(--success)]'
    : room.status === 'connecting' || room.status === 'reconnecting'
    ? 'bg-[var(--accent)]'
    : 'bg-[var(--destructive)]'

  const pair = () => (room.pin ? setShowQr(true) : toast.info('Join a room first'))

  // Only another browser in the room can take a WebRTC offer; the engine machine
  // and LAN agents are discovery-only here.
  const browserPeers = devices.filter((d) => !d.self && d.transport === 'browser')
  // An explicit selection is honored: picking a LAN device must not silently
  // redirect the file to some other browser.
  const selected = devices.find((d) => d.id === selectedId)
  const target = selectedId === undefined ? browserPeers[0] : browserPeers.find((d) => d.id === selectedId)
  const noTarget = () => {
    if (selected?.self) toast.info('That is this device. Pick another browser peer.')
    else if (selected) toast.info('Only another browser can receive files in this build.')
    else toast.info('No browser peer in this room yet')
  }
  const activeTransfer = room.transfers.find((t) => isActive(t.state))
  const throughput = room.transfers.reduce((sum, t) => (isActive(t.state) ? sum + t.speed : sum), 0)
  const activeLabel = activeTransfer
    ? `${activeTransfer.direction === 'send' ? 'Sending' : 'Receiving'} · ${transferPercent(activeTransfer)}%`
    : undefined

  // Refresh pair token callback for the QR modal
  const refreshPairToken = useCallback(async () => {
    try {
      return await fetchPairToken()
    } catch {
      toast.error('Could not generate new pairing token')
      return ''
    }
  }, [])

  const pickFiles = () => {
    if (!target) {
      noTarget()
      return
    }
    fileInput.current?.click()
  }

  const sendToPeer = (files: File[]) => {
    if (!target) {
      noTarget()
      return
    }
    const error = room.sendFiles(target.id, files)
    if (error) {
      toast.error(error)
      return
    }
    toast.info(files.length === 1 ? `Sending ${files[0].name}` : `Sending ${files.length} files`)
  }

  const onFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length) sendToPeer(files)
  }

  const select = (device: Device) => {
    setSelectedId(device.id)
    toast.info(`Selected ${device.name}${device.addr ? ` (${device.addr})` : ''}`)
  }

  // Check if we're on HTTP (insecure fallback)
  const isHttpFallback = window.location.protocol === 'http:'

  if (room.pinState === 'required') {
    return <PinGate hostName={room.host?.name} error={room.pinError} onSubmit={room.submitPin} />
  }

  return (
    <div className={`${dark ? 'dark' : ''} min-h-[100dvh] lg:h-screen w-screen bg-[var(--canvas)] text-[var(--primary)] transition-colors duration-200 overflow-x-hidden lg:overflow-hidden flex flex-col p-3 sm:p-3.5 lg:p-4.5`}>
      <div className="w-full h-full flex flex-col flex-1 min-h-0">
        {/* HTTP Fallback Warning Banner */}
        {isHttpFallback && (
          <div className="flex-shrink-0 mb-2.5 flex items-center gap-2 rounded-[10px] border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 p-3 text-[11px] font-mono text-[var(--destructive)]" role="alert">
            <ShieldAlert className="size-3.5 shrink-0" />
            <span className="font-medium">Insecure transport</span>
            <span className="flex-1">Clipboard disabled on HTTP. Use HTTPS for clipboard sync. File transfer still works.</span>
          </div>
        )}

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
              {/* Room Status Pill */}
              <div
                title="Room status"
                className="group flex h-9 sm:h-10 items-center gap-2 sm:gap-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 sm:px-5 lg:px-6 shadow-xs whitespace-nowrap"
              >
                <span className={`size-2 sm:size-2.5 rounded-full shrink-0 transition-colors ${dotClass}`} />
                <span className="text-[12px] sm:text-[13px] font-medium text-[var(--secondary)]">
                  {statusText ??
                    (room.pin ? (
                      <>
                        <span className="hidden sm:inline">Room open · </span>PIN {room.pin}
                      </>
                    ) : (
                      'Room open'
                    ))}
                </span>
              </div>

              {/* Pair Device Button */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={pair}
                    disabled={!room.pin}
                    className="h-9 sm:h-10 rounded-[10px] sm:rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-2.5 sm:px-5 lg:px-6 text-[13px] font-semibold text-[var(--primary)] hover:bg-[var(--raised)] shadow-xs transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                    aria-label="Pair device"
                  >
                    <Link2 className="size-4 text-[var(--accent)] sm:hidden" />
                    <span className="hidden sm:inline">Pair device</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>Pair device (PIN / link)</TooltipContent>
              </Tooltip>

              {/* Host-only Room Security (PIN rotation + CA fingerprint) */}
              {room.isLocal && room.pin && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => setShowSecurity(true)}
                      aria-label="Room security"
                      className="size-9 sm:size-10 rounded-[10px] sm:rounded-[12px] border border-[var(--border)] bg-[var(--surface)] text-[var(--secondary)] hover:bg-[var(--raised)] hover:text-[var(--primary)] inline-flex items-center justify-center shadow-xs transition-all cursor-pointer shrink-0"
                    >
                      <ShieldCheck className="size-4 sm:size-4.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Room security (host only)</TooltipContent>
                </Tooltip>
              )}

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
                    onClick={pickFiles}
                    disabled={!online}
                    className="h-9 sm:h-10 gap-2 rounded-[10px] sm:rounded-[12px] bg-[var(--primary)] px-3 sm:px-5 lg:px-6 text-[13px] font-semibold text-[var(--canvas)] hover:bg-[var(--secondary)] shadow-xs transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center shrink-0 min-w-0 sm:min-w-[136px] disabled:opacity-50 disabled:cursor-not-allowed"
                    aria-label="Send files"
                  >
                    <Plus className="size-4 shrink-0" />
                    <span className="hidden sm:inline">Send files</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>{target ? `Send files to ${target.name}` : 'Send files'}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </header>

        {/* Mobile View Switcher (< 1024px) */}
        <div className="flex lg:hidden mb-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-1 flex-shrink-0 grid grid-cols-4 gap-1">
          <button
            onClick={() => setMobileTab('radar')}
            className={`min-w-0 py-1.5 px-1.5 rounded-[8px] text-[12px] font-medium flex items-center justify-center gap-1 sm:gap-1.5 transition-all ${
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
            className={`min-w-0 py-1.5 px-1.5 rounded-[8px] text-[12px] font-medium flex items-center justify-center gap-1 sm:gap-1.5 transition-all ${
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
            className={`min-w-0 py-1.5 px-1.5 rounded-[8px] text-[12px] font-medium flex items-center justify-center gap-1 sm:gap-1.5 transition-all ${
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
            className={`min-w-0 py-1.5 px-1.5 rounded-[8px] text-[12px] font-medium flex items-center justify-center gap-1 sm:gap-1.5 transition-all ${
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
              devices={devices}
              transfers={room.transfers}
              selectedId={selectedId}
              onSelectDevice={select}
              onPair={pair}
            />
          </div>

          {/* Column 2 (Center): Radar Discovery + Telemetry */}
          <div className={`min-h-0 flex-col gap-3.5 ${mobileTab === 'radar' ? 'flex flex-1' : 'hidden lg:flex'}`}>
            {/* Enlarged Radar Card taking primary flexible space */}
            <DeviceRadar
              devices={devices}
              selectedId={selectedId}
              activeId={activeTransfer?.peerId}
              activeLabel={activeLabel}
              onSelectDevice={select}
            />
            {/* Telemetry Strip neatly anchored at the bottom of the center column */}
            <div className="flex-shrink-0">
              <Telemetry throughput={throughput} chunks={room.chunksSent} roomHash={room.roomHash} />
            </div>
          </div>

          {/* Column 3 (Right): Active Transfer + Universal Clipboard */}
          <div className={`min-h-0 flex-col gap-3.5 ${(mobileTab === 'transfer' || mobileTab === 'clipboard') ? 'flex flex-1' : 'hidden lg:flex'}`}>
            <div className={`flex-shrink-0 ${mobileTab === 'clipboard' ? 'hidden lg:block' : 'block'}`}>
              <TransferCard
                transfers={room.transfers}
                partials={room.partials}
                canResume={room.canResume}
                targetName={target?.name}
                connected={online}
                onPick={pickFiles}
                onDrop={sendToPeer}
                onCancel={room.cancelTransfer}
                onDiscard={(id) => room.cancelTransfer(id, true)}
                onDismiss={room.dismissTransfer}
                onAccept={room.acceptTransfer}
                onReject={room.rejectTransfer}
                onRetryBatch={room.retryBatch}
                onRemovePartial={room.removePartial}
                onClearPartials={room.clearPartials}
              />
            </div>
            {/* ClipboardBox */}
            <div className={`flex-1 min-h-0 flex flex-col ${mobileTab === 'transfer' ? 'hidden lg:flex' : 'flex'}`}>
              <ClipboardBox
                clips={room.clips}
                connected={online && !isHttpFallback}
                onSend={room.sendClipboard}
                onDismiss={room.dismissClip}
              />
            </div>
          </div>
        </div>

        {/* Minimalist Micro Footer */}
        <footer className="flex-shrink-0 mt-2.5 pt-2 flex flex-col sm:flex-row items-center justify-between gap-2 border-t border-[var(--border)] text-[11px] font-mono text-[var(--muted)]">
          <div className="flex items-center gap-2">
            <span className={`size-2 rounded-full ${dotClass}`} />
            <span>{online ? 'Zero-cloud · local room connected' : 'Zero-cloud · no cloud relay'}</span>
          </div>
          <div className="flex items-center gap-2">
            <SecurityStatus {...room} />
          </div>
          <span>Wi-Fi Multicast 239.255.77.77:53318</span>
        </footer>
      </div>

      {/* File picker used by the header CTA and the transfer card */}
      <input
        ref={fileInput}
        type="file"
        multiple
        className="hidden"
        onChange={onFileInput}
        aria-hidden="true"
        tabIndex={-1}
      />

      {/* Pairing Modal */}
      {showQr && room.pin && (
        <QrPairingModal
          pin={room.pin}
          primaryIp={room.primaryIp}
          peers={room.peers.length}
          onClose={() => setShowQr(false)}
          onRefreshToken={refreshPairToken}
        />
      )}

      {/* Host-only security modal: PIN rotation and CA fingerprint */}
      {showSecurity && room.isLocal && room.pin && (
        <RoomSecurityModal
          pin={room.pin}
          primaryIp={room.primaryIp}
          onClose={() => setShowSecurity(false)}
          onRotate={room.rotatePin}
        />
      )}

      {/* Toast Notifier */}
      <Toaster position="bottom-right" richColors />
    </div>
  )
}