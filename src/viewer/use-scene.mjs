import { pickSceneSlug, followTarget, parseScene } from './scene.mjs'

const POLL_FLOOR = 500;
const POLL_CEIL = 10000;
const DEFAULT_POLL_MS = 1500;

export function createUseScene(React) {
  const { useState, useEffect, useRef, useCallback } = React;
  return function useScene(api, scope, visible) {
    const [intervalMs, setIntervalMs] = useState(DEFAULT_POLL_MS);
    const [state, setState] = useState({
      status: 'idle', scene: null, slug: undefined, items: [], revision: undefined,
      updatedAt: undefined, error: null, refreshing: false, etag: undefined, at: null,
    });
    const etagRef = useRef(undefined);
    const revEtagRef = useRef(undefined);
    // Each load takes a ticket; only the newest one may apply its result. A
    // late poll answer must not overwrite a scene the reader just picked.
    const seqRef = useRef(0);
    // The ETag belongs to one workspace: reusing it after a session switch can
    // 304 a DIFFERENT scene into this tab.
    const etagSessionRef = useRef(undefined);
    const aliveRef = useRef(true);
    // True once the reader picked a scene themselves: a later agent refresh must
    // not yank them elsewhere. Cleared by a session switch or by following.
    const pinnedRef = useRef(false);
    const stateRef = useRef(state);
    useEffect(() => { stateRef.current = state; }, [state]);

    useEffect(() => {
      aliveRef.current = true;
      return () => { aliveRef.current = false; };
    }, []);

    const sessionId = scope?.sessionId;

    const load = useCallback(async (slug, { silent = false } = {}) => {
      if (sessionId === undefined) {
        setState((current) => ({ ...current, status: 'error', error: 'no-session' }));
        return;
      }
      if (etagSessionRef.current !== sessionId) {
        etagSessionRef.current = sessionId;
        pinnedRef.current = false;
        etagRef.current = undefined;
        setState((current) => ({ ...current, scene: null, slug: undefined, items: [], revision: undefined, updatedAt: undefined, error: null }));
      }
      if (!silent) setState((current) => ({ ...current, status: current.scene === null ? 'loading' : current.status }));
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      const current_ = () => seq === seqRef.current && aliveRef.current;
      try {
        const listed = await api.scenes({ sessionId });
        const items = listed.payload?.items ?? [];
        const wanted = pickSceneSlug(items, slug);
        if (!current_()) return;
        const loaded = await api.scene({ sessionId, slug: wanted }, etagRef.current);
        if (!current_()) return;
        if (loaded.notModified === true) {
          setState((current) => ({ ...current, status: 'ready', error: null, at: new Date() }));
          return;
        }
        const scene = parseScene(loaded.payload?.scene ?? loaded.payload);
        if (scene === null) throw Object.assign(new Error('scene document is not an Excalidraw scene'), { code: 'bad-scene' });
        etagRef.current = loaded.etag;
        const meta = items.find((entry) => entry.slug === wanted);
        if (meta === undefined) pinnedRef.current = false;
        if (!current_()) return;
        setState((current) => ({
          ...current,
          status: 'ready',
          scene,
          slug: wanted,
          items,
          revision: Number(listed.payload?.revision ?? current.revision ?? 0),
          updatedAt: meta?.updatedAt,
          sceneId: meta?.sceneId,
          error: null,
          at: new Date(),
        }));
      } catch (error) {
        if (!aliveRef.current) return;
        if (error?.code === 'no-scene' || error?.status === 400 && /no-scene/.test(String(error?.code ?? ''))) {
          // The pinned scene is gone: unpin BEFORE any await/return so the tab
          // follows whatever exists next instead of wedging on a dead slug.
          pinnedRef.current = false;
          etagRef.current = undefined;
          setState((current) => ({ ...current, status: 'empty', scene: null, slug: undefined, items: [], error: null }));
          return;
        }
        // Keep the last good scene, but say so: a failure must be visible.
        setState((current) => ({ ...current, status: current.scene === null ? 'error' : 'ready', error: error?.message ?? String(error) }));
      }
    }, [api, sessionId]);

    useEffect(() => {
      if (sessionId === undefined) return undefined;
      load(undefined);
      return undefined;
    }, [load, sessionId]);

    useEffect(() => {
      if (sessionId === undefined || visible !== true) return undefined;
      let cancelled = false;
      let inFlight = false;
      const period = Math.min(POLL_CEIL, Math.max(POLL_FLOOR, Number(intervalMs) || 1500));
      const timer = setInterval(async () => {
        // A slow request must not stack new polls behind it.
        if (cancelled || inFlight || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) return;
        inFlight = true;
        try {
          const rev = await api.rev({ sessionId }, revEtagRef.current);
          if (cancelled) return;
          const asked = Number(rev.payload?.pollMs);
          if (Number.isFinite(asked) && asked >= POLL_FLOOR && asked <= POLL_CEIL && asked !== intervalMs) {
            setIntervalMs(asked);
          }
          if (rev.notModified === true) {
            const current = stateRef.current
            if (current.error) await load(followTarget(pinnedRef.current, current.slug), { silent: true })
            return
          }
          revEtagRef.current = rev.etag;
          const next = Number(rev.payload?.revision ?? 0);
          const current = stateRef.current;
          if (current.revision !== undefined && next === Number(current.revision)) {
            // An unchanged revision is not enough if the last scene load failed:
            // retry it, or the view stays on a stale picture forever.
            if (current.error !== null && current.error !== undefined) await load(followTarget(pinnedRef.current, current.slug), { silent: true });
            return;
          }
          etagRef.current = undefined;
          // Not pinned: follow the scene that was just refreshed instead of
          // re-fetching whichever one this tab happened to show.
          await load(followTarget(pinnedRef.current, current.slug), { silent: true });
        } catch (error) {
          // A failed poll keeps the last good scene but says so, and it keeps
          // retrying the scene load instead of consuming the revision silently.
          if (!aliveRef.current) return;
          setState((current) => ({ ...current, error: error?.message ?? String(error) }));
        } finally {
          inFlight = false;
        }
      }, period);
      return () => { cancelled = true; clearInterval(timer); };
    }, [api, sessionId, visible, intervalMs, load]);

    const refresh = useCallback(async (slug) => {
      setState((current) => ({ ...current, refreshing: true, error: null }));
      try {
        // Only the slug: the host resolves the scene id this slug currently
        // holds, so a stale id in this tab can never overwrite a newer scene.
        const result = await api.refresh({ sessionId, slug });
        const payload = result.payload ?? {};
        if (payload.ok === false) throw Object.assign(new Error(payload.message ?? 'refresh failed'), { code: payload.error });
        etagRef.current = undefined;
        await load(payload.slug ?? slug, { silent: true });
      } catch (error) {
        if (aliveRef.current) setState((current) => ({ ...current, error: error?.message ?? String(error) }));
      } finally {
        if (aliveRef.current) setState((current) => ({ ...current, refreshing: false }));
      }
    }, [api, sessionId, load]);

    const pick = useCallback((slug) => {
      pinnedRef.current = true;
      return load(slug);
    }, [load]);

    /** Drop the pin and follow the newest scene again. */
    const unpin = useCallback(() => {
      pinnedRef.current = false;
      return load(undefined);
    }, [load]);

    return { ...state, refresh, load, pick, unpin };
  }
}
