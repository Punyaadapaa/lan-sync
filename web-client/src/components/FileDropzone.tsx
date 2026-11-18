import { useRef, useState } from 'react'

interface PickedFile {
  name: string
  size: number
}

const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export default function FileDropzone() {
  const inputRef = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<PickedFile[]>([])
  const [dragging, setDragging] = useState(false)

  const add = (list: FileList | null) => {
    if (!list) return
    const picked = Array.from(list).map((f) => ({ name: f.name, size: f.size }))
    setFiles((prev) => [...prev, ...picked])
  }

  return (
    <div className="rounded-lg border border-border bg-surface p-6">
      <h3 className="mb-4 text-lg font-semibold text-primary">Send File</h3>

      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          add(e.dataTransfer.files)
        }}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        className={`cursor-pointer rounded-lg border-2 border-dashed p-8 text-center transition-colors ${
          dragging ? 'border-accent bg-canvas' : 'border-border hover:border-accent'
        }`}
      >
        <div className="mb-3 text-4xl">📦</div>
        <p className="font-medium text-primary">Drag &amp; drop files here</p>
        <p className="mt-1 text-sm text-secondary">or click to select</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => add(e.target.files)}
        />
      </div>

      {files.length > 0 && (
        <ul className="mt-4 space-y-2">
          {files.map((f, i) => (
            <li
              key={`${f.name}-${i}`}
              className="flex items-center justify-between rounded-lg bg-canvas px-3 py-2 text-sm"
            >
              <span className="truncate pr-3 text-primary">{f.name}</span>
              <span className="shrink-0 font-mono text-xs text-secondary">
                {formatSize(f.size)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}