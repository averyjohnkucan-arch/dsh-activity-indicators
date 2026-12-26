/** Transient phases only: no prompts, tokens, or history are stored. */
export class Activity {
  attempts = new Map();
  running = new Set();

  markRunning(sessionId) {
    if (!sessionId) return;
    this.running.add(sessionId);
  }

  frame(sessionId, frame) {
    if (frame.type === 'start') {
      this.attempts.set(sessionId, {id: frame.attemptId, phase: 'prefill'});
      return;
    }
    const current = this.attempts.get(sessionId);
    if (current && current.id !== frame.attemptId) return;
    if (frame.type === 'end') {
      this.attempts.delete(sessionId);
      return;
    }
    if (frame.type === 'chunk') {
      const chunk = frame.chunk;
      const output = (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta')
        ? typeof chunk.text === 'string' && chunk.text.length > 0
        : chunk.type === 'tool-call-delta' && (
          (typeof chunk.argumentsDelta === 'string' && chunk.argumentsDelta.length > 0) ||
          (typeof chunk.name === 'string' && chunk.name.length > 0)
        );
      if (chunk.type === 'finish') this.attempts.delete(sessionId);
      else if (output) this.attempts.set(sessionId, {id: frame.attemptId, phase: 'generating'});
    }
  }

  clear(sessionId) {
    this.attempts.delete(sessionId);
    this.running.delete(sessionId);
  }

  clearAll() {
    this.attempts.clear();
    this.running.clear();
  }

  snapshot(scheduled) {
    const admitted = scheduled ? new Set(scheduled.directSessionIds) : undefined;
    const pending = new Set();
    const prefilling = new Set();
    const generating = new Set();

    for (const [id, attempt] of this.attempts) {
      if (admitted && !admitted.has(id)) {
        pending.add(id);
        continue;
      }
      (attempt.phase === 'generating' ? generating : prefilling).add(id);
    }

    // A plugin enabled during an existing stream can use the scheduler's
    // current token evidence until its first observed output frame arrives.
    for (const id of scheduled?.directGeneratingSessionIds ?? []) {
      if (!this.attempts.has(id) && admitted.has(id)) generating.add(id);
    }

    // Running sessions without an active admitted stream (e.g. tool execution
    // between LLM calls, turn startup, or queued before admission) are pending.
    for (const id of this.running) {
      if (!generating.has(id) && !prefilling.has(id)) pending.add(id);
    }

    for (const id of scheduled?.queuedSessionIds ?? []) {
      if (!generating.has(id) && !prefilling.has(id)) pending.add(id);
    }

    return {
      pendingSessionIds: [...pending].sort(),
      prefillingSessionIds: [...prefilling].sort(),
      generatingSessionIds: [...generating].sort(),
    };
  }
}
