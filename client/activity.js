function installGenerationIndicators(ctx) {
  const {useSyncExternalStore} = React;
  const EMPTY = {pendingSessionIds: [], prefillingSessionIds: [], generatingSessionIds: []};
  let snapshot = EMPTY, serial = '', timer, controller, stopped = false;
  const listeners = new Set();
  const subscribe = listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const getSnapshot = () => snapshot;

  function publish(next) {
    const key = JSON.stringify(next);
    if (key === serial) return;
    serial = key;
    snapshot = next;
    for (const listener of listeners) listener();
  }

  async function refresh() {
    if (stopped) return;
    if (document.visibilityState === 'hidden') {
      publish(EMPTY);
      timer = setTimeout(refresh, 1500);
      return;
    }
    controller = new AbortController();
    const timeout = setTimeout(() => controller?.abort(), 3000);
    try {
      const cfg = window.__DSH_ACTIVITY_INDICATORS__;
      if (!cfg) throw Error('Activity service unavailable');
      const response = await fetch(cfg.path, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.token},
        body: JSON.stringify({action: 'activity'}),
        signal: controller.signal,
      });
      if (!response.ok) throw Error('Activity service unavailable');
      const {result} = await response.json();
      if (
        !Array.isArray(result?.pendingSessionIds) ||
        !Array.isArray(result?.prefillingSessionIds) ||
        !Array.isArray(result?.generatingSessionIds)
      ) {
        throw Error('Invalid activity');
      }
      if (!stopped) publish(result);
    } catch {
      if (!stopped) publish(EMPTY);
    } finally {
      clearTimeout(timeout);
      controller = null;
      if (!stopped) timer = setTimeout(refresh, 250);
    }
  }

  ctx.effect(() => {
    refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
      listeners.clear();
    };
  });

  ctx.effect(() => {
    const style = document.createElement('style');
    style.dataset.plugin = 'dsh-activity-indicators';
    style.textContent =
      '@keyframes dsh-activity-spin{to{transform:rotate(360deg)}}' +
      '@keyframes dsh-activity-pulse{0%,100%{opacity:1}50%{opacity:.38}}' +
      '@media(prefers-reduced-motion:reduce){' +
      'html body [data-row-key^="session:"]>span:first-child [data-state="ongoing"],' +
      'html body [data-row-key^="session:"]>span:first-child [data-state="ongoing"]>span:last-child,' +
      'html body [data-row-key^="session:"]>span:first-child svg[data-state="ongoing"],' +
      'html body [data-row-key^="session:"]>span:first-child svg[data-state="ongoing"]>g{animation:none!important}}';
    document.head.appendChild(style);
    return () => style.remove();
  });

  const PHASE_LABELS = {
    pending: 'Pending / queued',
    prefill: 'Prefilling / waiting for first token',
    generating: 'Generating output',
  };

  function phaseCSS(base, phase) {
    const target = `${base} [data-state="ongoing"],${base} svg[data-state="ongoing"]`;
    const rotor = `${base} [data-state="ongoing"]>span:last-child,${base} svg[data-state="ongoing"]>g`;
    const svg = `${base} svg[data-state="ongoing"]`;
    if (phase === 'generating') {
      return (
        `${target}{color:var(--dsw-alias-status-info,#579bff)!important;animation:none!important}` +
        `${rotor}{animation:dsh-activity-spin .65s linear infinite!important;transform-origin:12px 12px;transform-box:view-box}` +
        `${svg} circle{animation:none!important;stroke:currentColor!important}` +
        `${svg} circle:first-child{opacity:.22}` +
        `${svg} circle:last-child{opacity:1;stroke-dasharray:20 40;stroke-dashoffset:0}`
      );
    }
    if (phase === 'prefill') {
      return (
        `${target}{color:var(--dsw-alias-label-tertiary)!important;animation:none!important}` +
        `${rotor}{animation:dsh-activity-spin .65s linear infinite!important;transform-origin:12px 12px;transform-box:view-box}` +
        `${svg} circle{animation:none!important;stroke:currentColor!important}` +
        `${svg} circle:first-child{opacity:.22}` +
        `${svg} circle:last-child{opacity:1;stroke-dasharray:20 40;stroke-dashoffset:0}`
      );
    }
    if (phase === 'pending') {
      return (
        `${target}{color:var(--dsw-alias-status-warning,#e5a00d)!important;animation:dsh-activity-pulse 1.8s ease-in-out infinite!important}` +
        `${rotor}{animation:dsh-activity-spin 2.4s linear infinite!important;transform-origin:12px 12px;transform-box:view-box}` +
        `${svg} circle{animation:none!important;stroke:currentColor!important}` +
        `${svg} circle:first-child{opacity:.28}` +
        `${svg} circle:last-child{opacity:.9;stroke-dasharray:14 46;stroke-dashoffset:0}`
      );
    }
    return (
      `${target}{color:var(--dsw-alias-label-tertiary)!important;animation:none!important}` +
      `${rotor}{animation:dsh-activity-spin 1.5s linear infinite!important;transform-origin:12px 12px}` +
      `${svg} circle{animation:none!important;stroke:currentColor!important}`
    );
  }

  function useActive(useSessions) {
    const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    const catalog = typeof useSessions === 'function' ? useSessions(s => s) : {};
    // Client catalog fills lineage for children already running when the plugin
    // was enabled, and propagates activity through nested subagent trees.
    const parents = new Map();
    for (const [id, summary] of Object.entries(catalog?.byId ?? {})) {
      if (summary?.origin === 'subagent' && summary.parentId) parents.set(id, summary.parentId);
    }
    for (const [parent, projection] of Object.entries(catalog?.projectionsBySession ?? {})) {
      for (const entry of projection?.values?.subagentCatalog ?? []) {
        if (entry?.mode !== 'external' && entry?.id) parents.set(entry.id, parent);
      }
    }
    const rollup = direct => {
      const result = new Set(direct ?? []);
      for (const id of direct ?? []) {
        const seen = new Set([id]);
        let parent = parents.get(id);
        while (parent && !seen.has(parent)) {
          result.add(parent);
          seen.add(parent);
          parent = parents.get(parent);
        }
      }
      return result;
    };
    return {
      pending: rollup(state.pendingSessionIds),
      prefilling: rollup(state.prefillingSessionIds),
      generating: rollup(state.generatingSessionIds),
    };
  }

  function RowActivity({sessionId, useSessions}) {
    const activity = useActive(useSessions);
    const phase = activity.generating.has(sessionId)
      ? 'generating'
      : activity.prefilling.has(sessionId)
        ? 'prefill'
        : activity.pending.has(sessionId)
          ? 'pending'
          : undefined;
    const base = `html body [data-row-key="${CSS.escape('session:' + sessionId)}"]>span:first-child`;
    const reduced =
      `@media(prefers-reduced-motion:reduce){` +
      `${base} [data-state="ongoing"],` +
      `${base} [data-state="ongoing"]>span:last-child,` +
      `${base} svg[data-state="ongoing"],` +
      `${base} svg[data-state="ongoing"]>g{animation:none!important}}`;
    return h(
      React.Fragment,
      null,
      h('style', null, phaseCSS(base, phase) + reduced),
      phase && h(
        'span',
        {
          style: {
            position: 'absolute',
            width: 1,
            height: 1,
            overflow: 'hidden',
            clipPath: 'inset(50%)',
          },
        },
        PHASE_LABELS[phase],
      ),
    );
  }

  ctx.slots.inject('sidebar.workspaces.session.row.action', () =>
    ctx.slots.register(
      {
        name: 'sidebar.workspaces.session.row.action',
        id: 'dsh-activity-indicators',
        order: 1100,
      },
      RowActivity,
    ),
  );
}
