import nodeTest from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadPlugin, render, flush, text, click } from './harness.mjs'

const test = (name, fn) => nodeTest(name, {}, fn)

// real schemas from the remote MCP (every tool declares the client params context/llm_model/conversation_id)
const CLIENT = { context: { type: 'string' }, llm_model: { type: 'string' }, conversation_id: { type: 'string' } }
const tool = (name, props = {}, required = [], extra = {}) => ({
  tool: name, description: name, read_only: /^(list|get|search)-/.test(name), destructive: /^(remove|cancel|revoke|rotate|batch-remove|stop)-/.test(name),
  schema: { type: 'object', properties: { ...props, ...CLIENT }, required: [...required, 'context'] }, ...extra
})
const TOOLS = [
  tool('list-emails'), tool('list-received-emails'),
  tool('list-inboxes'), tool('get-inbox', { inboxId: { type: 'string' } }, ['inboxId']),
  tool('list-domains', { limit: { type: 'number' }, after: { type: 'string' }, before: { type: 'string' } }),
  tool('get-domain', { id: { type: 'string' } }, ['id']),
  tool('verify-domain', { id: { type: 'string' } }, ['id']),
  tool('remove-domain', { id: { type: 'string' } }, ['id']),
  tool('create-domain', { name: { type: 'string' }, region: { type: 'string' } }, ['name']),
  tool('list-webhooks'), tool('get-webhook', { webhookId: { type: 'string' } }, ['webhookId']),
  tool('get-usage')
]

const DOMAINS = 'Found 1 domain:\nName: example.com\nID: 50ad1fd9-5fd5-4df8-a296-8a4b28132a0e\nStatus: verified\nRegion: eu-west-1'
const WEBHOOKS = 'Endpoint: https://example.com/hook\nStatus: enabled\nID: f2b0845d-02ca-4ff9-831d-ab67bf8963d1'
const WEBHOOK = 'Endpoint: https://example.com/hook\nStatus: enabled\nSigning Secret: whsec_abc123\nID: f2b0845d-02ca-4ff9-831d-ab67bf8963d1'
const USAGE = 'Emails daily: 7 / 100, sent 5, received 2'
const INBOXES = 'Email address: admin@example.com\nID: 5b7d89cc-0393-40c7-adda-811e1a41b785\nName: admin@example.com\nEmail address: pro@example.com\nID: c3ba98a1-9849-48e2-8496-9d2cf06be017\nName: pro@example.com'
const RESULTS = {
  'list-domains': DOMAINS, 'get-domain': DOMAINS.split('\n').slice(1).join('\n'),
  'list-webhooks': WEBHOOKS, 'get-webhook': WEBHOOK, 'get-usage': USAGE, 'list-inboxes': INBOXES
}

const settle = async (n = 8) => { for (let i = 0; i < n; i++) await flush() }
const calls = (env, name) => env.calls.filter(c => c.path === '/call' && c.opts.body.tool === name)
const button = label => [...document.querySelectorAll('[data-stub="Button"],button')].find(b => b.textContent.trim() === label)

async function mount(tools = TOOLS) {
  document.body.innerHTML = ''
  const env = await loadPlugin(async (p, o) => {
    if (p === '/status') return { ok: true, state: 'ready', backend: 'mcp' }
    if (p === '/tools') return { ok: true, tools }
    if (p.startsWith('/emails')) return { ok: true, items: [], has_more: false }
    if (p === '/call') return { ok: true, result: RESULTS[o.body.tool] ?? 'done' }
    return { ok: true }
  })
  await render(env.contributions.find(c => c.id === 'page').render())
  await settle()
  return env
}

async function openTab(group, tab) {
  await click(group); await settle()
  if (tab) { await click(tab); await settle() }
}

test('every group renders; a tab without its tools explains what is missing', async () => {
  await mount()
  for (const g of ['Mail', 'Audience', 'Marketing', 'Settings', 'All tools']) assert.ok(button(g), `missing group ${g}`)
  await openTab('Audience', 'Contacts')
  assert.match(text(), /Contacts is not available/)
  assert.match(text(), /list-contacts/)
})

test('Settings > Domains lists the domain and the row opens get-domain with id and context', async () => {
  const env = await mount()
  await openTab('Settings', 'Domains')
  assert.match(text(), /example\.com/)
  const row = document.querySelector('tbody tr')
  row.click(); await settle()
  const get = calls(env, 'get-domain').at(-1)
  assert.equal(get.opts.body.args.id, '50ad1fd9-5fd5-4df8-a296-8a4b28132a0e')
  assert.ok(get.opts.body.args.context, 'context auto-filled')
  assert.equal(get.opts.body.confirm, false)
})

test('detail row actions: a destructive tool asks for confirmation before /call with confirm true', async () => {
  const env = await mount()
  await openTab('Settings', 'Domains')
  document.querySelector('tbody tr').click(); await settle()
  assert.ok(button('Verify domain'), 'translated row action label')
  await click('Delete domain'); await settle()
  await click('Run'); await settle()
  assert.equal(calls(env, 'remove-domain').length, 0, 'nothing sent before the dialog')
  const dialog = document.querySelector('[role="dialog"]')
  assert.ok(dialog)
  const confirm = [...dialog.querySelectorAll('[data-stub="Button"],button')].find(b => b.textContent.trim() === 'Execute')
  confirm.click(); await settle()
  const sent = calls(env, 'remove-domain').at(-1)
  assert.equal(sent.opts.body.confirm, true)
  assert.equal(sent.opts.body.args.id, '50ad1fd9-5fd5-4df8-a296-8a4b28132a0e')
})

test('forms never show the client telemetry params', async () => {
  await mount()
  await openTab('Settings', 'Domains')
  await click('Create domain'); await settle()
  assert.ok(document.getElementById('resend-field-name'))
  for (const k of ['context', 'llm_model', 'conversation_id']) assert.equal(document.getElementById(`resend-field-${k}`), null, k)
})

test('webhook signing secret is masked until revealed', async () => {
  await mount()
  await openTab('Settings', 'Webhooks')
  document.querySelector('tbody tr').click(); await settle()
  assert.doesNotMatch(text(), /whsec_abc123/)
  await click('Show secrets'); await settle()
  assert.match(text(), /whsec_abc123/)
})

test('Usage runs get-usage on open and shows its text', async () => {
  const env = await mount()
  await openTab('Settings', 'Usage')
  assert.equal(calls(env, 'get-usage').length, 1)
  assert.match(text(), /7 \/ 100/)
})

test('Mail > Inbox settings lists both inboxes', async () => {
  await mount()
  await openTab('Mail', 'Inbox settings')
  assert.match(text(), /admin@example\.com/)
  assert.match(text(), /pro@example\.com/)
})

test('secret masking covers every key spelling in lines and JSON, keeps ids and normal text', () => {
  const src = fs.readFileSync(new URL('../plugin.js', import.meta.url), 'utf8')
  const i = src.indexOf('const isSecretKey'), j = src.indexOf('const shownValue')
  const { maskSecrets } = new Function(src.slice(i, src.indexOf('\n', j) + 1) + 'return { maskSecrets }')()
  for (const leak of ['Signing Secret: whsec_1', 'apiKey: re_1', '- API Key: re_2', '{"apiKey": "re_3"}', '{"private-key": "pk_4"}', 'Token: tok_5']) {
    assert.doesNotMatch(maskSecrets(leak), /whsec_1|re_1|re_2|re_3|pk_4|tok_5/, leak)
  }
  assert.equal(maskSecrets('ID: 50ad1fd9'), 'ID: 50ad1fd9')
  assert.equal(maskSecrets('Name: Key West'), 'Name: Key West')
})

test('a list cut off after its summary line (hosted connector) says so instead of showing an empty table', async () => {
  RESULTS['list-domains'] = 'Found 1 domain:'
  try {
    await mount()
    await openTab('Settings', 'Domains')
    assert.match(text(), /sent no rows/)
    assert.match(text(), /Found 1 domain:/)
    assert.equal(document.querySelector('tbody tr'), null)
  } finally { RESULTS['list-domains'] = DOMAINS }
})
