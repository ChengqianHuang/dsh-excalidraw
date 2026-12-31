/** DSH tool schemas, execution adapters and plain-text result formatting. */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createSceneService } from './scene-service.js'

export { createSceneService }

function toolOutput(description, fields) {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean', required: true, description },
      ...fields,
      error: { type: 'string', description: 'Machine-readable failure code when ok is false.' },
      message: { type: 'string', description: 'Human-readable failure detail when ok is false.' },
    },
  }
}

const ELEMENT_PROP = { type: 'number', description: 'Number of Excalidraw elements in the stored scene.' }

const REFRESH_OUTPUT = toolOutput('Whether the scene was pulled and stored.', {
  slug: { type: 'string', description: 'Slug of the stored scene (its file name under the scene directory).' },
  file: {
    type: 'string',
    description: 'Scene document path, relative to the session working directory when it lives inside it.',
  },
  sceneId: { type: 'string', description: 'Excalidraw+ scene id the document was pulled from.' },
  elements: ELEMENT_PROP,
  revision: { type: 'number', description: 'Store revision the client polls for.' },
  opened: { type: 'boolean', description: 'Whether the host requested that the Design sidebar tab open.' },
})

const IMPORT_OUTPUT = toolOutput('Whether the scene was imported and stored.', {
  slug: { type: 'string', description: 'Slug of the stored scene (its file name under the scene directory).' },
  file: {
    type: 'string',
    description: 'Scene document path, relative to the session working directory when it lives inside it.',
  },
  elements: ELEMENT_PROP,
  revision: { type: 'number', description: 'Store revision the client polls for.' },
  opened: { type: 'boolean', description: 'Whether the host requested that the Excalidraw view open.' },
})

const OPEN_OUTPUT = toolOutput('Whether the open was requested.', {
  slug: { type: 'string', description: 'Slug of the scene the tab was asked to show.' },
  file: { type: 'string', description: 'Scene document path of that slug.' },
  revision: { type: 'number', description: 'Store revision carrying the focus pointer.' },
  opened: { type: 'boolean', description: 'Whether the host requested that the Design sidebar tab open.' },
})

const EXPORT_OUTPUT = toolOutput('Whether the scene was exported.', {
  slug: { type: 'string', description: 'Slug of the exported scene.' },
  file: { type: 'string', description: 'Path of the written file, relative to the workspace.' },
  format: { type: 'string', description: 'The written format (svg in this release).' },
  bytes: { type: 'number', description: 'Size of the written file in bytes.' },
  elements: { type: 'number', description: 'How many scene elements the export drew.' },
})

const CURRENT_OUTPUT = toolOutput('Whether the current scene was read.', {
  slug: { type: 'string', description: 'Slug of the scene the editor tab is showing.' },
  name: { type: 'string', description: 'Display name stored for that scene.' },
  file: {
    type: 'string',
    description: 'Scene document path, relative to the session working directory when it lives inside it.',
  },
  active: {
    type: 'boolean',
    description:
      'True when an open editor tab reported this scene; false when no tab has reported and the newest stored scene was used instead.',
  },
  revision: { type: 'number', description: 'Current store revision.' },
  elements: { type: 'number', description: 'Live (not deleted) element count.' },
  kinds: {
    type: 'object',
    // DSH 0.2.2-rc.5+ requires every object node to state `additionalProperties`
    // as an explicit boolean; a schema-valued map is rejected at registration
    // ("harness.defineTool ... must be explicitly true or false"), which fails
    // the whole plugin fiber. Counts are numbers, but the shape cannot say so.
    additionalProperties: true,
    description: 'Live element counts per Excalidraw type (rectangle, arrow, text, …); every value is a number.',
  },
  summary: {
    type: 'array',
    description: 'One entry per element, capped: type, text when it has any, and x/y/width/height.',
    items: { type: 'object', additionalProperties: true },
  },
  truncated: { type: 'boolean', description: 'True when the element list was capped.' },
})

/** Pure text projection of one tool value (the canonical value is structured). */
function textRender(pick) {
  return (_args, value) => [{ type: 'text', text: pick(value ?? {}) }]
}

/**
 * Build the tool definitions registered on `ctx.tools`.
 *
 * @param {object} deps - see {@link createSceneService}.
 * @returns {ReturnType<typeof createSceneService> & { definitions: object[] }}
 */
export function createTools(deps) {
  const service = createSceneService(deps)

  const refresh = defineTool({
    name: 'excalidraw_refresh',
    description:
      "Pull an Excalidraw+ scene from the configured Excalidraw MCP server into this conversation's workspace and show it in the " +
      'Design sidebar tab. The scene document is stored under the workspace scene directory (`.dsh/excalidraw` by default) and the ' +
      'tab re-renders itself. Use this when the user asks to "refresh" or "show" an Excalidraw diagram. ' +
      "With no arguments the most recently stored scene (or the MCP server's default scene) is re-pulled; pass `sceneId` to pull a " +
      'specific Excalidraw+ scene, and `name`/`slug` to control the stored file name. ' +
      'Returns the stored slug, file path, element count and store revision.',
    parameters: {
      sceneId: {
        type: 'string',
        description:
          'Optional Excalidraw+ scene id. Omitted: re-pull the last stored scene, or the MCP server default.',
      },
      name: {
        type: 'string',
        description:
          'Optional display name for the scene; it becomes the slug (lowercase, dashes) unless `slug` is given.',
      },
      slug: {
        type: 'string',
        description: 'Optional explicit slug (lowercase letters, digits and dashes; max 64). Wins over `name`.',
      },
    },
    output: {
      schema: REFRESH_OUTPUT,
      render: textRender((value) => {
        if (value.ok === true) {
          return `Refreshed the Excalidraw scene "${value.slug}": ${value.elements} elements in ${value.file} (revision ${value.revision})${value.opened === true ? '; the Design tab was asked to open' : ''}.`
        }
        return `Could not refresh the Excalidraw scene (${value.error ?? 'internal'}): ${value.message ?? 'unknown error'}`
      }),
    },
    async execute(args, exec) {
      exec?.signal?.throwIfAborted?.()
      return service.refresh({
        sessionId: exec?.agent?.session?.id,
        sceneId: args?.sceneId,
        slug: args?.slug,
        name: args?.name,
        signal: exec?.signal,
      })
    },
  })

  const open = defineTool({
    name: 'excalidraw_open',
    description:
      "Open (or focus) the Design sidebar tab showing an already-stored Excalidraw scene in this conversation's sidebar. " +
      'This does not fetch anything from Excalidraw+: use `excalidraw_refresh` to pull a scene. With no arguments the most ' +
      'recently stored scene is shown.',
    parameters: {
      slug: {
        type: 'string',
        description:
          'Optional slug of the stored scene to show (for example "architecture"). Defaults to the newest scene.',
      },
    },
    output: {
      schema: OPEN_OUTPUT,
      render: textRender((value) =>
        value.ok === true
          ? `Asked the Design tab to show the Excalidraw scene "${value.slug}" (revision ${value.revision}).`
          : `Could not open the Excalidraw scene (${value.error ?? 'internal'}): ${value.message ?? 'unknown error'}`,
      ),
    },
    async execute(args, exec) {
      exec?.signal?.throwIfAborted?.()
      return service.open({ sessionId: exec?.agent?.session?.id, slug: args?.slug, signal: exec?.signal })
    },
  })

  const importTool = defineTool({
    name: 'excalidraw_import',
    description:
      'Import a local workspace diagram by path or create an editable Excalidraw scene inline. ' +
      'For inline diagrams give shapes unique ids, use text.containerId for labels and ' +
      'startBinding.elementId / endBinding.elementId for arrows. The plugin fits labels and places bound endpoints. ' +
      'Use fontSize 24 for node labels, 20 for arrow captions and 28–36 for headings. ' +
      'Ordinary interior bends are preserved. No Excalidraw+ account needed.',
    parameters: {
      path: {
        type: 'string',
        description:
          'Optional path of a local `.excalidraw` / `.json` file, relative to the workspace (or absolute inside it).',
      },
      optimize: {
        type: 'boolean',
        description:
          'Fit node labels (default 24px, minimum 20px), repair bindings and spread arrow endpoints. ' +
          'Defaults to true for inline scene and false for path. Set false to preserve sizes and geometry.',
      },
      scene: {
        type: 'object',
        additionalProperties: true,
        description:
          'Optional Excalidraw JSON document (an object with an `elements` array), for a scene you build inline.',
      },
      name: {
        type: 'string',
        description: 'Optional display name for the stored scene; it becomes the slug unless `slug` is given.',
      },
      slug: {
        type: 'string',
        description: 'Optional explicit slug (lowercase letters, digits and dashes; max 64). Wins over `name`.',
      },
    },
    output: {
      schema: IMPORT_OUTPUT,
      render: textRender((value) => {
        if (value.ok === true) {
          return `Imported the Excalidraw scene "${value.slug}": ${value.elements} elements in ${value.file} (revision ${value.revision})${value.opened === true ? '; the Excalidraw view was asked to open' : ''}.`
        }
        return `Could not import the Excalidraw scene (${value.error ?? 'internal'}): ${value.message ?? 'unknown error'}`
      }),
    },
    async execute(args, exec) {
      exec?.signal?.throwIfAborted?.()
      return service.importScene({
        sessionId: exec?.agent?.session?.id,
        path: args?.path,
        scene: args?.scene,
        optimize: args?.optimize,
        slug: args?.slug,
        name: args?.name,
        signal: exec?.signal,
      })
    },
  })

  const exportTool = defineTool({
    name: 'excalidraw_export',
    description:
      'Render one stored Excalidraw scene to SVG and write it next to the scene documents in the workspace ' +
      '(`<scenesDir>/<slug>.svg`). Use it when the user asks for a file they can open, embed or commit; the ' +
      "Design tab's PNG button rasterises the same SVG in the browser. With no arguments the newest stored scene is exported.",
    parameters: {
      slug: { type: 'string', description: 'Optional slug of the stored scene to export; defaults to the newest one.' },
      format: {
        type: 'string',
        description: 'Export format. Only "svg" is supported on the host; omit it for the default.',
      },
    },
    output: {
      schema: EXPORT_OUTPUT,
      render: textRender((value) => {
        if (value.ok === true) {
          return `Exported the Excalidraw scene "${value.slug}" as ${value.format}: ${value.bytes} bytes in ${value.file} (${value.elements} elements).`
        }
        return `Could not export the Excalidraw scene (${value.error ?? 'internal'}): ${value.message ?? 'unknown error'}`
      }),
    },
    async execute(args, exec) {
      exec?.signal?.throwIfAborted?.()
      return service.exportScene({
        sessionId: exec?.agent?.session?.id,
        slug: args?.slug,
        format: args?.format,
        signal: exec?.signal,
      })
    },
  })

  const currentTool = defineTool({
    name: 'excalidraw_current',
    description:
      'Read the Excalidraw scene the editor tab is showing right now in this conversation: its slug, file, live element count, element kinds, and a compact ' +
      'element summary (type, text, position, size). Call this whenever the user asks what you can see on their canvas, which drawing they mean, or to ' +
      'describe or inspect what they just drew — do not guess from file timestamps. `active` is false when no editor tab has reported its scene yet; then ' +
      'the newest stored scene was used instead.',
    parameters: {
      slug: {
        type: 'string',
        description:
          'Optional slug to inspect instead of the scene the editor tab is showing (for example "architecture").',
      },
    },
    output: {
      schema: CURRENT_OUTPUT,
      render: textRender((value) => {
        if (value.ok !== true) {
          return `Could not read the current Excalidraw scene (${value.error ?? 'internal'}): ${value.message ?? 'unknown error'}`
        }
        const kinds = Object.entries(value.kinds ?? {})
          .map(([kind, count]) => `${count} ${kind}`)
          .join(', ')
        const texts = (value.summary ?? [])
          .filter((item) => typeof item.text === 'string')
          .map((item) => `"${item.text.replace(/\s+/g, ' ')}"`)
          .slice(0, 6)
        const where = value.active === true ? '' : ' (no editor tab reported it; using the newest stored scene)'
        return (
          `The editor is showing "${value.slug}"${where}: ${value.elements} live element(s)` +
          `${kinds === '' ? '' : ` — ${kinds}`}${texts.length === 0 ? '' : `. Texts: ${texts.join(', ')}`}. File: ${value.file}`
        )
      }),
    },
    async execute(args, exec) {
      exec?.signal?.throwIfAborted?.()
      return service.currentScene({
        sessionId: exec?.agent?.session?.id,
        slug: args?.slug,
        signal: exec?.signal,
      })
    },
  })

  return { ...service, definitions: [refresh, importTool, open, exportTool, currentTool] }
}
