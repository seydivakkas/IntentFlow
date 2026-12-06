# F03 — Adaptive Context Compression & Budget Management

M01 extractive.v2 replaces prefix-only truncation. No additional inference call, model, dependency, external RAG or schema migration. CONSTRAINTS §5.1, §8, §10, §11, §16 and §17 unchanged.

## Pipeline
1. Preserve explicit current-user constraint sentences using conservative Turkish/English lexical cues. Never silently remove a detected constraint to fit the budget. If mandatory material cannot fit, raise a clear local error.
2. Preserve task beginning, prioritize tail and relevant user sentences. Resolve referential follow-ups with recent same-conversation excerpts.
3. Select relevant answer excerpts and unresolved cues; remove exact normalized duplicate sentences. Assistant claims remain unverified excerpts, not facts.
4. Fit actual tokenized inference envelopes including system instructions, retry, ChatML, wrapper and reserved generation budget. Existing 1200-token snapshot cap is an upper bound, not a guaranteed size. On main use intent/suggestion envelopes; when the separate joint FOLLOW_UP template is present, use joint envelope.
5. Keep versioned JSON summary, source IDs, truncation and hash; original messages stay in SQLite. M05 repacks whole optional fields and never cuts JSON or recognized protected constraints.

## Limits
This is extractive/lexical compression, not semantic summarization or reliable constraint understanding. Unknown, implicit, contradictory or very long constraints may be missed or rejected. No external model or embedding. Full prompt still must fit the first answer call. The answer excerpts are not proof of factual correctness. Current 1200 cap and ranking rules are design choices, not measured optima. A failed suggestion/expansion is preferable to claiming all goals preserved. Older snapshots cannot recover already-truncated source text without rebuilding from SQLite. The existing public ContextSnapshot fields are unchanged; summary has additive keys. The separate #7 UI and #8 model/two-call PRs are not merged by this change; after merging them run joint envelope integration tests and resolve any conflicts.

## Acceptance
Run python -m unittest discover -s tests -v. Test long 1500-token query plus 2500-token answer with actual Qwen tokenizer, tail constraints, reference resolution, retry envelope, Turkish Unicode, malformed/oversize input, expansion and whole-turn SQLite trace. Compare prefix baseline with extractive.v2 on the same real scenarios (constraint retention, suggestion relevance, context tokens, p95 latency). Measure actual model tokens and quality on PC; no synthetic model results count as real acceptance. F03 actual acceptance remains pending.
