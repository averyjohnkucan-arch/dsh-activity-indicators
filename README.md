# DSH Activity Indicators

See which conversation is queued/pending, prefilling its prompt, or actively generating output — even while another chat is open. Built for **DeepSeek Harness 0.4.0-alpha.1+** (Cordis 4.2, version-agnostic `engines.dsh: "*"`) using only official DSH UI slots and semantic `--dsw-alias-*` CSS tokens.

| Phase | Indicator | Meaning |
| --- | --- | --- |
| **Pending** | Muted grey slow pulse/ring (`var(--dsw-alias-label-quaternary, var(--dsw-alias-label-tertiary))`) | Queued for GPU/scheduler admission, turn starting, or executing tools between model calls |
| **Prefill** | Tertiary grey fast spinner (`var(--dsw-alias-label-tertiary)`) | Admitted model call waiting for the first output token |
| **Generating** | Blue fast spinner (`var(--dsw-alias-status-info, #579bff)`) | Streaming text, reasoning, or tool-call output deltas |
| **Idle / settled** | Native DSH status | Finished, cancelled, awaiting approval, or idle |

Blue persists until the model finishes its call, including temporary gaps between chunks. When a stream finishes while the agent is still running (for example, executing a tool call before the next LLM turn), the indicator transitions back to **pending** until `turn/end` or the next model call starts (**prefill**). Active subagent phases roll up through their ancestor chats with precedence **generating > prefill > pending**; an ordinary chat fork does not affect its parent. Reduced-motion preferences (`prefers-reduced-motion: reduce`) preserve the semantic phase colours and disable animation.

## Install and test

In **Plugins → Add plugin**, enter:

```text
https://github.com/averyjohnkucan-arch/dsh-activity-indicators
```

Enable the bundle, restart DSH, and reload the browser page. Use Node 22.19 or newer. No build step is needed for a GitHub installation: `client.js` is committed.

For local installation, add the packaged `.tgz` through the same installer or run:

```sh
dsh plugin --profile web add link:/absolute/path/dsh-activity-indicators
```

Open two chats and submit work in both. With DSH Model Scheduler installed, the queued chat shows muted grey pulsing **pending**; the admitted chat becomes fast steady grey **prefill** before its first token, then fast blue **generating** while streaming output, and returns to muted grey **pending** during tool execution between calls. Stop a request and verify its indicator clears. Disable this plugin to restore the native DSH indicators.

## Architecture and compatibility

- **Official DSH 0.4.0-alpha.1 slot integration**: Registers in `sidebar.workspaces.session.row.action` with `order: 1100` so it layers cleanly after `dsh-model-scheduler` (`order: 1000`). No copied upstream JSX or brittle CSS-module hashes.
- **DSH-native styling**: Targets `[data-state="ongoing"]` (DSH 0.4.0 `StateDot` CSS spinner) and `svg[data-state="ongoing"]` using semantic neutral/blue tokens (`--dsw-alias-label-quaternary`, `--dsw-alias-label-tertiary`, `--dsw-alias-status-info`).
- **Host lifecycle tracking**: Subscribes to `agent/status`, `agent/assistant-stream`, `agent/disposed`, and `session/event` (`turn/start`, `turn/end`) with optional `modelScheduler` injection. No prompts, tokens, or history are stored.
- **Authenticated read-only polling**: The browser polls once every 250 ms while visible using a per-instance bearer token; failed polls or hidden tabs clear phase styling.

## Development

```sh
npm ci
npm run build
npm run check
npm test
npm pack
```

Tests cover all 3 phases (`pending`, `prefill`, `generating`), tool-wait transitions (`generating` → `pending` → `prefill`), empty versus non-empty token deltas, reasoning and tool-call deltas, scheduler admission and queuing, cancellation/disposal cleanup, Cordis lifecycle and HTTP authentication, nested subagent parent rollup precedence, fork non-propagation, and rendered client CSS including `prefers-reduced-motion`.
