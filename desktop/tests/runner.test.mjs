import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, render, flush, text, click } from './harness.mjs'

const TOOLS = [
  { tool: 'list-domains', description: 'List domains', read_only: true, destructive: false, schema: { type: 'object', properties: {} } },
  { tool: 'send-email', description: 'Send an email', read_only: false, destructive: false,
    schema: { type: 'object', required: ['to'], properties: { to: { type: 'string' }, html: { type: 'string' }, tags: { type: 'array' }, test_mode: { type: 'boolean' } } } },
  { tool: 'remove-domain', description: 'Remove', read_only: false, destructive: true, schema: { type: 'object', properties: { id: { type: 'string' } } } }
]

async function mountRunner() {
  const env = await loadPlugin(async (p, o) => {
    if (p === '/status') return { ok: true, state: 'ready' }
    if (p === '/tools') return { ok: true, tools: TOOLS }
    if (p === '/call') return { ok: true, result: { data: [{ id: 'd1', name: 'example.com' }] } }
    return { ok: true }
  })
  await render(env.contributions.find(c => c.id === 'page').render())
  await flush(); await flush()
  env.calls.length = 0  // ignore the default Inboxes load
  await click('All tools')
  await flush()
  return env
}

test('lists every tool grouped by resource', async () => {
  await mountRunner()
  for (const t of TOOLS) assert.match(text(), new RegExp(t.tool))
})

test('every form control is a themed SDK control (no raw textarea/checkbox)', async () => {
  await mountRunner()
  await click('send-email'); await flush()
  const areas = [...document.querySelectorAll('textarea')]
  assert.equal(areas.length, 2, 'html and tags render as textareas')
  assert.ok(areas.every(a => a.dataset.stub === 'Textarea'), 'textareas must be the SDK Textarea')
  assert.ok([...document.querySelectorAll('input')].every(i => i.dataset.stub === 'Input'), 'inputs must be the SDK Input')
  assert.equal(document.querySelectorAll('input[type="checkbox"]').length, 0, 'no raw checkbox')
  assert.equal(document.querySelectorAll('[data-stub="Checkbox"]').length, 1, 'boolean uses the SDK Checkbox')
  const checkbox = document.querySelector('[data-stub="Checkbox"]')
  assert.equal(checkbox.getAttribute('aria-label'), 'test_mode', 'boolean fields need an accessible name')
})

test('header badge shows the real loaded tool count, never undefined', async () => {
  await mountRunner()
  assert.match(text(), new RegExp(`${TOOLS.length} tools`))
  assert.doesNotMatch(text(), /undefined/)
})

test('read-only tool runs without confirmation', async () => {
  const env = await mountRunner()
  await click('list-domains'); await flush()
  await click('Run'); await flush()
  const call = env.calls.find(c => c.path === '/call')
  assert.deepEqual(call.opts.body, { tool: 'list-domains', args: {}, confirm: false })
  assert.match(text(), /example\.com/)
})

test('write tool asks for confirmation before calling', async () => {
  const env = await mountRunner()
  await click('send-email'); await flush()
  // send-email requires 'to', so the form must carry it before the call is allowed.
  // the field control is the input labelled "to *"
  const to = document.getElementById('resend-field-to')
  assert.ok(to, 'resend-field-to input missing')
  window.HTMLInputElement.prototype.__lookupSetter__('value').call(to, 'a@b.c')
  to.dispatchEvent(new window.Event('input', { bubbles: true }))
  await flush()
  await click('Run'); await flush()
  // The workspace mounts the inbox tab first, whose CuratedTab does one read-only
  // list-inboxes /call before the tab switch. Only the send-email call counts.
  const writeCalls = () => env.calls.filter(c => c.path === '/call' && c.opts.body?.tool === 'send-email')
  assert.equal(writeCalls().length, 0)
  assert.ok(document.querySelector('[role="dialog"]'))
  await click('Execute'); await flush()
  assert.equal(writeCalls().length, 1)
  assert.equal(writeCalls()[0].opts.body.confirm, true)
})

test('tab row is a wrapped flex row with a non-zero gap and one pressed tab', async () => {
  await mountRunner()
  const tablist = document.querySelector('[role="tablist"]')
  assert.ok(tablist, 'tablist must exist')
  assert.equal(tablist.style.display, 'flex')
  assert.ok(parseFloat(tablist.style.gap) > 0, `tab gap must be non-zero, got "${tablist.style.gap}"`)
  assert.equal(tablist.style.flexWrap, 'wrap')
  const pressed = [...tablist.querySelectorAll('[data-stub="Button"]')].filter(b => b.getAttribute('aria-pressed') === 'true')
  assert.equal(pressed.length, 1, 'exactly one tab must be pressed')
  assert.equal(pressed[0].textContent.trim(), 'All tools', 'the active tab is All tools after the click')
  assert.equal(pressed[0].getAttribute('data-variant'), 'default')
  const tabs = [...tablist.querySelectorAll('[data-stub="Button"]')]
  const inactive = tabs.filter(b => b.getAttribute('data-variant') === 'outline')
  assert.equal(inactive.length, tabs.length - 1, 'every inactive tab uses outline')
  assert.ok(tabs.length >= 2, 'the fixture exposes at least two tabs')
})

test('selected tool button switches to secondary, the rest stay ghost', async () => {
  await mountRunner()
  const nav = document.querySelector('nav')
  assert.ok(nav, 'All tools nav must exist')
  const tools = () => [...nav.querySelectorAll('[data-stub="Button"]')]
  const find = name => tools().find(b => b.textContent.trim() === name)
  assert.ok(find('send-email'), 'send-email tool button missing')
  assert.equal(find('send-email').getAttribute('data-variant'), 'ghost')
  assert.ok(tools().every(b => b.getAttribute('data-variant') === 'ghost'), 'all tool buttons start ghost')

  await click('send-email'); await flush()

  const selected = find('send-email')
  assert.equal(selected.getAttribute('data-variant'), 'secondary', 'the selected tool button is secondary')
  assert.equal(selected.getAttribute('data-size'), 'sm')
  assert.deepEqual(selected.style.width, '100%')
  assert.equal(selected.style.justifyContent, 'flex-start')
  assert.equal(tools().filter(b => b.getAttribute('data-variant') === 'ghost').length, 2, 'the other tools stay ghost')
})