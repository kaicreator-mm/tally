"""JSON-only invocation, isolated Python. No remote model loading or training."""
import hashlib
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from xmodel_ext.contracts import teacher_assisted_lora
from xmodel_ext.data.quality import parse_fit, assess


def process(action, raw):
    if action == "screen-fit":
        report, rows = assess(parse_fit(raw), "translation",
                              source_sha256=hashlib.sha256(raw).hexdigest())
        return {"report": report, "rows": rows}
    if action == "recipe":
        recipe = teacher_assisted_lora()
        return {"parameters": recipe.resolve_parameters(json.loads(raw)),
                "stages": recipe.order, "id": recipe.identity,
                "training_authorized": False}
    raise ValueError("unsupported operation")


if __name__ == "__main__":
    print(json.dumps(process(sys.argv[1], sys.stdin.buffer.read()), allow_nan=False))
