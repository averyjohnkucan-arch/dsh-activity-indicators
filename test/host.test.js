import test from 'node:test';
import assert from 'node:assert/strict';
import {Context} from '@deepseek-ai/cordis';
import {Readable} from 'node:stream';
import {apply} from '../index.js';

test('Cordis hooks track all 3 phases, tool-wait transitions, scheduler gating, and HTTP auth', async t => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  let route;
  ctx.provide('webServer', {
    register: r => { route = r; return () => {}; },
    getOrigin: () => 'http://localhost:3080',
  });
  await ctx.plugin({name: 'dsh-activity-indicators', apply});
  const table = [];
  ctx.emit('webserver/index-inject', table);
  const {token} = table[0].value;
  const agent = {id: 'chat'};

  async function call(extra = {}, body = '{}') {
    const req = Readable.from([Buffer.from(body)]);
    Object.assign(req, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
        origin: 'http://localhost:3080',
      },
      ...extra,
    });
    const res = {
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      writeHead(code) { this.status = code; },
      end(payload) { this.body = JSON.parse(payload); },
    };
    await route.handler(req, res);
    return res;
  }

  // agent/status running -> pending
  ctx.emit('agent/status', {agent, status: 'running'});
  assert.deepEqual((await call()).body.result, {
    pendingSessionIds: ['chat'],
    prefillingSessionIds: [],
    generatingSessionIds: [],
  });

  // stream start -> prefill
  ctx.emit('agent/assistant-stream', {agent, frame: {type: 'start', attemptId: 'one'}});
  assert.deepEqual((await call()).body.result, {
    pendingSessionIds: [],
    prefillingSessionIds: ['chat'],
    generatingSessionIds: [],
  });

  // scheduler present & not admitting -> pending (queued)
  const drop = ctx.provide('modelScheduler', {
    activityStatus: () => ({directSessionIds: [], directGeneratingSessionIds: []}),
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual((await call()).body.result, {
    pendingSessionIds: ['chat'],
    prefillingSessionIds: [],
    generatingSessionIds: [],
  });
  await drop();
  assert.deepEqual((await call()).body.result, {
    pendingSessionIds: [],
    prefillingSessionIds: ['chat'],
    generatingSessionIds: [],
  });

  // reasoning delta -> generating
  ctx.emit('agent/assistant-stream', {
    agent,
    frame: {type: 'chunk', attemptId: 'one', chunk: {type: 'reasoning-delta', text: 'x'}},
  });
  assert.deepEqual((await call()).body.result, {
    pendingSessionIds: [],
    prefillingSessionIds: [],
    generatingSessionIds: ['chat'],
  });

  // stream end while agent is still running (tool execution) -> pending
  ctx.emit('agent/assistant-stream', {agent, frame: {type: 'end', attemptId: 'one'}});
  assert.deepEqual((await call()).body.result, {
    pendingSessionIds: ['chat'],
    prefillingSessionIds: [],
    generatingSessionIds: [],
  });

  // agent/status idle -> cleared
  ctx.emit('agent/status', {agent, status: 'idle'});
  assert.deepEqual((await call()).body.result, {
    pendingSessionIds: [],
    prefillingSessionIds: [],
    generatingSessionIds: [],
  });

  // session/event turn/start -> pending; turn/end -> cleared
  ctx.emit('session/event', {id: 'turn-chat'}, {type: 'turn/start'});
  assert.deepEqual((await call()).body.result.pendingSessionIds, ['turn-chat']);
  ctx.emit('session/event', {id: 'turn-chat'}, {type: 'turn/end'});
  assert.deepEqual((await call()).body.result.pendingSessionIds, []);

  // agent/disposed clears pending/active state
  ctx.emit('agent/status', {agent: {id: 'gone'}, status: 'running'});
  assert.deepEqual((await call()).body.result.pendingSessionIds, ['gone']);
  ctx.emit('agent/disposed', {agent: {id: 'gone'}});
  assert.deepEqual((await call()).body.result.pendingSessionIds, []);

  // HTTP security checks
  assert.equal((await call({headers: {}})).status, 401);
  assert.equal((await call({method: 'GET'})).status, 405);
  assert.equal((await call({
    headers: {authorization: 'Bearer ' + token, 'content-type': 'application/json', origin: 'http://other'},
  })).status, 403);
  assert.equal((await call({}, 'a'.repeat(1025))).status, 413);
  assert.equal((await call()).headers['Cache-Control'], 'no-store');
});
