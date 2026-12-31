# Client half — implementation notes

`npm run build` generates `client.js` for the DSH module loader. Edit the
sources and rebuild. The read-only view lives in `src/client.mjs` and uses
`src/renderer.mjs`. The right-sidebar editor lives in `src/editor/`:

| Source | Responsibility |
| --- | --- |
| `plugin.mjs` | DSH tab and slot registration |
| `surface.mjs`, `toolbar.mjs`, `history.mjs`, `preferences.mjs` | Editor rendering, history and controls |
| `api.mjs` | HTTP requests, errors and best-effort diagnostics |
| `use-editor-scene.mjs` | React subscription, session lifetime and active-scene report |
| `controller.mjs` | Scene selection, autosave, revision polling and reloads |
| `entry.mjs` | Excalidraw library entry point, loaded on first render |

## Editor synchronization

The editor debounces changes for 700 ms. It compares Excalidraw's scene version
and element nonce hash to ignore viewport changes. A shared save promise drains
new edits before toolbar navigation. Session changes remount the editor.
A poll checks its generation again after fetching, so a delayed response cannot
overwrite a newer selection or edit. The host also checks the per-scene
`baseVersion` under the index lock (CONTRACT §3). A conflict leaves the local
drawing on screen and pauses writes until the user explicitly reloads.
The local copy exists in memory only. Export it before reloading to keep it.

## Mount points

The editable tab uses DSH’s native `sidebarRightTabs` and `sidebar.right.pane.tab` services. The separate read-only viewer uses DSH’s native `conversation.view` slot (always registered when the
`slots` service is present, so a stock DSH shows a **Design** view) and, when
dsh-better-sidebar is installed, the sidebar surfaces below.

| What | API | Effect |
| --- | --- | --- |
| `Design` sidebar tab | `registerTab({ id: 'excalidraw', single: true, order: 42, … })` | the viewer for refreshed scenes |
| `.excalidraw` files | `registerFileViewer({ exts: ['excalidraw'], fetchStrategy: 'fsRead', priority: 10 })` | clicking a scene file shows the diagram, not JSON |
| tree glyph | `registerFileIcon({ exts: ['excalidraw'] })` | diagram icon in the explorer |
| auto-open | `openTab({ type: 'excalidraw' }, { sessionId })` | fires when the host's `focus` pointer changes |

The sidebar block sits inside `ctx.inject(['betterSidebar'], …)`; a host without
dsh-better-sidebar keeps the native conversation view and its watcher instead
(auto-open activates the view rather than a tab). Nothing steals other viewers.

## Data flow

- `GET /excalidraw/api/scenes?sessionId=` → the scene list (`slug`, `name`,
  `updatedAt`).
- `GET /excalidraw/api/scene?sessionId=&slug=` → the scene document; the ETag is
  kept and replayed as `if-none-match`, so an unchanged scene costs one 304.
- `GET /excalidraw/api/rev?sessionId=` → `{ revision, focus? }`, polled while the
  tab is visible (500–10 000 ms, default 1500). A higher revision refetches.
- `POST /excalidraw/api/refresh` → the host pulls from Excalidraw+ and returns the
  same shape as the `excalidraw_refresh` tool.

The focus watcher (every 6 s, visible tabs only) reads `/rev` **without** a
session, so the host can resolve its most recent workspace; the `focus.sessionId`
in the response decides which session's sidebar gets the tab.

## Rendering

The read-only viewer sizes the inline SVG to the current zoom and pans it
relative to the centre of the pane. The SVG viewBox scales the artwork directly.
Avoid forcing a composited CSS transform layer here, since fractional pans can
blur text and strokes. Hit testing uses the centre of the scene bounds, including
negative coordinates. Double-click an element to frame it or empty space to fit
the diagram. A `ResizeObserver` refits the scene while it remains in fit mode.

The shipped fonts are registered with `@font-face` by `injectFontFaces(ctx)` (CONTRACT §6): Comic Shanns, Virgil and Lilita One are served by the host `/excalidraw/fonts/` route with a `?v=<sha8>` suffix so `immutable` caching cannot pin stale glyphs. Family 5 (Excalifont) is not shipped, so it falls through to the shipped Virgil. Exports (SVG and the PNG path) embed the fonts the scene draws with, plus a `<metadata>` notice, because a document's `@font-face` rules do not apply inside an `<img>`; both formats go through one `exportArtifacts()` helper so the PNG path cannot rasterise the bare SVG.
with bundled fonts is the documented follow-up if fidelity matters.

## What the Node tests cover, and what they do not

Covered: bundle shape (one loader call, no module syntax), registration counts and
disposal, tab descriptor fields, viewer sniffing, pure helpers (`parseScene`,
`formatClock`, `createApi` URL/etag/error mapping), and a render smoke of the tab
component through a React stub.

Not covered: real React rendering, the sidebar chrome, and visual fidelity — those
are verified in the browser against a scratch profile.
