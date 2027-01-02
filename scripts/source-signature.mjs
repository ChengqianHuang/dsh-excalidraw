import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Also runs from the packaged, dependency-free tests. Use POSIX paths in the digest.
export function sourceSignature(root, manifest) {
  const hash = createHash('sha256')
  function add(name, bytes) {
    hash.update(`${name}:${bytes.length}\n`)
    hash.update(bytes)
  }
  const files = readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && /\.(mjs|css|json)$/.test(file.name))
    .map((file) => join(file.parentPath, file.name).slice(root.length + 1).replaceAll('\\', '/'))
  const scripts = ['scripts/build-client.mjs', 'scripts/client-safety.mjs', 'scripts/source-signature.mjs']
  for (const file of [...files.sort(), 'cordis.patch.yml', ...scripts]) {
    add(file, readFileSync(join(root, file)))
  }
  add('bundle', Buffer.from(JSON.stringify([manifest.name, manifest.devDependencies])))
  return hash.digest('hex').slice(0, 16)
}
