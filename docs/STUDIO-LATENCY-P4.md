# Studio latency — P4 / P7 / P8 telemetry

Base: Studio TypeScript branch `bd8a3014`. Reported timings are external and not reproduced. No Python or model acceptance contract change.

- A schema-valid partial candidate set may be completed using the existing Turkish contextual fallback before a second inference. If zero candidates survive or completion fails, one retry remains. Safety, distinct intents, exclusions and token limits are retained; extra-key candidate objects are no longer salvaged. Fallback is explicitly identified by source. No raw prompts or validation text are added to metrics.
- Candidate run metrics record attempt, first validation code, outcome and valid/fallback counts when applicable. The existing service persists generation metrics in SQLite. Runtime errors before a generation result remain in existing audit paths.
- Ollama chat uses `keep_alive: 30m`; this is a fixed experimental policy, can retain VRAM while idle. `num_gpu` was already sent for nonnegative N_GPU_LAYERS; -1 omits the option for auto placement. Requested settings are not proof of actual placement. Native durations (ms) and decode rate are separate from E2E metrics; missing native durations are null.
- Do not change N_CTX alone: context + response budget must fit. Compare 4096 and 3072 only with corresponding valid budgets, on a locally installed supported general-purpose model, with identical scenarios, warmed and cold runs separated. Use `ollama ps` and GPU monitoring for actual placement. Model selection remains explicit; 9.2B is development-only, not official 2B acceptance. PR #8 has separate proposed 4B acceptance changes.
- Report per-stage median/p95, sample size, retry count, fallback rate and quality. p95 with 14 turns is unstable; run at least 30 comparable turns per configuration. Compare accepted-card relevance and diversity, not just speed. Do not claim a 10s saving without measurement.
- SSE, joint M02/M03, mutex lifetime and context compression remain separate integration work. This patch changes neither endpoint contracts nor model identity. The current container cannot clone due to DNS; new tests have not been executed.

## Read-only measurement command

Run from repository root: `python scripts/studio_latency_report.py local_data/intentflow.sqlite3` (or pass the actual DB path). Optional `--since` filters by stored ISO timestamp. Groups by config/provider/model/stage; each metric has n, median and nearest-rank p95. Missing timing data is not zero. Includes refresh calls and excludes failed calls never persisted, so this is not a turn-wall-clock benchmark or unbiased retry rate. Review outcome counters with actual accepted cards. No prompt or answer text exported.
