"""F10 real API cycle; run against the actual local Qwen backend, never a mock."""
import argparse
import json
import time
from pathlib import Path
from uuid import uuid4
from backend.client import Client, LocalAPIError
from llm.config import Settings, MODEL_ID
from llm.offline import install_guard


def require(condition, name):
    if not condition:
        raise RuntimeError(name)


def verify_turn(turn, settings):
    require(turn["status"]=="complete","TURN_NOT_COMPLETE")
    require([m["role"] for m in turn["messages"]]==["user","assistant"],"MESSAGE_PAIR_INVALID")
    require(bool(turn["messages"][1]["content"].strip()),"EMPTY_REAL_ANSWER")
    cards=turn["suggestions"]
    require(len(cards)==3 and len({c["id"] for c in cards})==3 and len({c["intent"] for c in cards})==3,"THREE_DISTINCT_REQUIRED")
    require([c["rank"] for c in cards]==[1,2,3] and all(0<=c["score"]<=1 for c in cards),"RANK_INVALID")
    runs=turn["model_runs"]
    stages = [r["stage"] for r in runs]
    require(stages in (["answer","follow_up"], ["answer","follow_up","follow_up_retry"]),
            "UNEXPECTED_MODEL_CALL_SEQUENCE")
    for run in runs:
        m=run["metadata"]
        require(m["model"]==MODEL_ID and m["sha256"]==settings.MODEL_CHECKSUM and m["config_hash"]==settings.config_hash,"MODEL_IDENTITY_INVALID")
        require(m["prompt_tokens"]>0 and m["completion_tokens"]>0 and m["total_tokens"]==m["prompt_tokens"]+m["completion_tokens"],"TOKEN_ACCOUNTING_INVALID")
        require(m["latency_ms"]>=0 and m["peak_rss_bytes_sampled"]>0 and m["blocked_python_network_attempts"]==0,"METRICS_INVALID")
    return cards


def run(api, settings):
    cid=None
    try:
        health=api.call("GET","/v1/health")
        require(health["model"]==settings.MODEL_VERSION and health["config_hash"]==settings.config_hash,"WRONG_BACKEND_CONFIG")
        cid=api.call("POST","/v1/conversations",{"consent":True})["id"]
        key=uuid4().hex
        body={"query":"İkili arama algoritmasını Türkçe sade şekilde açıkla.","request_key":key}
        start=time.perf_counter()
        first=api.call("POST",f"/v1/conversations/{cid}/messages",body)
        cards=verify_turn(first,settings)
        repeat=api.call("POST",f"/v1/conversations/{cid}/messages",body)
        require(first==repeat,"IDEMPOTENCY_FAILED")
        sid=cards[0]["id"]
        selected=api.call("POST",f"/v1/conversations/{cid}/suggestions/{sid}/execute",{"request_key":uuid4().hex})
        verify_turn(selected,settings)
        p=selected["expanded_prompt"]
        require(p and cards[0]["label"] in p["text"] and p["token_count"]<=settings.MAX_PROMPT_TOKENS,"EXPANSION_INVALID")
        try:
            api.call("POST",f"/v1/conversations/{cid}/suggestions/{sid}/execute",{"request_key":uuid4().hex})
        except LocalAPIError as e:
            require(str(e)=="STALE_SUGGESTION","UNEXPECTED_STALE_ERROR")
        else:
            raise RuntimeError("STALE_SUGGESTION_ACCEPTED")
        export=api.call("GET",f"/v1/conversations/{cid}/export")
        require(len(export["turns"])==2,"TURN_COUNT_INVALID")
        require(any(e["event_type"]=="click" and e["candidate_id"]==sid for e in export["behavior_events"]),"CLICK_EVENT_MISSING")
        reset=api.call("POST",f"/v1/conversations/{cid}/learning/reset",{"consent":True})
        require(reset["learning_epoch"]==1,"LEARNING_RESET_FAILED")
        return {"automated_checks_passed":True,"real_model_turns":2,
            "elapsed_ms":round((time.perf_counter()-start)*1000,3),
            "initial_turn":first,"follow_up_turn":selected,
            "manual_acceptance":["Inspect actual Turkish answers and intent relevance",
                "Verify Streamlit click flow in a browser", "Inspect OS outbound packet capture",
                "Verify native CUDA offload, memory, licenses and dependency locks"]}
    finally:
        if cid:
            api.call("DELETE",f"/v1/conversations/{cid}")


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--config",type=Path,required=True)
    args=p.parse_args()
    install_guard()
    settings=Settings.load(args.config)
    try:
        report=run(Client(settings.BIND_PORT),settings)
    except Exception as exc:
        print(json.dumps({"automated_checks_passed":False,"error_type":type(exc).__name__,"real_acceptance":"pending"},ensure_ascii=False))
        return 1
    report["real_acceptance"]="pending_owner_review"
    print(json.dumps(report,ensure_ascii=False,indent=2))
    return 0


if __name__=="__main__":
    raise SystemExit(main())
