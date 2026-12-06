# IntentFlow

IntentFlow is a dependency-free, offline query engine for preparing requests for
small language models. It predicts intent from a query and optional context,
suggests follow-up questions, expands the request into a ready-to-use prompt,
and adapts to explicit user feedback.

## Use

Run from the repository root with Python 3.9 or newer:

```sh
python -m intentflow analyze "Explain photosynthesis" \
  --context "I am preparing a lesson for children."
```

The command prints JSON containing the predicted intent, confidence, follow-up
queries, and expanded prompt. IntentFlow does not call a model or use a network
connection; pass the expanded prompt to your local language model.

Feedback is kept in memory unless a local store path is provided. Use the same
`--store` path for analysis and feedback to retain learning between runs:

```sh
python -m intentflow --store ~/.intentflow/feedback.json feedback \
  --query "Help me organize a weekend garden project" \
  --intent plan \
  --accept "Make a three-day garden schedule"
python -m intentflow --store ~/.intentflow/feedback.json analyze \
  "Help me organize a weekend garden project"
```

The Python API exposes the same behavior:

```python
from intentflow import IntentFlow

engine = IntentFlow(storage_path="feedback.json")
result = engine.analyze("Explain photosynthesis", context=["For a beginner"])
engine.learn(
    "Explain photosynthesis",
    intent="explain",
    accepted_suggestions=["Show a plant-cell diagram"],
)
```

## Tests

Run the standard-library tests with:

```sh
python -m unittest discover -s tests
```
