"""F11 ranking ablation on a real generated benchmark report.
Synthetic target-driven selections, not actual user feedback.
"""
import argparse
import json
from pathlib import Path
from statistics import mean
from acpqe.contracts import ContextSnapshot, IntentResult, CandidateQuery, digest
from acpqe.adaptive_ranking import rank
from acpqe.behavioral_learning import summarize
from benchmarks.run import score


def evaluate(report):
    rows=report["rows"]
    if len(rows)<4:
        raise ValueError("MINIMUM_FOUR_SCENARIOS")
    split=len(rows)//2
    train,held=rows[:split],rows[split:]
    events=[]
    for r in train:
        for card in r["acpqe"]["cards"]:
            events.append({"event_type":"impression","intent":card["intent"]})
            if card["intent"]==r["target_intent"]:
                events.append({"event_type":"click","intent":card["intent"]})
    stats=summarize(events)
    results=[]
    for r in held:
        a=r["acpqe"]
        if a["status"]!="complete" or len(a["cards"])!=3 or not a["context_snapshot"] or not a["intent_result"]:
            results.append({"target":r["target_intent"],"baseline":score([],r["target_intent"]),
                "adaptive":score([],r["target_intent"]),"status":"generation_failed"})
            continue
        snapshot=ContextSnapshot(**a["context_snapshot"])
        intent=IntentResult(**a["intent_result"])
        cards=[CandidateQuery(c["id"],c["label"],c["intent"],c["source"]) for c in a["cards"]]
        baseline=[c.candidate.intent for c in rank(cards,snapshot,intent,{})]
        adaptive=[c.candidate.intent for c in rank(cards,snapshot,intent,stats)]
        results.append({"target":r["target_intent"],"baseline":score(baseline,r["target_intent"]),
                        "adaptive":score(adaptive,r["target_intent"]),"baseline_order":baseline,
                        "adaptive_order":adaptive,"status":"ranked"})
    return {"kind":"synthetic_train_heldout_ranking_ablation","train_count":len(train),"heldout_count":len(held),
        "stats":stats,"baseline_mrr":mean(r["baseline"]["rr"] for r in results),
        "adaptive_mrr":mean(r["adaptive"]["rr"] for r in results),"rows":results,
        "limits":"Synthetic target-driven selections, not human feedback or established user benefit."}


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--report",type=Path,required=True)
    args=p.parse_args()
    raw=args.report.read_text(encoding="utf-8-sig")
    result=evaluate(json.loads(raw))
    result["input_report_sha256"]=digest(raw)
    print(json.dumps(result,ensure_ascii=False,indent=2))


if __name__=="__main__":
    main()
