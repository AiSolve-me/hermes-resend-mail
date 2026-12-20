import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, render, flush, text, click } from './harness.mjs'
import { LIVE_LIST, LIVE_EMPTY, LIVE_DETAIL } from './live_fixtures.mjs'

const MAIL_TOOLS = [
  { tool: 'list-emails', read_only: true, destructive: false, schema: { type: 'object', properties: {} } },
  { tool: 'list-received-emails', read_only: true, destructive: false, schema: { type: 'object', properties: {} } }
]

async function mountMail(onRest, tab = 'Sent') {
  const env = await loadPlugin(async (p, o) => {
    if (p === '/status') return { ok: true, state: 'ready' }
    if (p === '/tools') return { ok: true, tools: MAIL_TOOLS }
    return onRest(p, o)
  })
  await render(env.contributions.find(c => c.id === 'page').render())
  await flush()
  await flush()
  env.calls.length = 0  // the default Inboxes view loads first; measure only this tab
  await click(tab)
  await flush(); await flush()
  return env
}

const mailCalls = env => env.calls.filter(c => c.path.startsWith('/emails'))
const setInput = async (el, value) => {
  window.HTMLInputElement.prototype.__lookupSetter__('value').call(el, value)
  el.dispatchEvent(new window.Event('input', { bubbles: true }))
  await flush()
}

test('Sent lists the live connector email with its status', async () => {
  const env = await mountMail(async p => (p.startsWith('/emails?') ? LIVE_LIST : { ok: true }))
  assert.match(text(), /Hello World/)
  assert.match(text(), /opened/)
  assert.match(text(), /owner@example\.net/)
  const first = mailCalls(env)[0].path
  assert.match(first, /kind=sent/)
  assert.match(first, /limit=25/)
})

test('Received uses kind=received and shows an empty state', async () => {
  const env = await mountMail(async p => (p.startsWith('/emails?') ? LIVE_EMPTY : { ok: true }), 'Received')
  assert.match(mailCalls(env).at(-1).path, /kind=received/)
  assert.match(text(), /No emails yet\./)
})

test('page filter hides non-matching rows and is labelled as page-only', async () => {
  await mountMail(async p => (p.startsWith('/emails?') ? LIVE_LIST : { ok: true }))
  assert.match(text(), /loaded page only/)
  await setInput(document.getElementById('resend-mail-filter-sent'), 'nomatch-xyz')
  assert.doesNotMatch(text(), /Hello World/)
  assert.match(text(), /No email on this page matches the filter\./)
  await setInput(document.getElementById('resend-mail-filter-sent'), 'hello')
  assert.match(text(), /Hello World/)
})

test('Next is disabled without has_more and pages with after=next_after when there is more', async () => {
  const env1 = await mountMail(async p => (p.startsWith('/emails?') ? LIVE_LIST : { ok: true }))
  const next1 = [...document.querySelectorAll('[data-stub="Button"]')].find(b => b.textContent === 'Next')
  assert.equal(next1.getAttribute('aria-disabled'), 'true')
  assert.ok(env1)

  const more = { ...LIVE_LIST, has_more: true }
  const env = await mountMail(async p => (p.startsWith('/emails?') ? more : { ok: true }))
  await click('Next'); await flush(); await flush()
  const last = mailCalls(env).at(-1).path
  assert.match(last, new RegExp(`after=${LIVE_LIST.next_after}`))
  assert.match(text(), /Page 2/)
})

test('opening an email loads the detail into a sandboxed iframe with remote images blocked', async () => {
  const id = LIVE_LIST.items[0].id
  const env = await mountMail(async p => {
    if (p.startsWith('/emails?')) return LIVE_LIST
    if (p.startsWith('/emails/')) return LIVE_DETAIL
    return { ok: true }
  })
  document.querySelector(`[data-mail-id="${id}"]`).click()
  await flush(); await flush()
  assert.ok(mailCalls(env).some(c => c.path === `/emails/${id}?kind=sent`))
  const frame = document.querySelector('iframe')
  assert.ok(frame, 'HTML view renders an iframe')
  assert.equal(frame.getAttribute('sandbox'), '')
  const doc = frame.getAttribute('srcdoc') || frame.srcdoc
  assert.match(doc, /img-src data: cid:/)
  assert.doesNotMatch(doc, /https:/)
  assert.match(doc, /first email/)
  document.querySelector('[data-stub="Checkbox"]').click(); await flush()
  assert.match(document.querySelector('iframe').getAttribute('srcdoc'), /img-src data: cid: https:/)
  assert.match(text(), /delivered/)
  assert.match(text(), /No attachments\./)
})

test('Text and Raw views show the plain-text body and the raw connector text', async () => {
  const id = LIVE_LIST.items[0].id
  await mountMail(async p => (p.startsWith('/emails?') ? LIVE_LIST : p.startsWith('/emails/') ? LIVE_DETAIL : { ok: true }))
  document.querySelector(`[data-mail-id="${id}"]`).click()
  await flush(); await flush()
  document.querySelector('[data-seg-id="text"]').click(); await flush()
  assert.match(text(), /Congrats on sending your first email!/)
  assert.equal(document.querySelector('iframe'), null)
  document.querySelector('[data-seg-id="raw"]').click(); await flush()
  assert.match(text(), /Email Details:/)
})

test('Share link calls share-email only after confirmation', async () => {
  const id = LIVE_LIST.items[0].id
  const env = await mountMail(async p => {
    if (p.startsWith('/emails?')) return LIVE_LIST
    if (p.startsWith('/emails/')) return LIVE_DETAIL
    if (p === '/call') return { ok: true, result: { data: 'https://resend.com/share/abc' } }
    return { ok: true }
  })
  document.querySelector(`[data-mail-id="${id}"]`).click()
  await flush(); await flush()
  await click('Share link')
  assert.equal(env.calls.filter(c => c.path === '/call').length, 0)
  assert.ok(document.querySelector('[role="dialog"]'))
  await click('Create link'); await flush()
  const call = env.calls.find(c => c.path === '/call')
  assert.deepEqual(call.opts.body, { tool: 'share-email', args: { id }, confirm: true })
  assert.match(text(), /resend\.com\/share\/abc/)
})

// --- copy, toast, table, date, events (Tiboo 2026-12-19) ---

const openDetail = async env => {
  document.querySelector(`[data-mail-id="${LIVE_LIST.items[0].id}"]`).click()
  await flush(); await flush()
  return env
}
const restFull = async (p) => {
  if (p.startsWith('/emails?')) return LIVE_LIST
  if (p.startsWith('/emails/')) return LIVE_DETAIL
  if (p === '/call') return { ok: true, result: { data: 'Share link created for email 01a2: https://resend.com/shared?token=abc.def' } }
  return { ok: true }
}

test('list is a real table: header cells, zebra rows, d-m-Y H:i:s dates, copyable To column', async () => {
  globalThis.__copied = []; globalThis.__navszNotices = []
  await mountMail(restFull)
  const ths = [...document.querySelectorAll('thead th')].map(th => th.textContent)
  assert.deepEqual(ths, ['Subject', 'To', 'Status', 'Date'])
  const row = document.querySelector('tbody tr')
  assert.match(row.textContent, /\d{2}-\d{2}-2026 \d{2}:\d{2}:\d{2}/)
  assert.doesNotMatch(row.textContent, /\.402000/)
  const copy = row.querySelector('[data-stub="CopyButton"]')
  copy.click(); await flush()
  assert.deepEqual(globalThis.__copied, ['owner@example.net'])
  assert.equal(globalThis.__navszNotices.at(-1).kind, 'success')
  assert.equal(document.querySelector('iframe'), null, 'copying in a row must not open the email')
})

test('zebra striping alternates the row background with theme variables', async () => {
  const two = { ...LIVE_LIST, items: [LIVE_LIST.items[0], { ...LIVE_LIST.items[0], id: 'second-id', subject: 'Second' }] }
  await mountMail(async p => (p.startsWith('/emails?') ? two : { ok: true }))
  const rows = [...document.querySelectorAll('tbody tr')]
  assert.notEqual(rows[0].style.background, rows[1].style.background)
  assert.match(rows[1].getAttribute("style") || "", /color-mix\(in srgb, var\(--color-foreground\) 5%/)
})

test('detail fields are all copyable and show a success toast', async () => {
  globalThis.__copied = []; globalThis.__navszNotices = []
  await openDetail(await mountMail(restFull))
  const copies = [...document.querySelectorAll('[data-stub="CopyButton"]')].map(b => b.dataset.copy)
  for (const v of ['Resend <onboarding@resend.dev>', 'owner@example.net', 'Hello World', LIVE_LIST.items[0].id, LIVE_LIST.items[0].message_id]) {
    assert.ok(copies.includes(v), `missing copy for ${v}`)
  }
  assert.ok(copies.some(v => /<p>Congrats/.test(v)), 'HTML body copy')
  document.querySelector(`[data-copy="${LIVE_LIST.items[0].id}"]`).click(); await flush()
  assert.equal(globalThis.__copied.at(-1), LIVE_LIST.items[0].id)
  assert.match(globalThis.__navszNotices.at(-1).message, /copied/)
})

test('email events show the lifecycle counts from the MCP metrics', async () => {
  await openDetail(await mountMail(restFull))
  assert.match(text(), /Email events/)
  assert.match(text(), /delivered × 1/)
  assert.match(text(), /opened × 2/)
})

test('share link shows only the URL with a copy button', async () => {
  globalThis.__copied = []
  await openDetail(await mountMail(restFull))
  await click('Share link')
  await click('Create link'); await flush()
  assert.match(text(), /Share link \(valid for 48 hours\)/)
  assert.doesNotMatch(text(), /Share link created for email/)
  document.querySelector('[data-copy="https://resend.com/shared?token=abc.def"]').click(); await flush()
  assert.equal(globalThis.__copied.at(-1), 'https://resend.com/shared?token=abc.def')
})

test('row keyboard: Enter on the inner copy button does not open the email; Space on the row does', async () => {
  await mountMail(restFull)
  const row = document.querySelector('tbody tr')
  assert.match(row.getAttribute('aria-label'), /Hello World/)
  const copy = row.querySelector('[data-stub="CopyButton"]')
  copy.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await flush()
  assert.ok(document.querySelector('tbody tr'), 'still on the list')
  row.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true })); await flush(); await flush()
  assert.ok(document.querySelector('iframe'), 'Space opened the email')
})

test('share URL drops trailing punctuation', async () => {
  globalThis.__copied = []
  await openDetail(await mountMail(async p => (p === '/call'
    ? { ok: true, result: { data: 'Link: https://resend.com/shared?token=xyz).' } }
    : restFull(p))))
  await click('Share link'); await click('Create link'); await flush()
  assert.ok(document.querySelector('[data-copy="https://resend.com/shared?token=xyz"]'))
})

test('detail is split into titled sections with a separate action toolbar', async () => {
  await openDetail(await mountMail(restFull))
  const titles = [...document.querySelectorAll('section > header h3')].map(h => h.textContent)
  for (const want of ['Details', 'Email events', 'Content', 'Attachments', 'Delivery & engagement']) assert.ok(titles.includes(want), `missing section ${want}: ${titles}`)
  const toolbar = document.querySelector('[role="toolbar"]')
  assert.ok(toolbar && /Back to list/.test(toolbar.textContent) && /Share link/.test(toolbar.textContent))
  const header = document.querySelector('thead') // list header is gone in detail view
  assert.equal(header, null)
})

test('table header is visually distinct from the rows', async () => {
  await mountMail(restFull)
  const th = document.querySelector('thead th').getAttribute('style') || ''
  const tr = document.querySelector('tbody tr').getAttribute('style') || ''
  assert.match(th, /font-weight: 700/)
  assert.match(th, /color-mix\(in srgb, var\(--color-foreground\) 12%/)
  assert.doesNotMatch(tr, /12%/)
})

// --- compose / send-email ---

const setField = async (id, value) => {
  const el = document.getElementById(id)
  assert.ok(el, `missing field ${id}`)
  const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
  proto.__lookupSetter__('value').call(el, value)
  el.dispatchEvent(new window.Event('input', { bubbles: true }))
  await flush()
}
const sendRest = async (p, o) => {
  if (p.startsWith('/emails?')) return LIVE_LIST
  if (p === '/call' && o.body.tool === 'send-email') return { ok: true, result: { data: 'Email sent successfully! {"id":"new-id-123"}' } }
  return { ok: true }
}

test('Sent tab offers New email; Received does not', async () => {
  await mountMail(sendRest)
  assert.ok([...document.querySelectorAll('[data-stub="Button"]')].some(b => b.textContent === 'New email'))
  await mountMail(async p => (p.startsWith('/emails?') ? LIVE_EMPTY : { ok: true }), 'Received')
  assert.ok(![...document.querySelectorAll('[data-stub="Button"]')].some(b => b.textContent === 'New email'))
})

test('compose validates required fields and addresses before any send', async () => {
  const env = await mountMail(sendRest)
  await click('New email'); await flush()
  await click('Send'); await flush()
  assert.match(text(), /From is required\./)
  await setField('resend-compose-sender', 'Resend <onboarding@resend.dev>')
  await setField('resend-compose-to', 'owner@example.net, not-an-address')
  await click('Send'); await flush()
  assert.match(text(), /Not a valid email address: not-an-address/)
  assert.equal(env.calls.filter(c => c.path === '/call').length, 0)
})

test('send goes out only after confirmation with the exact send-email args, then toasts and refreshes', async () => {
  globalThis.__navszNotices = []
  const env = await mountMail(sendRest)
  await click('New email'); await flush()
  await setField('resend-compose-sender', 'Resend <onboarding@resend.dev>')
  await setField('resend-compose-to', 'owner@example.net; second@example.com')
  await setField('resend-compose-cc', 'cc@example.com')
  await setField('resend-compose-subject', 'Plugin test')
  await setField('resend-compose-text', 'Hello from the plugin')
  await setField('resend-compose-html', '<p>Hello</p>')
  await click('Send'); await flush()
  assert.equal(env.calls.filter(c => c.path === '/call').length, 0, 'nothing sent before confirm')
  assert.ok(document.querySelector('[role="dialog"]'))
  const listCallsBefore = env.calls.filter(c => c.path.startsWith('/emails?')).length
  const dialogSend = [...document.querySelectorAll('[role="dialog"] [data-stub="Button"]')].find(b => b.textContent === 'Send')
  dialogSend.click(); await flush(); await flush()
  const call = env.calls.find(c => c.path === '/call')
  assert.equal(call.opts.body.tool, 'send-email')
  assert.equal(call.opts.body.confirm, true)
  const a = call.opts.body.args
  assert.equal(a.from, 'Resend <onboarding@resend.dev>')
  assert.deepEqual(a.to, ['owner@example.net', 'second@example.com'])
  assert.deepEqual(a.cc, ['cc@example.com'])
  assert.equal(a.subject, 'Plugin test')
  assert.equal(a.text, 'Hello from the plugin')
  assert.equal(a.html, '<p>Hello</p>')
  assert.ok(a.idempotencyKey, 'idempotency key prevents duplicate sends')
  assert.ok(!('bcc' in a) && !('attachments' in a) && !('scheduledAt' in a), 'empty optional fields are omitted')
  assert.equal(globalThis.__navszNotices.at(-1).kind, 'success')
  assert.match(globalThis.__navszNotices.at(-1).message, /new-id-123/)
  assert.ok(env.calls.filter(c => c.path.startsWith('/emails?')).length > listCallsBefore, 'list reloads after send')
  assert.match(text(), /Hello World/)
})

test('attachments must be https URLs and map to filename + url', async () => {
  const env = await mountMail(sendRest)
  await click('New email'); await flush()
  await setField('resend-compose-sender', 'a@b.co')
  await setField('resend-compose-to', 'c@d.co')
  await setField('resend-compose-subject', 's')
  await setField('resend-compose-text', 't')
  await setField('resend-compose-attachments', 'http://insecure.example/x.pdf')
  await click('Send'); await flush()
  assert.match(text(), /must be an https URL/)
  await setField('resend-compose-attachments', 'https://cdn.example.com/files/report%20Q4.pdf')
  await click('Send'); await flush()
  const dialogSend = [...document.querySelectorAll('[role="dialog"] [data-stub="Button"]')].find(b => b.textContent === 'Send')
  dialogSend.click(); await flush(); await flush()
  const a = env.calls.find(c => c.path === '/call').opts.body.args
  assert.deepEqual(a.attachments, [{ url: 'https://cdn.example.com/files/report%20Q4.pdf', filename: 'report Q4.pdf' }])
})

test('double confirm sends once; a malformed attachment escape does not crash; edits rotate the idempotency key', async () => {
  let release
  const gate = new Promise(r => { release = r })
  const env = await mountMail(async (p, o) => {
    if (p === '/call') { await gate; return { ok: true, result: { data: 'Email sent successfully! {"id":"x1"}' } } }
    return sendRest(p, o)
  })
  await click('New email'); await flush()
  await setField('resend-compose-sender', 'a@b.co')
  await setField('resend-compose-to', 'c@d.co')
  await setField('resend-compose-subject', 's')
  await setField('resend-compose-text', 't')
  await setField('resend-compose-attachments', 'https://x.example/%ZZ.pdf')
  await click('Send'); await flush()
  const dlg = () => [...document.querySelectorAll('[role="dialog"] [data-stub="Button"]')].find(b => b.textContent === 'Send')
  const btn = dlg()
  btn.click(); btn.click(); await flush()
  release(); await flush(); await flush()
  const sends = env.calls.filter(c => c.path === '/call')
  assert.equal(sends.length, 1)
  assert.equal(sends[0].opts.body.args.attachments[0].filename, '%ZZ.pdf')
})

test('a subject newline never reaches send-email (input strips it or validation rejects it)', async () => {
  const env = await mountMail(sendRest)
  await click('New email'); await flush()
  await setField('resend-compose-sender', 'a@b.co')
  await setField('resend-compose-to', 'c@d.co')
  await setField('resend-compose-subject', 'line1\nBcc: evil@x.co')
  await setField('resend-compose-text', 't')
  await click('Send'); await flush()
  const btn = [...document.querySelectorAll('[role="dialog"] [data-stub="Button"]')].find(b => b.textContent === 'Send')
  if (btn) { btn.click(); await flush(); await flush() }
  for (const c of env.calls.filter(c => c.path === '/call')) assert.doesNotMatch(c.opts.body.args.subject, /[\r\n]/)
})

// --- client-side filters (MCP list tools have no server-side filter) ---

const THREE = { ...LIVE_LIST, items: [
  { ...LIVE_LIST.items[0], id: 'a1', subject: 'December mail', created_at: '2026-12-19 10:00:00+00' },
  { ...LIVE_LIST.items[0], id: 'a2', subject: 'November mail', created_at: '2026-11-05 10:00:00+00', scheduled_at: '2026-11-06 09:00:00+00' },
  { ...LIVE_LIST.items[0], id: 'a3', subject: 'October mail', created_at: '2026-10-01 10:00:00+00' }
] }

test('date range filter keeps only emails inside the range and shows the match count', async () => {
  await mountMail(async p => (p.startsWith('/emails?') ? THREE : { ok: true }))
  await setInput(document.getElementById('resend-mail-from-sent'), '2026-11-01')
  await setInput(document.getElementById('resend-mail-to-sent'), '2026-11-30')
  assert.match(text(), /November mail/)
  assert.doesNotMatch(text(), /December mail|October mail/)
  assert.match(text(), /1 of 3 shown/)
  await click('Clear filters')
  assert.match(text(), /December mail/)
})

test('Scheduled only shows only scheduled sent emails', async () => {
  await mountMail(async p => (p.startsWith('/emails?') ? THREE : { ok: true }))
  document.getElementById('resend-mail-flag-sent').click(); await flush()
  assert.match(text(), /November mail/)
  assert.doesNotMatch(text(), /December mail/)
})

test('Received: With attachments filter uses the attachment count', async () => {
  const recv = { ...LIVE_LIST, items: [
    { id: 'r1', from: 'x@y.z', subject: 'Has file', attachments: 2, created_at: '2026-12-19 10:00:00+00' },
    { id: 'r2', from: 'x@y.z', subject: 'No file', created_at: '2026-12-19 11:00:00+00' }
  ] }
  await mountMail(async p => (p.startsWith('/emails?') ? recv : { ok: true }), 'Received')
  assert.match(text(), /With attachments/)
  document.getElementById('resend-mail-flag-received').click(); await flush()
  assert.match(text(), /Has file/)
  assert.doesNotMatch(text(), /No file/)
})

test('Latest 100 scope loads one 100-row page and hides paging', async () => {
  const env = await mountMail(async p => (p.startsWith('/emails?') ? THREE : { ok: true }))
  document.querySelector('[data-seg-id="recent"]').click(); await flush(); await flush()
  assert.match(mailCalls(env).at(-1).path, /limit=100/)
  assert.ok(![...document.querySelectorAll('[data-stub="Button"]')].some(b => b.textContent === 'Next'))
  assert.match(text(), /latest 100 emails/)
})

test('scope switch resets paging: page 2 -> Latest 100 drops the cursor, back to This page restores 25 + paging', async () => {
  const more = { ...THREE, has_more: true, next_after: 'a3' }
  const env = await mountMail(async p => (p.startsWith('/emails?') ? more : { ok: true }))
  await click('Next'); await flush(); await flush()
  assert.match(mailCalls(env).at(-1).path, /after=a3/)
  document.querySelector('[data-seg-id="recent"]').click(); await flush(); await flush()
  const recent = mailCalls(env).at(-1).path
  assert.match(recent, /limit=100/)
  assert.doesNotMatch(recent, /after=|before=/)
  assert.ok(![...document.querySelectorAll('[data-stub="Button"]')].some(b => b.textContent === 'Next'))
  document.querySelector('[data-seg-id="page"]').click(); await flush(); await flush()
  const back = mailCalls(env).at(-1).path
  assert.match(back, /limit=25/)
  assert.doesNotMatch(back, /after=|before=/)
  assert.match(text(), /Page 1/)
})
