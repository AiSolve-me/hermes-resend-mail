// Where react, react-dom and jsdom come from for the jsdom tests; no host path is hard-coded.
// Order: HERMES_NODE_MODULES, the hermes-agent checkout behind HERMES_DESKTOP_SRC
// (<repo>/apps/desktop/src -> <repo>/node_modules), then ./node_modules.
import fs from 'node:fs'
import path from 'node:path'

const candidates = [
  process.env.HERMES_NODE_MODULES,
  process.env.HERMES_DESKTOP_SRC && path.resolve(process.env.HERMES_DESKTOP_SRC, '../../../node_modules'),
  path.resolve('node_modules')
].filter(Boolean)

export const NM = candidates.find(dir => ['react/index.js', 'react-dom/client.js', 'jsdom/lib/api.js'].every(f => fs.existsSync(path.join(dir, f))))
if (!NM) {
  throw new Error(`react/jsdom not found in ${candidates.join(', ')}; set HERMES_NODE_MODULES or HERMES_DESKTOP_SRC (a hermes-agent checkout with node_modules)`)
}
