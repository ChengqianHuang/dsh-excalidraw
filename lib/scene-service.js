import { importScene } from './services/import.js'
import { refresh } from './services/refresh.js'
import { exportScene } from './services/export.js'
import { currentScene } from './services/current.js'
import { open } from './services/open.js'

/**
 * Scene operations shared by DSH tools and HTTP handlers. Keep host tool
 * registration out of here so callers can use the service independently.
 * Cancellation propagates as AbortError. Other failures return a JSON result.
 */
/**
 * Create the scene operations for one plugin instance.
 *
 * @param {object} deps
 * @param {ReturnType<import('./config.js').resolveConfig>} deps.config
 * @param {(sessionId?: string) => Promise<{sessionId: string, cwd: string}>} deps.resolveSession
 * @param {() => Promise<{token: string, source: string}>} deps.resolveToken
 * @param {(cwd: string) => object} deps.storeFor
 * @param {typeof createMcpClient} [deps.mcpFactory]
 * @param {{warn?: Function}} [deps.logger]
 * @param {{get: Function}} [deps.activeScenes]
 */
export function createSceneService(deps) {
  return {
    refresh: (input) => refresh(deps, input),
    open: (input) => open(deps, input),
    importScene: (input) => importScene(deps, input),
    exportScene: (input) => exportScene(deps, input),
    currentScene: (input) => currentScene(deps, input),
  }
}
