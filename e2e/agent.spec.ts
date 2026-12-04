import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { skipTour } from './helpers'

/** Chat → proposal → review → apply, with zero keys (rules) and with a (mocked) local Ollama. */

test.beforeEach(({ page }) => skipTour(page))

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' }

/** Nothing runs on localhost: every local provider probe fails like a stopped server. */
async function noLocalServers(page: Page) {
  await page.route(/^http:\/\/(localhost|127\.0\.0\.1):(11434|1234)\//, (r) => r.abort('connectionrefused'))
}

async function openSampleWithAgent(page: Page) {
  await page.goto('./')
  await page.getByTestId('open-sample').click()
  await expect(page.getByTestId('transcript')).toBeVisible()
  await page.getByTestId('agent-open').click()
  await expect(page.getByTestId('agent-dock')).toBeVisible()
}

async function seriousViolations(page: Page): Promise<string[]> {
  const r = await new AxeBuilder({ page }).include('[data-testid="agent-dock"]').analyze()
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
}

test('zero keys: rules plan, review queue, keep / reject / revert, undo', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/ERR_CONNECTION_REFUSED|Failed to load resource/.test(m.text()) && errors.push(m.text()))
  await noLocalServers(page)
  await openSampleWithAgent(page)

  await page.getByTestId('agent-input').fill('cut the silences and make it square')
  await page.getByTestId('agent-send').click()

  const cards = page.getByTestId('agent-proposal')
  await expect(cards).toHaveCount(2)
  await expect(page.getByTestId('agent-reply').last()).toContainText('2 edit')
  await expect(page.getByTestId('agent-reply').last()).toContainText('built-in rules')
  await expect(cards.first()).toHaveAttribute('data-tool', 'cut_silences')
  await expect(cards.nth(1)).toHaveAttribute('data-tool', 'reframe')
  await expect(cards.nth(1)).toContainText('1:1')
  // Pending edits are announced on the Agent button.
  await expect(page.getByTestId('agent-open')).toHaveAttribute('aria-label', /2 edits need review/)

  // Keep the reframe: one undo step that the Undo button can take back.
  await cards.nth(1).getByTestId('agent-keep').click()
  await expect(cards.nth(1)).toHaveAttribute('data-status', 'kept')
  await cards.first().getByTestId('agent-reject').click()
  await expect(cards.first()).toHaveAttribute('data-status', 'rejected')
  await expect(page.getByTestId('agent-open')).toHaveAttribute('aria-label', 'Agent')

  await cards.nth(1).getByTestId('agent-revert').click()
  await expect(cards.nth(1)).toHaveAttribute('data-status', 'reverted')

  expect(await seriousViolations(page)).toEqual([])
  await page.emulateMedia({ colorScheme: 'light' })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  expect(await seriousViolations(page)).toEqual([])

  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('agent-dock')).toBeHidden()
  expect(errors).toEqual([])
})

test('local Ollama: detected automatically, Director + specialists plan with it', async ({ page }) => {
  const asked: string[] = []
  await page.route(/^http:\/\/localhost:1234\//, (r) => r.abort('connectionrefused'))
  await page.route(/^http:\/\/localhost:11434\//, async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    if (req.url().endsWith('/api/tags')) return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ models: [{ name: 'qwen2.5:1.5b' }] }) })
    const body = req.postDataJSON() as { messages: { content: string }[]; tools?: unknown[] }
    const system = body.messages[0].content
    asked.push(system.includes('Director') ? 'director' : /You are the (\w+)/.exec(system)?.[1] ?? '?')
    const content = system.includes('Director')
      ? JSON.stringify({ reply: 'Making it punchy.', tasks: [{ role: 'colorist', instruction: 'add strong punch-in zooms' }] })
      : JSON.stringify({ calls: [{ tool: 'auto_zoom', args: { enabled: true, intensity: 0.8 }, reason: 'more energy' }] })
    return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ choices: [{ message: { content } }] }) })
  })
  await openSampleWithAgent(page)

  await page.getByTestId('agent-settings-open').click()
  await expect(page.getByTestId('agent-status-ollama')).toHaveText('Ready')
  await expect(page.getByTestId('agent-status-lmstudio')).toHaveText('Not running')
  await page.getByTestId('agent-role-colorist').selectOption('ollama:qwen2.5:1.5b')
  await page.keyboard.press('Escape')

  await page.getByTestId('agent-input').fill('make it more dynamic')
  await page.keyboard.press('Enter')
  const card = page.getByTestId('agent-proposal')
  await expect(card).toHaveCount(1)
  await expect(card).toHaveAttribute('data-tool', 'auto_zoom')
  await expect(card).toContainText('ollama:qwen2.5:1.5b')
  await expect(card).toContainText('more energy')
  await expect(page.getByTestId('agent-reply').last()).toContainText('Making it punchy.')
  expect(asked).toEqual(['director', 'colorist'])

  await page.getByTestId('agent-keep').click()
  await expect(card).toHaveAttribute('data-status', 'kept')
})

test('phone: the agent opens full width and the queue is usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await noLocalServers(page)
  await openSampleWithAgent(page)
  const box = await page.getByTestId('agent-dock').boundingBox()
  expect(box!.width).toBeGreaterThan(380)
  await page.getByTestId('agent-example').first().click()
  await expect(page.getByTestId('agent-proposal').first()).toBeVisible()
  await page.getByTestId('agent-proposal').first().getByTestId('agent-keep').click()
  await expect(page.getByTestId('agent-proposal').first()).toHaveAttribute('data-status', 'kept')
})
