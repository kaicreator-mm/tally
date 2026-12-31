"""JSON-only invocation, isolated Python. No remote model loading or training."""
from dataclasses import asdict
import hashlib
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from xmodel_ext.contracts import teacher_assisted_lora, ModelArtifact, EvaluationReport, loads
from xmodel_ext.data.quality import parse_fit, assess


def process(action, raw):
    if action in ("cpu-fit", "score-dev"):
        from model_cpu import run, rescore
        return run(raw) if action == "cpu-fit" else rescore(raw)
    if action == "check-seeds":
        from batch import check_seeds
        return check_seeds(raw)
    if action == "screen-batch":
        from batch import screen
        return screen(raw)
    if action == "screen-fit":
        report, rows = assess(parse_fit(raw), "translation",
                              source_sha256=hashlib.sha256(raw).hexdigest())
        return {"report": report, "rows": rows}
    if action == "model-ref":
        record = loads(raw.decode("utf-8"))
        model = ModelArtifact(**record["model"])
        report = EvaluationReport(**record["evaluation"])
        if (report.namespace != "application" or report.role != "INDEPENDENT_EVAL"
                or report.model_digest != model.artifact_digest):
            raise ValueError("independent evaluation does not match candidate")
        return {"model": asdict(model), "evaluation": asdict(report),
                "verification": "REFERENCE_ONLY", "deployment_authorized": False}
    if action == "recipe":
        recipe = teacher_assisted_lora()
        return {"parameters": recipe.resolve_parameters(loads(raw.decode("utf-8"))),
                "stages": recipe.order, "id": recipe.identity,
                "training_authorized": False}
    raise ValueError("unsupported operation")


if __name__ == "__main__":
    print(json.dumps(process(sys.argv[1], sys.stdin.buffer.read()), allow_nan=False))
