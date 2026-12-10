# Studio runtime profiles — proposed ADR / F01 F09 F10

Scope: Studio development branch only; official Python 2B acceptance unchanged. CONSTRAINTS §§3, 5, 9–12, 16–18. No new model, runtime dependency, remote call or official acceptance change.

Presets (fast/balanced/quality) are explicit user-selected atomic config patches validated by existing backend. Automatic GPU layers: -1 omits num_gpu, delegates actual placement to Ollama's scheduler; no invented hardware-aware layer count or automatic model switch. The custom manual setting remains available. 3072/4096/6144 contexts are experimental, not measured performance guarantees. Profile identity derived from exact values; manual edits return to custom. Native GGUF Studio adapter is unavailable, no claim of GGUF GPU support.

For named Ollama text profiles history is pruned in complete unpinned pairs to estimated token budget; oversized current query/pinned context explicitly fails. Existing character limit logic is retained; context estimation is UTF-8 heuristic, not actual tokenizer. Output cap is bounded by remaining estimated context; structured output reservation is not silently reduced. Image context cost unknown and bypasses text estimate. No per-turn silent profile switch. GPU memory budget is advisory, not an enforced allocation cap.

GET /v1/runtime/performance: real /api/ps memory observations and optional fixed-argument nvidia-smi sample, timestamp, actual stored call summaries grouped by config/model/stage. Memory proportions are not layer proportions, GPU utilization or measured peak. Missing evidence stays null. NVIDIA total usage includes other processes. UI polls every 5 seconds only when panel mounted; no additional inference. Local DB reads capped at recent 2000 model runs, counts include refreshes/retries; no raw prompt/answer export.

## RTX 4070 model comparison protocol
Install or import local Qwen3.5-2B/4B using an approved offline preparation process, then select exact installed model via Model page. No automatic pull. Run same at least 30 test questions per model/profile, same seed, sampling, token caps, and quantization where comparable; new conversation per scenario, cold runs separately from warm runs. Record actual placement from /api/ps, device memory via nvidia-smi, TTFT, answer latency and joint follow_up latency, decode tokens/sec, retry/fallback rates and blinded card relevance. System panel "Tüm kayıtlı modeller" shows observational comparison, not controlled benchmark; group by config hash and stage. Report actual measured values only. Do not claim 2B vs 4B quality or speed without evidence.

## Verification
Fixture tests cover profiles, validation, estimates, null data and group separation. CI and real device acceptance pending. Do not merge solely based on source changes. No automatic merge.

## Opt-in paired benchmark CLI

Use a disposable Studio database and close other clients. The script requires a JSON array of at least 30 distinct questions and exact installed model tags. It changes the local configuration, creates consent=false conversations (retained locally), records native metrics and observed memory, then restores original config in finally; it cannot restore transient GPU residency. Run only with explicit --confirm-local-writes. No external API or downloads. First sequence turn excluded from the summary but not guaranteed cold; failures retained. Use identical quantization and independently evaluate suggestion relevance. Example:

`python scripts/studio_model_benchmark.py --model-2b qwen3.5:2b --model-4b qwen3.5:4b --queries local_queries.json --profile balanced --output local_data/model_benchmark.json --confirm-local-writes`

The tags above are examples, not verified installed models. Script uses localhost port 8000. No real device benchmark has run. Note: the output allowance is bounded by preset caps; under valid preset inequalities the full reserved cap is normally available. Dynamic behavior is history selection and rejection of oversized protected input, not a new content-based response-length estimator.
