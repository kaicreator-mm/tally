"""Bounded conditional character model. CPU-only SGD on a frozen prior + low rank residual."""
from copy import deepcopy
from dataclasses import asdict
import os
import platform
from hashlib import sha256
from math import exp, log, isfinite
from pathlib import Path
import random
import sys

from batch import isolate, compare_pools, key
from xmodel_ext.contracts import canonical, digest, loads, require, ComparisonReport, ExportReceipt
from xmodel_ext.contracts.identity import RecoveryReceipt

BASE = "copy-prior-v1"
TOKENIZER = "unicode-char-v1"
CODE = sha256(Path(__file__).read_bytes()).hexdigest()


def development(value):
    # Do not infer the original role from the requested task.
    if isinstance(value, list):
        rows = value
    elif isinstance(value, str):
        rows = [loads(line) for line in value.splitlines()]
    else:
        require(set(value) == {"role", "rows", "digest"} and value["role"] == "DEV_SELECTION"
                and value["digest"] == digest(value["rows"]), "view identity")
        rows = value["rows"]
    require(type(rows) is list and 0 < len(rows) <= 32 and
            all(r["role"] == "DEV_SELECTION" for r in rows), "DEV only")
    return rows


def tokens(row, vocab):
    source = row["source"]
    for i, char in enumerate(row["target"]):
        yield vocab.get(source[min(i, len(source)-1)], 0), vocab.get(char, 0)


def logits(weights, x):
    a, b = weights
    scores = [(0.25 if j == x else 0) + sum(u*v for u,v in zip(a[x], column))
              for j, column in enumerate(b)]
    top = max(scores)
    values = [exp(v-top) for v in scores]
    total = sum(values)
    return [v/total for v in values]


def loss(weights, pairs):
    return -sum(log(logits(weights, x)[y]) for x,y in pairs)/len(pairs)


def update(weights, pairs):
    a, b = weights
    for x,y in pairs:
        gradient = logits(weights, x)
        gradient[y] -= 1
        for k,u in enumerate(a[x]):
            a[x][k] -= .2 * sum(g*v[k] for g,v in zip(gradient,b))
            for g,v in zip(gradient,b):
                v[k] -= .2 * g*u


def select(arms, recovery):
    labels = ["SFT","D2"] if recovery else ["SFT"]
    require([r["label"] for r in arms] == labels, "missing arm")
    for arm in arms:
        require(arm["updates"] == arms[0]["updates"] and arm["protocol"] and arm["protocol"] == arms[0]["protocol"] and
                arm["candidate"] == digest(arm["adapter"]) and
                type(arm["loss"]) in (int,float) and isfinite(arm["loss"]), "unscored or mismatched arm")
    return min(arms, key=lambda arm: arm["loss"])


def run(raw):
    request = loads(raw.decode())
    spec, fit = request["spec"], request["fit"]
    required = {"base","tokenizer","device","seed","steps","rank","recovery","dev"}
    require(required <= set(spec) <= required | {"pause","resume","retention"}, "recipe")
    require(spec["base"] == BASE and spec["tokenizer"] == TOKENIZER and spec["device"] == "cpu", "device")
    steps, rank, seed = spec["steps"], spec["rank"], spec["seed"]
    require(all(type(n) is int for n in (steps,rank,seed)) and 2 <= steps <= 32 and
            1 <= rank <= 4 and 0 <= seed < 2**32 and type(spec["recovery"]) is bool, "budget")
    dev = development(spec["dev"])
    retention = spec.get("retention", [])
    if isinstance(retention, str):
        retention = [loads(line) for line in retention.splitlines()]
    require(type(retention) is list and len(retention)<=32 and
            all(r["role"]=="RETENTION" for r in retention), "retention role")
    if retention:
        require(spec["recovery"], "retention needs recovery")
        _, overlap, _, partial = compare_pools(dev, retention,
            {key(r["group"]) for r in retention}, {r["id"] for r in retention})
        require(not overlap and not partial, "DEV / retention overlap")
    require(0 < len(fit) <= 32 and len({r["id"] for r in fit}) == len(fit) and
            all(max(len(r["source"]),len(r["target"])) <= 64
            for r in fit+dev+retention) and len({r["direction"] for r in fit+dev+retention}) == 1, "CPU fixture size")
    _, findings, _, truncated = isolate(fit,dev+retention,fit[0]["origin"])
    require(not findings and not truncated,"DEV overlap")
    alphabet = sorted(set("".join(r["source"]+r["target"] for r in fit)))
    require(len(alphabet) <= 64, "reduce alphabet")
    vocab = {c:i+1 for i,c in enumerate(alphabet)}
    require(os.cpu_count() and sys.float_info.mant_dig >= 53, "CPU unavailable")
    require(type(spec.get("pause",False)) is bool, "invalid pause")
    recipe = {k:spec[k] for k in sorted(required-{"dev"})}
    lock = dict(recipe=recipe, code=CODE, machine=platform.machine(), python=sys.version.split()[0], fit=digest(fit),
                inputs=request["inputs"], dev=digest(dev), retention=digest(retention), alphabet=alphabet)
    pin = digest(lock)
    rng = random.Random(seed)
    weights = [[[rng.uniform(-.2,.2) for _ in range(rank)] for _ in range(len(vocab)+1)],
               [[0.0]*rank for _ in range(len(vocab)+1)]]
    train = [list(tokens(r,vocab)) for r in fit]
    validation = [p for r in dev for p in tokens(r,vocab)]
    require(any(y for _,y in validation), "all DEV targets unknown")
    middle = steps//2
    checkpoint = request.get("checkpoint")
    start = 0
    if checkpoint is not None:
        require(checkpoint["pin"] == pin and checkpoint["step"] == middle and
                checkpoint["digest"] == digest(checkpoint["weights"]), "wrong checkpoint")
        weights, start = checkpoint["weights"], middle
    for i in range(start,middle):
        update(weights,train[i%len(train)])
    if spec.get("pause",False):
        require(spec["pause"] is True and not start, "already paused")
        return dict(state="paused",pin=pin,step=middle,weights=weights,digest=digest(weights),lock=lock)

    protocol = digest([pin,"DEV_SELECTION","mean-token-nll-v1"])
    arms = []
    budget = sum(len(train[i%len(train)]) for i in range(steps))
    # Same initial state and update budget. D2 focuses on the hardest FIT examples only.
    order = sorted(range(len(train)),key=lambda i:-loss(weights,train[i]))
    for label in (["SFT","D2"] if spec["recovery"] else ["SFT"]):
        candidate = deepcopy(weights)
        for i in range(middle,steps):
            j = i%len(train) if label=="SFT" else order[(i-middle)%max(1,len(order)//2)]
            # Equalize supervised token updates even for unequal sentence lengths.
            length = len(train[i%len(train)])
            update(candidate,[train[j][k%len(train[j])] for k in range(length)])
        exported = canonical(dict(base=BASE,tokenizer=TOKENIZER,alphabet=alphabet,weights=candidate))
        adapter = loads(exported.decode())
        score = loss(adapter["weights"],validation)
        require(score == loss(candidate,validation), "reload mismatch")
        arms.append(dict(label=label,updates=budget,adapter=adapter,candidate=digest(adapter),protocol=protocol,loss=score))
    winner = select(arms,spec["recovery"])
    recovery = None
    if retention:
        held = [p for r in retention for p in tokens(r,vocab)]
        require(all(y for _,y in held), "unknown retention target")
        scores = [loss(a["adapter"]["weights"],held) for a in arms]
        if scores[1] > scores[0]:
            winner = arms[0]
        decision = "CANDIDATE_ONLY" if winner is arms[1] else "ROLLBACK_TO_BASELINE"
        receipt = RecoveryReceipt("engineering_fixture", arms[0]["candidate"], arms[1]["candidate"],
                                  digest(fit), digest(dev), digest(retention), digest(scores), decision)
        recovery = dict(receipt=asdict(receipt),losses=scores)
    public_arms = [{k:v for k,v in a.items() if k!="adapter"} for a in arms]
    comparison = ComparisonReport("engineering_fixture", digest([pin,budget]),
                                  digest(public_arms), len(arms)==2)
    export = ExportReceipt("engineering_fixture", digest(BASE), winner["candidate"],
                           digest([protocol,winner["candidate"],winner["loss"]]))
    return dict(recovery=recovery,comparison=asdict(comparison),export=asdict(export),state="complete",scope="CPU_FIXTURE",lock=lock,pin=pin,resumedAt=start,
                metric="DEV_SELECTION mean token NLL",tokens=len(validation),
                unknownTargets=sum(y==0 for _,y in validation),
                D2=arms[-1]["candidate"] if len(arms)==2 else "SKIPPED",
                D2Reason=None if len(arms)==2 else "RECOVERY_DISABLED",
                E1=public_arms,
                E2=dict(label=winner["label"],candidate=winner["candidate"],protocol=protocol),
                adapter=winner["adapter"],deployment_authorized=False)


def rescore(raw):
    request = loads(raw.decode())
    model = request["model"]
    dev = development(request["dev"])
    require(model["state"] == "complete" and digest(model["lock"]) == model["pin"]
            and model["lock"]["dev"] == digest(dev) and model["lock"]["code"] == CODE, "wrong view")
    adapter = model["adapter"]
    candidate = digest(adapter)
    require(candidate == model["E2"]["candidate"] and model["E2"]["label"] in ("SFT","D2"),
            "wrong candidate or label")
    protocol = digest([model["pin"],"DEV_SELECTION","mean-token-nll-v1"])
    require(model["E2"]["protocol"] == protocol, "wrong protocol")
    vocab = {c:i+1 for i,c in enumerate(adapter["alphabet"])}
    pairs = [p for r in dev for p in tokens(r,vocab)]
    score = loss(adapter["weights"],pairs)
    arms = model["E1"]
    require(len(arms) in (1,2) and [a["label"] for a in arms] == (["SFT","D2"] if len(arms)==2 else ["SFT"]),
            "wrong arms")
    require(all(a["updates"] == arms[0]["updates"] and a["protocol"] == protocol for a in arms),
            "wrong arm protocol or budget")
    identical_candidates = len(arms) == 2 and arms[0]["candidate"] == arms[1]["candidate"]
    require(not identical_candidates or arms[0]["loss"] == arms[1]["loss"],
            "identical candidates have different DEV losses")
    if len(arms) == 2:
        require(model["D2"] == arms[1]["candidate"] and model["D2Reason"] is None, "wrong D2 receipt")
    else:
        require(model["D2"] == "SKIPPED" and model["D2Reason"] == "RECOVERY_DISABLED", "wrong D2 skip")
    scored = [a for a in arms if a["candidate"] == candidate and a["loss"] == score]
    require(scored, "score drift")
    recovery = model.get("recovery")
    if recovery is None:
        winner = min(arms,key=lambda a:a["loss"])
    else:
        require(len(arms) == 2, "wrong recovery arms")
        receipt = recovery["receipt"]
        losses = recovery["losses"]
        require(type(losses) is list and len(losses) == 2 and
                all(type(x) in (int,float) and isfinite(x) for x in losses), "wrong retention scores")
        require(not identical_candidates or losses[0] == losses[1],
                "identical candidates have different retention losses")
        d2_wins = arms[1]["loss"] < arms[0]["loss"]
        decision = "CANDIDATE_ONLY" if d2_wins and losses[1] <= losses[0] else "ROLLBACK_TO_BASELINE"
        winner = arms[1] if decision == "CANDIDATE_ONLY" else arms[0]
        require(receipt["namespace"] == "engineering_fixture" and receipt["decision"] == decision
                and receipt["base_digest"] == arms[0]["candidate"]
                and receipt["candidate_digest"] == arms[1]["candidate"]
                and receipt["fit_manifest_digest"] == model["lock"]["fit"]
                and receipt["dev_manifest_digest"] == model["lock"]["dev"]
                and receipt["retention_manifest_digest"] == model["lock"]["retention"]
                and receipt["result_digest"] == digest(losses), "wrong recovery")
    require(winner in scored and model["E2"]["label"] == winner["label"], "wrong selection")
    export = model["export"]
    require(export["namespace"] == "engineering_fixture" and export["model_digest"] == digest(BASE)
            and export["artifact_digest"] == candidate
            and export["reload_evidence_digest"] == digest([protocol,candidate,score]), "wrong export")
    comparison = model["comparison"]
    require(comparison["namespace"] == "engineering_fixture" and comparison["comparable"] == (len(arms)==2)
            and comparison["budget_digest"] == digest([model["pin"],arms[0]["updates"]])
            and comparison["result_digest"] == digest(arms), "wrong comparison")
    return dict(scope="DEV_SELECTION",loss=score,selection=model["E2"],tokens=len(pairs))
