"""Read-only R11-B01 intake, per-direction loader revalidation, isolation and readback.

Hard rules:
- SEALED_TEST / INDEPENDENT_EVAL pool files are never opened, stat-ed or hashed here.
  Only manifest-declared metadata (sha256, declaredRows, families) is used.
- Source projects / pools are strictly read-only. Output goes only to caller outputDir.
- Findings and sourceMapping never carry raw corpus source/target text.
"""
from collections import Counter, defaultdict
import hashlib
import itertools
import json
from pathlib import Path
import re

from xmodel_ext.contracts import loads, require
from xmodel_ext.data.quality import assess
from xmodel_ext.data.intake import publish_rows
from xmodel_ext.data._legacy_jsonl import read_rows as legacy_read_rows, check_data
import batch as data_batch

SCHEMA = "tally-r11-intake-v1"
LOADER_VERSION = "r11-intake-loader-v1"
ROLES_MAP = {
    "FIT": "FIT",
    "DEV": "DEV",
    "DEV_SELECTION": "DEV",
    "RETENTION": "RETENTION",
    "SEALED_TEST": "SEALED_TEST",
    "INDEPENDENT_EVAL": "SEALED_TEST",
}
PURPOSE_FOR_ROLE = {"FIT": "FIT", "DEV": "DEV", "RETENTION": "RETENTION", "SEALED_TEST": "RETENTION"}
LEGACY_ROLE_FOR_POOL = {"FIT": "FIT", "DEV": "DEV_SELECTION", "RETENTION": "RETENTION"}
TRAINER_DIRECTIONS = ("zh-my", "my-zh")
SIX_FLAGS = (
    "training_admitted", "external_accepted", "historical_checked",
    "dev_disjoint", "test_fingerprints_disjoint", "family_disjoint",
)
ACCEPT_VERDICTS = {"ACCEPT", "ACCEPTED", "APPROVED", "PASS", "OK", "VERIFIED"}
BAD_ADMISSION_STATUS = {"PENDING_VERIFICATION", "QUARANTINED", "DUPLICATE_EXCLUDED", "REJECTED", "BLOCKED", "PENDING"}
SEALED_ROW_ROLES = {"SEALED_TEST", "INDEPENDENT_EVAL"}
SEALED_ROW_SPLITS = {"test", "independent_test", "independent-test", "sealed", "sealed_test", "SEALED_TEST"}
MAX_READ_BYTES = 64 * 1024 * 1024
MAX_ROWS_PER_FILE = 100000
HEX64 = re.compile(r"^[0-9a-f]{64}$")


def sha_bytes(data):
    return hashlib.sha256(data).hexdigest()


def canonical_bytes(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")


def sha_obj(value):
    return sha_bytes(canonical_bytes(value))


def id_hash(values):
    return sha_bytes("\n".join(sorted(str(v) for v in values)).encode("utf-8"))


def norm_group(value):
    return data_batch.key(str(value)) if value is not None else ""


def grams_jaccard(a, b):
    ga, gb = data_batch.grams(a), data_batch.grams(b)
    union = len(ga | gb)
    return (len(ga & gb) / union) if union else 0.0


def read_limited_bytes(path):
    p = Path(path)
    require(p.is_file(), "missing file: " + p.name)
    size = p.stat().st_size
    require(size <= MAX_READ_BYTES, "file exceeds intake byte limit: " + p.name)
    raw = p.read_bytes()
    require(len(raw) <= MAX_READ_BYTES, "file exceeds intake byte limit")
    return raw


def parse_table_bytes(raw, suffix):
    """Return list of {raw, line, index, error}; JSONL bad lines become locatable row errors."""
    if suffix in (".jsonl", ".ndjson", ".txt"):
        out = []
        for line_no, line in enumerate(raw.decode("utf-8-sig").splitlines(), 1):
            if not line.strip():
                continue
            index = len(out)
            require(len(out) < MAX_ROWS_PER_FILE, "row limit exceeded")
            try:
                obj = loads(line)
                if not isinstance(obj, dict):
                    out.append({"raw": None, "line": line_no, "index": index, "error": "row_not_object"})
                else:
                    out.append({"raw": obj, "line": line_no, "index": index, "error": None})
            except Exception as exc:  # duplicate key / malformed JSON -> locatable, never silent
                out.append({"raw": None, "line": line_no, "index": index, "error": str(exc)[:120]})
        return out
    if suffix == ".json":
        obj = loads(raw.decode("utf-8-sig"))
        if isinstance(obj, dict):
            for key in ("rows", "entries", "items", "data", "records"):
                if isinstance(obj.get(key), list):
                    obj = obj[key]
                    break
        require(isinstance(obj, list), "JSON table must be an array")
        require(len(obj) <= MAX_ROWS_PER_FILE, "row limit exceeded")
        out = []
        for index, item in enumerate(obj):
            out.append({"raw": item if isinstance(item, dict) else None,
                        "line": index + 1, "index": index,
                        "error": None if isinstance(item, dict) else "row_not_object"})
        return out
    raise ValueError("unsupported intake table suffix: " + suffix)


def pick_col(row, explicit, candidates):
    if explicit and isinstance(explicit, str):
        return explicit, row.get(explicit)
    for key in candidates:
        if key in row and row[key] is not None:
            return key, row[key]
    return (explicit if isinstance(explicit, str) else candidates[0]), None


def first_text(row, names):
    for k in names:
        v = row.get(k)
        if isinstance(v, str) and v.strip():
            return v
    langs = row.get("languages")
    if isinstance(langs, dict):
        for k in names:
            v = langs.get(k)
            if isinstance(v, str) and v.strip():
                return v
    return None


LANG_KEYS = {
    "zh": ("zh", "zh_text", "chinese", "zh_source"),
    "en": ("en", "en_text", "english", "en_source"),
    "my": ("my", "my_text", "myanmar", "burmese", "my_source", "term_my"),
}


def lang_text(row, lang):
    return first_text(row, LANG_KEYS.get(lang, (lang, lang + "_text")))


def check_review_obj(value):
    """Return (ok, explicit_reject): explicit_reject=True means present but non-accept verdict."""
    if not isinstance(value, dict):
        return False, False
    verdict = value.get("verdict") or value.get("decision") or value.get("status")
    reviewer = value.get("reviewer") or value.get("reviewed_by")
    if verdict is None or not isinstance(verdict, str) or not str(reviewer or "").strip():
        return False, False
    if verdict.strip().upper() not in ACCEPT_VERDICTS:
        return False, True
    return True, False


def resolve_under(root, rel):
    root = Path(root).resolve()
    p = Path(rel)
    resolved = p.resolve() if p.is_absolute() else (root / p).resolve()
    return resolved


def rel_locator(pool, source):
    f = pool.get("file")
    if isinstance(f, str) and f:
        return f.replace("\\", "/").split("/")[-1] if pool.get("redactFileName") else f
    d = pool.get("dir")
    if isinstance(d, str):
        return d.rstrip("/") + "/fit.jsonl"
    return pool["name"] + "/manifest-only"


def expand_row(raw, line, index, pool, source, mapping, kind, pkey):
    """Return (directional_candidates, guard_reason_or_None, meta).

    Guarded sealed/test rows are quarantined BEFORE any text field is read.
    """
    raw_role = raw.get("role")
    raw_split = raw.get("split")
    if raw_role in SEALED_ROW_ROLES or raw_split in SEALED_ROW_SPLITS:
        rid = raw.get("id")
        return [], "SEALED_ROLE_IN_SOURCE", {
            "line": line, "index": index, "id": rid if isinstance(rid, str) else None,
            "group": raw.get("group") if isinstance(raw.get("group"), str) else None,
            "direction": raw.get("direction") if isinstance(raw.get("direction"), str) else None,
        }

    rid_raw = raw.get(mapping.get("id")) if mapping.get("id") else raw.get("id")
    base_id = rid_raw if isinstance(rid_raw, str) and rid_raw else (
        raw.get("unit_id") if isinstance(raw.get("unit_id"), str) and raw.get("unit_id") else f"{pkey}-{line}")
    group_col, group_val = pick_col(raw, mapping.get("group"), ("group", "family", "family_id", "scenario_family_id", "reconciled_group_id", "group_id", "semantic_family"))
    unit_id = None
    unit_keys = (mapping["unit"],) if mapping.get("unit") else ("unit_id", "pair_id", "source_id", "origin_unit_id")
    for uk in unit_keys:
        if isinstance(raw.get(uk), str) and raw.get(uk).strip():
            unit_id = raw[uk]
            break

    directions_declared = pool.get("directions") or source.get("directions")
    has_direct = isinstance(raw.get("direction"), str) and (
        isinstance(raw.get("source"), str) or isinstance(raw.get(mapping.get("source") or "source"), str))
    expand_langs = kind == "trilingual-view" and not has_direct and not pool.get("disableExpansion")

    candidates = []
    if not expand_langs:
        src_col, src_val = pick_col(raw, mapping.get("source"), ("source", "src", "prompt", "source_text", "term_zh"))
        tgt_col, tgt_val = pick_col(raw, mapping.get("target"), ("target", "reference", "tgt", "target_text", "term_my", "translation"))
        direction = raw.get("direction")
        group = group_val if isinstance(group_val, str) and group_val.strip() else None
        candidates.append({
            "base_id": base_id, "id": base_id, "group_raw": group,
            "src_col": src_col, "tgt_col": tgt_col, "src": src_val, "tgt": tgt_val,
            "direction": direction if isinstance(direction, str) else None,
            "expanded": False, "map_src": src_col, "map_tgt": tgt_col, "map_group": group_col,
        })
    else:
        dirs = directions_declared or ["zh-my", "my-zh"]
        require(isinstance(dirs, list) and dirs, "trilingual directions must be a nonempty list")
        group = group_val if isinstance(group_val, str) and group_val.strip() else None
        for d in dirs:
            if not isinstance(d, str) or "-" not in d:
                continue
            a, b = d.split("-", 1)
            sv, tv = lang_text(raw, a), lang_text(raw, b)
            if sv is None or tv is None:
                continue
            candidates.append({
                "base_id": base_id, "id": f"{base_id}:{d}",
                "group_raw": group if group is not None else ("fam-" + sha_bytes(base_id.encode("utf-8"))[:16]),
                "src_col": a, "tgt_col": b, "src": sv, "tgt": tv,
                "direction": d, "expanded": True,
                "map_src": f"lang:{a}", "map_tgt": f"lang:{b}", "map_group": group_col,
            })
        if not candidates and not raw.get("direction"):
            # Row had neither directional fields nor expandable language pair -> one invalid candidate for location.
            candidates.append({
                "base_id": base_id, "id": base_id, "group_raw": group,
                "src_col": "source", "tgt_col": "target", "src": None, "tgt": None,
                "direction": raw.get("direction") if isinstance(raw.get("direction"), str) else None,
                "expanded": True, "map_src": "lang:?", "map_tgt": "lang:?", "map_group": group_col,
            })

    origin_val = raw.get("origin") or raw.get("source_dataset") or source.get("id") or "r11-intake"
    for c in candidates:
        if not (isinstance(c["group_raw"], str) and c["group_raw"].strip()):
            seed = c["src"] if isinstance(c["src"], str) and c["src"] else f"{pkey}:{line}"
            c["group"] = "fam-" + sha_bytes(str(seed).encode("utf-8"))[:20]
        else:
            c["group"] = c["group_raw"].strip()
        c["origin"] = origin_val if isinstance(origin_val, str) and origin_val.strip() else "r11-intake"
        c["line"] = line
        c["index"] = index
        c["unit_id"] = unit_id
        c["pool"] = pkey
        c["role"] = ROLES_MAP[pool["role"]]
        c["purpose"] = PURPOSE_FOR_ROLE[ROLES_MAP[pool["role"]]]
    return candidates, None, None


def roundtrip_value(raw, map_field, src_or_tgt, lang_of_pair):
    if map_field.startswith("lang:"):
        return lang_text(raw, map_field[5:])
    return raw.get(map_field)


def run_request(request):
    require(request.get("action") in ("intake", None), "unsupported action")
    manifest = request.get("manifest")
    require(isinstance(manifest, dict) and manifest.get("schema") == SCHEMA, "invalid manifest schema")
    require(isinstance(manifest.get("project"), str) and manifest.get("project").strip(), "project required")
    require(isinstance(manifest.get("version"), str) and manifest.get("version").strip(), "version required")
    sources = manifest.get("sources")
    require(isinstance(sources, list) and sources, "sources required")

    base_dir = Path(request.get("baseDir") or ".").resolve()
    output_dir = Path(request["outputDir"]).resolve() if request.get("outputDir") else None

    trainer_dirs = tuple(manifest.get("trainerDirections") or TRAINER_DIRECTIONS)
    max_resp_chars = int(manifest.get("maxResponseChars") or 4096)
    max_resp_tokens = int(manifest.get("maxResponseTokens") or 512)

    by_pool = {}
    findings = []
    blockers_extra = []
    sealed = {"declaredPools": 0, "declaredRows": 0, "filesOpened": 0, "bytesRead": 0, "rowsInTraining": 0}
    sealed_pool_summaries = []
    sealed_pins = []
    terminology_pins = []
    terminology = {"sources": 0, "rawEntries": 0, "accepted": 0, "admitted": False, "sha256": None, "trainingRowsAdded": 0}
    terminology_digests = []
    all_directional = []  # non-sealed, non-guard directional dicts
    all_raw_families = set()  # normalized groups across non-sealed raw rows (pre-expansion)
    raw_total = 0
    seen_pool_names = set()

    for source in sources:
        require(isinstance(source, dict) and isinstance(source.get("id"), str) and source["id"], "source.id required")
        sid = source["id"]
        kind = source.get("kind", "finetune-project")
        require(kind in ("mm-dict", "trilingual-view", "finetune-project"), "unsupported source kind: " + str(kind))
        pools = source.get("pools")
        require(isinstance(pools, list) and pools, "source.pools required")

        source_root = base_dir
        if source.get("projectDir"):
            source_root = resolve_under(base_dir, source["projectDir"])
            require(source_root.is_dir(), "projectDir missing or not a directory")

        for pool in pools:
            require(isinstance(pool, dict) and isinstance(pool.get("name"), str) and pool["name"], "pool.name required")
            pkey = pool["name"]
            require(pkey not in seen_pool_names, "duplicate pool name: " + pkey)
            seen_pool_names.add(pkey)
            role_in = pool.get("role")
            require(role_in in ROLES_MAP, "invalid pool role: " + str(role_in))
            role = ROLES_MAP[role_in]
            pool_kind = pool.get("kind") or kind
            is_dict = pool_kind == "mm-dict" or pool.get("terminologyOnly") is True

            # ---------------- SEALED: never touch filesystem ----------------
            if role == "SEALED_TEST":
                declared_rows = int(pool.get("declaredRows") or 0)
                fams = [str(x) for x in (pool.get("families") or []) if isinstance(x, str) and x.strip()]
                fam_digests = set()
                for f in fams:
                    fam_digests.add(norm_group(f))
                for fd in (pool.get("familyDigests") or []):
                    if isinstance(fd, str):
                        fam_digests.add(fd)
                sealed["declaredPools"] += 1
                sealed["declaredRows"] += declared_rows
                review_digest = pool.get("reviewSha256") or source.get("reviewSha256")
                if not (isinstance(review_digest, str) and HEX64.match(review_digest)):
                    review_digest = sha_obj({"pool": pkey, "role": "SEALED_TEST", "admissionId": source.get("admissionId", sid)})
                pin_sha = pool.get("sha256") if isinstance(pool.get("sha256"), str) and HEX64.match(pool.get("sha256")) else \
                    sha_obj({"pool": pkey, "declaredRows": declared_rows, "families": sorted(fam_digests)})
                sealed_pins.append({
                    "project": manifest["project"], "version": manifest["version"],
                    "id": f"{sid}:{pkey}", "kind": "sealed-metadata", "sha": pin_sha,
                    "schema": "tally.r11.sealed-metadata/v1", "role": "SEALED_TEST",
                    "purpose": "RETENTION", "reviewDigest": review_digest, "pool": pkey,
                })
                sealed_pool_summaries.append({
                    "pool": pkey, "sourceId": sid, "declaredRows": declared_rows,
                    "declaredFamilies": len(fam_digests), "sha256": pin_sha,
                    "familiesNormalized": sorted(fam_digests), "bodyRead": False,
                })
                continue

            # ---------------- Non-sealed pools ----------------
            is_dir_mode = isinstance(pool.get("dir"), str) and bool(pool.get("dir"))
            adm = None
            dir_path = None
            admission_problems = []
            hash_ok = True
            integrity_present = True
            file_sha = None
            fit_raw = None
            file_rel = rel_locator(pool, source)
            file_path = None

            if is_dir_mode:
                dir_path = resolve_under(source_root, pool["dir"])
                adm_path = dir_path / (pool.get("admissionFile") or "admission.json")
                try:
                    adm_raw = read_limited_bytes(adm_path)
                    adm = loads(adm_raw.decode("utf-8-sig"))
                    require(isinstance(adm, dict), "admission.json must be object")
                except Exception:
                    adm = None
                    admission_problems.append("ADMISSION_FILE_INVALID")
                flags_ok = bool(adm is not None and all(adm.get(flag) is True for flag in SIX_FLAGS))
                fit_name = (adm or {}).get("fit_file") or pool.get("file") or "fit.jsonl"
                file_path = dir_path / fit_name
                file_rel = (pool["dir"].rstrip("/\\") + "/" + str(fit_name)).replace("\\", "/")
                try:
                    fit_raw = read_limited_bytes(file_path)
                    file_sha = sha_bytes(fit_raw)
                except Exception:
                    fit_raw = None
                    integrity_present = False
                    admission_problems.append("SOURCE_FILE_MISSING")
                if adm is not None:
                    for flag in SIX_FLAGS:
                        if adm.get(flag) is not True:
                            admission_problems.append("FLAG_" + flag)
                    if file_sha is not None and adm.get("sha256") != file_sha:
                        hash_ok = False
                        admission_problems.append("SOURCE_HASH_MISMATCH")
                review_path = dir_path / "review.md"
                review_ok = False
                review_digest = sha_obj({"pool": pkey, "review": "missing"})
                try:
                    rev_raw = read_limited_bytes(review_path)
                    review_digest = sha_bytes(rev_raw)
                    if len(rev_raw) > 0 and adm is not None and adm.get("review_sha256") == review_digest:
                        review_ok = True
                    else:
                        admission_problems.append("REVIEW_INVALID")
                except Exception:
                    admission_problems.append("MISSING_REVIEW_FILE")
            else:
                flags_ok = True
                require(isinstance(pool.get("file"), str) and pool.get("file"), "pool.file or pool.dir required: " + pkey)
                file_path = resolve_under(source_root, pool["file"])
                try:
                    fit_raw = read_limited_bytes(file_path)
                    file_sha = sha_bytes(fit_raw)
                except Exception:
                    fit_raw = None
                    integrity_present = False
                    hash_ok = False
                    admission_problems.append("SOURCE_FILE_MISSING")
                expected_sha = pool.get("sha256")
                if expected_sha is not None and file_sha is not None and expected_sha != file_sha:
                    hash_ok = False
                    admission_problems.append("SOURCE_HASH_MISMATCH")
                # Review binding for file mode (pool key overrides source key; explicit null disables pool review).
                review_specified = "reviewFile" in pool or "review" in pool or "reviewSha256" in pool or "reviewFile" in source
                review_file_rel = pool.get("reviewFile") if "reviewFile" in pool else source.get("reviewFile")
                review_ok = False
                review_digest = sha_obj({"pool": pkey, "review": "missing"})
                if isinstance(review_file_rel, str) and review_file_rel:
                    try:
                        rpath = resolve_under(source_root, review_file_rel)
                        rev_raw = read_limited_bytes(rpath)
                        review_digest = sha_bytes(rev_raw)
                        expected_rsha = pool.get("reviewSha256") or source.get("reviewSha256")
                        if len(rev_raw) > 0 and (expected_rsha is None or expected_rsha == review_digest):
                            review_ok = True
                        else:
                            admission_problems.append("REVIEW_INVALID")
                    except Exception:
                        admission_problems.append("MISSING_REVIEW_FILE")
                else:
                    inline_review = pool.get("review") if isinstance(pool.get("review"), dict) else source.get("review")
                    rok, _ = check_review_obj(inline_review)
                    if rok:
                        review_ok = True
                        review_digest = sha_obj(inline_review)
                    elif review_specified or pool.get("requireReview") is not False:
                        admission_problems.append("MISSING_REVIEW")

            license_scope = pool.get("licenseScope") or source.get("licenseScope") or manifest.get("licenseScope") or ""
            license_ok = bool(str(license_scope).strip()) and str(license_scope).strip().lower() not in ("unknown", "none", "n/a")
            source_admitted = source.get("admitted") is not False and pool.get("admitted") is not False
            status_text = str(pool.get("admissionStatus") or source.get("admissionStatus") or "").upper()
            if status_text in BAD_ADMISSION_STATUS:
                source_admitted = False
            pool_admitted = source_admitted and hash_ok and integrity_present and flags_ok
            if pool_kind == "mm-dict":
                pool_admitted = pool_admitted and license_ok

            raw_rows = []
            if fit_raw is not None:
                suffix = Path(str(file_path)).suffix.lower()
                try:
                    raw_rows = parse_table_bytes(fit_raw, suffix)
                except Exception as exc:
                    raw_rows = []
                    admission_problems.append("PARSE_ERROR")
                    pool_admitted = False
                    review_ok = False
            raw_count = len(raw_rows)
            raw_total += raw_count
            by_pool[pkey] = {
                "raw": raw_count, "families": 0, "loaded": 0, "filtered": 0,
                "admitted": bool(pool_admitted), "reviewOk": bool(review_ok),
            }

            # Terminology-only path for MM-Dict: never enters training pools or sourceMapping training roles.
            if is_dict:
                accepted_dict = 0
                row_review_required = pool.get("rowReviewRequired") is True
                for item in raw_rows:
                    line, index, raw = item["line"], item["index"], item["raw"]
                    reasons = []
                    loader_reasons = []
                    if item["error"] or raw is None:
                        reasons.append("INVALID_FIELD")
                        if item["error"]:
                            loader_reasons.append(str(item["error"])[:80])
                        rid = None
                        gid = None
                    else:
                        rid = raw.get("id") if isinstance(raw.get("id"), str) else (raw.get("word") if isinstance(raw.get("word"), str) else None)
                        gid = raw.get("family") if isinstance(raw.get("family"), str) else None
                        if raw.get("role") in SEALED_ROW_ROLES or raw.get("split") in SEALED_ROW_SPLITS:
                            reasons.append("SEALED_ROLE_IN_SOURCE")
                            findings.append({
                                "kind": "FILTER", "pool": pkey, "sourceId": sid, "sourceSha256": file_sha,
                                "line": line, "index": index, "id": rid, "group": gid, "direction": None,
                                "reasons": sorted(set(reasons)), "loaderReasons": [], "related": [],
                            })
                            by_pool[pkey]["filtered"] += 1
                            continue
                        row_ok, row_reject = check_review_obj(raw.get("review"))
                        if row_review_required and not row_ok:
                            reasons.append("ROW_NOT_ADMITTED" if row_reject else "MISSING_REVIEW")
                        if not pool_admitted:
                            reasons.append("ROW_NOT_ADMITTED")
                        if not review_ok:
                            reasons.append("MISSING_REVIEW")
                        term = first_text(raw, ("term_my", "my", "word", "headword", "term")) or first_text(raw, ("term_zh", "zh", "gloss"))
                        if not term:
                            reasons.append("INVALID_FIELD")
                        if not reasons:
                            accepted_dict += 1
                            terminology_digests.append(sha_obj({"term": term, "line": line, "pool": pkey}))
                    if reasons:
                        findings.append({
                            "kind": "FILTER", "pool": pkey, "sourceId": sid, "sourceSha256": file_sha,
                            "line": line, "index": index, "id": rid, "group": gid, "direction": None,
                            "reasons": sorted(set(reasons)), "loaderReasons": sorted(set(loader_reasons)), "related": [],
                        })
                        by_pool[pkey]["filtered"] += 1
                terminology["sources"] += 1
                terminology["rawEntries"] += raw_count
                terminology["accepted"] += accepted_dict
                by_pool[pkey]["loaded"] = accepted_dict
                dict_ok = pool_admitted and review_ok
                terminology["admitted"] = bool(terminology["admitted"] or (dict_ok and accepted_dict > 0))
                if dict_ok and accepted_dict > 0:
                    terminology_pins.append({
                        "project": manifest["project"], "version": manifest["version"],
                        "id": f"{sid}:{pkey}", "kind": "terminology-reference",
                        "sha": sha_obj(sorted(terminology_digests)), "schema": "tally.r11.terminology/v1",
                        "role": "REFERENCE", "purpose": "TERMINOLOGY", "reviewDigest": review_digest,
                    })
                continue

            mapping = {**(source.get("mapping") or {}), **(pool.get("mapping") or {})}
            pool_rows = []
            pool_raw_families = set()
            for item in raw_rows:
                line, index, raw = item["line"], item["index"], item["raw"]
                if item["error"] or raw is None:
                    findings.append({
                        "kind": "FILTER", "pool": pkey, "sourceId": sid, "sourceSha256": file_sha,
                        "line": line, "index": index, "id": None, "group": None, "direction": None,
                        "reasons": ["INVALID_FIELD"], "loaderReasons": ["JSON_OR_ROW_PARSE_ERROR"], "related": [],
                    })
                    by_pool[pkey]["filtered"] += 1
                    continue
                candidates, guard_reason, guard_meta = expand_row(raw, line, index, pool, source, mapping, pool_kind, pkey)
                if guard_reason:
                    findings.append({
                        "kind": "FILTER", "pool": pkey, "sourceId": sid, "sourceSha256": file_sha,
                        **guard_meta, "reasons": [guard_reason], "loaderReasons": [], "related": [],
                    })
                    by_pool[pkey]["filtered"] += 1
                    continue
                row_review_ok, row_reject = check_review_obj(raw.get("review"))
                row_review_required = pool.get("rowReviewRequired") is True
                row_admitted_flag = True
                if role == "FIT":
                    if is_dir_mode:
                        row_admitted_flag = raw.get("training_admitted") is True
                    else:
                        row_admitted_flag = raw.get("training_admitted") is not False
                else:
                    row_admitted_flag = raw.get("training_admitted") is not False
                row_status = str(raw.get("admission_status") or "").upper()
                if row_status in BAD_ADMISSION_STATUS:
                    row_admitted_flag = False

                for c in candidates:
                    reasons = []
                    loader_reasons = []
                    if not pool_admitted or not row_admitted_flag:
                        reasons.append("ROW_NOT_ADMITTED")
                    if not hash_ok:
                        reasons.append("SOURCE_HASH_MISMATCH")
                    if row_review_required and not row_review_ok:
                        reasons.append("ROW_NOT_ADMITTED" if row_reject else "MISSING_REVIEW")
                    elif not review_ok:
                        reasons.append("MISSING_REVIEW")
                    # Role / split mismatch inside pool file (non-sealed roles).
                    raw_r = raw.get("role")
                    raw_s = raw.get("split")
                    if isinstance(raw_r, str) and raw_r in ROLES_MAP and ROLES_MAP[raw_r] != role:
                        reasons.append("ROLE_MISMATCH")
                    if isinstance(raw_s, str) and role == "FIT" and raw_s not in ("fit", "train"):
                        reasons.append("ROLE_MISMATCH")
                    src, tgt, direction = c["src"], c["tgt"], c["direction"]
                    if not isinstance(src, str) or not src.strip() or not isinstance(tgt, str) or not tgt.strip():
                        reasons.append("INVALID_FIELD")
                    max_chars = int(pool.get("maxResponseChars") or max_resp_chars)
                    max_tokens = int(pool.get("maxResponseTokens") or max_resp_tokens)
                    too_long = isinstance(tgt, str) and len(tgt) > max_chars
                    for tk_key in ("response_tokens", "target_tokens", "output_tokens"):
                        tv = raw.get(tk_key)
                        if isinstance(tv, int) and not isinstance(tv, bool) and tv >= max_tokens:
                            too_long = True
                    if isinstance(raw.get("response_ids"), list) and len(raw["response_ids"]) >= max_tokens:
                        too_long = True
                    if too_long:
                        reasons.append("RESPONSE_TOO_LONG")
                        loader_reasons.append("INVALID_target" if isinstance(tgt, str) and len(tgt) > max_chars else "RESPONSE_TOKEN_LIMIT")
                    elif isinstance(tgt, str) and isinstance(src, str) and len(src) > max_chars:
                        reasons.append("INVALID_FIELD")
                    if not isinstance(direction, str) or not re.match(r"^[a-z]{2,3}-[a-z]{2,3}$", direction):
                        reasons.append("INVALID_FIELD")
                    elif role == "FIT" and direction not in trainer_dirs and not reasons:
                        reasons.append("DIRECTION_UNSUPPORTED")
                    elif role == "FIT" and direction not in trainer_dirs:
                        # Keep direction unsupported explicit alongside other admission/quality causes.
                        if "DIRECTION_UNSUPPORTED" not in reasons and pool.get("trainerDirectionsStrict") is True:
                            reasons.append("DIRECTION_UNSUPPORTED")

                    if reasons:
                        findings.append({
                            "kind": "FILTER", "pool": pkey, "sourceId": sid, "sourceSha256": file_sha,
                            "line": line, "index": index, "id": c["id"], "group": c["group"], "direction": direction,
                            "reasons": sorted(set(reasons)), "loaderReasons": sorted(set(loader_reasons)), "related": [],
                        })
                        by_pool[pkey]["filtered"] += 1
                        # Still track admitted directional rows for denominator/direction accounting when text valid.
                        if isinstance(src, str) and isinstance(tgt, str) and isinstance(direction, str):
                            d_entry = {
                                **c, "source": src, "target": tgt, "sourceId": sid, "sourceSha256": file_sha,
                                "file": file_rel, "fieldMapping": {
                                    "source": c["map_src"], "target": c["map_tgt"], "group": c["map_group"],
                                    "direction": mapping.get("direction") or "direction",
                                },
                                "map_src": c["map_src"], "map_tgt": c["map_tgt"],
                                "loaded": False, "inTraining": False, "_raw": raw,
                            }
                            pool_rows.append(d_entry)
                            all_directional.append(d_entry)
                        continue

                    d_entry = {
                        **c, "source": src, "target": tgt, "sourceId": sid, "sourceSha256": file_sha,
                        "file": file_rel, "fieldMapping": {
                            "source": c["map_src"], "target": c["map_tgt"], "group": c["map_group"],
                            "direction": mapping.get("direction") or "direction",
                        },
                        "map_src": c["map_src"], "map_tgt": c["map_tgt"],
                        "loaded": False, "inTraining": False, "_raw": raw, "_eligible": True,
                    }
                    pool_rows.append(d_entry)
                    all_directional.append(d_entry)
                pool_raw_families.update(norm_group(c["group"]) for c in candidates if c.get("group"))

            # Existing loader quality revalidation on surviving eligible candidates.
            # Chunk at 96 rows: assess() caps report['findings'] at 100 and rows at MAX_ROWS (10000),
            # so 96-row chunks never truncate per-row loader reasons and never exceed the row cap.
            eligible = [c for c in pool_rows if c.get("_eligible")]
            if eligible:
                CHUNK = 96
                q_reports = []
                for start in range(0, len(eligible), CHUNK):
                    chunk_cands = eligible[start:start + CHUNK]
                    screen_rows = [{
                        "id": c["id"], "group": c["group"], "role": "FIT", "direction": c["direction"],
                        "source": c["source"], "target": c["target"], "origin": c["origin"],
                    } for c in chunk_cands]
                    batch_sha = sha_obj(screen_rows)
                    try:
                        q_report, q_clean = assess(screen_rows, "translation", source_sha256=batch_sha)
                    except Exception as exc:
                        for c in chunk_cands:
                            c["_eligible"] = False
                            findings.append({
                                "kind": "FILTER", "pool": pkey, "sourceId": sid, "sourceSha256": file_sha,
                                "line": c["line"], "index": c["index"], "id": c["id"], "group": c["group"],
                                "direction": c["direction"], "reasons": ["QUALITY_SCREEN_ERROR"],
                                "loaderReasons": [str(exc)[:120]], "related": [],
                            })
                            by_pool[pkey]["filtered"] += 1
                        continue
                    q_reports.append(q_report["report_id"])
                    accepted_counts = Counter(r["id"] for r in q_clean)
                    findings_by_idx = {d["row"]: d for d in q_report["findings"]}
                    for idx, c in enumerate(chunk_cands):
                        if accepted_counts.get(c["id"], 0) > 0:
                            accepted_counts[c["id"]] -= 1
                            c["_quality_status"] = "ACCEPT_CANDIDATE"
                            c["_quality_reasons"] = []
                            continue
                        dec = findings_by_idx.get(idx)
                        q_reasons = list(dec["reasons"]) if dec else ["QUALITY_REJECT"]
                        related_idx = list(dec.get("related_rows", [])) if dec else []
                        c["_quality_status"] = dec["status"] if dec else "REJECT"
                        c["_quality_reasons"] = q_reasons
                        c["_eligible"] = False
                        c["_quality_filtered"] = True
                        findings.append({
                            "kind": "FILTER", "pool": pkey, "sourceId": sid, "sourceSha256": file_sha,
                            "line": c["line"], "index": c["index"], "id": c["id"], "group": c["group"],
                            "direction": c["direction"], "reasons": ["QUALITY_FILTER"],
                            "loaderReasons": sorted(set(q_reasons)), "related": [],
                            "relatedRows": [chunk_cands[j]["id"] for j in related_idx if 0 <= j < len(chunk_cands)],
                        })
                        by_pool[pkey]["filtered"] += 1
                by_pool[pkey]["_quality"] = {"chunks": len(q_reports), "report_ids_digest": id_hash(q_reports)}

            loaded_pool = []
            for c in pool_rows:
                if c.get("_eligible"):
                    c["loaded"] = True
                    loaded_pool.append(c)
            by_pool[pkey]["loaded"] = len(loaded_pool)
            by_pool[pkey]["families"] = len({norm_group(c["group"]) for c in pool_rows})

            # Pin candidate for admitted, reviewed pools with loaded content (view content sha computed below).
            by_pool[pkey]["_pin_base"] = {
                "pool": pkey, "sourceId": sid, "role": role, "purpose": PURPOSE_FOR_ROLE[role],
                "reviewDigest": review_digest, "admitted": bool(pool_admitted and review_ok),
                "loaded": len(loaded_pool),
            }

            # Stash loaded rows per pool for publishing and training projection.
            by_pool[pkey]["_loaded_rows"] = loaded_pool
            for fam in pool_raw_families:
                all_raw_families.add(fam)
            by_pool[pkey]["_pool_families_set"] = pool_raw_families

    # Deduplicate raw family denominator from pre-expansion groups of non-sealed rows.
    pre_expansion_families = set()
    for source in sources:
        for pool in source["pools"]:
            role = ROLES_MAP.get(pool.get("role"))
            if role == "SEALED_TEST" or (source.get("kind") == "mm-dict") or pool.get("terminologyOnly") is True:
                continue
            # Families already collected in by_pool[p]["_pool_families_set"] from directional candidates;
            # for non-expanded rows directional candidates cover every non-guard raw row. Also union sealed-guard family? No.
            pre_expansion_families.update(by_pool[pool["name"]]["_pool_families_set"])

    # ---------------- Cross-role isolation (non-sealed text vs non-sealed text, plus sealed declared families) ----------------
    row_conflict_codes = defaultdict(set)
    row_related = defaultdict(set)
    blockers_map = {}
    scan_truncated = False
    max_pairs = int(data_batch.MAX_PAIRS)

    def loc_of(d):
        return {"pool": d["pool"], "line": d["line"], "id": d["id"], "direction": d["direction"]}

    # 1) Family overlap across canonical roles + SEALED_TEST declared family metadata.
    fam_roles = defaultdict(set)
    fam_row_indices = defaultdict(list)
    for idx, d in enumerate(all_directional):
        gk = norm_group(d["group"])
        fam_roles[gk].add(d["role"])
        fam_row_indices[gk].append(idx)
    sealed_fam_owners = defaultdict(list)
    for sp in sealed_pool_summaries:
        for gk in sp["familiesNormalized"]:
            sealed_fam_owners[gk].append(sp["pool"])
            fam_roles[gk].add("SEALED_TEST")

    for gk, roleset in sorted(fam_roles.items()):
        if len(roleset) > 1:
            idxs = fam_row_indices.get(gk, [])
            for i in idxs:
                row_conflict_codes[i].add("CROSS_ROLE_FAMILY")
                for j in idxs:
                    if i != j:
                        row_related[i].add(j)
            blockers_map.setdefault("CROSS_ROLE_FAMILY", []).append({
                "groupDigest": sha_bytes(gk.encode("utf-8")), "roles": sorted(roleset),
                "rowIndices": idxs,
                "sealedPools": sealed_fam_owners.get(gk, []),
            })

    # 2) Near / exact / reverse translation pair across distinct canonical roles (batch.py compare_pools rule).
    # Iterate only distinct-role bucket combinations so single-role pools do zero quadratic work.
    compared = 0
    scan_truncated = False
    max_pairs = int(data_batch.MAX_PAIRS)
    role_buckets = defaultdict(list)
    for idx, d in enumerate(all_directional):
        role_buckets[d["role"]].append(idx)
    for ra, rb in itertools.combinations(sorted(role_buckets.keys()), 2):
        if scan_truncated:
            break
        for i in role_buckets[ra]:
            if scan_truncated:
                break
            for j in role_buckets[rb]:
                if compared >= max_pairs:
                    scan_truncated = True
                    break
                compared += 1
                a_row, b_row = all_directional[i], all_directional[j]
                pair_codes = set()
                for x_row, y_row in ((a_row, b_row), (b_row, a_row)):
                    ka = data_batch.key(x_row["source"])
                    kb = data_batch.key(y_row["source"] if y_row["direction"] == x_row["direction"] else y_row["target"])
                    full_reverse = (
                        x_row["direction"] != y_row["direction"]
                        and ka and ka == data_batch.key(y_row["target"])
                        and data_batch.key(x_row["target"]) == data_batch.key(y_row["source"])
                        and data_batch.key(y_row["source"]) != data_batch.key(y_row["target"])
                    )
                    if full_reverse:
                        pair_codes.add("REVERSE_PAIR_CONFLICT")
                    elif ka and kb and ka == kb:
                        pair_codes.add("REVERSE_PAIR_CONFLICT" if x_row["direction"] != y_row["direction"] else "CROSS_ROLE_EXACT_DUPLICATE")
                    elif len(ka) >= 6 and len(kb) >= 6 and grams_jaccard(ka, kb) >= 0.75:
                        pair_codes.add("CROSS_ROLE_NEAR_DUPLICATE")
                if pair_codes:
                    for code in pair_codes:
                        row_conflict_codes[i].add(code)
                        row_conflict_codes[j].add(code)
                    row_related[i].add(j)
                    row_related[j].add(i)
                    for code in pair_codes:
                        blockers_map.setdefault(code, []).append({"rowIndices": [i, j]})

    # 3) Trilingual same-source conflict: cross-pool same unit_id or conflicting mapping for same unit+direction.
    by_unit_roles = defaultdict(set)
    by_unit_role_rows = defaultdict(list)
    by_unit_dir_sig = defaultdict(lambda: defaultdict(list))
    for idx, d in enumerate(all_directional):
        uid = d.get("unit_id")
        if not uid:
            continue
        by_unit_roles[uid].add(d["role"])
        by_unit_role_rows[(uid, d["role"])].append(idx)
        sig = data_batch.key(d["source"]) + "=>" + data_batch.key(d["target"])
        by_unit_dir_sig[(uid, d["direction"])][sig].append(idx)

    tri_conflict_rows = set()
    for uid, roleset in by_unit_roles.items():
        if len(roleset) > 1:
            idxs = []
            for r in sorted(roleset):
                idxs.extend(by_unit_role_rows[(uid, r)])
            tri_conflict_rows.update(idxs)
    for (uid, direction), sig_map in by_unit_dir_sig.items():
        if len(sig_map) > 1:
            for idxs in sig_map.values():
                tri_conflict_rows.update(idxs)
    if tri_conflict_rows:
        tlist = sorted(tri_conflict_rows)
        for i in tlist:
            row_conflict_codes[i].add("TRILINGUAL_SOURCE_CONFLICT")
            for j in tlist:
                if i != j:
                    row_related[j if False else i].add(j)
        blockers_map.setdefault("TRILINGUAL_SOURCE_CONFLICT", []).append({"rowIndices": tlist})

    if scan_truncated:
        blockers_map.setdefault("ISOLATION_SCAN_TRUNCATED", []).append({"rowIndices": []})

    # Build blockers summary + CONFLICT findings.
    blockers = []
    for code in sorted(blockers_map.keys()):
        affected = set()
        locs = []
        for item in blockers_map[code]:
            for idx in item.get("rowIndices", []):
                if idx in affected:
                    continue
                affected.add(idx)
                if len(locs) < 50:
                    locs.append(loc_of(all_directional[idx]))
            for sp_name in item.get("sealedPools", []) or []:
                if len(locs) < 50:
                    locs.append({"pool": sp_name, "line": None, "id": None, "sealed": True})
        blockers.append({"code": code, "count": len(affected), "locators": locs})

    for idx, codes in sorted(row_conflict_codes.items()):
        if not codes:
            continue
        d = all_directional[idx]
        related = [loc_of(all_directional[j]) for j in sorted(row_related[idx])[:16] if j != idx]
        findings.append({
            "kind": "CONFLICT", "pool": d["pool"], "sourceId": d["sourceId"], "sourceSha256": d["sourceSha256"],
            "line": d["line"], "index": d["index"], "id": d["id"], "group": d["group"],
            "direction": d["direction"], "reasons": sorted(codes), "loaderReasons": [], "related": related,
        })

    freeze_blocked = bool(blockers)

    # Reconcile loaded flags with cross-role blockers: loaded pool view stays row-level eligible preview;
    # trainingRows are authorized ONLY when !freezeBlocked and pool FIT is clean-loaded.
    filter_reason_counter = Counter()
    conflict_reason_counter = Counter()
    for f in findings:
        if f["kind"] == "FILTER":
            for code in f["reasons"]:
                filter_reason_counter[code] += 1
        elif f["kind"] == "CONFLICT":
            for code in f["reasons"]:
                conflict_reason_counter[code] += 1

    # byDirection over non-sealed directional sourceMapping rows.
    by_direction = {}
    source_mapping = []
    round_checked = 0
    round_matched = 0
    round_by_dir = defaultdict(lambda: {"checked": 0, "matched": 0})
    loaded_directional = [d for d in all_directional if d.get("loaded")]

    # Unique published row ids per pool (original row ids stay in originalId).
    used_pub_ids = defaultdict(set)
    for d in all_directional:
        base = d["id"]
        pid = base
        used = used_pub_ids[d["pool"]]
        while pid in used:
            pid = f"{base}~{d['line']}:{len(used)}"
        used.add(pid)
        d["pub_id"] = pid

    for d in all_directional:
        bd = by_direction.setdefault(d["direction"], {"raw": 0, "loaded": 0, "filtered": 0})
        bd["raw"] += 1
        if d.get("loaded"):
            bd["loaded"] += 1

    for d in all_directional:
        entry = {
            "id": d["pub_id"], "pool": d["pool"], "role": d["role"], "purpose": d["purpose"],
            "direction": d["direction"], "line": d["line"], "index": d["index"],
            "originalId": d["base_id"], "originalRowId": d["id"], "group": d["group"], "unitId": d.get("unit_id"),
            "sourceFile": d["file"], "sourceSha256": d["sourceSha256"], "fieldMapping": d["fieldMapping"],
            "loaded": bool(d.get("loaded")), "inTraining": False,
        }
        source_mapping.append(entry)
        # Inverse mapping round-trip from original raw row fields.
        raw = d["_raw"]
        rsrc = roundtrip_value(raw, d["map_src"], "source", d["direction"])
        rtgt = roundtrip_value(raw, d["map_tgt"], "target", d["direction"])
        round_checked += 1
        rbd = round_by_dir[d["direction"]]
        rbd["checked"] += 1
        if isinstance(rsrc, str) and isinstance(rtgt, str) and rsrc == d["source"] and rtgt == d["target"]:
            round_matched += 1
            rbd["matched"] += 1

    # Count filtered per direction from FILTER findings that carry a direction (excluding quality duplicates? one finding per filtered item).
    dir_filtered_count = Counter(f["direction"] for f in findings if f["kind"] == "FILTER" and f.get("direction"))
    for direction, cnt in dir_filtered_count.items():
        bd = by_direction.setdefault(direction, {"raw": 0, "loaded": 0, "filtered": 0})
        bd["filtered"] = cnt
    for direction, bd in by_direction.items():
        bd["filtered"] = int(dir_filtered_count.get(direction, 0))

    # Build loaderChecks per direction from _quality decisions stored on candidates.
    per_dir = {"zh-my": {"checked": 0, "accepted": 0, "filtered": 0, "reasons": {}}, "my-zh": {"checked": 0, "accepted": 0, "filtered": 0, "reasons": {}}}
    for d in all_directional:
        if "_quality_status" in d:
            pd = per_dir.setdefault(d["direction"], {"checked": 0, "accepted": 0, "filtered": 0, "reasons": {}})
            pd["checked"] += 1
            if d["_quality_status"] == "ACCEPT_CANDIDATE":
                pd["accepted"] += 1
            else:
                pd["filtered"] += 1
                for rc in d.get("_quality_reasons", []):
                    pd["reasons"][rc] = pd["reasons"].get(rc, 0) + 1
    for pd in per_dir.values():
        pd["reasons"] = dict(sorted(pd["reasons"].items()))

    # ---------------- Publish loaded non-sealed views & read back ----------------
    published_files = []
    py_mismatches = []
    if output_dir is not None:
        output_dir.mkdir(parents=True, exist_ok=True)
    total_py_read = 0
    total_py_fit_read = 0
    all_read_ids = []
    expected_loaded_total = 0

    # Group loaded FIT rows for training projection from non-sealed non-dict FIT pools.
    fit_loaded = [d for d in loaded_directional if d["role"] == "FIT"]
    # Preserve pool order: all_directional order is deterministic manifest order.
    training_rows = []
    if not freeze_blocked:
        for d in fit_loaded:
            training_rows.append({
                "id": d["pub_id"], "group": d["group"], "role": "FIT", "purpose": "FIT",
                "direction": d["direction"], "source": d["source"], "target": d["target"],
                "origin": d["origin"], "sourcePool": d["pool"], "sourceLine": d["line"],
                "sourceIndex": d["index"], "sourceSha256": d["sourceSha256"],
            })
    training_id_keys = {(r["sourcePool"], r["id"], r["direction"], r["sourceLine"]) for r in training_rows}
    for sm in source_mapping:
        sm["inTraining"] = (sm["pool"], sm["id"], sm["direction"], sm["line"]) in training_id_keys and sm["role"] == "FIT"

    for pool_name, info in by_pool.items():
        loaded_list = info.get("_loaded_rows", [])
        pin_base = info.get("_pin_base")
        if loaded_list and pin_base is not None:
            pub_rows = [{
                "id": c["pub_id"], "group": c["group"],
                "role": LEGACY_ROLE_FOR_POOL.get(pin_base["role"], "FIT"),
                "direction": c["direction"], "source": c["source"], "target": c["target"],
                "origin": c["origin"], "source_sha256": c["sourceSha256"], "source_row": c["line"],
            } for c in loaded_list]
            expected_loaded_total += len(pub_rows)
            pin_base["sha"] = sha_bytes(b"".join(canonical_bytes(r) + b"\n" for r in pub_rows))
            pin_base["rows"] = len(pub_rows)
            # Shard to stay well inside existing loader limits (publish_rows 16MB, read_rows 10k rows).
            shard_list = []
            cur = []
            cur_bytes = 0
            for pr in pub_rows:
                line_bytes = canonical_bytes(pr) + b"\n"
                if cur and (len(cur) >= 4000 or cur_bytes + len(line_bytes) > 8 * 1024 * 1024):
                    shard_list.append(cur)
                    cur = []
                    cur_bytes = 0
                cur.append(pr)
                cur_bytes += len(line_bytes)
            if cur:
                shard_list.append(cur)
            for shard_index, chunk_rows in enumerate(shard_list):
                if output_dir is not None:
                    dest, written_sha = publish_rows(chunk_rows, str(output_dir))
                    can_legacy = all(r["direction"] in TRAINER_DIRECTIONS for r in chunk_rows)
                    try:
                        if can_legacy:
                            rr = legacy_read_rows(Path(dest))
                            check_data(rr)
                        else:
                            rr = [loads(line) for line in Path(dest).read_text(encoding="utf-8").splitlines() if line.strip()]
                        raw_back = read_limited_bytes(dest)
                        sha_ok = sha_bytes(raw_back) == written_sha
                        rows_match = len(rr) == len(chunk_rows) and all(
                            canonical_bytes(a) == canonical_bytes(b) for a, b in zip(rr, chunk_rows))
                        if not sha_ok:
                            py_mismatches.append(f"sha:{pool_name}:{shard_index}")
                        if not rows_match:
                            py_mismatches.append(f"rows:{pool_name}:{shard_index}")
                        read_count = len(rr)
                    except Exception as exc:
                        sha_ok = False
                        read_count = 0
                        py_mismatches.append(f"exception:{pool_name}:{shard_index}:{str(exc)[:80]}")
                        rr = []
                else:
                    dest = None
                    written_sha = sha_bytes(b"".join(canonical_bytes(r) + b"\n" for r in chunk_rows))
                    sha_ok = True
                    rows_match = True
                    read_count = len(chunk_rows)
                    rr = chunk_rows
                total_py_read += read_count
                is_fit_pool = pin_base["role"] == "FIT"
                if is_fit_pool:
                    total_py_fit_read += read_count
                all_read_ids.extend(r["id"] for r in rr)
                published_files.append({
                    "pool": pool_name, "role": pin_base["role"], "purpose": pin_base["purpose"],
                    "shardIndex": shard_index, "shardCount": len(shard_list),
                    "file": Path(dest).name if dest else None, "path": str(dest) if dest else None,
                    "sha256": written_sha, "rows": read_count, "expectedRows": len(chunk_rows),
                    "shaVerified": bool(sha_ok and rows_match),
                    "idsDigest": id_hash([r["id"] for r in chunk_rows]),
                })

    by_direction_clean = {
        k: {"raw": v["raw"], "loaded": v["loaded"], "filtered": v["filtered"]}
        for k, v in sorted(by_direction.items())
    }
    counts_by_pool = {}
    for k, v in sorted(by_pool.items()):
        counts_by_pool[k] = {
            "raw": v["raw"], "families": v["families"], "loaded": v["loaded"], "filtered": v["filtered"],
            "admitted": v["admitted"], "reviewOk": v["reviewOk"],
        }

    families_count = len(pre_expansion_families)
    directed_count = len(source_mapping)
    raw_count_total = sum(v["raw"] for v in counts_by_pool.values())
    denominators = {"raw": raw_count_total, "families": families_count, "directed": directed_count}
    loaded_total = sum(v["loaded"] for v in counts_by_pool.values())
    filtered_total = sum(v["filtered"] for v in counts_by_pool.values())

    training_authorized = (not freeze_blocked) and len(training_rows) > 0
    if families_count == 0 or raw_count_total < families_count or directed_count < families_count:
        training_authorized = False

    status = "BLOCKED" if freeze_blocked else ("READY" if training_authorized and filtered_total == 0 and not findings else "FILTERED")

    # Pin candidates for TS ArtifactPin construction (non-sealed admitted & reviewed & loaded pins + sealed metadata pins).
    view_pin_candidates = []
    for pool_name in sorted(by_pool.keys()):
        pb = by_pool[pool_name].get("_pin_base")
        if pb and pb["admitted"] and pb["loaded"] > 0:
            view_pin_candidates.append({
                "pool": pool_name, "role": pb["role"], "purpose": pb["purpose"],
                "sha": pb.get("sha") or sha_obj({"pool": pool_name, "rows": pb["loaded"]}),
                "reviewDigest": pb["reviewDigest"], "id": f"{pb['sourceId']}:{pool_name}", "rows": pb["loaded"],
            })
    # terminology summary sha (entries digest chain)
    if terminology_digests:
        terminology["sha256"] = id_hash(terminology_digests)

    family_keys_sorted = sorted(pre_expansion_families)
    return {
        "schema": "tally-r11-intake-core/v1",
        "loaderVersion": LOADER_VERSION,
        "freezeBlocked": freeze_blocked,
        "trainingAuthorized": training_authorized,
        "status": status,
        "blockers": blockers,
        "conflictReasons": dict(sorted(conflict_reason_counter.items())),
        "filterReasons": dict(sorted(filter_reason_counter.items())),
        "findings": findings,
        "trainingRows": training_rows,
        "denominators": denominators,
        "familiesDigest": id_hash(family_keys_sorted),
        "counts": {
            "raw": raw_count_total, "families": families_count, "directed": directed_count,
            "loaded": loaded_total, "filtered": filtered_total, "training": len(training_rows),
            "conflicted": sum(1 for f in findings if f["kind"] == "CONFLICT"),
            "reasons": dict(sorted(filter_reason_counter.items())),
            "byPool": counts_by_pool, "byDirection": by_direction_clean,
        },
        "sealed": sealed,
        "sealedPoolSummaries": [{k: v for k, v in sp.items() if k != "familiesNormalized"} for sp in sealed_pool_summaries],
        "sealedPinCandidates": [{k: v for k, v in p.items() if k != "pool"} for p in sealed_pins],
        "viewPinCandidates": view_pin_candidates,
        "terminologyPins": terminology_pins,
        "terminology": terminology,
        "sourceMapping": source_mapping,
        "roundTrip": {
            "checked": round_checked, "matched": round_matched,
            "perDirection": {k: dict(v) for k, v in sorted(round_by_dir.items())},
        },
        "loaderChecks": {
            "version": LOADER_VERSION,
            "existingModules": [
                "xmodel_ext.data.quality.assess",
                "xmodel_ext.data.intake.publish_rows",
                "xmodel_ext.data._legacy_jsonl.read_rows",
                "xmodel_ext.data._legacy_jsonl.check_data",
                "batch.compare_pools (key/grams/MAX_PAIRS rule)",
            ],
            "perDirection": per_dir,
        },
        "publishedFiles": published_files,
        "readback": {
            "pythonVerified": not py_mismatches and total_py_read == expected_loaded_total,
            "pythonRows": total_py_read, "pythonFitRows": total_py_fit_read,
            "expectedLoadedRows": expected_loaded_total,
            "pythonIdsDigest": id_hash(all_read_ids),
            "mismatches": py_mismatches,
        },
    }


def run_request_guarded(request):
    return run_request(request)
