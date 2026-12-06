CREATE TABLE schema_versions(version INTEGER PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL);
CREATE TABLE conversations(id TEXT PRIMARY KEY, created_at TEXT NOT NULL, consent INTEGER NOT NULL CHECK(consent IN(0,1)), learning_epoch INTEGER NOT NULL DEFAULT 0);
CREATE TABLE config_snapshots(id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, redacted_config TEXT NOT NULL);
CREATE TABLE prompt_templates(id TEXT PRIMARY KEY, version TEXT NOT NULL UNIQUE, body TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE turns(id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    request_key TEXT NOT NULL, request_hash TEXT NOT NULL, created_at TEXT NOT NULL, error_code TEXT,
    status TEXT NOT NULL CHECK(status IN('processing','complete','suggestions_failed')),
    UNIQUE(conversation_id, request_key));
CREATE TABLE messages(id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK(role IN('user','assistant')),
    content TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(turn_id, role));
CREATE INDEX messages_conversation ON messages(conversation_id, created_at);
CREATE TABLE context_snapshots(id TEXT PRIMARY KEY, turn_id TEXT NOT NULL UNIQUE REFERENCES turns(id) ON DELETE CASCADE,
    source_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE, schema_version INTEGER NOT NULL,
    payload TEXT NOT NULL, hash TEXT NOT NULL, token_count INTEGER NOT NULL);
CREATE TABLE intent_predictions(id TEXT PRIMARY KEY, snapshot_id TEXT NOT NULL UNIQUE REFERENCES context_snapshots(id) ON DELETE CASCADE,
    schema_version INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE candidate_queries(id TEXT PRIMARY KEY, prediction_id TEXT NOT NULL REFERENCES intent_predictions(id) ON DELETE CASCADE,
    turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE, label TEXT NOT NULL, intent TEXT NOT NULL, source TEXT NOT NULL, schema_version INTEGER NOT NULL);
CREATE INDEX candidates_turn ON candidate_queries(turn_id);
CREATE TABLE ranking_results(id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL UNIQUE REFERENCES candidate_queries(id) ON DELETE CASCADE,
    score REAL NOT NULL CHECK(score BETWEEN 0 AND 1), rank INTEGER NOT NULL CHECK(rank BETWEEN 1 AND 3),
    features TEXT NOT NULL, schema_version INTEGER NOT NULL);
CREATE TABLE expanded_prompts(id TEXT PRIMARY KEY, turn_id TEXT NOT NULL UNIQUE REFERENCES turns(id) ON DELETE CASCADE,
    candidate_id TEXT NOT NULL REFERENCES candidate_queries(id) ON DELETE CASCADE,
    snapshot_id TEXT NOT NULL REFERENCES context_snapshots(id) ON DELETE CASCADE,
    template_id TEXT NOT NULL REFERENCES prompt_templates(id), payload TEXT NOT NULL, hash TEXT NOT NULL, token_count INTEGER NOT NULL);
CREATE TABLE model_runs(id TEXT PRIMARY KEY, turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
    config_id TEXT NOT NULL REFERENCES config_snapshots(id), stage TEXT NOT NULL,
    message_id TEXT REFERENCES messages(id) ON DELETE CASCADE, expanded_prompt_id TEXT REFERENCES expanded_prompts(id) ON DELETE CASCADE,
    metadata TEXT NOT NULL, output_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE behavior_events(id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    candidate_id TEXT NOT NULL REFERENCES candidate_queries(id) ON DELETE CASCADE, intent TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK(event_type IN('impression','click','like','dislike')), epoch INTEGER NOT NULL,
    schema_version INTEGER NOT NULL, created_at TEXT NOT NULL, UNIQUE(candidate_id, event_type, epoch));
CREATE INDEX behavior_scope ON behavior_events(conversation_id, epoch, intent);
CREATE TABLE feedback_events(id TEXT PRIMARY KEY, behavior_event_id TEXT NOT NULL UNIQUE REFERENCES behavior_events(id) ON DELETE CASCADE,
    rating INTEGER NOT NULL CHECK(rating IN(-1,1)), created_at TEXT NOT NULL);
CREATE TABLE audit_logs(id TEXT PRIMARY KEY, correlation_id TEXT NOT NULL, event_type TEXT NOT NULL, created_at TEXT NOT NULL,
    redacted_payload TEXT NOT NULL);
