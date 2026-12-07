# F03/F09 — Context Strategy Manager (strategy.v1)

Depends on PR #11. Profiles are validated presets of the existing ContextPolicy, not separate algorithms or models. M01 continues to use exact token budgeting and M05 retains original snapshot integrity. No new dependencies, model calls, DB migration, external requests or core modules. CONSTRAINTS unchanged.

| Profile | Mode | Adaptive floor | Hard policy ceiling | Priority | Older messages |
|---|---|---:|---:|---|---:|
| fast | adaptive | 128 | 512 | answer | 2 |
| balanced | adaptive | 256 | 900 | answer | 6 |
| fidelity | fixed | n/a (stored 512) | 1200 | history | 12 |
| custom | fixed/adaptive | user chosen | user chosen (128–1200) | user chosen | 0–12 |

These values are design defaults, not benchmark optima. Actual runtime ceiling may be lower. Mandatory constraint preservation and full inference envelope validation apply in every profile; failure is explicit if protected content cannot fit. A larger budget does not guarantee greater semantic fidelity, and history-first may displace answer excerpts. Named profiles cannot be relabeled with modified numeric values: use custom. Legacy requests omit strategy, retain the former default and identical request hash; API excludes absent strategy. Fixed mode ignores the adaptive floor.

Streamlit context_settings.py selects a profile, previews preset values, supports custom editing, applies on explicit submit and resets to the existing legacy default. Choice remains session-local. Model settings, first-answer budget and previously stored snapshots do not change. New turn requests include full validated policy and strategy name. SQLite snapshot metadata records the applied values plus strategy version; it is not sent to the model. The evidence panel shows the recorded profile, not the current draft. Old records remain readable.

## Acceptance
Seven isolated pure Python profile tests and compile checks executed locally for context_policy.py and test_context_strategy.py. Exact Git blob hashes must match. Two additional fixture-only M01/service integration regressions were authored; full suite, native tokenizer, real inference and browser were not executed. Benchmark speed/quality across same scenarios before recommending a preset. PR #7 Studio P08/P02, PR #8 two-call pipeline and prior #9–#11 remain pending integration. Retarget after predecessor merge; don't automatically merge or expand model scope.
