import test from 'node:test';
import assert from 'node:assert/strict';
import {Activity} from '../lib/activity.js';

const start = (a, id, attemptId = id) => a.frame(id, {type: 'start', attemptId});
const chunk = (a, id, chunk, attemptId = id) => a.frame(id, {type: 'chunk', attemptId, chunk});

test('3-phase lifecycle: pending -> prefill -> generating -> pending (tool wait) -> prefill -> clear', () => {
  const a = new Activity();
  a.markRunning('a');
  assert.deepEqual(a.snapshot(), {
    pendingSessionIds: ['a'],
    prefillingSessionIds: [],
    generatingSessionIds: [],
  });

  // Model call starts -> prefill
  start(a, 'a', 'att-1');
  assert.deepEqual(a.snapshot(), {
    pendingSessionIds: [],
    prefillingSessionIds: ['a'],
    generatingSessionIds: [],
  });

  // Non-output chunks keep prefill
  chunk(a, 'a', {type: 'usage'}, 'att-1');
  chunk(a, 'a', {type: 'block-start'}, 'att-1');
  chunk(a, 'a', {type: 'text-delta', text: ''}, 'att-1');
  assert.deepEqual(a.snapshot(), {
    pendingSessionIds: [],
    prefillingSessionIds: ['a'],
    generatingSessionIds: [],
  });

  // First real token -> generating, persists through gaps
  chunk(a, 'a', {type: 'text-delta', text: 'Hello'}, 'att-1');
  assert.deepEqual(a.snapshot(), {
    pendingSessionIds: [],
    prefillingSessionIds: [],
    generatingSessionIds: ['a'],
  });
  chunk(a, 'a', {type: 'usage'}, 'att-1');
  assert.deepEqual(a.snapshot().generatingSessionIds, ['a']);

  // Stream finishes while agent is still running (e.g. executing a tool call) -> back to pending!
  chunk(a, 'a', {type: 'finish'}, 'att-1');
  assert.deepEqual(a.snapshot(), {
    pendingSessionIds: ['a'],
    prefillingSessionIds: [],
    generatingSessionIds: [],
  });

  // Next LLM turn starts -> prefill; stale end from previous attempt ignored
  start(a, 'a', 'att-2');
  a.frame('a', {type: 'end', attemptId: 'att-1'});
  assert.deepEqual(a.snapshot(), {
    pendingSessionIds: [],
    prefillingSessionIds: ['a'],
    generatingSessionIds: [],
  });

  // Frame end while still running -> pending again
  a.frame('a', {type: 'end', attemptId: 'att-2'});
  assert.deepEqual(a.snapshot(), {
    pendingSessionIds: ['a'],
    prefillingSessionIds: [],
    generatingSessionIds: [],
  });

  // Turn ends / agent idle -> clears all phases
  a.clear('a');
  assert.deepEqual(a.snapshot(), {
    pendingSessionIds: [],
    prefillingSessionIds: [],
    generatingSessionIds: [],
  });
});

test('reasoning and tool-call deltas count as generating; empty deltas stay prefill', () => {
  for (const value of [
    {type: 'reasoning-delta', text: 'Thinking'},
    {type: 'tool-call-delta', argumentsDelta: '{"q"'},
    {type: 'tool-call-delta', name: 'search', argumentsDelta: ''},
  ]) {
    const a = new Activity();
    start(a, 'child');
    chunk(a, 'child', value);
    assert.deepEqual(a.snapshot(), {
      pendingSessionIds: [],
      prefillingSessionIds: [],
      generatingSessionIds: ['child'],
    });
  }
  const a = new Activity();
  start(a, 'a');
  chunk(a, 'a', {type: 'tool-call-delta', argumentsDelta: ''});
  assert.deepEqual(a.snapshot(), {
    pendingSessionIds: [],
    prefillingSessionIds: ['a'],
    generatingSessionIds: [],
  });
});

test('scheduler admission gates queued chats into pending and promotes on handoff', () => {
  const a = new Activity();
  a.markRunning('admitted');
  a.markRunning('queued');
  start(a, 'admitted');
  start(a, 'queued');
  const admitted = (ids, queued = []) => ({
    directSessionIds: ids,
    directGeneratingSessionIds: [],
    queuedSessionIds: queued,
  });

  assert.deepEqual(a.snapshot(admitted(['admitted'])), {
    pendingSessionIds: ['queued'],
    prefillingSessionIds: ['admitted'],
    generatingSessionIds: [],
  });

  chunk(a, 'admitted', {type: 'text-delta', text: 'a'});
  assert.deepEqual(a.snapshot(admitted(['admitted'])), {
    pendingSessionIds: ['queued'],
    prefillingSessionIds: [],
    generatingSessionIds: ['admitted'],
  });

  // Scheduler hands off GPU from admitted to queued
  assert.deepEqual(a.snapshot(admitted(['queued'])), {
    pendingSessionIds: ['admitted'],
    prefillingSessionIds: ['queued'],
    generatingSessionIds: [],
  });

  // Scheduler-reported queuedSessionIds also surface as pending
  assert.deepEqual(a.snapshot(admitted(['queued'], ['waiting-gpu'])), {
    pendingSessionIds: ['admitted', 'waiting-gpu'],
    prefillingSessionIds: ['queued'],
    generatingSessionIds: [],
  });

  a.clear('queued');
  assert.deepEqual(a.snapshot(admitted(['queued'])), {
    pendingSessionIds: ['admitted'],
    prefillingSessionIds: [],
    generatingSessionIds: [],
  });
});

test('activation during a stream accepts output without a start marker and honors scheduler evidence', () => {
  const a = new Activity();
  chunk(a, 'existing', {type: 'reasoning-delta', text: 'Still thinking'});
  assert.deepEqual(a.snapshot(), {
    pendingSessionIds: [],
    prefillingSessionIds: [],
    generatingSessionIds: ['existing'],
  });
  a.frame('existing', {type: 'end', attemptId: 'existing'});
  assert.deepEqual(a.snapshot(), {
    pendingSessionIds: [],
    prefillingSessionIds: [],
    generatingSessionIds: [],
  });

  // Scheduler mid-stream generating evidence takes precedence over pending
  a.markRunning('mid');
  assert.deepEqual(
    a.snapshot({directSessionIds: ['mid'], directGeneratingSessionIds: ['mid']}),
    {
      pendingSessionIds: [],
      prefillingSessionIds: [],
      generatingSessionIds: ['mid'],
    },
  );
});
