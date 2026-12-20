// jsdom harness for the resend-mail desktop plugin: jsdom globals, module loading
// (import paths rewritten to absolute file URLs) and the small render/click helpers
// the gate and runner tests share.
import { registerPluginMessages, usePluginI18n } from './sdk_stub.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const NM = process.env.HERMES_NODE_MODULES || '/home/github/projects/hermes-agent/node_modules'
const { JSDOM } = await import(path.join(NM, 'jsdom/lib/api.js'))
const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { pretendToBeVisual: true })
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  IS_REACT_ACT_ENVIRONMENT: true
})
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })

const React = (await import(path.join(NM, 'react/index.js'))).default
const ReactDOMClient = await import(path.join(NM, 'react-dom/client.js'))
globalThis.React = React

export async function loadPlugin(restImpl) {
  const src = fs.readFileSync(path.join(HERE, '../plugin.js'), 'utf8')
    .replace(/from '@hermes\/plugin-sdk'/g, `from '${pathToFileURL(path.join(HERE, 'sdk_stub.mjs')).href}'`)
    .replace(/from 'react\/jsx-runtime'/g, `from '${pathToFileURL(path.join(NM, 'react/jsx-runtime.js')).href}'`)
    .replace(/from 'react'/g, `from '${pathToFileURL(path.join(NM, 'react/index.js')).href}'`)
  // Unique file per call: plugin.js keeps module-level state, so a cached
  // module would leak one mount's `rest` into the next test.
  const tmp = path.join(process.env.TMPDIR || '/tmp',
    `resend-plugin-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`)
  fs.writeFileSync(tmp, src)
  const plugin = (await import(pathToFileURL(tmp).href)).default
  const contributions = []
  const calls = []
  plugin.register({
    rest: async (p, o) => { calls.push({ path: p, opts: o }); return restImpl(p, o) },
    storage: { get: () => null, set() {} },
    i18n: {
      register: bundles => registerPluginMessages('resend-mail', bundles),
      t: (key, ...args) => usePluginI18n('resend-mail')(key, ...args)
    },
    registerMany: items => contributions.push(...items),
    onDispose() {},
    os: { openExternal: url => (globalThis.__opened ||= []).push(url) }
  })
  return { plugin, contributions, calls }
}

let activeRoot = null

export async function render(element) {
  if (activeRoot) await React.act(async () => { activeRoot.unmount() })
  const container = document.createElement('div')
  container.id = 'root'
  document.body.appendChild(container)
  activeRoot = ReactDOMClient.createRoot(container)
  await React.act(async () => { activeRoot.render(element) })
  return activeRoot
}

export const flush = () => React.act(async () => { await new Promise(r => setTimeout(r, 0)) })
export const text = () => document.body.textContent

export async function click(label) {
  const el = [...document.querySelectorAll('[data-stub="Button"],button')]
    .find(b => b.textContent.trim() === label)
  if (!el) throw new Error(`no button "${label}" in: ${text()}`)
  await React.act(async () => { el.click() })
}