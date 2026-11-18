import { chromium } from 'playwright'
import { fileURLToPath } from 'url'
import { dirname, join, resolve } from 'path'
import { createServer } from 'http'
import { createReadStream, statSync } from 'fs'
import { extname } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')
const dist = join(root, 'dist')

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' }
const server = createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0])
  if (p === '/') p = '/index.html'
  const file = join(dist, p)
  try { const s = statSync(file); res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream'); res.setHeader('Content-Length', s.size); createReadStream(file).pipe(res) }
  catch { res.writeHead(404); res.end('not found') }
})
await new Promise((r) => server.listen(8766, r))

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(e.message))
await page.goto('http://localhost:8766/', { waitUntil: 'load' })
await page.waitForTimeout(1500)
// click the Light toggle
await page.click('[aria-label="Toggle theme"]')
await page.waitForTimeout(800)
await page.screenshot({ path: join(root, 'dist/preview-light.png'), fullPage: false })
await browser.close()
server.close()
console.log('errors:', errors)