import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import React from 'react';
import Renderer, {act} from 'react-test-renderer';

test('built client registers DSH 0.4.0 row.action slot (order 1100), renders 3 phases, rolls up with precedence, and clears on error', async () => {
  let plugin;
  let next = {pendingSessionIds: ['grandchild'], prefillingSessionIds: [], generatingSessionIds: []};
  const cleanup = [], registrations = [], css = [], timers = new Map();
  let timerId = 0;

  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /ZKlsPq_/);
  assert.doesNotMatch(source, /createSubagentViews/);

  const context = {
    window: {
      __ModuleLoader__: {
        load: mod => { plugin = mod.factory(name => (name === 'react' ? React : {})); },
      },
      __DSH_ACTIVITY_INDICATORS__: {path: '/activity', token: 'fixture'},
    },
    document: {
      visibilityState: 'visible',
      createElement: () => ({dataset: {}, remove() {}}),
      head: {appendChild: node => css.push(node)},
    },
    fetch: async () => {
      if (next instanceof Error) throw next;
      return {ok: true, json: async () => ({result: next})};
    },
    AbortController,
    CSS: {escape: value => value},
    setTimeout: fn => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: id => timers.delete(id),
  };

  vm.runInNewContext(source, context);

  const ctx = {
    effect: fn => { const dispose = fn(); if (dispose) cleanup.push(dispose); },
    slots: {
      inject: (name, fn) => { const dispose = fn(); if (dispose) cleanup.push(dispose); },
      register: (options, component) => {
        const entry = {options, component};
        registrations.push(entry);
        return () => registrations.splice(registrations.indexOf(entry), 1);
      },
    },
  };

  await act(async () => {
    plugin.apply(ctx);
    await Promise.resolve();
  });

  // Only registers in the official DSH 0.4.0 sidebar.workspaces.session.row.action slot at order 1100
  assert.equal(registrations.length, 1);
  const row = registrations[0];
  assert.equal(row.options.name, 'sidebar.workspaces.session.row.action');
  assert.equal(row.options.id, 'dsh-activity-indicators');
  assert.equal(row.options.order, 1100);
  assert.match(css[0].textContent, /dsh-activity-spin/);
  assert.match(css[0].textContent, /dsh-activity-pulse/);
  assert.match(css[0].textContent, /prefers-reduced-motion/);

  const catalog = {
    byId: {
      childA: {origin: 'subagent', parentId: 'root'},
      childB: {origin: 'subagent', parentId: 'root'},
      grandchild: {origin: 'subagent', parentId: 'childA'},
      fork: {parentId: 'root'},
    },
    projectionsBySession: {},
  };
  const props = {sessionId: 'root', useSessions: select => select(catalog)};

  let rendered;
  await act(async () => {
    rendered = Renderer.create(React.createElement(row.component, props));
  });

  const style = () => rendered.root.findByType('style').props.children;
  const label = () => rendered.root.findAllByType('span').map(n => n.children[0]);
  async function poll() {
    const [id, fn] = [...timers].at(-1);
    timers.delete(id);
    await act(async () => { await fn(); });
  }

  // 1. Pending rolled up from nested grandchild -> muted grey slow pulse (no yellow)
  assert.match(style(), /var\(--dsw-alias-label-quaternary,var\(--dsw-alias-label-tertiary\)\)/);
  assert.doesNotMatch(style(), /#e5a00d|status-warning/);
  assert.match(style(), /dsh-activity-pulse/);
  assert.match(style(), /prefers-reduced-motion/);
  assert.deepEqual(label(), ['Pending / queued']);

  // 2. Precedence: prefill outranks pending on parent rollup
  next = {pendingSessionIds: ['childA'], prefillingSessionIds: ['childB'], generatingSessionIds: []};
  await poll();
  assert.match(style(), /var\(--dsw-alias-label-tertiary\)/);
  assert.match(style(), /\.65s/);
  assert.deepEqual(label(), ['Prefilling / waiting for first token']);

  // 3. Precedence: generating outranks prefill and pending on parent rollup
  next = {pendingSessionIds: ['childA'], prefillingSessionIds: ['childB'], generatingSessionIds: ['grandchild']};
  await poll();
  assert.match(style(), /var\(--dsw-alias-status-info,#579bff\)/);
  assert.match(style(), /\.65s/);
  assert.deepEqual(label(), ['Generating output']);

  // 4. Native forks must not propagate phase to an unrelated parent
  next = {pendingSessionIds: ['fork'], prefillingSessionIds: [], generatingSessionIds: ['fork']};
  await poll();
  assert.doesNotMatch(style(), /#579bff/);
  assert.doesNotMatch(style(), /#e5a00d|status-warning/);
  assert.deepEqual(label(), []);

  // 5. Failed poll clears phase styling to neutral
  next = new Error('disconnected');
  await poll();
  assert.match(style(), /1\.5s/);
  assert.deepEqual(label(), []);

  await act(async () => rendered.unmount());
  for (const dispose of cleanup.reverse()) dispose();
  assert.equal(registrations.length, 0);
});
