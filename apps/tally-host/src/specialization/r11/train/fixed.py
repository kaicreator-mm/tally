"""R11 RunSpec/checkpoint adapter; training remains in model_cpu.py/worker.py."""
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile

SPECIALIZATION = Path(__file__).resolve().parents[2]
WORKER = SPECIALIZATION / "worker.py"
sys.path.insert(0, str(SPECIALIZATION))
from worker import process
import model_cpu

BASE = "copy-prior-v1"
TOKENIZER = "unicode-char-v1"
OPTIMIZER = {"schema": 1, "name": "SGD", "learningRate": 0.2, "state": {}}
SCHEDULER = {"schema": 1, "name": "constant", "learningRate": 0.2}
RNG = {"schema": 1, "algorithm": "random.Random", "state": "consumed-at-initialization",
       "resume": "not-required-deterministic-updates"}


def canonical(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True,
                      separators=(",", ":")).encode("utf-8")


def digest(value):
    return sha256(canonical(value)).hexdigest()


def file_digest(path):
    return sha256(path.read_bytes()).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def _pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate JSON key")
        result[key] = value
    return result


def read_json(path):
    label = "checkpoint manifest" if path.name == "checkpoint.json" else path.name
    require(path.is_file(), f"{label} missing")
    try:
        return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=_pairs,
                          parse_constant=lambda value: (_ for _ in ()).throw(ValueError("non-finite JSON number")))
    except (ValueError, UnicodeDecodeError) as error:
        raise ValueError(f"{label} invalid: {error}") from error


def write_json(path, value):
    with path.open("wb") as stream:
        stream.write(canonical(value) + b"\n")
        stream.flush()
        os.fsync(stream.fileno())


def validate_run(run):
    require(type(run) is dict and "runLock" in run, "runLock missing")
    body = {key: value for key, value in run.items() if key != "runLock"}
    require(digest({"type": "R11.RunSpec", "value": body}) == run["runLock"], "runLock mismatch")


def fixed_request(request):
    run, recipe, fit = request["run"], request["recipe"], request["fit"]
    dev, retention = request["dev"], request.get("retention", [])
    validate_run(run)
    require(type(recipe) is dict and set(recipe) == {"rank", "recovery", "samplingOrder"}, "recipe fields")
    require(type(recipe["rank"]) is int and 1 <= recipe["rank"] <= 4, "recipe rank")
    require(type(recipe["recovery"]) is bool, "recipe recovery")
    require(run["recipe"]["digest"] == digest(recipe), "recipe digest mismatch")
    require(run["base"]["id"] == BASE, "unsupported base")
    require(run["adapter"]["id"] == "low-rank-residual", "unsupported adapter")
    require(run["tokenizer"]["id"] == TOKENIZER, "unsupported tokenizer")
    require(run["precision"] == "FP32", "fixed CPU precision must be FP32")
    require(run["codeDigest"] == model_cpu.CODE, "fixed training code digest mismatch")
    steps, seed = run["stepBudget"], run["seed"]
    require(type(steps) is int and 2 <= steps <= 32, "step budget")
    require(type(seed) is int and 0 <= seed < 2**32, "seed")
    batch = run["effectiveBatch"]
    require(type(batch["samples"]) is int and batch["samples"] == 1, "effective sample batch")
    require(type(batch["tokens"]) is int and batch["tokens"] > 0, "effective token batch")
    require(type(fit) is list and 0 < len(fit) <= 32, "FIT size")
    ids = [row["id"] for row in fit]
    require(len(set(ids)) == len(ids), "duplicate FIT id")
    require(recipe["samplingOrder"] == ids, "sampling order differs from recipe-locked FIT order")
    require(all(len(row["target"]) <= batch["tokens"] for row in fit),
            "effective supervised token batch exceeded")
    require(len({row["direction"] for row in fit + dev + retention}) == 1, "direction mismatch")
    spec = {"base": BASE, "tokenizer": TOKENIZER, "device": "cpu", "seed": seed,
            "steps": steps, "rank": recipe["rank"], "recovery": recipe["recovery"],
            "dev": dev, "retention": retention}
    if request.get("pause", False):
        spec["pause"] = True
    if request.get("resume", False):
        spec["resume"] = "checkpoint"
    return {"spec": spec, "fit": fit, "inputs": run["sourceLock"]}


def effect(run):
    return digest({"key": run["key"], "graphRevision": run["graphRevision"], "attempt": 1})


def artifact(run, name, kind, path):
    return {"project": run["key"]["projectId"], "version": run["key"]["versionId"],
            "id": name, "kind": kind, "sha": file_digest(path), "schema": "r11-fixed-file/v1",
            "role": "CHECKPOINT", "purpose": "TRAIN", "reviewDigest": run["planDigest"]}


def save_checkpoint(paused, run, fit, work_dir):
    final = work_dir / "checkpoint"
    require(not final.exists(), "checkpoint already exists")
    stage = Path(tempfile.mkdtemp(prefix=".checkpoint-", dir=work_dir))
    try:
        weights = paused["weights"]
        require(type(weights) is list and len(weights) == 2, "weight shards")
        state = {key: value for key, value in paused.items() if key != "weights"}
        values = {"weights-0.json": weights[0], "weights-1.json": weights[1], "state.json": state,
                  "optimizer.json": OPTIMIZER, "scheduler.json": SCHEDULER, "rng.json": RNG}
        for name, value in values.items():
            write_json(stage / name, value)
        shard_names = ["weights-0.json", "weights-1.json", "state.json"]
        shards = [artifact(run, Path(name).stem, "checkpoint-shard", stage / name) for name in shard_names]
        body = {"schemaVersion": 1, "owner": "fixed-cpu-worker", "effect": effect(run),
                "runLock": run["runLock"], "globalStep": paused["step"],
                "optimizer": artifact(run, "optimizer", "optimizer-state", stage / "optimizer.json"),
                "scheduler": artifact(run, "scheduler", "scheduler-state", stage / "scheduler.json"),
                "scaler": None, "samplingCursor": f"{paused['step']}:{digest([row['id'] for row in fit])[:16]}",
                "rng": artifact(run, "rng", "rng-state", stage / "rng.json"), "shards": shards,
                "shardBytes": [(stage / name).stat().st_size for name in shard_names]}
        contract = {**body, "manifest": digest({"type": "R11.Checkpoint", "value": body})}
        envelope = {"schema": "r11-fixed-checkpoint-envelope/v1", "contract": contract,
                    "fixedState": "state.json", "weights": ["weights-0.json", "weights-1.json"],
                    "samplingOrder": digest([row["id"] for row in fit])}
        write_json(stage / "checkpoint.json", envelope)
        stage.rename(final)
        return contract
    except Exception:
        shutil.rmtree(stage, ignore_errors=True)
        raise


def _verify_artifact(path, pin, label):
    require(path.is_file(), f"{label} missing")
    require(file_digest(path) == pin["sha"], f"{label} digest mismatch")


def load_checkpoint(work_dir, run, fit):
    directory = work_dir / "checkpoint"
    envelope = read_json(directory / "checkpoint.json")
    require(type(envelope) is dict and envelope.get("schema") == "r11-fixed-checkpoint-envelope/v1",
            "checkpoint envelope")
    require(envelope.get("fixedState") == "state.json" and
            envelope.get("weights") == ["weights-0.json", "weights-1.json"], "checkpoint layout")
    require(envelope.get("samplingOrder") == digest([row["id"] for row in fit]), "sampling order mismatch")
    contract = envelope["contract"]
    require(type(contract) is dict, "checkpoint manifest contract")
    require(contract.get("schemaVersion") == 1, "checkpoint manifest schemaVersion")
    require(type(contract.get("owner")) is str and contract["owner"], "checkpoint manifest owner")
    require(contract.get("scaler") is None, "checkpoint manifest scaler")
    body = {key: value for key, value in contract.items() if key != "manifest"}
    require(digest({"type": "R11.Checkpoint", "value": body}) == contract["manifest"],
            "checkpoint manifest digest mismatch")
    require(contract["runLock"] == run["runLock"], "checkpoint runLock mismatch")
    require(contract["effect"] == effect(run), "checkpoint effect mismatch")
    step = contract["globalStep"]
    require(type(step) is int and step == run["stepBudget"] // 2, "checkpoint step mismatch")
    require(contract["samplingCursor"] == f"{step}:{envelope['samplingOrder'][:16]}",
            "sampling cursor mismatch")
    for name, label in [("optimizer.json", "optimizer"), ("scheduler.json", "scheduler"), ("rng.json", "rng")]:
        _verify_artifact(directory / name, contract[label], label)
    require(read_json(directory / "optimizer.json") == OPTIMIZER, "optimizer incomplete")
    require(read_json(directory / "scheduler.json") == SCHEDULER, "scheduler incomplete")
    require(read_json(directory / "rng.json") == RNG, "RNG state incomplete")
    names = envelope["weights"] + [envelope["fixedState"]]
    require(contract["shards"] and len(contract["shards"]) == len(names) and
            len(contract["shardBytes"]) == len(names), "checkpoint shards incomplete")
    for index, name in enumerate(names):
        path = directory / name
        pin = contract["shards"][index]
        require(pin["id"] == Path(name).stem, "checkpoint shard identity")
        _verify_artifact(path, pin, "checkpoint shard")
        require(path.stat().st_size == contract["shardBytes"][index], "checkpoint shard size mismatch")
    weights = [read_json(directory / name) for name in envelope["weights"]]
    state = read_json(directory / envelope["fixedState"])
    paused = {**state, "weights": weights}
    require(paused["step"] == step and paused["digest"] == model_cpu.digest(weights), "fixed checkpoint state")
    require(paused["lock"]["fit"] == model_cpu.digest(fit), "checkpoint FIT mismatch")
    return paused


def backend_receipt(run, fit, spec):
    return {"worker": "apps/tally-host/src/specialization/worker.py",
            "workerDigest": file_digest(WORKER), "model": "model_cpu.py",
            "codeDigest": model_cpu.CODE, "trainAction": "cpu-fit",
            "reloadAction": "score-dev", "precision": "FP32", "adapter": "low-rank-residual",
            "base": BASE, "tokenizer": TOKENIZER, "device": "cpu", "python": sys.version.split()[0],
            "rank": spec["rank"], "seed": spec["seed"], "steps": spec["steps"],
            "recovery": spec["recovery"], "environmentDigest": run["environmentDigest"],
            "samplingOrder": digest([row["id"] for row in fit]),
            "runLock": run["runLock"], "effect": effect(run)}


def train(request):
    require(request.get("action") == "train", "unsupported action")
    require(type(request.get("pause", False)) is bool and type(request.get("resume", False)) is bool,
            "pause/resume flags")
    require(not (request["pause"] if "pause" in request else False) or not request.get("resume", False),
            "cannot pause a resume")
    work_dir = Path(request["workDir"])
    require(work_dir.is_absolute(), "workDir must be absolute")
    result_path = work_dir / "result.json"
    require(not result_path.exists(), "result already exists")
    run, fit = request["run"], request["fit"]
    worker_request = fixed_request(request)
    resumed_at = 0
    if request.get("resume", False):
        paused = load_checkpoint(work_dir, run, fit)
        resumed_at = paused["step"]
        worker_request["checkpoint"] = paused
    else:
        require(not (work_dir / "checkpoint").exists(), "checkpoint exists without resume")
        if work_dir.exists():
            require(not any(work_dir.iterdir()), "fresh workDir must be empty")
        work_dir.mkdir(parents=True, exist_ok=True)
    result = process("cpu-fit", canonical(worker_request))
    spec = worker_request["spec"]
    if result["state"] == "paused":
        require(not request.get("resume", False), "resume cannot pause")
        contract = save_checkpoint(result, run, fit, work_dir)
        return {"state": "paused", "checkpoint": contract, "actualSteps": result["step"],
                "nextStep": result["step"] + 1, "fixedBackend": backend_receipt(run, fit, spec)}
    require(result["state"] == "complete" and result["resumedAt"] == resumed_at, "fixed worker resume mismatch")
    result.update(actualSteps=run["stepBudget"], completedSteps=list(range(1, run["stepBudget"] + 1)),
                  nextStep=resumed_at + 1 if resumed_at else 1, fixedBackend=backend_receipt(run, fit, spec))
    write_json(work_dir / "result.tmp", result)
    os.replace(work_dir / "result.tmp", result_path)
    return result
