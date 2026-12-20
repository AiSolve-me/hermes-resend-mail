import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, render, flush, text, click } from './harness.mjs'

// The plugin must not own the connector setup flow: no /setup, /enable,
// /connect or /oauth request may ever be made.
const FORBIDDEN = /^\/(setup|enable|connect|oauth)/

function assertNoSetupCalls(calls) {
  for (const c of calls) assert.ok(!FORBIDDEN.test(c.path), `forbidden request ${c.path} in: ${JSON.stringify(calls)}`)
}

const TOOLS = [
  { tool: 'list-inboxes', description: 'List inboxes', read_only: true, destructive: false, schema: { type: 'object', properties: {} } },
  { tool: 'list-emails', description: 'List emails', read_only: true, destructive: false, schema: { type: 'object', properties: {} } },
  { tool: 'list-received-emails', description: 'List received emails', read_only: true, destructive: false, schema: { type: 'object', properties: {} } },
  { tool: 'list-domains', description: 'List domains', read_only: true, destructive: false, schema: { type: 'object', properties: {} } },
  { tool: 'send-email', description: 'Send an email', read_only: false, destructive: false, schema: { type: 'object', properties: {} } }
]

// mount() renders the page against a fixed /status payload and clears the
// navigation log first, so each test sees exactly its own events.
async function mount(statusPayload) {
  globalThis.__navigated = []
  const env = await loadPlugin(async (p, o) => {
    if (p === '/status') return statusPayload
    if (p === '/tools') return { ok: true, tools: TOOLS }
    return { ok: true, tools: [] }
  })
  const page = env.contributions.find(c => c.id === 'page')
  await render(page.render())
  await flush()
  return env
}

test('registers route, sidebar and palette', async () => {
  const env = await mount({ ok: true, state: 'not_connected' })
  assert.deepEqual(env.contributions.map(c => c.id), ['page', 'nav', 'open'])
  assert.equal(env.contributions[0].data.path, '/resend')
  assertNoSetupCalls(env.calls)
})

test('not_connected shows its en title and an Open Connectors button that opens the connectors tab', async () => {
  const env = await mount({ ok: true, state: 'not_connected' })
  assert.match(text(), /Resend MCP is not connected/)
  const open = [...document.querySelectorAll('[data-stub="Button"],button')].find(b => b.textContent.trim() === 'Open Connectors')
  assert.ok(open, `no Open Connectors button in: ${text()}`)
  await click('Open Connectors')
  assert.deepEqual(globalThis.__navigated, ['/capabilities?tab=connectors'])
  assertNoSetupCalls(env.calls)
})

test('Refresh re-fetches /status and shows the workspace once it is ready', async () => {
  let status = { ok: true, state: 'not_connected' }
  const env = await loadPlugin(async (p, o) => {
    if (p === '/status') return status
    if (p === '/tools') return { ok: true, tools: TOOLS }
    return { ok: true, tools: [] }
  })
  const page = env.contributions.find(c => c.id === 'page')
  await render(page.render())
  await flush()
  assert.match(text(), /Resend MCP is not connected/)
  assert.equal(env.calls.filter(c => c.path === '/status').length, 1)

  status = { ok: true, state: 'ready', account: 'resend_mcp_forset' }
  await click('Refresh')
  await flush()
  assert.equal(env.calls.filter(c => c.path === '/status').length, 2, 'Refresh must issue a second /status call')
  assert.doesNotMatch(text(), /Resend MCP is not connected/)
  assert.match(text(), /All tools/)
  assertNoSetupCalls(env.calls)
})

test('disabled shows its en title and no setup request', async () => {
  const env = await mount({ ok: true, state: 'disabled' })
  assert.match(text(), /Resend MCP is disabled/)
  assert.match(text(), /Open Connectors/)
  assertNoSetupCalls(env.calls)
})

test('unavailable shows its en title and no setup request', async () => {
  const env = await mount({ ok: true, state: 'unavailable' })
  assert.match(text(), /Resend MCP is unavailable/)
  assert.match(text(), /Open Connectors/)
  assertNoSetupCalls(env.calls)
})

test('not_allowed shows the exact mcp_allowlist lines to add', async () => {
  const env = await mount({ ok: true, state: 'not_allowed', grant: 'plugins.entries.resend-mail.mcp_allowlist: [resend]' })
  assert.match(text(), /Allow resend-mail to use the Resend MCP/)
  assert.match(text(), /mcp_allowlist: \[resend\]/)
  assertNoSetupCalls(env.calls)
})

test('ready shows the tabs and the account badge, without the gate', async () => {
  const env = await mount({ ok: true, state: 'ready', account: 'resend_mcp_forset' })
  assert.match(text(), /Inboxes/)  // the fixture tool list has list-inboxes (official MCP), so the tab is offered
  assert.match(text(), /Sent/)
  assert.match(text(), /All tools/)
  assert.match(text(), /resend_mcp_forset/)
  assert.doesNotMatch(text(), /Open Connectors/)
  assertNoSetupCalls(env.calls)
})

test('hu locale renders the Hungarian gate and the Connectors label', async () => {
  globalThis.__locale = 'hu'
  try {
    const env = await mount({ ok: true, state: 'not_connected' })
    assert.match(text(), /A Resend MCP nincs csatlakozva/)
    assert.match(text(), /Csatlakozók megnyitása/)
    assertNoSetupCalls(env.calls)
  } finally {
    delete globalThis.__locale
  }
})

test('workspace tabs render before /status and /tools resolve (no blocking load)', async () => {
  let releaseStatus, releaseTools
  const statusGate = new Promise(r => { releaseStatus = r })
  const toolsGate = new Promise(r => { releaseTools = r })
  const env = await loadPlugin(async p => {
    if (p === '/status') { await statusGate; return { ok: true, state: 'ready' } }
    if (p === '/tools') { await toolsGate; return { ok: true, tools: [] } }
    if (p.startsWith('/emails?')) return { ok: true, items: [], has_more: false, next_after: null, prev_before: null, warnings: [] }
    return { ok: true }
  })
  await render(env.contributions.find(c => c.id === 'page').render())
  await flush()
  assert.match(text(), /Inboxes/)
  assert.match(text(), /Sent/)
  assert.ok(env.calls.some(c => c.path === '/call' && c.opts.body.tool === 'list-inboxes'), 'the default Inboxes view loads while status/tools are pending')
  releaseStatus(); releaseTools(); await flush()
})
