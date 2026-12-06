# F12 — Release preparation (NOT a release)

No v1.0 tag, binary, package or publication is created by this implementation PR.

Owner/PC agent must collect reproducible evidence for every CONSTRAINTS §11.7, §15, §19 and §20 condition, including real F01 CPU/CUDA model smoke, F02 migrations/backup/restore/permissions, F03–F08 module and data traceability, F09 real Streamlit UI, F10 actual end-to-end and OS packet observation, F11 independent benchmark and held-out adaptive/ablation experiments.

Release blockers: no project LICENSE selected by owner; incomplete transitive build-time lock and dependency security/license review; real device checks not run; safety/quality of 2B-generated suggestions not established; user acceptance not recorded. Local scripts cannot auto-approve or publish. Complete semantic version, CHANGELOG, model card, offline bundle and operator guide after evidence. Make a release-specific PR for owner review, not an automatic merge.

## Final checklist
- [ ] F01–F11 actual evidence and owner approval
- [ ] All mandatory scope controls verified, no prohibited behavior
- [ ] Windows model, CUDA/CPU, native tokenizer, memory, latency and packet capture
- [ ] Unit/contract/integration tests, branch coverage >= 80% for core modules
- [ ] Threat model, prompt injection tests, OS local-data ACL, export and deletion
- [ ] SQLite backup/restore, migration rollback and operator recovery
- [ ] Independent Turkish evaluation and real task/typing-time study
- [ ] Reproducible wheel manifest, package/build pin set, licensing and vulnerability review
- [ ] Owner-selected project LICENSE, model and third-party notices
- [ ] Owner signs release approval and only then creates v1.0
