#!/usr/bin/env node
// DSH supplies React and invokes the factory. Keep the browser-only SDK lazy.
import { sourceSignature } from './source-signature.mjs'
import { checkClientSafety, omitHostedFirebase } from './client-safety.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))

/**
 * The module ids this bundle registers under.
 *
 * DSH >= 0.2.2-rc.5 names a browser module by the **package manifest name**
 * (`@chengqianhuang/dsh-excalidraw`), and its loader reports a bundle that registers any
 * other id as "loaded without registering" and never materialises it. Older
 * hosts keyed the module table on the Loader row name (`dsh-excalidraw`, from
 * `cordis.patch.yml`). Both are registered against one memoized factory, so a
 * host of either generation finds its id and only one instance ever exists.
 */
function moduleIdsOf(packageManifest) {
  const ids = [packageManifest.name]
  try {
    const patch = read('cordis.patch.yml')
    const match = /^[ \t]*name:[ \t]*['"]?([A-Za-z0-9@/._-]+)['"]?[ \t]*$/m.exec(patch)
    if (match !== null && !ids.includes(match[1])) ids.push(match[1])
  } catch {
    // A package without a bundle patch only has its manifest name.
  }
  return ids
}

const MODULE_IDS = moduleIdsOf(manifest)
const MODULE_ID = MODULE_IDS[MODULE_IDS.length - 1]

/** Where the host serves the editor's own assets (fonts). */
const ASSET_BASE = '/excalidraw/editor-assets'

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8')
}

/** Excalidraw's stylesheet, with its relative font URLs made absolute. */
function editorCss() {
  // The package does not export `./package.json`; resolve its entry instead.
  const entry = require.resolve('@excalidraw/excalidraw')
  const packageDir = path.dirname(path.dirname(path.dirname(entry)))
  const excalidrawCss = fs.readFileSync(path.join(packageDir, 'dist', 'prod', 'index.css'), 'utf8')
  const vendor = excalidrawCss
    .replace(/url\((['"]?)\.\//g, `url($1${ASSET_BASE}/`)
    .replace(/url\((['"]?)(fonts\/)/g, `url($1${ASSET_BASE}/$2`)
  const own = read('src/editor/editor.css')
  return `${vendor}\n${own}`
}

/** The editor module: ESM in, CommonJS out, React resolved by the host loader. */
async function editorBundle() {
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: [path.join(ROOT, 'src/editor/entry.mjs')],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: ['chrome110', 'safari16', 'firefox115'],
    minify: true,
    legalComments: 'none',
    // React comes from DSH's module table. Mermaid (2.5 MiB with its parser and
    // cytoscape) is only reachable from the "Mermaid to Excalidraw" dialog, so
    // it stays out of the bundle: that one dialog is unavailable instead of
    // every page paying for it.
    external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'mermaid', 'mermaid/*'],
    loader: { '.woff2': 'dataurl', '.woff': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' },
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.IS_PREACT': '"false"',
      'process.env.NODE': '"production"',
    },
    logLevel: 'warning',
  })
  if (result.outputFiles === undefined || result.outputFiles.length !== 1) {
    throw new Error('editor bundle must be exactly one file')
  }
  return omitHostedFirebase(result.outputFiles[0].text)
}

const editor = await editorBundle()
const css = editorCss()
const client = await build({
  absWorkingDir: ROOT,
  entryPoints: ['src/bundle.mjs'],
  platform: 'browser',
  target: ['chrome110', 'safari16', 'firefox115'],
  format: 'iife',
  globalName: 'dshClient',
  bundle: true,
  write: false,
  legalComments: 'none',
})
const source = client.outputFiles[0].text

const banner = [
  '/**',
  ' * GENERATED FILE — edit the sources under src/ and run `npm run build`.',
  ` * sources-signature: ${sourceSignature(ROOT, manifest)}`,
  " * Registers the dsh-excalidraw client half into DSH's browser module table.",
  ' */',
].join('\n')

const body = [
  banner,
  '(function () {',
  '  let instance;',
  '  function factory(require) {',
  '    if (instance !== undefined) return instance;',
  "    const React = require('react');",
  '',
  '    // ── @excalidraw/excalidraw (esbuild, React external) ───────────────',
  '    // Kept behind a function: the editor module initialises browser globals,',
  '    // so a Node test harness (and any non-browser host) must be able to load',
  '    // the bundle without materialising it.',
  '    function __loadEditorModule() {',
  '      const module = { exports: {} };',
  '      const exports = module.exports;',
  editor,
  '      return module.exports;',
  '    }',
  `    const __editorCss = ${JSON.stringify(css)};`,
  '',
  source,
  '    instance = dshClient.createClient(React, { css: __editorCss, load: __loadEditorModule });',
  '    return instance;',
  '  }',
  '  // One factory, one instance, both generations of module id (see MODULE_IDS).',
  ...MODULE_IDS.map((id) => `  window.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, factory });`),
  '})();',
  '',
].join('\n')

const target = path.join(ROOT, 'client.js')
checkClientSafety(body)
if (/^\s*(import|export)\s/m.test(body)) throw new Error('Unexpected module syntax in client.js')
fs.writeFileSync(target, body)
const size = fs.statSync(target).size
console.log(`client.js: ${(size / 1024 / 1024).toFixed(2)} MiB (id=${MODULE_ID})`)
if (size > 16 * 1024 * 1024) throw new Error(`client.js is ${size} bytes; the client bundle must stay under 16 MiB`)
