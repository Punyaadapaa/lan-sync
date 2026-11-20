import qrcode from 'qrcode-generator'

// Rendered as one SVG path so it stays crisp at any size. The 4-module quiet
// zone is drawn inside the viewBox; the container adds the visual padding.
const QUIET_ZONE = 4

export default function QrCode({
  value,
  size = 180,
  label,
}: {
  value: string
  size?: number
  label: string
}) {
  const qr = qrcode(0, 'M')
  qr.addData(value, 'Byte')
  qr.make()

  const count = qr.getModuleCount()
  let path = ''
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) path += `M${col} ${row}h1v1h-1z`
    }
  }

  const span = count + QUIET_ZONE * 2
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`${-QUIET_ZONE} ${-QUIET_ZONE} ${span} ${span}`}
      shapeRendering="crispEdges"
    >
      {/* Always dark-on-white: scanners cannot read an inverted dark-mode code. */}
      <rect x={-QUIET_ZONE} y={-QUIET_ZONE} width={span} height={span} fill="#FFFFFF" />
      <path d={path} fill="#111827" />
    </svg>
  )
}
