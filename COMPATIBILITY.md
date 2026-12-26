# DSH compatibility — 0.2.0

Reviewed against DSH **0.4.0-alpha.1** and Cordis **4.2** (`engines.dsh: "*"`, `peerDependencies: { "@deepseek-ai/cordis": "*" }`).

- Removed the legacy `0.2.1-rc.2` copied `SubagentHeaderLineage` JSX and hardcoded `ZKlsPq_*` CSS-module hashes.
- Uses only official DSH `0.4.0-alpha.1` UI slot `sidebar.workspaces.session.row.action` (`order: 1100`, layered cleanly after `dsh-model-scheduler`) and semantic `--dsw-alias-*` CSS tokens.
- Supports both DSH `0.4.0-alpha.1` CSS-driven `StateDot` (`[data-state="ongoing"]`) and SVG-based `svg[data-state="ongoing"]` indicators.
- Tracks three distinct phases (`pending`, `prefill`, `generating`) across `agent/status`, `session/event` (`turn/start`, `turn/end`), `agent/assistant-stream`, `agent/disposed`, and optional `modelScheduler` admission.
