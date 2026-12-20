// Static gate for the desktop plugin: the same checks the Hermes plugin skill runs.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const hermesHome =
  process.env.HERMES_HOME ||
  (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'hermes') : path.join(process.env.HOME ?? '.', '.hermes'))

const APP = process.env.HERMES_DESKTOP_SRC ?? path.join(hermesHome, 'hermes-agent/apps/desktop/src')
const file = process.argv[2] ?? new URL('../plugin.js', import.meta.url).pathname
const src = fs.readFileSync(file, 'utf8')

const problems = []
const note = (label, detail) => problems.push(`${label}: ${detail}`)

const PLUGIN_MAX_BYTES = 16 * 1024 * 1024
const bytes = Buffer.byteLength(src, 'utf8')

if (bytes > PLUGIN_MAX_BYTES) {
  note('size', `${bytes} bytes is over the 16 MiB Hermes Desktop reads`)
}

const tmp = path.join(os.tmpdir(), 'hermes-disk-plugin-syntax.mjs')
fs.writeFileSync(tmp, src)

try {
  execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' })
} catch (error) {
  note('syntax', String(error.stderr ?? error).split('\n').slice(0, 4).join(' '))
}

const ALLOWED = new Set(['@hermes/plugin-sdk', 'react', 'react/jsx-runtime'])
const specifiers = [...src.matchAll(/(from\s*|import\s*\(\s*|import\s+)(['"])([^'"]+)\2/g)].map(m => m[3])
const bare = specifiers.filter(
  s => !ALLOWED.has(s) && !/^[./]/.test(s) && !/^[a-z][a-z0-9+.-]*:/i.test(s)
)

if (bare.length) {
  note('unsupported import', [...new Set(bare)].join(', '))
}

const imported = new Set()

for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from/g)) {
  for (const part of m[1].split(',')) {
    const name = part.trim().split(/\s+as\s+/).pop()

    if (name) {
      imported.add(name)
    }
  }
}

const local = new Set([...src.matchAll(/^(?:function|const)\s+([A-Z][A-Za-z0-9_]*)/gm)].map(m => m[1]))
const usedComponents = new Set([...src.matchAll(/jsxs?\(\s*([A-Z][A-Za-z0-9_]*)/g)].map(m => m[1]))
const undeclared = [...usedComponents].filter(n => !imported.has(n) && !local.has(n))

if (undeclared.length) {
  note('component not imported', undeclared.join(', '))
}

const iconSource = fs.readFileSync(path.join(APP, 'lib/icons.ts'), 'utf8')
const iconsUsed = [...new Set([...src.matchAll(/icons\.([A-Z][A-Za-z0-9]*)/g)].map(m => m[1]))]
const missingIcons = iconsUsed.filter(name => !new RegExp(`^\\s+${name}\\b`, 'm').test(iconSource))

if (missingIcons.length) {
  note('icon not in app set', missingIcons.join(', '))
}

for (const m of src.matchAll(/const\s+(\w+)\s*=\s*await host\.request\(\s*'([\w.]+)'/g)) {
  const [, binding, method] = m
  const after = src.slice(m.index, m.index + 1600)

  if (/^(text|answer|reply|result|out|value)$/.test(binding) && !after.includes(`${binding}?.text`)) {
    note('rpc result used raw', `${binding} = await host.request('${method}') - did you mean ${binding}?.text`)
  }
}

const colors = src.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []

if (colors.length) {
  note('hardcoded color', [...new Set(colors)].join(', '))
}

const counts = {}

for (const m of src.matchAll(/^function\s+([A-Za-z0-9_]+)/gm)) {
  counts[m[1]] = (counts[m[1]] ?? 0) + 1
}

const dupes = Object.entries(counts).filter(([, n]) => n > 1).map(([n]) => n)

if (dupes.length) {
  note('defined twice', dupes.join(', '))
}

const body = src.slice(src.indexOf("from 'react/jsx-runtime'") + 24)
const unused = [...imported].filter(name => !new RegExp(`\\b${name}\\b`).test(body))

if (unused.length) {
  note('imported but unused', unused.join(', '))
}

console.log(`${file} - ${src.split('\n').length} lines, ${iconsUsed.length} icons, ${imported.size} SDK imports`)

if (problems.length === 0) {
  console.log('all checks passed')
  process.exit(0)
}

for (const problem of problems) {
  console.log(`  FAIL  ${problem}`)
}

process.exit(1)
