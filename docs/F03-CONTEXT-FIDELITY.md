# F03 — Constraint Preservation & Context Fidelity
## Scope
Within M01 and M05 only; no new core module, model, inference call, external dependency or database migration. CONSTRAINTS §§5.1, 5.5, 7, 10, 11 and 16 are unchanged. This change depends on PR #9 (extractive.v2).

## Behavior
- Detect explicit constraints in the current user message using the same lexical rule as compression. Compare the complete ordered, deduplicated list against the packed context. Missing/altered/extra detected constraints cause a local PipelineError.
- Validate all selected query, answer and history excerpts as source units or prefixes of source units. Validate historical message IDs and roles. This is an extractive check, not a semantic fact check.
- Persist fidelity.v1 in the existing ContextSnapshot JSON payload. It is NOT added to the model input. Record protected field and summary SHA-256, unique-unit exact recall, first query unit retention, detected constraint counts, selected history count and original current-turn vs packed-context token delta using the supplied runtime tokenizer.
- For M05, verify snapshot checksum and protected field signature before fitting; optional history/answer/behavior may be removed, but selected current query and detected constraints cannot change. Old snapshots with no fidelity field remain readable, but historical omissions cannot be reconstructed. Hashes detect ordinary inconsistency, not a malicious actor who can rewrite both data and hashes.

## Metrics
Constraint recall = retained / detected; null when no constraint was detected. A successful guard records 1.0 for detected constraints only; this is not recall against all possible natural-language constraints. Exact unique source-unit recall counts full sentences/lines; clipped prefixes do not count. First query unit is a proxy, not verified task completeness. Token delta compares raw current-turn token counts with serialized packed context including history and JSON, not entire inference envelopes or measured latency. Negative savings are legitimate. Semantic fidelity and downstream model compliance remain explicitly unmeasured.

## Evidence and next acceptance
10 isolated stdlib tests ran in the local container using a byte-count fixture (not Qwen tokenizer). Both new files must have matching Git blob hashes to establish the tested source. Additional M01/M05 integration regression is authored; the full suite, native tokenizer, model inference, and UI acceptance have not run here. PC agent must evaluate implicit/contradictory constraints, older-turn constraints, long inputs, answer-prefix negation, actual tokenizer and downstream compliance, and compare the same cases before/after compression. Do not present text retention as semantic correctness or release readiness.

## Integration order
Merge PR #9 first; retarget this dependent PR to main and resolve any conflicts with #7 UI and #8 model/two-call changes. Do not automatically merge or change model scope.
