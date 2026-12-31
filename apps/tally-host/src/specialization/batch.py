"""Data 0.2. Only the FIT projection crosses the worker boundary."""
from collections import Counter
from hashlib import sha256
import re
from unicodedata import normalize
from xmodel_ext.contracts import DIRECTIONS, ROLES, digest, loads, require
from xmodel_ext.data.quality import assess

MAX_PAIRS = 4096
FIELDS = {"id", "group", "role", "direction", "source", "target", "origin"}
DIRECTION_PROMPT = {
    "zh-my": "Translate Chinese (zh) to Burmese/Myanmar (my). Return only the Burmese/Myanmar translation.\n",
    "my-zh": "Translate Burmese/Myanmar (my) to Chinese (zh). Return only the Chinese translation.\n",
}


def text(x):
    return isinstance(x, str) and 0 < len(x.strip()) <= 256 and x == x.strip()


def provenance(src, count):
    kind = src["kind"]
    extra = {"local": set(), "hf": {"fileDigest"},
             "teacher": {"model", "promptDigest", "budget", "attempts"}}[kind]
    require(set(src) == {"kind", "locator", "revision", "license", "purpose"} | extra,
            "source fields")
    require(src["purpose"] == "FIT" and all(text(src[k]) for k in ("locator", "revision", "license"))
            and src["license"].lower() not in ("unknown", "none", "n/a"), "source permission")
    if kind == "hf":
        require(re.fullmatch("[a-f0-9]{40}", src["revision"]) and
                re.fullmatch("[a-f0-9]{64}", src["fileDigest"]), "immutable HF revision")
    if kind == "teacher":
        require(src["model"] == "deepseek-flash" and re.fullmatch("[a-f0-9]{64}", src["promptDigest"])
                and type(src["budget"]) is type(src["attempts"]) is int
                and count <= src["attempts"] <= src["budget"] <= 64, "teacher budget")


def key(s):
    return "".join(normalize("NFKC", s).casefold().split())


def grams(s):
    return {s[i:i+3] for i in range(len(s)-2)}


def screen(raw):
    batch = loads(raw.decode("utf-8"))
    require(set(batch) == {"source", "rows", "protected"}, "batch fields")
    rows, held = batch["rows"], batch["protected"]
    require(type(rows) is list and rows and type(held) is list and len(rows)+len(held) <= 256, "size")
    src = batch["source"]
    provenance(src, len(rows))
    groups, findings, compared, truncated = isolate(rows, held, src["kind"])
    if src["kind"] == "teacher":
        prompts = [DIRECTION_PROMPT[r["direction"]] + r["source"] for r in rows]
        require(src["promptDigest"] == digest(prompts), "changed teacher prompt")
    report, clean = assess(rows, "translation", source_sha256=digest(rows))
    report["near_scan_truncated"] |= truncated
    report["isolation"] = {"pairs": compared, "findings": findings,
                           "roles": dict(Counter(r["role"] for r in held)),
                           "protectedDigest": digest(held), "families": len(groups)}
    report["batch"] = {"policy": "data/0.2", "source": src, "digest": sha256(raw).hexdigest(),
                       "fitFamilies": len({key(r["group"]) for r in rows})}
    report["freezeBlocked"] = bool(findings or report["near_scan_truncated"] or
                                   report["review"] or report["rejected"])
    report["batchReportDigest"] = digest(report)
    return {"report": report, "rows": [] if report["freezeBlocked"] else clean}


def isolate(rows, held, kind, seeds=False):
    groups, ids = {}, set()
    for i, r in enumerate(rows + held):
        role = r["role"]
        require(set(r) == (FIELDS - {"target", "origin"} if seeds and i < len(rows) else FIELDS) and role in ROLES and (role == "FIT") == (i < len(rows)), "pool")
        require(text(r["id"]) and text(r["group"]) and (seeds and i < len(rows) or text(r["origin"])) and
                r["direction"] in DIRECTIONS and all(isinstance(r[k], str) and r[k].strip()
                and len(r[k]) <= 4096 for k in (("source",) if seeds and i < len(rows) else ("source", "target"))), "row")
        if i < len(rows):
            if seeds:
                continue
            require(r["origin"] == kind, "origin")
        else:
            group = key(r["group"])
            require(groups.setdefault(group, role) == role and r["id"] not in ids, "protected split")
            ids.add(r["id"])

    return compare_pools(rows, held, groups, ids)


def compare_pools(rows, held, groups, ids):
    findings = []
    compared = 0
    truncated = False
    for i, r in enumerate(rows):
        codes = set()
        if key(r["group"]) in groups:
            codes.add("PROTECTED_FAMILY")
        if r["id"] in ids:
            codes.add("PROTECTED_ID")
        a = key(r["source"])
        left = grams(a)
        for h in held:
            if compared >= MAX_PAIRS:
                truncated = True
                break
            compared += 1
            b = key(h["source"] if h["direction"] == r["direction"] else h["target"])
            if a == b:
                codes.add("PROTECTED_EXACT")
            elif len(a) >= 6 and len(b) >= 6:
                right = grams(b)
                if len(left & right) >= .75 * len(left | right):
                    codes.add("PROTECTED_NEAR")
        if codes:
            findings.append({"row": i, "reasons": sorted(codes)})
    return groups, findings, compared, truncated


def check_seeds(raw):
    seeds, held = loads(raw.decode("utf-8"))
    require(0 < len(seeds) <= 64 and len(seeds)+len(held) <= 256, "seed limit")
    _, findings, _, truncated = isolate(seeds, held, "teacher", seeds=True)
    require(not findings and not truncated, "protected seed")
    return True
