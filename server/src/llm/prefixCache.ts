/** Ollama's native count is optional on older servers/runners. No hit inference from timing. */
export function cacheMetrics(data: Record<string, unknown>): Record<string, number | boolean | null> {
  const total = data.prompt_eval_count, cached = data.prompt_eval_cached_count;
  const valid = typeof total === "number" && Number.isSafeInteger(total) && total >= 0 &&
    typeof cached === "number" && Number.isSafeInteger(cached) && cached >= 0 && cached <= total;
  return {
    ollama_cache_counter_available: valid,
    ollama_prompt_cached_tokens: valid ? cached : null,
    ollama_prompt_uncached_tokens: valid ? total - cached : null,
    ollama_prompt_cache_hit_pct: valid && total > 0 ? 100 * cached / total : null,
  };
}
