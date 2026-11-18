import { chromium } from 'playwright'
import { fileURLToPath } from 'url'
import { dirname, join, resolve } from 'path'
import { createServer } from 'http'
import { createReadStream, statSync } from 'fs'
import { extname } from 'path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')
const dist = join(root, 'dist')

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' }
const server = createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0])
  if (p === '/') p = '/index.html'
  const file = join(dist, p)
  try {
    const s = statSync(file)
    res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream')
    res.setHeader('Content-Length', s.size)
    createReadStream(file).pipe(res)
  } catch {
    res.writeHead(404)
    res.end('not found')
  }
})
await new Promise((r) => server.listen(8770, r))

const browser = await chromium.launch({ headless: true })

// 1. Mobile viewport (iPhone 14/15 size: 390 x 844)
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
await page.goto('http://localhost:8770/', { waitUntil: 'load' })
await page.waitForTimeout(1000)

// 1a. Mobile Radar view
await page.screenshot({ path: 'C:/Users/WORKPLUS/.gemini/antigravity/brain/774aa3a7-8341-4ed0-933c-f2dbc68edf76/mobile-radar-refined.png' })

// 1b. Mobile Devices view
await page.click('button:has-text("Devices")')
await page.waitForTimeout(500)
await page.screenshot({ path: 'C:/Users/WORKPLUS/.gemini/antigravity/brain/774aa3a7-8341-4ed0-933c-f2dbc68edf76/mobile-devices-refined.png' })

// 1c. Mobile Transfer view
await page.click('button:has-text("Transfer")')
await page.waitForTimeout(500)
await page.screenshot({ path: 'C:/Users/WORKPLUS/.gemini/antigravity/brain/774aa3a7-8341-4ed0-933c-f2dbc68edf76/mobile-transfer-refined.png' })

// 1d. Mobile Clipboard view
await page.click('button:has-text("Clipboard")')
await page.waitForTimeout(500)
await page.screenshot({ path: 'C:/Users/WORKPLUS/.gemini/antigravity/brain/774aa3a7-8341-4ed0-933c-f2dbc68edf76/mobile-clipboard-refined.png' })

// 2. Desktop viewport check (1440 x 900)
const desktopPage = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await desktopPage.goto('http://localhost:8770/', { waitUntil: 'load' })
await desktopPage.waitForTimeout(1000)
await desktopPage.screenshot({ path: 'C:/Users/WORKPLUS/.gemini/antigravity/brain/774aa3a7-8341-4ed0-933c-f2dbc68edf76/desktop-verified.png' })

await browser.close()
server.close()
console.log('Mobile & Desktop screenshots captured successfully')
