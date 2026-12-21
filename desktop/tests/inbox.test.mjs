import nodeTest from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadPlugin, render, flush, text, click } from './harness.mjs'


const test = (name, fn) =>
  nodeTest(name, {}, fn)

// Live samples (resend-mcp 2.39.1, list-inboxes / list-inbox-threads):
// - inbox_live.txt INBOXES_TAIL holds the two live inboxes; the extracted tail
//   starts mid-block, so admin's ID line is restored from the same live probe
//   (smoke_inbox.py: 5b7d89cc-0393-40c7-adda-811e1a41b785).
// - Thread text follows inboxThreadLines: Subject:/ID:/Folder:/From:/Emails:/Read:/Received at.
const INBOXES_TAIL = [
  'Email address: admin@example.com',
  'ID: 5b7d89cc-0393-40c7-adda-811e1a41b785',
  'Name: admin@example.com',
  'Unread: 0',
  'Last received: never',
  'Created at: 2026-12-20T08:25:57.506Z',
  'Updated at: 2026-12-20T08:25:57.506Z',
  'Email address: pro@example.com',
  'ID: c3ba98a1-9849-48e2-8496-9d2cf06be017',
  'Name: pro@example.com',
  'Unread: 0',
  'Last received: never',
  'Created at: 2026-12-20T08:25:40.642Z',
  'Updated at: 2026-12-20T08:25:40.642Z'
].join('\n')

const TWO_THREADS = [
  'Found 2 thread(s):',
  'Subject: Invoice for December',
  'ID: 1f0c2a10-7b1e-4c3a-9d22-0a1b2c3d4e5f',
  'Folder: inbox',
  'From: billing@vendor.example',
  'To: admin@example.com',
  'Emails: 3',
  'Read: no',
  'Received at: 2026-12-19T10:12:00.000Z',
  'Subject: Build status',
  'ID: 2a8b6d41-3c55-4e7f-8a90-1b2c3d4e5f60',
  'Folder: inbox',
  'From: ci@vendor.example',
  'Emails: 1',
  'Read: yes',
  'Received at: 2026-12-19T09:03:00.000Z'
].join('\n')

const EMPTY_THREADS = 'No threads found.\n{"conversation_id":"01a292a8-b4f3-799c-8853-39c34ffc74d0"}'

const TOOLS_WITH_INBOXES = [
  { tool: 'list-inboxes', description: 'List inboxes', read_only: true, destructive: false, schema: { type: 'object', properties: {} } },
  { tool: 'list-inbox-threads', description: 'List inbox threads', read_only: true, destructive: false, schema: { type: 'object', properties: {} } },
  { tool: 'search-inbox-threads', description: 'Search inbox threads', read_only: true, destructive: false, schema: { type: 'object', properties: {} } }
]

const TOOLS_WITHOUT_INBOXES = TOOLS_WITH_INBOXES.filter(t => t.tool !== 'list-inboxes')

const ADMIN_ID = '5b7d89cc-0393-40c7-adda-811e1a41b785'

const callsTo = (env, tool) => env.calls.filter(c => c.path === '/call' && c.opts.body && c.opts.body.tool === tool)

async function mountInboxes(onCall, tools = TOOLS_WITH_INBOXES) {
  document.body.innerHTML = ''
  const env = await loadPlugin(async (p, o) => {
    if (p === '/status') return { ok: true, state: 'ready' }
    if (p === '/tools') return { ok: true, tools }
    if (p === '/call') return onCall(o.body)
    return { ok: true, tools: [] }
  })
  const page = env.contributions.find(c => c.id === 'page')
  await render(page.render())
  await flush()
  return env
}

const settle = async (n = 6) => { for (let i = 0; i < n; i++) await flush() }

const tab = label => [...document.querySelectorAll('[data-stub="Button"],button')].find(b => b.textContent.trim() === label)

async function openInboxes(onCall, tools = TOOLS_WITH_INBOXES) {
  const env = await mountInboxes(onCall, tools)
  const t = tab('Inboxes')
  assert.ok(t, `no "Inboxes" tab in: ${text()}`)
  await click('Inboxes')
  await settle()
  return env
}

const setInput = async (el, value) => {
  window.HTMLInputElement.prototype.__lookupSetter__('value').call(el, value)
  el.dispatchEvent(new window.Event('input', { bubbles: true }))
  await flush()
}

const threadCalls = env => callsTo(env, 'list-inbox-threads')

test('Inboxes is the default tab; without list-inboxes it says why instead of disappearing', async () => {
  await mountInboxes(async () => ({ ok: true }), TOOLS_WITHOUT_INBOXES)
  assert.ok(tab('Inboxes'), 'the tab stays visible')
  assert.match(text(), /Inboxes is not available/)
  assert.match(text(), /list-inboxes/)
  assert.ok(tab('Sent'), 'other tabs stay visible')

  const env = await mountInboxes(async body => ({ ok: true, result: body.tool === 'list-inboxes' ? INBOXES_TAIL : 'No threads found.' }))
  await settle()
  assert.equal(callsTo(env, 'list-inboxes').length, 1, 'Inboxes opens by default')
  assert.doesNotMatch(text(), /not available/)
})

test('opening the tab calls list-inboxes and renders both live inboxes', async () => {
  const env = await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    return { ok: true, result: TWO_THREADS }
  })
  assert.equal(callsTo(env, 'list-inboxes').length, 1)
  const listCall = callsTo(env, 'list-inboxes')[0]
  assert.deepEqual(listCall.opts.body.args, {})
  assert.equal(listCall.opts.body.confirm, false)

  assert.match(text(), /admin@example\.com/)
  assert.match(text(), /pro@example\.com/)
})

test('first threads call is list-inbox-threads for the first inbox with limit 25', async () => {
  const env = await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    return { ok: true, result: TWO_THREADS }
  })
  const first = threadCalls(env)[0]
  assert.ok(first, 'expected a list-inbox-threads call')
  assert.equal(first.opts.body.tool, 'list-inbox-threads')
  assert.equal(first.opts.body.args.inboxId, ADMIN_ID)
  assert.equal(first.opts.body.args.limit, 25)
  assert.equal(first.opts.body.confirm, false)
})

test('ticking Unread only re-calls with args.read === false', async () => {
  const env = await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    return { ok: true, result: TWO_THREADS }
  })
  const before = threadCalls(env).length
  assert.ok(before > 0, 'expected the initial thread call')

  const checkbox = document.querySelector('[data-stub="Checkbox"]')
  assert.ok(checkbox, `no Unread checkbox in: ${text()}`)
  checkbox.click()
  await settle()

  const after = threadCalls(env)
  assert.ok(after.length > before, 'ticking Unread must re-fetch threads')
  const fresh = after.slice(before)
  assert.ok(fresh.some(c => c.opts.body.args.read === false), 'expected a call with read:false')
  for (const c of fresh) assert.equal(c.opts.body.args.read, false, `unexpected args in: ${JSON.stringify(c.opts.body.args)}`)
  for (const c of fresh) assert.equal(c.opts.body.args.inboxId, ADMIN_ID)
})

test('typing in the search input switches to search-inbox-threads', async () => {
  const env = await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    return { ok: true, result: TWO_THREADS }
  })
  const input = document.getElementById('resend-inbox-search')
  assert.ok(input, `no search input in: ${text()}`)
  await setInput(input, 'invoice')

  const searched = callsTo(env, 'search-inbox-threads')
  assert.ok(searched.length > 0, `expected a search-inbox-threads call in: ${JSON.stringify(callsTo(env, 'list-inbox-threads').map(c => c.opts.body.args))}`)
  assert.equal(searched[0].opts.body.args.query, 'invoice')
  assert.equal(searched[0].opts.body.args.inboxId, ADMIN_ID)
  assert.equal(searched[0].opts.body.confirm, false)
})

test('a two-thread text renders two rows and an empty result renders the empty state', async () => {
  await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    return { ok: true, result: TWO_THREADS }
  })
  assert.equal(document.querySelectorAll('[data-thread-id]').length, 2, `expected two thread rows in: ${text()}`)
  assert.match(text(), /Invoice for December/)
  assert.match(text(), /Build status/)

  await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    return { ok: true, result: EMPTY_THREADS }
  })
  assert.equal(document.querySelectorAll('[data-thread-id]').length, 0)
  assert.match(text(), /No threads in this view\./)
})
// live get-inbox-thread-email text (resend-mcp inboxThreadEmailText), shortened bodies
const THREAD_EMAILS = 'Found 1 email:\nEmail ID: 8e99f393-f2c6-47dc-bca6-27f7e67b327a\nDirection: inbound\nFrom: Example Contact <pro@example.com>\nTo: pro@example.com\nSubject: Új üzenet: Egyéb - Tiboo Resend teszt\nRead: yes\nReceived at: 2026-12-20T09:14:04.245Z'
const ONE_EMAIL = [
  'Email ID: 8e99f393-f2c6-47dc-bca6-27f7e67b327a', 'Direction: inbound', 'From: Example Contact <pro@example.com>',
  'To: pro@example.com', 'Subject: Új üzenet: Egyéb - Tiboo Resend teszt', 'Reply to: owner@example.net',
  'Message ID: <0102@eu-west-1.amazonses.com>', 'Read: yes', 'Received at: 2026-12-20T09:14:04.245Z', 'Attachments: none',
  '--- Plain text body ---', '', 'ÚJ KAPCSOLATFELVÉTELI ÜZENET', '', 'Név: Tiboo Resend teszt', '',
  '--- HTML body ---', '', '<html><body><h1>Új üzenet</h1></body></html>'
].join('\n')

test('opening a thread shows the newest message with formatted headers and an HTML / Text / Raw switch', async () => {
  const env = await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    if (body.tool === 'list-inbox-threads') return { ok: true, result: TWO_THREADS }
    if (body.tool === 'list-inbox-thread-emails') return { ok: true, result: THREAD_EMAILS }
    if (body.tool === 'get-inbox-thread-email') return { ok: true, result: ONE_EMAIL }
    return { ok: true, result: '' }
  })
  document.querySelector('[data-thread-id]').click(); await settle()
  const get = callsTo(env, 'get-inbox-thread-email').at(-1)
  assert.ok(get, 'the newest message opens automatically')
  assert.equal(get.opts.body.args.emailId, '8e99f393-f2c6-47dc-bca6-27f7e67b327a')
  assert.match(text(), /Reply-to/)
  assert.match(text(), /owner@example\.net/)
  assert.match(text(), /Received/)
  for (const id of ['html', 'text', 'raw']) assert.ok(document.querySelector(`[data-seg-id="${id}"]`), `view ${id}`)
  assert.ok(document.querySelector('iframe[sandbox=""]'), 'HTML is the default view, sandboxed')
  document.querySelector('[data-seg-id="text"]').click(); await settle()
  assert.match(text(), /ÚJ KAPCSOLATFELVÉTELI ÜZENET/)
  assert.doesNotMatch(text(), /--- Plain text body ---/)
  document.querySelector('[data-seg-id="raw"]').click(); await settle()
  assert.match(text(), /--- Plain text body ---/)
})

test('parseInboxEmail: header block ends at the first blank line; no markers means the rest is the body', () => {
  const src = fs.readFileSync(new URL('../plugin.js', import.meta.url), 'utf8')
  const pick = name => { const i = src.indexOf(name); return src.slice(i, src.indexOf('\n}\n', i) + 3) }
  const snake = src.slice(src.indexOf('const snakeKey'), src.indexOf('\n', src.indexOf('const snakeKey')) + 1)
  const parse = new Function(snake + pick('function parseInboxEmail') + 'return parseInboxEmail')()
  const a = parse('From: real@b.c\nSubject: Real\n\nFrom: injected@evil.test\nReply-To: evil@evil.test\n\nbody text')
  assert.equal(a.head.from, 'real@b.c')
  assert.equal(a.head.reply_to, undefined)
  assert.match(a.text, /body text/)
  const b = parse('From: a@b.c\nSubject: Hi\n--- Plain text body ---\n\nhello\n--- HTML body ---\n<p>x</p>')
  assert.equal(b.text, 'hello')
  assert.equal(b.html, '<p>x</p>')
})

test('select several threads: bulk mark read runs one update per thread; bulk delete only after confirmation', async () => {
  const env = await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    if (body.tool === 'list-inbox-threads') return { ok: true, result: TWO_THREADS }
    return { ok: true, result: 'Thread updated.' }
  })
  const box = id => document.getElementById(id)
  box('resend-inbox-all').click(); await settle()
  assert.match(text(), /2 selected/)
  await click('Mark read'); await settle()
  const updates = callsTo(env, 'update-inbox-thread')
  assert.equal(updates.length, 2)
  assert.deepEqual(updates.map(c => c.opts.body.args.threadId).sort(), ['1f0c2a10-7b1e-4c3a-9d22-0a1b2c3d4e5f', '2a8b6d41-3c55-4e7f-8a90-1b2c3d4e5f60'])
  assert.ok(updates.every(c => c.opts.body.args.read === true && c.opts.body.confirm === true))
  assert.ok(!/selected/.test(text()), 'the list reloads with an empty selection')

  box('resend-inbox-sel-1f0c2a10-7b1e-4c3a-9d22-0a1b2c3d4e5f').click(); await settle()
  assert.match(text(), /1 selected/)
  assert.equal(callsTo(env, 'get-inbox-thread').length + callsTo(env, 'list-inbox-thread-emails').length, 0, 'ticking a row does not open it')
  await click('Delete 1'); await settle()
  assert.equal(callsTo(env, 'remove-inbox-thread').length, 0, 'nothing deleted before the dialog')
  const dialog = document.querySelector('[role="dialog"]')
  const confirm = [...dialog.querySelectorAll('[data-stub="Button"]')].find(b => b.textContent === 'Delete 1')
  confirm.click(); await settle()
  const del = callsTo(env, 'remove-inbox-thread')
  assert.equal(del.length, 1)
  assert.equal(del[0].opts.body.args.threadId, '1f0c2a10-7b1e-4c3a-9d22-0a1b2c3d4e5f')
})

test('New email from an inbox sends send-new-inbox-email from that inbox after confirmation', async () => {
  const env = await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    if (body.tool === 'list-inbox-threads') return { ok: true, result: 'No threads found.' }
    return { ok: true, result: 'Email sent successfully. It started a new thread in the inbox, and cannot be recalled.\nEmail ID: e-123' }
  })
  await click('New email'); await settle()
  assert.match(text(), /New email from admin@example\.com/)
  assert.equal(document.getElementById('resend-compose-sender'), null, 'the inbox is the sender')
  const set = async (id, v) => {
    const el = document.getElementById(id)
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
    proto.__lookupSetter__('value').call(el, v)
    el.dispatchEvent(new window.Event('input', { bubbles: true })); await settle(2)
  }
  await set('resend-compose-to', 'pro@example.com')
  await set('resend-compose-subject', 'Inbox test')
  await set('resend-compose-text', 'Hello from the inbox')
  await click('Send'); await settle()
  assert.equal(callsTo(env, 'send-new-inbox-email').length, 0, 'nothing sent before the dialog')
  const dialog = document.querySelector('[role="dialog"]')
  ;[...dialog.querySelectorAll('[data-stub="Button"]')].find(b => b.textContent === 'Send').click(); await settle()
  const sent = callsTo(env, 'send-new-inbox-email')
  assert.equal(sent.length, 1)
  const a = sent[0].opts.body.args
  assert.equal(a.inboxId, ADMIN_ID)
  assert.deepEqual(a.to, ['pro@example.com'])
  assert.equal(a.subject, 'Inbox test')
  assert.ok(a.idempotencyKey && !('from' in a) && !('scheduledAt' in a))
  assert.equal(sent[0].opts.body.confirm, true)
  const threads = callsTo(env, 'list-inbox-threads').at(-1)
  assert.deepEqual(threads.opts.body.args.folders, ['sent'], 'after sending, the Sent folder of the inbox is shown')
})

test('Refresh reloads the inboxes and threads, and inside a thread reloads its messages', async () => {
  const env = await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    if (body.tool === 'list-inbox-threads') return { ok: true, result: TWO_THREADS }
    if (body.tool === 'list-inbox-thread-emails') return { ok: true, result: THREAD_EMAILS }
    if (body.tool === 'get-inbox-thread-email') return { ok: true, result: ONE_EMAIL }
    return { ok: true, result: '' }
  })
  const before = { inboxes: callsTo(env, 'list-inboxes').length, threads: callsTo(env, 'list-inbox-threads').length }
  await click('Refresh'); await settle()
  assert.equal(callsTo(env, 'list-inboxes').length, before.inboxes + 1)
  assert.equal(callsTo(env, 'list-inbox-threads').length, before.threads + 1)
  assert.equal(callsTo(env, 'list-inbox-threads').at(-1).opts.body.args.inboxId, ADMIN_ID, 'the chosen inbox is kept')

  document.querySelector('[data-thread-id]').click(); await settle()
  const msgs = callsTo(env, 'list-inbox-thread-emails').length
  await click('Refresh'); await settle()
  assert.equal(callsTo(env, 'list-inbox-thread-emails').length, msgs + 1)
  assert.match(text(), /owner@example\.net/, 'the open message stays open')
})

test('opening an unread thread marks it read automatically (once); a read thread is left alone', async () => {
  const env = await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    if (body.tool === 'list-inbox-threads') return { ok: true, result: TWO_THREADS }
    if (body.tool === 'list-inbox-thread-emails') return { ok: true, result: THREAD_EMAILS }
    if (body.tool === 'get-inbox-thread-email') return { ok: true, result: ONE_EMAIL }
    return { ok: true, result: 'Thread updated successfully.' }
  })
  const rows = [...document.querySelectorAll('[data-thread-id]')]
  const unread = rows.find(r => r.getAttribute('data-thread-id') === '1f0c2a10-7b1e-4c3a-9d22-0a1b2c3d4e5f')
  unread.click(); await settle()
  const upd = callsTo(env, 'update-inbox-thread')
  assert.equal(upd.length, 1)
  assert.deepEqual(upd[0].opts.body.args, { inboxId: ADMIN_ID, threadId: '1f0c2a10-7b1e-4c3a-9d22-0a1b2c3d4e5f', read: true })
  assert.ok(tab('Mark unread'), 'the toolbar now offers Mark unread')
  await click('Refresh'); await settle()
  assert.equal(callsTo(env, 'update-inbox-thread').length, 1, 'not repeated')
})

// live list-inbox-thread-emails text: no blank line between emails, and a
// trailing note that is not part of any message body
const THREAD_EMAILS_NO_BLANK_LINES = 'Found 2 emails:\nEmail ID: 11111111-1111-4111-8111-111111111111\nDirection: outbound\nFrom: owner@example.net\nTo: pro@example.com\nSubject: Test subject\nRead: yes\nReceived at: 2026-12-20T11:43:03.248Z\nEmail ID: 22222222-2222-4222-8222-222222222222\nDirection: inbound\nFrom: Example Contact <pro@example.com>\nTo: owner@example.net\nSubject: Re: Test subject\nRead: yes\nReceived at: 2026-12-20T11:46:47.494Z\nMessage bodies are not included above. To read one message, call get-inbox-thread-email.'

test('a live thread list without blank lines between emails opens the newest of both', async () => {
  const env = await openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    if (body.tool === 'list-inbox-threads') return { ok: true, result: TWO_THREADS }
    if (body.tool === 'list-inbox-thread-emails') return { ok: true, result: THREAD_EMAILS_NO_BLANK_LINES }
    if (body.tool === 'get-inbox-thread-email') return { ok: true, result: ONE_EMAIL }
    return { ok: true, result: '' }
  })
  document.querySelector('[data-thread-id]').click(); await settle()
  const get = callsTo(env, 'get-inbox-thread-email').at(-1)
  assert.ok(get, 'the newest message opens automatically')
  assert.equal(get.opts.body.args.emailId, '22222222-2222-4222-8222-222222222222')
  assert.match(text(), /Test subject/)
  assert.match(text(), /Re: Test subject/)
  assert.doesNotMatch(text(), /Message bodies are not included/)
  const rows = document.querySelectorAll('tr[tabindex="0"]')
  assert.equal(rows.length, 2, `expected two message rows in: ${text()}`)
  assert.match(rows[0].textContent, /owner@example\.net/)
  assert.match(rows[1].textContent, /Example Contact/)
})

test('a message cut at the 64 KB limit shows the truncation note', async () => {
  const mount = truncated => openInboxes(async body => {
    if (body.tool === 'list-inboxes') return { ok: true, result: INBOXES_TAIL }
    if (body.tool === 'list-inbox-threads') return { ok: true, result: TWO_THREADS }
    if (body.tool === 'list-inbox-thread-emails') return { ok: true, result: THREAD_EMAILS }
    if (body.tool === 'get-inbox-thread-email') {
      return truncated ? { ok: true, result: ONE_EMAIL, truncated: true } : { ok: true, result: ONE_EMAIL }
    }
    return { ok: true, result: '' }
  })

  await mount(true)
  document.querySelector('[data-thread-id]').click(); await settle()
  assert.match(text(), /larger than Hermes lets a plugin read/)
  const status = document.querySelector('[role="status"]')
  assert.ok(status, 'a status element carries the note')
  assert.match(status.textContent, /larger than Hermes lets a plugin read/)

  await mount(false)
  document.querySelector('[data-thread-id]').click(); await settle()
  assert.doesNotMatch(text(), /larger than Hermes lets a plugin read/)
})
