import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { E2EClusterManager, allocateFreePort, delay, ensureE2eBuildArtifacts } from './helpers/e2eBackendManager.js'
import {
  assertNoStuckTransition,
  createEventViaUi,
  robustLogin,
  switchToTab,
  waitForCondition,
  waitForTransition,
} from './helpers/e2eUiActions.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '../..')

function makeFtcTeam(teamNumber, alliance, station, onField = true) {
  return {
    teamNumber,
    alliance,
    station,
    dq: false,
    onField,
    surrogate: false,
    noShow: false,
  }
}

function buildOfficialMatches({ includePlayoff = true, includeM3Score = false } = {}) {
  const qualMatch = {
    matchNum: 1,
    tournamentLevel: 'QUALIFICATION',
    rawTournamentLevel: 'QUALIFICATION',
    series: 0,
    description: 'Qualification 1',
    startTime: '2026-03-14T10:00:00Z',
    scores: {
      red: { penaltyPointsCommitted: 0, totalPointsNp: 150, finalScore: 150 },
      blue: { penaltyPointsCommitted: 0, totalPointsNp: 110, finalScore: 110 },
    },
    teams: [
      makeFtcTeam(101, 'Red', 'Red1'),
      makeFtcTeam(102, 'Red', 'Red2'),
      makeFtcTeam(201, 'Blue', 'Blue1'),
      makeFtcTeam(202, 'Blue', 'Blue2'),
    ],
  }

  if (!includePlayoff) {
    return [qualMatch]
  }

  const m1 = {
    matchNum: 1,
    tournamentLevel: 'PLAYOFF',
    rawTournamentLevel: 'PLAYOFF',
    series: 1,
    description: 'Upper Bracket Round 1 Match 1',
    startTime: '2026-03-14T14:00:00Z',
    scores: {
      red: { penaltyPointsCommitted: 0, totalPointsNp: 185, finalScore: 185 },
      blue: { penaltyPointsCommitted: 0, totalPointsNp: 120, finalScore: 120 },
    },
    teams: [
      makeFtcTeam(101, 'Red', 'Red1'),
      makeFtcTeam(102, 'Red', 'Red2'),
      makeFtcTeam(401, 'Blue', 'Blue1'),
      makeFtcTeam(402, 'Blue', 'Blue2'),
    ],
  }

  const m2 = {
    matchNum: 2,
    tournamentLevel: 'PLAYOFF',
    rawTournamentLevel: 'PLAYOFF',
    series: 2,
    description: 'Upper Bracket Round 1 Match 2',
    startTime: '2026-03-14T14:10:00Z',
    scores: {
      red: { penaltyPointsCommitted: 0, totalPointsNp: 165, finalScore: 165 },
      blue: { penaltyPointsCommitted: 0, totalPointsNp: 140, finalScore: 140 },
    },
    teams: [
      makeFtcTeam(201, 'Red', 'Red1'),
      makeFtcTeam(202, 'Red', 'Red2'),
      makeFtcTeam(301, 'Blue', 'Blue1'),
      makeFtcTeam(302, 'Blue', 'Blue2'),
    ],
  }

  const m3 = {
    matchNum: 3,
    tournamentLevel: 'PLAYOFF',
    rawTournamentLevel: 'PLAYOFF',
    series: 3,
    description: 'Upper Bracket Final',
    startTime: '2026-03-14T14:25:00Z',
    scores: includeM3Score
      ? {
          red: { penaltyPointsCommitted: 0, totalPointsNp: 190, finalScore: 190 },
          blue: { penaltyPointsCommitted: 0, totalPointsNp: 175, finalScore: 175 },
        }
      : null,
    teams: [
      makeFtcTeam(101, 'Red', 'Red1'),
      makeFtcTeam(102, 'Red', 'Red2'),
      makeFtcTeam(201, 'Blue', 'Blue1'),
      makeFtcTeam(202, 'Blue', 'Blue2'),
    ],
  }

  return [qualMatch, m1, m2, m3]
}

async function setPlayoffSlotTeam(page, allianceNum, slotIdx, teamValue) {
  const selector = `[data-testid="alliance-${allianceNum}-slot-${slotIdx}-input"]`
  await page.waitForSelector(selector, { visible: true, timeout: 10000 })
  await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) throw new Error(`Missing slot input ${sel}`)
    el.focus()
    el.value = ''
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, selector)
  if (teamValue !== null && teamValue !== '') {
    await page.type(selector, String(teamValue))
  }
  await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (el) el.blur()
  }, selector)
}

async function setInputValue(page, selector, val) {
  await page.waitForSelector(selector, { visible: true, timeout: 10000 })
  await page.evaluate(
    (sel, v) => {
      const el = document.querySelector(sel)
      if (!el) throw new Error(`Missing input ${sel}`)
      el.focus()
      el.value = v
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    },
    selector,
    String(val)
  )
}

async function run() {
  ensureE2eBuildArtifacts()

  const rootDbPaths = [
    path.join(REPO_ROOT, 'app_data.mv.db'),
    path.join(REPO_ROOT, 'Backend', 'app_data.mv.db'),
  ]
  const preExistingRootDbs = new Set(rootDbPaths.filter((p) => fs.existsSync(p)))

  const manager = new E2EClusterManager('playoff-e2e')
  let activePages = []
  let exitCode = 0

  try {
    const PORT = await allocateFreePort()
    console.log(`[Playoff-E2E] Starting local MQTT broker + Host backend (${PORT})...`)
    await manager.startLocalMqttBroker()

    const tmpBackend = manager.createTempDir('host-backend')
    await manager.startBackend({ name: 'host', port: PORT, tmpDir: tmpBackend })
    const baseUrl = `http://localhost:${PORT}/index.html`

    const { page } = await manager.launchBrowser({
      name: 'PlayoffHost',
      index: 0,
      userDataDir: manager.createTempDir('profile-host'),
    })
    activePages = [page]
    await page.setViewport({ width: 1360, height: 920 })

    // Dynamic interception state for FTC official API & AI SSE stream
    let boundFtc = null
    let ftcRouteMode = 'qual_only' // 'qual_only' | 'poll1' | 'poll2' | 'abort'
    let aiStreamScenario = 'turbo_playoff' // 'turbo_playoff' | 'ask_isolation'
    const capturedAiRequests = []

    await page.setRequestInterception(true)
    page.on('request', async (req) => {
      try {
        if (req.isInterceptResolutionHandled()) return
        const reqUrl = new URL(req.url())
        const pathname = reqUrl.pathname
        const method = req.method()

        // 1. Intercept FTC config binding (since offline/sandboxed backend cannot reach ftc-events.firstinspires.org)
        if (method === 'PUT' && /^\/api\/events\/[^/]+\/ftc-config$/.test(pathname)) {
          const eventIdMatch = pathname.match(/^\/api\/events\/([^/]+)\/ftc-config$/)
          const parsedBody = JSON.parse(req.postData() || '{}')
          boundFtc = {
            eventId: decodeURIComponent(eventIdMatch[1]),
            ftcYear: Number(parsedBody.ftcYear) || 2026,
            ftcEventCode: String(parsedBody.ftcEventCode || '').trim(),
          }
          await req.respond({
            status: 200,
            contentType: 'text/plain; charset=utf-8',
            body: 'OK',
          })
          return
        }

        // 2. Patch bound FTC metadata into GET /api/events so page reloads preserve ftcYear/ftcEventCode
        if (method === 'GET' && pathname === '/api/events' && boundFtc) {
          const fwdHeaders = {}
          const auth = req.headers().authorization
          if (auth) fwdHeaders.Authorization = auth
          const realRes = await fetch(`http://localhost:${PORT}${pathname}${reqUrl.search}`, {
            headers: fwdHeaders,
          })
          const text = await realRes.text()
          if (realRes.ok) {
            try {
              const list = JSON.parse(text)
              if (Array.isArray(list)) {
                const patched = list.map((evt) =>
                  evt && evt.id === boundFtc.eventId
                    ? { ...evt, ftcYear: boundFtc.ftcYear, ftcEventCode: boundFtc.ftcEventCode }
                    : evt
                )
                await req.respond({
                  status: realRes.status,
                  contentType: 'application/json; charset=utf-8',
                  body: JSON.stringify(patched),
                })
                return
              }
            } catch {}
          }
          await req.respond({
            status: realRes.status,
            contentType: realRes.headers.get('content-type') || 'application/json',
            body: text,
          })
          return
        }

        // 3. Intercept FTC official matches
        if (method === 'GET' && /^\/api\/ftc\/\d+\/matches\/[^/]+$/.test(pathname)) {
          if (ftcRouteMode === 'abort') {
            await req.abort('failed')
            return
          }
          const matches =
            ftcRouteMode === 'qual_only'
              ? buildOfficialMatches({ includePlayoff: false })
              : ftcRouteMode === 'poll2'
                ? buildOfficialMatches({ includePlayoff: true, includeM3Score: true })
                : buildOfficialMatches({ includePlayoff: true, includeM3Score: false })
          await req.respond({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify(matches),
          })
          return
        }

        // 4. Intercept auxiliary FTC endpoints called by recordStore & playoffStore
        if (method === 'GET' && /^\/api\/ftc\/\d+\/alliances\/[^/]+$/.test(pathname)) {
          if (ftcRouteMode === 'abort') {
            await req.abort('failed')
            return
          }
          const alliancesPayload =
            ftcRouteMode === 'qual_only'
              ? []
              : [
                  { number: 1, captain: 101, round1: 102 },
                  { number: 2, captain: 201, round1: 202 },
                  { number: 3, captain: 301, round1: 302 },
                  { number: 4, captain: 401, round1: 402 },
                ]
          await req.respond({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify(alliancesPayload),
          })
          return
        }

        if (method === 'GET' && /^\/api\/ftc\/\d+\/teams\/[^/]+$/.test(pathname)) {
          if (ftcRouteMode === 'abort') {
            await req.abort('failed')
            return
          }
          const teamsPayload = Array.from({ length: 16 }, (_, idx) => ({
            teamNumber: (Math.floor(idx / 4) + 1) * 100 + ((idx % 4) + 1),
          }))
          await req.respond({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify(teamsPayload),
          })
          return
        }

        if (method === 'GET' && /^\/api\/ftc\/\d+\/(advancement|rankings|awards)\/[^/]+$/.test(pathname)) {
          if (ftcRouteMode === 'abort') {
            await req.abort('failed')
            return
          }
          await req.respond({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: '[]',
          })
          return
        }

        // 5. Intercept AI SSE stream
        if (method === 'POST' && pathname === '/api/ai/chat/stream') {
          let payload = {}
          try {
            payload = JSON.parse(req.postData() || '{}')
          } catch {}
          capturedAiRequests.push({
            systemPrompt: String(payload.systemPrompt || ''),
            messages: Array.isArray(payload.messages) ? payload.messages : [],
          })

          let sseText = ''
          if (aiStreamScenario === 'turbo_playoff') {
            const turboContent = [
              'Based on current Monte Carlo odds and official scores, switching to Probability Matrix and saving scenario.',
              '',
              '```sp27-action',
              JSON.stringify({
                actions: [
                  { type: 'playoff_switch_view', viewMode: 'matrix' },
                  { type: 'playoff_save_scenario', name: 'Turbo AI Plan' },
                ],
              }),
              '```',
            ].join('\n')
            sseText =
              `data: ${JSON.stringify({ text: turboContent })}\n\n` +
              `data: ${JSON.stringify({ usage: { promptTokens: 140, completionTokens: 52, totalTokens: 192 } })}\n\n` +
              'data: [DONE]\n\n'
          } else {
            const askContent = [
              'In Ask mode I only provide analysis without executing mutations.',
              '',
              '```sp27-action',
              JSON.stringify({ type: 'playoff_switch_view', viewMode: 'schedule' }),
              '```',
            ].join('\n')
            sseText =
              `data: ${JSON.stringify({ text: askContent })}\n\n` +
              `data: ${JSON.stringify({ usage: { promptTokens: 88, completionTokens: 28, totalTokens: 116 } })}\n\n` +
              'data: [DONE]\n\n'
          }

          await req.respond({
            status: 200,
            contentType: 'text/event-stream; charset=utf-8',
            headers: {
              'Cache-Control': 'no-cache',
            },
            body: sseText,
          })
          return
        }

        await req.continue()
      } catch (err) {
        if (!req.isInterceptResolutionHandled()) {
          await req.continue().catch(() => {})
        }
      }
    })

    // =========================================================================
    // Setup: Login, Create Event, Seed Local AI Profile, Bind FTC Config
    // =========================================================================
    console.log('[Playoff-E2E] Setup: Login, Create Event, Seed AI Profile & Bind FTC Config...')
    await page.goto(baseUrl, { waitUntil: 'networkidle2', timeout: 30000 })
    await page.waitForSelector('.login-card #username', { visible: true, timeout: 20000 })
    await waitForTransition(page, { strict: true })
    manager.clearPageErrors(activePages)

    await robustLogin(page, 'PlayoffE2eHost')
    const { eventCode, eventId } = await createEventViaUi(page, 'Playoff Mode E2E Championship')
    assert.ok(eventId, 'Expected valid eventId after createEventViaUi')
    assert.ok(eventCode, 'Expected valid eventCode after createEventViaUi')

    // Seed a real local OpenAI AI profile in the real H2 backend (loopback baseUrl requires no API key per CONTRACT §12)
    const aiProfileSeedResult = await page.evaluate(async () => {
      const user = JSON.parse(localStorage.getItem('scoutingpro-user') || '{}')
      if (!user.id || !user.token) return { ok: false, error: 'Missing user session' }
      const res = await fetch(`/api/users/${encodeURIComponent(user.id)}/ai-profiles`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${user.token}`,
        },
        body: JSON.stringify({
          name: 'Local E2E Strategist',
          presetId: 'custom',
          protocol: 'OPENAI',
          baseUrl: 'http://localhost:11434/v1',
          modelName: 'gpt-4o-mini',
          isActive: true,
        }),
      })
      const txt = await res.text()
      return { ok: res.ok, status: res.status, body: txt }
    })
    assert.equal(aiProfileSeedResult.ok, true, `Failed to seed AI profile: ${JSON.stringify(aiProfileSeedResult)}`)

    // Bind FTC config via Scouts & Settings tab
    await switchToTab(page, 'scouts')
    await page.waitForSelector('.event-scouts-panel .settings-form', { visible: true, timeout: 10000 })
    await setInputValue(page, '.event-scouts-panel .settings-form input[type="number"]', '2026')
    await setInputValue(page, '.event-scouts-panel .settings-form input[type="text"]', 'USUTSAS1')
    await page.click('.event-scouts-panel .settings-form button.btn-primary')
    await page.waitForSelector('.event-scouts-panel .ftc-bound-status-card', { visible: true, timeout: 10000 })

    // =========================================================================
    // 1. Navigation to Playoff Tab
    // =========================================================================
    console.log('[Playoff-E2E] 1. Navigating to Playoff tab...')
    await switchToTab(page, 'playoff')
    await page.waitForSelector('[data-testid="playoff-simulator-view"]', { visible: true, timeout: 10000 })
    await page.waitForSelector('[data-testid="playoff-alliance-editor"]', { visible: true, timeout: 10000 })
    await page.waitForSelector('[data-testid="playoff-bracket-tree"]', { visible: true, timeout: 10000 })

    // =========================================================================
    // 2. Strict Manual-Only Entry & Duplicate Alert
    // =========================================================================
    console.log('[Playoff-E2E] 2. Verifying manual-only entry & duplicate team alert...')
    const editorCheck = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="playoff-simulator-view"]')
      if (!root) return { ok: false, reason: 'missing root' }
      const cards = root.querySelectorAll('[data-testid^="alliance-card-"]')
      const buttons = Array.from(root.querySelectorAll('button')).map((b) => ({
        text: (b.textContent || '').trim(),
        testId: b.getAttribute('data-testid') || '',
      }))
      const forbiddenAutoBtn = buttons.find(
        (b) =>
          b.testId !== 'playoff-auto-sync-btn' &&
          (/auto[-_ ]?(pick|seed|fill|draft|alliance)/i.test(b.text) ||
            /auto[-_ ]?(pick|seed|fill|draft|alliance)/i.test(b.testId) ||
            /自动选|自动排种子|自动分配/.test(b.text))
      )
      return {
        ok: true,
        allianceCardCount: cards.length,
        forbiddenAutoBtn: forbiddenAutoBtn || null,
      }
    })
    assert.equal(editorCheck.ok, true)
    assert.equal(editorCheck.allianceCardCount, 4, 'Default bracket must show 4 alliances')
    assert.equal(editorCheck.forbiddenAutoBtn, null, `Found forbidden auto-pick/seed button: ${JSON.stringify(editorCheck.forbiddenAutoBtn)}`)

    // Type duplicate 101 across A1 and A2
    await setPlayoffSlotTeam(page, 1, 0, '101')
    await setPlayoffSlotTeam(page, 1, 1, '102')
    await setPlayoffSlotTeam(page, 2, 0, '101')

    await page.waitForSelector('[data-testid="duplicate-team-warning"]', { visible: true, timeout: 8000 })
    const dupText = await page.$eval('[data-testid="duplicate-team-warning"]', (el) => (el.textContent || '').trim())
    assert.match(dupText, /101/, `Expected duplicate warning to mention 101, got "${dupText}"`)

    // Fix A2 and fill A3, A4
    await setPlayoffSlotTeam(page, 2, 0, '201')
    await setPlayoffSlotTeam(page, 2, 1, '202')
    await setPlayoffSlotTeam(page, 3, 0, '301')
    await setPlayoffSlotTeam(page, 3, 1, '302')
    await setPlayoffSlotTeam(page, 4, 0, '401')
    await setPlayoffSlotTeam(page, 4, 1, '402')

    await waitForCondition(
      () => page.evaluate(() => !document.querySelector('[data-testid="duplicate-team-warning"]')),
      { timeoutMs: 5000, label: 'duplicate-team-warning clears once resolved' }
    )

    // =========================================================================
    // 3. Real Browser Web Worker Execution
    // =========================================================================
    console.log('[Playoff-E2E] 3. Waiting for real Web Worker Monte Carlo simulation...')
    await page.waitForSelector('[data-testid="playoff-sim-ready-badge"]', { visible: true, timeout: 20000 })
    const simBadgeText = await page.$eval('[data-testid="playoff-sim-ready-badge"]', (el) => (el.textContent || '').trim())
    assert.match(simBadgeText, /(5000|3000)/, `Expected Monte Carlo iteration badge (5000 or 3000), got "${simBadgeText}"`)

    await page.waitForSelector('[data-testid="match-badge-predicted-M1"]', { visible: true, timeout: 8000 })
    const m1RedProb = await page.$eval('[data-testid="match-red-row-M1"] .po-prob-num', (el) => (el.textContent || '').trim())
    assert.match(m1RedProb, /^\d+%$/, `Expected predicted win percentage on M1 Red, got "${m1RedProb}"`)

    // =========================================================================
    // 4. Single Official Sync & Overwrite Button, P#-## Code & Scheduled Badge
    // =========================================================================
    console.log('[Playoff-E2E] 4. Clicking Sync Official & verifying OFFICIAL M1/M2 + Scheduled M3...')
    ftcRouteMode = 'poll1'
    await page.click('[data-testid="playoff-auto-sync-btn"]')
    await page.waitForSelector('[data-testid="playoff-sync-status-pill"].status-live', { visible: true, timeout: 10000 })

    const syncUiState = await page.evaluate(() => ({
      btnActive: document.querySelector('[data-testid="playoff-auto-sync-btn"]')?.classList.contains('is-active'),
      m1Badge: document.querySelector('[data-testid="match-badge-official-M1"]')?.textContent?.trim(),
      m1Code: document.querySelector('[data-testid="match-official-code-M1"]')?.textContent?.trim(),
      m1RedScore: document.querySelector('[data-testid="match-red-row-M1"] .po-score-num')?.textContent?.trim(),
      m1BlueScore: document.querySelector('[data-testid="match-blue-row-M1"] .po-score-num')?.textContent?.trim(),
      m2Badge: document.querySelector('[data-testid="match-badge-official-M2"]')?.textContent?.trim(),
      m2RedScore: document.querySelector('[data-testid="match-red-row-M2"] .po-score-num')?.textContent?.trim(),
      m2BlueScore: document.querySelector('[data-testid="match-blue-row-M2"] .po-score-num')?.textContent?.trim(),
      m3SchedBadge: document.querySelector('[data-testid="match-badge-scheduled-M3"]')?.textContent?.trim(),
    }))
    assert.equal(syncUiState.btnActive, true, 'Sync button must show synced active state (.is-active)')
    assert.equal(syncUiState.m1Badge, 'OFFICIAL')
    assert.equal(syncUiState.m1Code, 'P1-1')
    assert.equal(syncUiState.m1RedScore, '185')
    assert.equal(syncUiState.m1BlueScore, '120')
    assert.equal(syncUiState.m2Badge, 'OFFICIAL')
    assert.equal(syncUiState.m2RedScore, '165')
    assert.equal(syncUiState.m2BlueScore, '140')
    assert.ok(syncUiState.m3SchedBadge, 'Unplayed scheduled M3 should show official Scheduled badge')

    // =========================================================================
    // 5. What-If Override & Single-Button Full Diagram Overwrite
    // =========================================================================
    console.log('[Playoff-E2E] 5. Testing What-If override and full Sync Official overwrite...')
    await page.click('[data-testid="match-blue-row-M1"]')
    await page.waitForSelector('[data-testid="match-badge-whatif-M1"]', { visible: true, timeout: 8000 })
    await page.waitForSelector('[data-testid="official-compare-M1"]', { visible: true, timeout: 8000 })

    // Trigger updated official sync (M3 now has official scores) -> full diagram overwrite clears What-If!
    ftcRouteMode = 'poll2'
    await page.click('[data-testid="playoff-auto-sync-btn"]')
    await page.waitForSelector('[data-testid="match-badge-official-M3"]', { visible: true, timeout: 10000 })
    await waitForCondition(
      () => page.evaluate(() => !document.querySelector('[data-testid="match-badge-whatif-M1"]')),
      { timeoutMs: 8000, label: 'M1 What-If override overwritten by Sync Official click' }
    )

    const overwriteState = await page.evaluate(() => ({
      m1OfficialBadge: document.querySelector('[data-testid="match-badge-official-M1"]')?.textContent?.trim() || '',
      m1RedScore: document.querySelector('[data-testid="match-red-row-M1"] .po-score-num')?.textContent?.trim(),
      m3OfficialBadge: document.querySelector('[data-testid="match-badge-official-M3"]')?.textContent?.trim() || '',
      m3RedScore: document.querySelector('[data-testid="match-red-row-M3"] .po-score-num')?.textContent?.trim(),
      m3BlueScore: document.querySelector('[data-testid="match-blue-row-M3"] .po-score-num')?.textContent?.trim(),
    }))
    assert.equal(overwriteState.m1OfficialBadge, 'OFFICIAL')
    assert.equal(overwriteState.m1RedScore, '185')
    assert.equal(overwriteState.m3OfficialBadge, 'OFFICIAL')
    assert.equal(overwriteState.m3RedScore, '190')
    assert.equal(overwriteState.m3BlueScore, '175')

    // Assert zero errors so far in the online phase
    manager.assertNoUnexpectedErrors(activePages)

    // =========================================================================
    // 6. Offline Recovery (Real setOfflineMode + Reload with Failed FTC Fetch)
    // =========================================================================
    console.log('[Playoff-E2E] 6. Testing offline snapshot overwrite & reload recovery...')
    // Create a local What-If override first so we also prove offline cached sync overwrites it
    await page.click('[data-testid="match-blue-row-M1"]')
    await page.waitForSelector('[data-testid="match-badge-whatif-M1"]', { visible: true, timeout: 8000 })

    // Part A: Real Puppeteer offline mode while on page -> overwrites diagram from latest cache
    await page.setOfflineMode(true)
    await page.click('[data-testid="playoff-auto-sync-btn"]')
    await page.waitForSelector('[data-testid="playoff-sync-status-pill"].status-offline_cached', {
      visible: true,
      timeout: 10000,
    })
    const offlineTextA = await page.$eval('[data-testid="playoff-sync-status-pill"]', (el) => (el.textContent || '').trim())
    assert.match(offlineTextA, /\d{2}:\d{2}/, `Expected HH:MM timestamp in offline pill, got "${offlineTextA}"`)
    await waitForCondition(
      () => page.evaluate(() => Boolean(document.querySelector('[data-testid="match-badge-official-M1"]'))),
      { timeoutMs: 8000, label: 'Offline cache sync restored OFFICIAL M1 over What-If' }
    )
    await page.setOfflineMode(false)

    // Set FTC API to abort & reload page
    ftcRouteMode = 'abort'
    await page.reload({ waitUntil: 'networkidle2', timeout: 30000 })
    await waitForTransition(page, { strict: true })
    await switchToTab(page, 'playoff')
    await page.waitForSelector('[data-testid="playoff-simulator-view"]', { visible: true, timeout: 10000 })
    await page.waitForSelector('[data-testid="match-badge-official-M1"]', { visible: true, timeout: 10000 })
    await page.waitForSelector('[data-testid="match-badge-official-M3"]', { visible: true, timeout: 10000 })

    // Attempt sync while FTC API fails -> restores cached snapshot & shows offline_cached pill
    await page.click('[data-testid="playoff-auto-sync-btn"]')
    await page.waitForSelector('[data-testid="playoff-sync-status-pill"].status-offline_cached', {
      visible: true,
      timeout: 10000,
    })
    const offlineReloadState = await page.evaluate((eid) => {
      const pill = document.querySelector('[data-testid="playoff-sync-status-pill"]')?.textContent?.trim() || ''
      const m1Red = document.querySelector('[data-testid="match-red-row-M1"] .po-score-num')?.textContent?.trim()
      const m3Red = document.querySelector('[data-testid="match-red-row-M3"] .po-score-num')?.textContent?.trim()
      const rawStorage = localStorage.getItem(`sp27_playoff_v1_${eid}`)
      return { pill, m1Red, m3Red, hasStorage: Boolean(rawStorage) }
    }, eventId)
    assert.match(offlineReloadState.pill, /\d{2}:\d{2}/)
    assert.equal(offlineReloadState.m1Red, '185')
    assert.equal(offlineReloadState.m3Red, '190')
    assert.equal(offlineReloadState.hasStorage, true)

    // Check only expected network-abort console errors occurred during intentional offline/abort phase, then clear
    manager.assertNoUnexpectedErrors(activePages, {
      allowConsolePatterns: [/ERR_FAILED|ERR_INTERNET_DISCONNECTED|Failed to load resource|\[FTC API\] Failed to fetch/i],
    })
    manager.clearPageErrors(activePages)

    // Restore online FTC handler and confirm silent online event + clean state for Steps 7-10
    ftcRouteMode = 'poll2'
    await page.click('[data-testid="playoff-auto-sync-btn"]')
    await page.waitForSelector('[data-testid="playoff-sync-status-pill"].status-live', {
      visible: true,
      timeout: 10000,
    })

    // =========================================================================
    // 7. 4 Views, Match Inspector & Whiteboard Handoff
    // =========================================================================
    console.log('[Playoff-E2E] 7. Testing 4 visualization views, Match Inspector & Whiteboard handoff...')
    await page.waitForSelector('[data-testid="playoff-sim-ready-badge"]', { visible: true, timeout: 15000 })

    // Matrix view
    await page.click('[data-testid="playoff-view-tab-matrix"]')
    await page.waitForSelector('[data-testid="playoff-probability-matrix"]', { visible: true, timeout: 8000 })
    await page.waitForSelector('[data-testid="matrix-row-1"]', { visible: true, timeout: 8000 })
    await page.waitForSelector('[data-testid="matrix-row-4"]', { visible: true, timeout: 8000 })
    await page.waitForSelector('[data-testid^="top-finals-"]', { visible: true, timeout: 8000 })
    const matrixRow1Text = await page.$eval('[data-testid="matrix-row-1"]', (el) => (el.textContent || '').trim())
    assert.match(matrixRow1Text, /\d+\.\d+%/, `Expected Monte Carlo % in matrix-row-1, got "${matrixRow1Text}"`)

    // Schedule view + Match Inspector Modal
    await page.click('[data-testid="playoff-view-tab-schedule"]')
    await page.waitForSelector('[data-testid="playoff-schedule-timeline"]', { visible: true, timeout: 8000 })
    await page.click('[data-testid="schedule-inspect-M1"]')
    await waitForCondition(
      () =>
        page.evaluate(() => {
          const dlg = document.querySelector('[data-testid="playoff-match-inspector-modal"]')
          return Boolean(dlg && (dlg.open || dlg.hasAttribute('open')))
        }),
      { timeoutMs: 6000, label: 'Match Inspector Modal opened' }
    )
    await page.waitForSelector('[data-testid="inspector-official-score"]', { visible: true, timeout: 6000 })
    await page.click('[data-testid="inspector-close-btn"]')
    await waitForCondition(
      () =>
        page.evaluate(() => {
          const dlg = document.querySelector('[data-testid="playoff-match-inspector-modal"]')
          return Boolean(!dlg || (!dlg.open && !dlg.hasAttribute('open')))
        }),
      { timeoutMs: 6000, label: 'Match Inspector Modal closed' }
    )

    // Path view
    await page.click('[data-testid="playoff-view-tab-path"]')
    await page.waitForSelector('[data-testid="playoff-alliance-path-view"]', { visible: true, timeout: 8000 })
    await page.waitForSelector('[data-testid="path-alliance-btn-1"]', { visible: true, timeout: 8000 })

    // Schedule -> Whiteboard handoff on M3 (#101, #102 vs #201, #202)
    await page.click('[data-testid="playoff-view-tab-schedule"]')
    await page.waitForSelector('[data-testid="schedule-whiteboard-M3"]', { visible: true, timeout: 8000 })
    await page.click('[data-testid="schedule-whiteboard-M3"]')
    await page.waitForSelector('[data-testid="tactical-whiteboard-view"]', { visible: true, timeout: 10000 })
    await waitForTransition(page, { strict: true })

    const wbTeams = await page.evaluate(() => ({
      red1: document.querySelector('[data-testid="wb-strip-red1"] .strip-num')?.textContent?.trim(),
      red2: document.querySelector('[data-testid="wb-strip-red2"] .strip-num')?.textContent?.trim(),
      blue1: document.querySelector('[data-testid="wb-strip-blue1"] .strip-num')?.textContent?.trim(),
      blue2: document.querySelector('[data-testid="wb-strip-blue2"] .strip-num')?.textContent?.trim(),
    }))
    assert.deepEqual(wbTeams, {
      red1: '#101',
      red2: '#102',
      blue1: '#201',
      blue2: '#202',
    })

    // Return to Playoff Bracket view
    await switchToTab(page, 'playoff')
    await page.waitForSelector('[data-testid="playoff-simulator-view"]', { visible: true, timeout: 10000 })
    await page.click('[data-testid="playoff-view-tab-bracket"]')
    await page.waitForSelector('[data-testid="playoff-bracket-tree"]', { visible: true, timeout: 8000 })

    // =========================================================================
    // 8. .playoff.json Export & Import
    // =========================================================================
    console.log('[Playoff-E2E] 8. Testing .playoff.json export & import (invalid, as_scenario, replace)...')
    const downloadDir = manager.createTempDir('playoff-downloads')
    const cdp = await page.createCDPSession()
    manager.registerCdpSession(cdp)
    await cdp.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadDir,
    })

    await page.click('[data-testid="playoff-export-btn"]')
    const exportedFilePath = await waitForCondition(
      () => {
        const files = fs.readdirSync(downloadDir).filter((f) => f.endsWith('.playoff.json'))
        if (files.length === 0) return null
        const full = path.join(downloadDir, files[0])
        const stat = fs.statSync(full)
        return stat.size > 20 ? full : null
      },
      { timeoutMs: 12000, intervalMs: 200, label: 'exported .playoff.json download' }
    )
    const exportedPkg = JSON.parse(fs.readFileSync(exportedFilePath, 'utf8'))
    assert.equal(exportedPkg.format, 'SCOUTING_PRO_27_PLAYOFF')
    assert.equal(exportedPkg.version, 1)
    assert.equal(exportedPkg.alliances.length, 4)

    // Invalid JSON upload -> import-error-banner
    const invalidJsonPath = path.join(downloadDir, 'corrupt.playoff.json')
    fs.writeFileSync(invalidJsonPath, '{"format":"WRONG_FORMAT","version":99}', 'utf8')
    const fileInput = await page.waitForSelector('[data-testid="playoff-import-file-input"]', { timeout: 8000 })
    await page.evaluate((el) => {
      el.value = ''
    }, fileInput)
    await fileInput.uploadFile(invalidJsonPath)
    await waitForCondition(
      () =>
        page.evaluate(() => {
          const dlg = document.querySelector('[data-testid="playoff-import-modal"]')
          return Boolean(dlg && (dlg.open || dlg.hasAttribute('open')))
        }),
      { timeoutMs: 8000, label: 'Import modal opened for invalid file' }
    )
    await page.click('[data-testid="import-confirm-btn"]')
    await page.waitForSelector('[data-testid="import-error-banner"]', { visible: true, timeout: 8000 })
    await page.click('[data-testid="import-cancel-btn"]')
    await waitForCondition(
      () =>
        page.evaluate(() => {
          const dlg = document.querySelector('[data-testid="playoff-import-modal"]')
          return Boolean(!dlg || (!dlg.open && !dlg.hasAttribute('open')))
        }),
      { timeoutMs: 6000, label: 'Import modal cancelled cleanly' }
    )

    // Valid upload in 'as_scenario' mode
    const scenarioDisabledBefore = await page.$eval(
      '[data-testid="scenario-select"]',
      (el) => Boolean(el.disabled)
    )
    let beforeScenarioCount = 0
    if (!scenarioDisabledBefore) {
      await page.click('[data-testid="scenario-select"]')
      await page.waitForSelector('[role="listbox"] [role="option"]', { visible: true, timeout: 4000 })
      beforeScenarioCount = await page.evaluate(
        () => document.querySelectorAll('[role="listbox"] [role="option"][data-value]:not([data-value=""])').length
      )
      await page.keyboard.press('Escape')
    }
    await page.evaluate((el) => {
      el.value = ''
    }, fileInput)
    await fileInput.uploadFile(exportedFilePath)
    await waitForCondition(
      () =>
        page.evaluate(() => {
          const dlg = document.querySelector('[data-testid="playoff-import-modal"]')
          return Boolean(dlg && (dlg.open || dlg.hasAttribute('open')))
        }),
      { timeoutMs: 8000, label: 'Import modal opened for valid file (as_scenario)' }
    )
    await page.click('[data-testid="import-mode-scenario"]')
    await setInputValue(page, '[data-testid="import-scenario-name"]', 'Imported E2E Scenario')
    await page.click('[data-testid="import-confirm-btn"]')
    await waitForCondition(
      () =>
        page.evaluate(() => {
          const dlg = document.querySelector('[data-testid="playoff-import-modal"]')
          const isClosed = !dlg || (!dlg.open && !dlg.hasAttribute('open'))
          const trigger = document.querySelector('[data-testid="scenario-select"]')
          return Boolean(isClosed && trigger && !trigger.disabled)
        }),
      { timeoutMs: 8000, label: 'Import modal closed and scenario selector enabled' }
    )
    await page.click('[data-testid="scenario-select"]')
    await page.waitForSelector('[role="listbox"] [role="option"]', { visible: true, timeout: 4000 })
    const importedScenarios = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[role="listbox"] [role="option"][data-value]:not([data-value=""])')).map(
        (o) => o.textContent || ''
      )
    )
    assert.equal(importedScenarios.length, beforeScenarioCount + 1, 'Expected scenario count +1 after as_scenario import')
    assert.ok(
      importedScenarios.some((txt) => txt.includes('Imported E2E Scenario')),
      'Expected Imported E2E Scenario option in LiquidSelect listbox'
    )
    await page.keyboard.press('Escape')

    // Mutate current state (add What-If override on M1 & clear A4 slot 1), then import with 'replace'
    await page.click('[data-testid="match-blue-row-M1"]')
    await page.waitForSelector('[data-testid="match-badge-whatif-M1"]', { visible: true, timeout: 6000 })
    await setPlayoffSlotTeam(page, 4, 1, '')

    await page.evaluate((el) => {
      el.value = ''
    }, fileInput)
    await fileInput.uploadFile(exportedFilePath)
    await waitForCondition(
      () =>
        page.evaluate(() => {
          const dlg = document.querySelector('[data-testid="playoff-import-modal"]')
          return Boolean(dlg && (dlg.open || dlg.hasAttribute('open')))
        }),
      { timeoutMs: 8000, label: 'Import modal opened for valid file (replace)' }
    )
    await page.click('[data-testid="import-mode-replace"]')
    await page.click('[data-testid="import-confirm-btn"]')
    await waitForCondition(
      () =>
        page.evaluate(() => {
          const dlg = document.querySelector('[data-testid="playoff-import-modal"]')
          const isClosed = !dlg || (!dlg.open && !dlg.hasAttribute('open'))
          const m1Official = Boolean(document.querySelector('[data-testid="match-badge-official-M1"]'))
          const a4Slot1 = document.querySelector('[data-testid="alliance-4-slot-1-input"]')?.value
          return isClosed && m1Official && a4Slot1 === '402'
        }),
      { timeoutMs: 8000, label: 'State restored cleanly in replace mode' }
    )

    // =========================================================================
    // 9. AI /playoff, Turbo sp27-action & Ask Mode Isolation
    // =========================================================================
    console.log('[Playoff-E2E] 9. Testing AI /playoff, Turbo sp27-action & Ask mode isolation...')
    await page.waitForSelector('.copilot-topbar-btn', { visible: true, timeout: 10000 })
    await page.evaluate(() => {
      const btn = document.querySelector('.copilot-topbar-btn')
      if (!btn) throw new Error('Expected .copilot-topbar-btn')
      btn.click()
    })
    await page.waitForSelector('.ai-copilot-dock .copilot-workspace', { visible: true, timeout: 10000 })
    await delay(250)

    // Verify playoff section toggle active in AiContextRibbon
    await page.evaluate(() => {
      const btn = document.querySelector('.ai-copilot-dock .btn-ctx-expand')
      if (!btn) throw new Error('Expected .ai-copilot-dock .btn-ctx-expand')
      btn.click()
    })
    await page.waitForSelector('.ai-copilot-dock .section-toggles-bar .sec-pill', { visible: true, timeout: 6000 })
    const ribbonState = await page.evaluate(() => {
      const pills = Array.from(document.querySelectorAll('.ai-copilot-dock .section-toggles-bar .sec-pill'))
      return {
        count: pills.length,
        playoffActive: pills[5]?.classList.contains('active') ?? false,
      }
    })
    assert.equal(ribbonState.count, 6, 'Expected 6 context section pills including playoff')
    assert.equal(ribbonState.playoffActive, true, 'Playoff context section toggle must be active by default')

    // Switch to Turbo mode and use /playoff slash command
    await page.click('.ai-copilot-dock .mode-seg-btn.turbo')
    await page.waitForSelector('.ai-copilot-dock .composer-box.turbo-active', { visible: true, timeout: 5000 })

    await page.focus('.ai-copilot-dock .composer-box textarea')
    await page.type('.ai-copilot-dock .composer-box textarea', '/playoff')
    await page.waitForSelector('.ai-copilot-dock .composer-popover .popover-item', { visible: true, timeout: 5000 })
    await page.keyboard.press('Enter')

    const expandedSlashText = await page.$eval('.ai-copilot-dock .composer-box textarea', (el) => el.value)
    assert.ok(
      expandedSlashText.length > 20 && !expandedSlashText.startsWith('/playoff'),
      `Expected /playoff command to expand to full prompt, got "${expandedSlashText}"`
    )

    aiStreamScenario = 'turbo_playoff'
    await page.click('.ai-copilot-dock .btn-send-stop')

    // Turbo sp27-action switches Playoff view to 'matrix' and saves 'Turbo AI Plan' scenario
    await page.waitForSelector('[data-testid="playoff-probability-matrix"]', { visible: true, timeout: 12000 })
    await waitForCondition(
      async () => {
        const ready = await page.evaluate(() => {
          const matrixTabActive = document.querySelector('[data-testid="playoff-view-tab-matrix"]')?.classList.contains('active')
          const trigger = document.querySelector('[data-testid="scenario-select"]')
          return Boolean(matrixTabActive && trigger && !trigger.disabled)
        })
        if (!ready) return false
        await page.click('[data-testid="scenario-select"]')
        try {
          await page.waitForSelector('[role="listbox"] [role="option"]', { visible: true, timeout: 1500 })
        } catch {
          return false
        }
        const hasTurboPlan = await page.evaluate(() =>
          Array.from(document.querySelectorAll('[role="listbox"] [role="option"]')).some((o) =>
            (o.textContent || '').includes('Turbo AI Plan')
          )
        )
        await page.keyboard.press('Escape')
        return hasTurboPlan
      },
      { timeoutMs: 12000, label: 'Turbo playoff_switch_view & playoff_save_scenario applied to UI' }
    )
    assert.ok(capturedAiRequests.length >= 1, 'Expected intercepted POST /api/ai/chat/stream request')
    assert.ok(
      capturedAiRequests[0].systemPrompt.includes('[Playoff Bracket & Simulation Snapshot]'),
      'Expected Playoff Bracket & Simulation Snapshot in AI systemPrompt'
    )

    // Switch to Ask mode -> mocked sp27-action trying to switch view to 'schedule' must NOT execute
    await page.click('.ai-copilot-dock .mode-segmented .mode-seg-btn:first-child')
    await waitForCondition(
      () => page.evaluate(() => !document.querySelector('.ai-copilot-dock .composer-box.turbo-active')),
      { timeoutMs: 5000, label: 'Composer switched back to Ask mode' }
    )
    aiStreamScenario = 'ask_isolation'
    await setInputValue(page, '.ai-copilot-dock .composer-box textarea', 'Explain M1 win probability')
    await page.click('.ai-copilot-dock .btn-send-stop')
    await waitForCondition(
      () =>
        page.evaluate(() =>
          (document.querySelector('.ai-copilot-dock .messages-scroll')?.textContent || '').includes(
            'In Ask mode I only provide analysis without executing mutations.'
          )
        ),
      { timeoutMs: 12000, label: 'Ask mode assistant reply rendered' }
    )
    await delay(200)
    const askIsolationOk = await page.evaluate(() => ({
      matrixStillVisible: Boolean(document.querySelector('[data-testid="playoff-probability-matrix"]')),
      scheduleVisible: Boolean(document.querySelector('[data-testid="playoff-schedule-timeline"]')),
    }))
    assert.equal(askIsolationOk.matrixStillVisible, true, 'Ask mode must remain on matrix view')
    assert.equal(askIsolationOk.scheduleVisible, false, 'Ask mode must NOT execute sp27-action playoff_switch_view')

    // =========================================================================
    // 10. Local-Only Isolation & Deletion Cleanup
    // =========================================================================
    console.log('[Playoff-E2E] 10. Verifying localStorage isolation & deletion cleanup...')
    const preDeleteStorage = await page.evaluate(async (eid) => {
      const key = `sp27_playoff_v1_${eid}`
      const raw = localStorage.getItem(key)
      const crdtState = await window.__sp27E2eBridge?.getNormalizedState?.()
      return {
        key,
        exists: raw !== null,
        parsed: raw ? JSON.parse(raw) : null,
        crdtJson: crdtState ? JSON.stringify(crdtState) : '',
      }
    }, eventId)
    assert.equal(preDeleteStorage.exists, true, 'Playoff localStorage key must exist before event deletion')
    assert.equal(preDeleteStorage.parsed.alliances.length, 4)
    assert.equal(
      /sp27_playoff|playoff/i.test(preDeleteStorage.crdtJson),
      false,
      'Playoff state must remain strictly local and never leak into CRDT state'
    )

    // Navigate back to Dashboard & delete event via UI
    await page.click('.btn-back')
    await page.waitForSelector('.event-card', { visible: true, timeout: 15000 })
    await waitForTransition(page, { strict: true })

    await page.evaluate((code) => {
      const cards = Array.from(document.querySelectorAll('.event-card'))
      const target = cards.find((c) => (c.textContent || '').toUpperCase().includes(code.toUpperCase()))
      if (!target) throw new Error(`Event card for ${code} not found on Dashboard`)
      const delBtn = target.querySelector('.btn-card-delete')
      if (!delBtn) throw new Error('Delete button (.btn-card-delete) not found on event card')
      delBtn.click()
    }, eventCode)

    await page.waitForSelector('.confirm-modal-card .btn-danger', { visible: true, timeout: 8000 })
    await page.click('.confirm-modal-card .btn-danger')

    await waitForCondition(
      () =>
        page.evaluate(
          (eid, code) => {
            const keyGone = localStorage.getItem(`sp27_playoff_v1_${eid}`) === null
            const cardGone = !Array.from(document.querySelectorAll('.event-card')).some((c) =>
              (c.textContent || '').toUpperCase().includes(code.toUpperCase())
            )
            return keyGone && cardGone
          },
          eventId,
          eventCode
        ),
      { timeoutMs: 12000, label: 'sp27_playoff_v1_<eventId> removed on event deletion' }
    )

    await assertNoStuckTransition(page)
    manager.assertNoUnexpectedErrors(activePages)
    console.log('🎉 [Playoff-E2E] ALL 10 END-TO-END SCENARIOS PASSED!')
  } catch (err) {
    exitCode = 1
    console.error('❌ [Playoff-E2E] FAILED:', err)
  } finally {
    await manager.cleanupAll({ assertDeleted: true })
    for (const p of rootDbPaths) {
      if (!preExistingRootDbs.has(p) && fs.existsSync(p)) {
        fs.rmSync(p, { force: true })
      }
    }
    process.exit(exitCode)
  }
}

run()
