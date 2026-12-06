"""F11 starter benchmark; actual local runs, no invented scores or user-behavior claims."""
import argparse
from dataclasses import replace
import json
import math
from pathlib import Path
from statistics import mean
import time
from uuid import uuid4
from acpqe.contracts import INTENTS, strict_json, digest, json_text, ContextSnapshot, IntentResult, CandidateQuery
from acpqe.templates import ANSWER,SUGGESTIONS,fill_labels
from acpqe.adaptive_ranking import rank
from backend.service import Service
from llm import Settings,LocalModel,FoundationError
from llm.offline import install_guard
from memory.database import Database


def score(labels,target):
    if target not in labels:
        return {"hit_at_3":0,"rr":0.0}
    return {"hit_at_3":1,"rr":1/(labels.index(target)+1)}


def basic(model,query,answer):
    rows=[{"role":"system","content":fill_labels(SUGGESTIONS[1],INTENTS)},
          {"role":"user","content":json_text({"current_query":query,"answer":answer})}]
    result=model.generate(rows,purpose="suggestions")
    try:
        values=strict_json(result.text)
        if not isinstance(values,list) or len(values)!=3 or len({x["intent"] for x in values})!=3 or any(set(x)!={"label","intent"} or x["intent"] not in INTENTS or not isinstance(x["label"],str) for x in values):
            return [],result.metrics
        return [x["intent"] for x in values],result.metrics
    except (ValueError,TypeError,KeyError):
        return [],result.metrics


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--config",type=Path,required=True)
    p.add_argument("--limit",type=int,default=12)
    args=p.parse_args()
    install_guard()
    config=args.config.absolute()
    settings=Settings.load(config)
    if not 1<=args.limit<=100:
        p.error("limit must be 1..100")
    dataset=Path(__file__).with_name("scenarios.json")
    raw=dataset.read_text(encoding="utf-8")
    data=json.loads(raw)
    # Synthetic benchmark database distinct from user's conversations.
    settings=replace(settings,DB_PATH="local_data/benchmark-"+uuid4().hex+".sqlite3")
    rows=[]
    with LocalModel(settings,config.parent) as model:
        service=Service(Database(config.parent,settings),model,settings)
        for scenario in data["scenarios"][:args.limit]:
            query=scenario["query"]
            start=time.perf_counter()
            plain=model.generate([{"role":"system","content":ANSWER[1]},{"role":"user","content":query}])
            answer_ms=(time.perf_counter()-start)*1000
            start=time.perf_counter()
            simple,basic_metrics=basic(model,query,plain.text)
            basic_ms=(time.perf_counter()-start)*1000+answer_ms
            cid=service.create(False)["id"]
            start=time.perf_counter()
            turn=service.turn(cid,uuid4().hex,query=query)
            pipeline_ms=(time.perf_counter()-start)*1000
            trace=service.export(cid)
            cards=turn["suggestions"]
            labels=[c["intent"] for c in cards]
            selected=next((c for c in cards if c["intent"]==scenario["target_intent"]),None)
            follow=None
            if selected:
                follow=service.turn(cid,uuid4().hex,suggestion_id=selected["id"])
            # Gold intent is a synthetic, predeclared expected label; click is simulated by
            # this harness (learning disabled), not a real human selection.
            rows.append({"query":query,"target_intent":scenario["target_intent"],
                "plain_answer_metrics":plain.metrics,"plain_answer_latency_ms":answer_ms,
                "simple":{**score(simple,scenario["target_intent"]),"intents":simple,"latency_ms":basic_ms,"metrics":basic_metrics},
                "acpqe":{**score(labels,scenario["target_intent"]),"intents":labels,"latency_ms":pipeline_ms,
                    "status":turn["status"],"cards":cards,"model_runs":turn["model_runs"],
                    "context_snapshot":json.loads(trace["context_snapshots"][0]["payload"]) if trace["context_snapshots"] else None,
                    "intent_result":json.loads(trace["intent_predictions"][0]["payload"]) if trace["intent_predictions"] else None},
                "synthetic_followup":{"manual_prompt_chars":len(scenario["manual_followup"]),
                    "selection_found":selected is not None,
                    "clicked_label_chars":len(selected["label"]) if selected else None,
                    "expanded_prompt_chars":len(follow["expanded_prompt"]["text"]) if follow and follow["expanded_prompt"] else None,
                    "actual_typing_time_measured":False,"followup_status":follow["status"] if follow else None}})
    if not rows:
        raise RuntimeError("NO_SCENARIOS")
    def aggregate(key):
        values=[r[key] for r in rows]
        times=sorted(r["latency_ms"] for r in values)
        return {"n":len(values),"hit_at_3":mean(r["hit_at_3"] for r in values),"mrr":mean(r["rr"] for r in values),
                "p95_latency_ms":times[math.ceil(.95*len(times))-1]}
    report={"schema_version":1,"dataset_kind":data["kind"],"dataset_sha256":digest(raw),
        "model_checksum":settings.MODEL_CHECKSUM,"config_hash":settings.config_hash,
        "simple":aggregate("simple"),"acpqe":aggregate("acpqe"),"rows":rows,
        "limitations":["Synthetic target intents, not human-labelled gold or measured typing time.",
            "Simple baseline compares answer + one candidate call; ACPQE includes context, intent and ranking.",
            "Run benchmarks.ablation for controlled synthetic train/held-out ranking ablation. Real user adaptation and context-only ablation remain separate experiments.",
            "No publication or real acceptance is implied by this report."]}
    print(json.dumps(report,ensure_ascii=False,indent=2))
    return 0


if __name__=="__main__":
    raise SystemExit(main())
