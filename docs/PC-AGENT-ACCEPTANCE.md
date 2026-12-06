# Windows PC agent — all-phase local acceptance

This file is the user's requested handoff. Clone the merged implementation or explicitly check out the reviewed PR branch. Do not publish data, logs or weights. Read AGENTS.md, CONSTRAINTS.md, ADR/0004-deferred-real-device-acceptance.md, STATUS.md and every phases/Fxx.md before work.

## 0. Source integrity
- Confirm main contains PR #3 runtime, PR #4 audit fixes and PR #5 PowerShell automation (llm/acceptance.py, scripts/f01-windows.ps1).
- Check the F02–F09 sources and F10–F12 tooling exist. Do not assume a merge means acceptance.

## 1. Online provisioning only
Use x64 Native Tools PowerShell, Windows Python 3.11 x64, VS C++ tools, CMake, NVIDIA driver and CUDA Toolkit. Fix any package/build issues through a narrow PR. Qwen3.5-4B only; no alternative model or remote inference. Use a new bundle name (below: `qwen4b`) to keep any old 2B bundle and local data intact. Old configurations are rejected by model identity validation.

    powershell.exe -NoProfile -File .\scripts\f01-windows.ps1 -Action Prepare -Backend CUDA -Bundle qwen4b
    powershell.exe -NoProfile -File .\scripts\prepare-app.ps1 -Backend CUDA -Bundle qwen4b

The app provisioner copies the verified F01 wheels and installs separate pinned app dependencies with an offline hash lock. Verify wheel source provenance, dependency resolver, build-time lock and licenses on the actual machine. No fallback. If a prepare partially fails use a new explicit bundle label, not destructive cleanup. CPU can be explicitly selected with -Backend CPU.

## 2. Offline verification
Disconnect all external interfaces; start OS packet/connection observation (e.g. Pktmon/Wireshark plus process observation). Do not bypass native network evidence. Run F01 actual acceptance with the original bundle. The existing F01 script's f02_blocked=true denotes **real acceptance**, not whether code may be authored.

    powershell.exe -NoProfile -File .\scripts\f01-windows.ps1 -Action Accept -Backend CUDA -Bundle qwen4b -Runs 5

Then use the separate app environment (adjust bundle label if needed). From repo root:

    $python = '.\local_data\app\cuda-qwen4b\runtime\Scripts\python.exe'
    $config = '.\config.f01-cuda-qwen4b.local.json'
    & $python -m compileall -q acpqe backend memory frontend scripts benchmarks tests
    & $python -m unittest discover -s tests -v
    & $python -m backend.run --config $config

In another local PowerShell with the same environment and config:

    & $python -m frontend.run --config $config

Open http://127.0.0.1:8501 manually. Test real conversation, 3 cards, click, expanded prompt and new response, persistence across restart, stale/duplicate card requests, explicit consent, ranking changes, reset, export and delete, and browser network requests. No unsafe markdown/remote assets should load.

In another terminal while only the API owns the model:

    & $python -m scripts.e2e_acceptance --config $config

Keep stdout/exit status and packet-capture evidence locally under local_data. E2E runner is real API only; verifies two turns, trace, idempotency, stale rejection, click event and reset, then removes its synthetic conversation. It does not prove UI rendering or native isolation by itself.

## 3. F11 benchmark
Stop both API and UI before loading the model in the benchmark process; avoid simultaneous GPU model copies.

    & $python -m benchmarks.run --config $config --limit 12 | Set-Content -Encoding UTF8 .\local_data\benchmark-report.json
    & $python -m benchmarks.ablation --report .\local_data\benchmark-report.json

Initial dataset is explicitly synthetic, not an independently human-labelled gold set. Capture actual results. Extend held-out evaluation and context/ranking ablations, including consent-controlled behavior adaptation and manual prompt-writing time. Never turn illustrative or mock metrics into measured results.

## 4. Review and repair
- Diagnose all nonzero results and record the exact command, environment, source commit, model SHA, config hash and error.
- Unit tests use test-only fixtures; successful tests are not real inference proof.
- Verify Windows ACL (user-only local_data), bounded database/export, backup/restore, token and native runtime, privacy and security. Add missing checks via PR, not direct main edits.
- If backend/Streamlit fails due to Python audit guard, resolve locally without weakening external-network constraints. Check actual loopback and browser behavior; do not disable the guard to claim success.
- F01–F12 acceptance statuses remain pending until reviewed evidence. See docs/F12-RELEASE-GATE.md. Do not tag or publish v1.0.
