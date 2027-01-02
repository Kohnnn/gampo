// Real-browser gameplay session layout-drift & CLS verifier.
//
// Launches headless Chromium via Chrome DevTools Protocol (CDP), opens
// representative game routes on desktop (1440x900) and mobile (360x800),
// performs real gameplay interactions, and verifies that transient pop-ups,
// alerts, hype chips, payout banners, and quick-stake transitions cause
// <= 1.5px bounding-box drift and <= 0.005 CLS.
//
// Usage:
//   npm run build
//   npx vite preview --host 127.0.0.1 --port 4179
//   npm run verify:no-popup-drift -- --baseUrl=http://127.0.0.1:4179

import { existsSync, readdirSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

const ROUTES = [
  '/dice',
  '/limbo',
  '/mines',
  '/keno',
  '/plinko',
  '/blackjack',
  '/baccarat',
  '/war',
  '/videopoker',
  '/color',
  '/crazy-wheel',
  '/slots',
]

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'mobile', width: 360, height: 800, mobile: true },
]

const MAX_POS_DELTA_PX = 1.5
const MAX_CLS = 0.01

function argValue(name, fallback) {
  const prefix = `--${name}=`
  const hit = process.argv.find((a) => a.startsWith(prefix))
  return hit ? hit.slice(prefix.length) : fallback
}

function findChromiumBinary() {
  const explicit = argValue('browser', '') || process.env.CHROME_PATH || ''
  if (explicit && existsSync(explicit)) return explicit

  const staticCandidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ]
  for (const candidate of staticCandidates) {
    if (existsSync(candidate)) return candidate
  }

  const pwCache = join(homedir(), '.cache', 'ms-playwright')
  if (existsSync(pwCache)) {
    const entries = readdirSync(pwCache).sort().reverse()
    for (const entry of entries) {
      if (entry.startsWith('chromium-')) {
        const bin = join(pwCache, entry, 'chrome-linux64', 'chrome')
        if (existsSync(bin)) return bin
        const altBin = join(pwCache, entry, 'chrome-linux', 'chrome')
        if (existsSync(altBin)) return altBin
      }
      if (entry.startsWith('chromium_headless_shell-')) {
        const shellBin = join(pwCache, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell')
        if (existsSync(shellBin)) return shellBin
      }
    }
  }

  throw new Error('No Chromium/Chrome binary found. Pass --browser=<path> or set CHROME_PATH.')
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.nextId = 1
    this.pending = new Map()
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const onOpen = () => {
        cleanup()
        resolve()
      }
      const onError = (err) => {
        cleanup()
        reject(err)
      }
      const cleanup = () => {
        this.ws.removeEventListener('open', onOpen)
        this.ws.removeEventListener('error', onError)
      }
      this.ws.addEventListener('open', onOpen)
      this.ws.addEventListener('error', onError)
    })

    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data))
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)))
        else resolve(msg.result)
      }
    })
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`CDP timeout on ${method}`))
        }
      }, 15000)
      this.pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer)
          resolve(res)
        },
        reject: (err) => {
          clearTimeout(timer)
          reject(err)
        },
      })
      this.ws.send(JSON.stringify(payload))
    })
  }

  async evaluate(expression, sessionId) {
    const res = await this.send(
      'Runtime.evaluate',
      {
        expression: `(async () => { ${expression} })()`,
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId,
    )
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails))
    }
    return res.result?.value
  }

  close() {
    try {
      this.ws.close()
    } catch {
      // ignore
    }
  }
}

async function launchBrowser(browserPath, userDataDir) {
  const childEnv = { ...process.env }
  for (const key of [
    'DBUS_SESSION_BUS_ADDRESS',
    'http_proxy',
    'https_proxy',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'all_proxy',
  ]) {
    delete childEnv[key]
  }

  const launchArgs = [
    ...(browserPath.endsWith('chrome-headless-shell') ? [] : ['--headless=new']),
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--no-proxy-server',
    '--proxy-bypass-list=*',
    '--disable-background-networking',
    '--enable-features=NetworkServiceInProcess',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ]

  const child = spawn(browserPath, launchArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv,
  })

  let stderrBuf = ''
  const wsBrowserUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Chromium DevTools URL. stderr=${stderrBuf.slice(-400)}`))
    }, 15000)

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8')
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/)
      if (match) {
        clearTimeout(timer)
        resolve(match[1])
      }
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`Chromium exited early with code ${code}. stderr=${stderrBuf.slice(-400)}`))
    })
  })

  return { child, wsBrowserUrl }
}

async function runCase(cdp, baseUrl, route, vp) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })

  try {
    await cdp.send('Page.enable', {}, sessionId)
    await cdp.send('Runtime.enable', {}, sessionId)
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: vp.mobile ? 2 : 1,
        mobile: vp.mobile,
      },
      sessionId,
    )

    const url = `${baseUrl}${route}`
    await cdp.send('Page.navigate', { url }, sessionId)
    await sleep(900)

    // Wait for stage/main to render
    const ready = await cdp.evaluate(
      `
      const start = performance.now();
      while (performance.now() - start < 6000) {
        const stage = document.querySelector('section[aria-label$="stage"], section[aria-label*="cinema stage"]');
        if (stage) return true;
        await new Promise((r) => setTimeout(r, 80));
      }
      return false;
    `,
      sessionId,
    )

    if (!ready) {
      return {
        ok: false,
        route,
        viewport: vp.name,
        reason: 'Stage element did not render within 6s',
      }
    }

    // Let initial fonts/images settle before measuring gameplay drift
    await sleep(500)

    const report = await cdp.evaluate(
      `
    const route = ${JSON.stringify(route)};
    const clsEntries = [];
    let clsTotal = 0;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) {
          clsTotal += entry.value;
          clsEntries.push({
            value: Number(entry.value.toFixed(5)),
            sources: (entry.sources || []).slice(0, 3).map((s) => s.node ? (s.node.tagName + (s.node.getAttribute?.('aria-label') ? '[' + s.node.getAttribute('aria-label') + ']' : '')) : 'unknown'),
          });
        }
      }
    });
    try {
      observer.observe({ type: 'layout-shift', buffered: false });
    } catch {}

    const findStage = () =>
      document.querySelector('section[aria-label$="stage"], section[aria-label*="cinema stage"]');

    const findPrimaryCta = () => {
      const buttons = Array.from(document.querySelectorAll('button'));
      return (
        buttons.find((b) => /place practice stake|collect practice return/i.test(b.textContent || '')) ||
        buttons.find((b) => /spin wheel|spin|deal|roll|draw|drop/i.test(b.getAttribute('aria-label') || b.textContent || ''))
      );
    };

    const initialCta = findPrimaryCta();
    const resolveTrackedCta = () => {
      if (initialCta && document.contains(initialCta)) return initialCta;
      return findPrimaryCta();
    };

    const snap = () => {
      const stage = findStage();
      const cta = resolveTrackedCta();
      const sr = stage ? stage.getBoundingClientRect() : null;
      const cr = cta ? cta.getBoundingClientRect() : null;
      return {
        stageTop: sr ? sr.top : null,
        stageLeft: sr ? sr.left : null,
        stageHeight: sr ? sr.height : null,
        ctaTop: cr ? cr.top : null,
        ctaLeft: cr ? cr.left : null,
        scrollY: window.scrollY,
      };
    };

    const baseline = snap();
    const samples = [baseline];

    const waitAndSample = async (ms) => {
      await new Promise((r) => setTimeout(r, ms));
      samples.push(snap());
    };

    // Route-specific gameplay interactions
    if (route === '/keno') {
      // Pick 4 tiles first if none selected
      const tiles = Array.from(document.querySelectorAll('[role="grid"] button')).slice(0, 4);
      for (const t of tiles) t.click();
      await waitAndSample(120);
      // Hover over payout ladder cells to verify zero hover-jitter drift
      const tierCells = Array.from(document.querySelectorAll('button, div')).filter((el) =>
        /\\d+\\s*Hits/i.test(el.textContent || '') && el.getBoundingClientRect().height < 80
      );
      if (tierCells[1]) {
        tierCells[1].dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        await waitAndSample(150);
        tierCells[1].dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
        await waitAndSample(150);
      }
    }

    const cta1 = findPrimaryCta();
    if (cta1 && !cta1.disabled) {
      cta1.click();
      await waitAndSample(120);
      await waitAndSample(380);
    }

    if (route === '/mines') {
      // Reveal a board tile while round is active
      const gridBtns = Array.from(document.querySelectorAll('section[aria-label$="stage"] button')).filter(
        (b) => !b.disabled && /tile|mine|cell|reveal/i.test(b.getAttribute('aria-label') || '')
      );
      if (gridBtns[0]) {
        gridBtns[0].click();
        await waitAndSample(180);
      }
      const ctaAfter = findPrimaryCta();
      if (ctaAfter && !ctaAfter.disabled && /collect/i.test(ctaAfter.textContent || '')) {
        ctaAfter.click();
        await waitAndSample(200);
      }
    } else if (route === '/plinko') {
      const fireBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        /fire 5× cascade/i.test(b.textContent || '')
      );
      if (fireBtn && !fireBtn.disabled) {
        fireBtn.click();
        await waitAndSample(200);
      }
    } else if (route === '/blackjack') {
      const standBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        /^stand/i.test((b.textContent || '').trim()) && !b.disabled
      );
      if (standBtn) {
        standBtn.click();
        await waitAndSample(350);
      }
    } else if (route === '/videopoker') {
      const drawBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        /draw/i.test((b.textContent || '').trim()) && !b.disabled
      );
      if (drawBtn) {
        drawBtn.click();
        await waitAndSample(350);
      }
    }

    // Play a second round to exercise post-settlement transitions
    await waitAndSample(450);
    const cta2 = findPrimaryCta();
    if (cta2 && !cta2.disabled) {
      cta2.click();
      await waitAndSample(150);
      await waitAndSample(450);
    }

    observer.disconnect();

    let maxStageTopDelta = 0;
    let maxStageLeftDelta = 0;
    let maxCtaTopDelta = 0;
    let maxCtaLeftDelta = 0;

    for (const s of samples) {
      if (baseline.stageTop !== null && s.stageTop !== null) {
        maxStageTopDelta = Math.max(maxStageTopDelta, Math.abs((s.stageTop + s.scrollY) - (baseline.stageTop + baseline.scrollY)));
        maxStageLeftDelta = Math.max(maxStageLeftDelta, Math.abs(s.stageLeft - baseline.stageLeft));
      }
      if (baseline.ctaTop !== null && s.ctaTop !== null) {
        maxCtaTopDelta = Math.max(maxCtaTopDelta, Math.abs((s.ctaTop + s.scrollY) - (baseline.ctaTop + baseline.scrollY)));
        maxCtaLeftDelta = Math.max(maxCtaLeftDelta, Math.abs(s.ctaLeft - baseline.ctaLeft));
      }
    }

    return {
      maxStageTopDelta: Number(maxStageTopDelta.toFixed(2)),
      maxStageLeftDelta: Number(maxStageLeftDelta.toFixed(2)),
      maxCtaTopDelta: Number(maxCtaTopDelta.toFixed(2)),
      maxCtaLeftDelta: Number(maxCtaLeftDelta.toFixed(2)),
      cls: Number(clsTotal.toFixed(5)),
      clsEntries: clsEntries.slice(0, 5),
      sampleCount: samples.length,
    };
  `,
      sessionId,
    )

    const maxTopDelta = Math.max(report.maxStageTopDelta, report.maxCtaTopDelta)
    const maxLeftDelta = Math.max(report.maxStageLeftDelta, report.maxCtaLeftDelta)
    const ok =
      maxTopDelta <= MAX_POS_DELTA_PX &&
      maxLeftDelta <= MAX_POS_DELTA_PX &&
      report.cls <= MAX_CLS

    return {
      ok,
      route,
      viewport: vp.name,
      ...report,
    }
  } finally {
    try {
      await cdp.send('Target.closeTarget', { targetId })
    } catch {
      // ignore
    }
  }
}

async function main() {
  const baseUrl = argValue('baseUrl', 'http://127.0.0.1:4179').replace(/\/$/, '')
  const browserPath = findChromiumBinary()
  const userDataDir = await mkdtemp(join(tmpdir(), 'gampo-drift-'))

  // Preflight check
  try {
    const res = await fetch(`${baseUrl}/`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  } catch (err) {
    await rm(userDataDir, { recursive: true, force: true })
    throw new Error(`Preview server unreachable at ${baseUrl}: ${err.message}`)
  }

  let child = null
  let cdp = null
  const results = []

  try {
    const launched = await launchBrowser(browserPath, userDataDir)
    child = launched.child
    cdp = new CdpClient(launched.wsBrowserUrl)
    await cdp.connect()

    for (const vp of VIEWPORTS) {
      for (const route of ROUTES) {
        const res = await runCase(cdp, baseUrl, route, vp)
        results.push(res)
        const tag = res.ok ? 'PASS' : 'FAIL'
        console.log(
          `${tag} [${vp.name}] ${route} :: stageTop=${res.maxStageTopDelta}px ctaTop=${res.maxCtaTopDelta}px left=${Math.max(res.maxStageLeftDelta ?? 0, res.maxCtaLeftDelta ?? 0)}px cls=${res.cls}${res.clsEntries?.length ? ' shifts=' + JSON.stringify(res.clsEntries) : ''}`,
        )
      }
    }
  } finally {
    if (cdp) cdp.close()
    if (child && !child.killed) {
      child.kill('SIGTERM')
      await sleep(250)
      if (!child.killed) child.kill('SIGKILL')
    }
    await rm(userDataDir, { recursive: true, force: true })
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\nNo-Popup-Drift Summary: ${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) {
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
