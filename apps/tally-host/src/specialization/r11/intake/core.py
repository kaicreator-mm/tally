"""R11-B01 v2 read-only intake after independent-review FAIL remediation.

Invariants (P1/P2 review remediation):
- SEALED pools never touch the filesystem. Sealed/test/split labels in row payloads are matched
  case-insensitively BEFORE text extraction and never enter training, mapping or cross-pool text scans.
- Cross-role isolation uses exact hash buckets and trigram inverted indexes by language side; there is
  no brute-force row-pair budget. Only genuine inverted-index postings/candidate budget overflow fails closed.
- Missing/invalid source/target are filtered first and counted in pool raw/filtered denominators.
- Only the locked authorized FIT training view is ever staged, read back (Python + TS) and committed;
  when trainingAuthorized is false nothing is written to the caller's outputDir and trainingRows/artifactPins are [].
- Multi-shard pins bind an on-disk per-view manifest file (sha256 of its bytes) listing ordered shard SHAs;
  an ordered published index manifest is also written to disk and returned for readback.
- SourceLock denominators/familyDigest cover ONLY the locked training view; sealed pins use purpose SEALED_TEST.
"""
from collections import Counter, defaultdict
import hashlib
import io
import json
import os
from pathlib import Path
import re
import tempfile

from xmodel_ext.contracts import loads, require
from xmodel_ext.data.quality import assess
from xmodel_ext.data.intake import publish_rows
from xmodel_ext.data._legacy_jsonl import read_rows as legacy_read_rows, check_data
import batch as data_batch

SCHEMA = "tally-r11-intake-v1"
LOADER_VERSION = "r11-intake-loader-v2"
ROLES_MAP = {
    "FIT": "FIT",
    "DEV": "DEV",
    "DEV_SELECTION": "DEV",
    "RETENTION": "RETENTION",
    "SEALED_TEST": "SEALED_TEST",
    "INDEPENDENT_EVAL": "SEALED_TEST",
}
PURPOSE_FOR_ROLE = {"FIT": "FIT", "DEV": "DEV", "RETENTION": "RETENTION", "SEALED_TEST": "SEALED_TEST"}
SEALED_ROW_ROLE_UP = {"SEALED_TEST", "INDEPENDENT_EVAL", "TEST", "INDEPENDENT_TEST", "SEALED"}
SEALED_ROW_SPLIT_LO = {"test", "sealed", "sealed_test", "sealed-test", "independent_test", "independent-test"}
TRAINER_DIRECTIONS = ("zh-my", "my-zh")
SIX_FLAGS = (
    "training_admitted", "external_accepted", "historical_checked",
    "dev_disjoint", "test_fingerprints_disjoint", "family_disjoint",
)
ACCEPT_VERDICTS = {"ACCEPT", "ACCEPTED", "APPROVED", "PASS", "OK", "VERIFIED"}
BAD_ADMISSION_STATUS = {"PENDING_VERIFICATION", "QUARANTINED", "DUPLICATE_EXCLUDED", "REJECTED", "BLOCKED", "PENDING"}
MAX_READ_BYTES = 64 * 1024 * 1024
MAX_ROWS_PER_FILE = 100000
HEX64 = re.compile(r"^[0-9a-f]{64}$")
DIR_RE = re.compile(r"^[a-z]{2,3}-[a-z]{2,3}$")
QUALITY_CHUNK = 96
DEFAULT_MAX_COMPARISONS = 5_000_000


def sha_bytes(data):
    return hashlib.sha256(data).hexdigest()


def canonical_bytes(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")


def sha_obj(value):
    return sha_bytes(canonical_bytes(value))


def id_hash(values):
    return hashlib.sha256(("\n".join(sorted(str(v) for v in values))).encode("utf-8")).hexdigest()


def norm_group(value):
    return data_batch.key(str(value)) if value is not None else ""


def norm_text(value):
    return data_batch.key(value) if isinstance(value, str) else ""


def grams_jaccard(a, b):
    if not a or not b:
        return 0.0
    union = len(a | b)
    return (len(a & b) / union) if union else 0.0


def is_sealed_label(role_val, split_val):
    ru = role_val.strip().upper() if isinstance(role_val, str) else ""
    sl = split_val.strip().lower() if isinstance(split_val, str) else ""
    return (
        ru in SEALED_ROW_ROLE_UP
        or ru.startswith("SEALED_")
        or ru.startswith("SEALED-")
        or sl in SEALED_ROW_SPLIT_LO
        or sl.startswith("sealed")
        or sl.startswith("independent_test")
        or sl.startswith("independent-test")
    )


EVAL_LABEL_UP = {"EVAL", "EVALUATION", "VALIDATION"}


def is_eval_label(role_val, split_val=None):
    ru = role_val.strip().upper() if isinstance(role_val, str) else ""
    sl = split_val.strip().upper() if isinstance(split_val, str) else ""
    return ru in EVAL_LABEL_UP or sl in EVAL_LABEL_UP


def guard_reasons(role_val, split_val):
    codes = set()
    if is_sealed_label(role_val, split_val):
        codes.add("SEALED_ROLE_IN_SOURCE")
    if is_eval_label(role_val, split_val):
        codes.add("EVAL_ROLE_IN_SOURCE")
    return sorted(codes)


def read_limited_bytes(path):
    p = Path(path)
    require(p.is_file(), "missing file: " + p.name)
    size = p.stat().st_size
    require(size <= MAX_READ_BYTES, "file exceeds intake byte limit: " + p.name)
    raw = p.read_bytes()
    require(len(raw) <= MAX_READ_BYTES, "file exceeds intake byte limit")
    return raw


def write_immutable(path, data):
    """Exclusive create of content-addressed immutable bytes; verify if already present."""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    if p.exists():
        existing = p.read_bytes()
        require(existing == data, "immutable target exists with different content: " + p.name)
        return p
    fd, tmp = tempfile.mkstemp(prefix=".r11-write-", dir=str(p.parent))
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            os.link(tmp, p)
        except FileExistsError:
            require(p.read_bytes() == data, "immutable target raced with different content: " + p.name)
    finally:
        try:
            os.unlink(tmp)
        except OSError:
            pass
    return p


def parse_table_bytes(raw, suffix):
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
            except Exception as exc:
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
        return [{"raw": x if isinstance(x, dict) else None, "line": i + 1, "index": i,
                 "error": None if isinstance(x, dict) else "row_not_object"} for i, x in enumerate(obj)]
    if suffix == ".csv":
        import csv as _csv
        reader = _csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
        rows = []
        for i, r in enumerate(reader):
            require(len(rows) < MAX_ROWS_PER_FILE, "row limit exceeded")
            clean = {k: v for k, v in r.items() if k is not None}
            rows.append({"raw": clean, "line": i + 1, "index": i, "error": None})
        return rows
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
    return p.resolve() if p.is_absolute() else (root / p).resolve()


def logical_file_label(pool, fit_name=None):
    """Logical non-absolute file locator (never leaks host directory paths)."""
    raw_f = pool.get("file")
    if isinstance(raw_f, str) and raw_f:
        p = Path(raw_f)
        if p.is_absolute() or re.match(r"^[A-Za-z]:", raw_f):
            return p.name
        segs = [seg for seg in raw_f.replace("\\", "/").split("/") if seg and seg not in (".", "..")]
        return "/".join(segs[-3:]) if segs else p.name
    d = pool.get("dir")
    if isinstance(d, str) and d:
        pd = Path(d)
        dname = (pd.name or "pool") if pd.is_absolute() else ([seg for seg in d.replace("\\", "/").split("/") if seg and seg not in (".", "..")] or ["pool"])[-1]
        return f"{dname}/{fit_name or 'fit.jsonl'}"
    return pool["name"] + "/manifest-only"


def rel_locator(pool):
    return logical_file_label(pool)


def expand_row(raw, line, index, pool, source, mapping, kind, pkey):
    # Case-insensitive seal/test/split guard BEFORE any source/target text is touched.
    gcodes = guard_reasons(raw.get("role"), raw.get("split"))
    if gcodes:
        return [], {
            "guardReasons": gcodes,
            "line": line, "index": index,
            "id": raw.get("id") if isinstance(raw.get("id"), str) else None,
            "group": raw.get("group") if isinstance(raw.get("group"), str) else None,
            "direction": raw.get("direction") if isinstance(raw.get("direction"), str) else None,
        }

    rid_raw = raw.get(mapping["id"]) if mapping.get("id") else raw.get("id")
    base_id = rid_raw if isinstance(rid_raw, str) and rid_raw else (
        raw.get("unit_id") if isinstance(raw.get("unit_id"), str) and raw.get("unit_id") else f"{pkey}-{line}")
    group_col, group_val = pick_col(raw, mapping.get("group"),
                                    ("group", "family", "family_id", "scenario_family_id", "reconciled_group_id", "group_id", "semantic_family"))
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
        candidates.append({
            "base_id": base_id, "id": base_id, "group_raw": group_val,
            "src_col": src_col, "tgt_col": tgt_col, "src": src_val, "tgt": tgt_val,
            "direction": direction if isinstance(direction, str) else None, "expanded": False,
            "map_src": src_col, "map_tgt": tgt_col, "map_group": group_col,
        })
    else:
        dirs = directions_declared or ["zh-my", "my-zh"]
        require(isinstance(dirs, list) and dirs, "trilingual directions must be a nonempty list")
        for d in dirs:
            if not isinstance(d, str) or "-" not in d:
                continue
            a, b = d.split("-", 1)
            sv, tv = lang_text(raw, a), lang_text(raw, b)
            if sv is None or tv is None:
                continue
            candidates.append({
                "base_id": base_id, "id": f"{base_id}:{d}",
                "group_raw": group_val if isinstance(group_val, str) and group_val.strip() else None,
                "src_col": a, "tgt_col": b, "src": sv, "tgt": tv, "direction": d, "expanded": True,
                "map_src": f"lang:{a}", "map_tgt": f"lang:{b}", "map_group": group_col,
            })
        if not candidates and not raw.get("direction"):
            candidates.append({
                "base_id": base_id, "id": base_id, "group_raw": group_val,
                "src_col": "source", "tgt_col": "target", "src": None, "tgt": None,
                "direction": raw.get("direction") if isinstance(raw.get("direction"), str) else None,
                "expanded": True, "map_src": "lang:?", "map_tgt": "lang:?", "map_group": group_col,
            })

    origin_val = raw.get("origin") or raw.get("source_dataset") or source.get("id") or "r11-intake"
    role = ROLES_MAP[pool["role"]]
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
        c["role"] = role
        c["purpose"] = PURPOSE_FOR_ROLE[role]
    return candidates, None


def roundtrip_value(raw, map_field):
    if map_field.startswith("lang:"):
        return lang_text(raw, map_field[5:])
    return raw.get(map_field)


def _run_hash_index_isolation(rows, max_comp):
    """Exact side hash buckets + dual trigram inverted indexes with lossless rarest-prefix probes.

    Comparison semantics match batch.py compare_pools: X.source vs (Y.source if same direction else Y.target).
    No global pair-set is materialized: memory is O(max single-row candidate set); total Jaccard work is
    hard-capped by max_comp (actual Jaccard evaluations) and fails closed on exceedance.
    Returns (row_codes, row_related, code_to_indices, stats) keyed by local row indices of `rows`.
    """
    row_codes = defaultdict(set)
    row_related = defaultdict(set)
    code_indices = defaultdict(set)

    def mark(indices, code, related_cap=32):
        idxs = sorted(set(indices))
        for i in idxs:
            row_codes[i].add(code)
            code_indices[code].add(i)
            rel = row_related[i]
            if len(rel) < related_cap:
                for j in idxs[:related_cap]:
                    if j != i:
                        rel.add(j)
                        if len(rel) >= related_cap:
                            break

    role_list = [d["role"] for d in rows]
    dir_list = [d["direction"] for d in rows]
    multi_role = len(set(role_list)) >= 2

    stats = {
        "mode": "HASH_AND_TRIGRAM_INVERTED_INDEX_PREFIX_PROBE",
        "multiRole": multi_role,
        "candidateComparisons": 0,
        "maxComparisons": max_comp,
        "maxPostingBucketSizeObserved": 0,
        "truncated": False,
        "truncationReason": None,
        "exactBucketsEvaluated": 0,
        "usesGlobalPairSet": False,
        "recallGuarantee": "lossless rarest-first prefix probe (size ratio >= 0.75, J >= 0.75)",
    }
    if not multi_role:
        return row_codes, row_related, code_indices, stats

    n = len(rows)
    src_keys = [norm_text(d["source"]) for d in rows]
    tgt_keys = [norm_text(d["target"]) for d in rows]
    src_grams = [data_batch.grams(k) if len(k) >= 6 else set() for k in src_keys]
    tgt_grams = [data_batch.grams(k) if len(k) >= 6 else set() for k in tgt_keys]

    # Exact language-side hash buckets (O(bucket size), no pair loop).
    lang_members = defaultdict(lambda: defaultdict(list))
    src_post = defaultdict(lambda: defaultdict(list))
    tgt_post = defaultdict(lambda: defaultdict(list))
    src_df = defaultdict(Counter)
    tgt_df = defaultdict(Counter)

    for i in range(n):
        s_lang, t_lang = dir_list[i].split("-", 1)
        if src_keys[i]:
            lang_members[s_lang][src_keys[i]].append(i)
            gset = src_grams[i]
            for g in gset:
                src_post[s_lang][g].append(i)
            src_df[s_lang].update(gset)
        if tgt_keys[i]:
            lang_members[t_lang][tgt_keys[i]].append(i)
            gset_t = tgt_grams[i]
            for g in gset_t:
                tgt_post[t_lang][g].append(i)
            tgt_df[t_lang].update(gset_t)

    stats["maxPostingBucketSizeObserved"] = max(
        (len(p) for lm in list(src_post.values()) + list(tgt_post.values()) for p in lm.values()), default=0
    )

    for lang, buckets in sorted(lang_members.items()):
        for k, idxs in buckets.items():
            if len(idxs) < 2:
                continue
            stats["exactBucketsEvaluated"] += 1
            if len({role_list[i] for i in idxs}) < 2:
                continue
            dirs = {dir_list[i] for i in idxs}
            mark(idxs, "REVERSE_PAIR_CONFLICT" if len(dirs) > 1 else "CROSS_ROLE_EXACT_DUPLICATE", related_cap=16)

    # Full reverse-pair hash map (swapped source/target across roles).
    pair_map = defaultdict(list)
    for i in range(n):
        pair_map[(src_keys[i], tgt_keys[i])].append(i)
    for (ka, kb), idxs in list(pair_map.items()):
        if not ka or not kb:
            continue
        rev = pair_map.get((kb, ka))
        if not rev or rev is idxs:
            continue
        both = sorted(set(idxs) | set(rev))
        roles = {role_list[i] for i in both}
        dirs = {dir_list[i] for i in both}
        if len(roles) > 1 and len(dirs) > 1:
            mark(both, "REVERSE_PAIR_CONFLICT", related_cap=16)

    class _Trunc(Exception):
        pass

    def scan_near():
        for x in range(n):
            lang = dir_list[x].split("-", 1)[0]
            gx = src_grams[x]
            sx = len(gx)
            if not sx:
                continue
            plen = (sx // 4) + 1
            # Local candidate set only; discarded at end of this x iteration (O(1) cross-row memory).
            cand = set()
            sp = src_post.get(lang, {})
            ox = sorted(gx, key=lambda g: (src_df[lang][g], g))
            for g in ox[:plen]:
                cand.update(sp.get(g, ()))
            tp = tgt_post.get(lang, {})
            ot = sorted(gx, key=lambda g: (tgt_df[lang][g], g))
            for g in ot[:plen]:
                cand.update(tp.get(g, ()))

            role_x = role_list[x]
            dir_x = dir_list[x]
            for y in cand:
                if y == x or role_list[y] == role_x:
                    continue
                # batch.py rule: same direction -> Y.source; different direction -> Y.target.
                if dir_list[y] == dir_x:
                    gy = src_grams[y]
                else:
                    gy = tgt_grams[y]
                sy = len(gy)
                if sy == 0 or 4 * min(sx, sy) < 3 * max(sx, sy):
                    continue
                stats["candidateComparisons"] += 1
                if stats["candidateComparisons"] > max_comp:
                    stats["truncationReason"] = f"JACCARD_EVALUATION_BUDGET_EXCEEDED({stats['candidateComparisons']}>{max_comp})"
                    raise _Trunc()
                union = sx + sy - len(gx & gy)
                if union > 0 and len(gx & gy) / union >= 0.75:
                    mark([x, y], "CROSS_ROLE_NEAR_DUPLICATE", related_cap=32)

    try:
        scan_near()
    except _Trunc:
        stats["truncated"] = True

    return row_codes, row_related, code_indices, stats


def run_request(request):
    require(request.get("action") in ("intake", None), "unsupported action")
    manifest = request.get("manifest")
    require(isinstance(manifest, dict) and manifest.get("schema") == SCHEMA, "invalid manifest schema")
    require(isinstance(manifest.get("project"), str) and manifest.get("project").strip(), "project required")
    require(isinstance(manifest.get("version"), str) and manifest.get("version").strip(), "version required")
    sources = manifest.get("sources")
    require(isinstance(sources, list) and sources, "sources required")

    base_dir = Path(request.get("baseDir") or ".").resolve()
    allow_publish = request.get("allowPublish") is True and bool(request.get("outputDir"))
    output_dir = Path(request["outputDir"]).resolve() if allow_publish else None

    trainer_dirs = tuple(manifest.get("trainerDirections") or TRAINER_DIRECTIONS)
    max_resp_chars = int(manifest.get("maxResponseChars") or 4096)
    max_resp_tokens = int(manifest.get("maxResponseTokens") or 512)
    iso_budget = manifest.get("isolationBudget") if isinstance(manifest.get("isolationBudget"), dict) else {}
    max_comp = int(iso_budget.get("maxComparisons") or DEFAULT_MAX_COMPARISONS)
    require("maxPostingsPerTerm" not in iso_budget, "maxPostingsPerTerm was removed; use maxComparisons")
    require(max_comp > 0, "isolationBudget.maxComparisons must be a positive integer")

    by_pool = {}
    findings = []
    sealed = {"declaredPools": 0, "declaredRows": 0, "filesOpened": 0, "bytesRead": 0, "rowsInTraining": 0}
    sealed_pin_candidates = []
    terminology_pins = []
    terminology_digests_for_summary = []
    term_pools_summary = {}
    terminology_raw_total = 0
    terminology_accepted_total = 0
    all_directional = []
    all_raw_families = set()
    seen_pool_names = set()

    for source in sources:
        sid = source["id"]
        kind = source.get("kind", "finetune-project")
        pools = source["pools"]
        source_root = resolve_under(base_dir, source["projectDir"]) if source.get("projectDir") else base_dir

        for pool in pools:
            pkey = pool["name"]
            role_in = pool.get("role")
            require(isinstance(role_in, str) and bool(role_in.strip()), "pool.role must be a non-empty string")
            role_key = role_in.strip().upper()
            require(role_key in ROLES_MAP, "unsupported pool.role: " + role_key[:40])
            role = ROLES_MAP[role_key]
            pool_norm = {**pool, "role": role}
            pool_kind = pool.get("kind") or kind
            is_dict = pool_kind == "mm-dict" or pool.get("terminologyOnly") is True

            # ---------------- SEALED: zero filesystem operations ----------------
            if role == "SEALED_TEST":
                declared_rows = pool.get("declaredRows", 0)
                require(isinstance(declared_rows, int) and not isinstance(declared_rows, bool) and declared_rows >= 0, "declaredRows must be a non-negative integer")
                fams = [str(x) for x in (pool.get("families") or []) if isinstance(x, str) and x.strip()]
                fam_norms = sorted({norm_group(f) for f in fams} | {fd for fd in (pool.get("familyDigests") or []) if isinstance(fd, str)})
                sealed["declaredPools"] += 1
                sealed["declaredRows"] += declared_rows
                review_digest = pool.get("reviewSha256") or source.get("reviewSha256")
                if not (isinstance(review_digest, str) and HEX64.match(review_digest)):
                    review_digest = sha_obj({"pool": pkey, "role": "SEALED_TEST", "admissionId": source.get("admissionId", sid)})
                pin_sha = pool.get("sha256") if isinstance(pool.get("sha256"), str) and HEX64.match(pool.get("sha256")) else \
                    sha_obj({"pool": pkey, "declaredRows": declared_rows, "families": fam_norms})
                sealed_pin_candidates.append({
                    "project": manifest["project"], "version": manifest["version"],
                    "id": f"{sid}:{pkey}", "kind": "sealed-metadata", "sha": pin_sha,
                    "schema": "tally.r11.sealed-metadata/v1", "role": "SEALED_TEST",
                    "purpose": "SEALED_TEST", "reviewDigest": review_digest,
                    "pool": pkey, "bodyIncluded": False,
                })
                by_pool[pkey] = {"_sealed_fams": fam_norms, "_sealed_pool": True}
                continue

            # ---------------- Non-sealed pool admission & fit_rows reconciliation ----------------
            is_dir_mode = isinstance(pool.get("dir"), str) and bool(pool.get("dir"))
            admission_problems = []
            adm = None
            hash_ok = True
            integrity_present = True
            file_sha = None
            fit_raw = None
            declared_fit_rows = None
            directions_declared = None
            dir_path = None

            if is_dir_mode:
                dir_path = resolve_under(source_root, pool["dir"])
                adm_path = dir_path / (pool.get("admissionFile") or "admission.json")
                try:
                    adm = loads(read_limited_bytes(adm_path).decode("utf-8-sig"))
                    require(isinstance(adm, dict), "admission.json must be object")
                except Exception:
                    adm = None
                    admission_problems.append("ADMISSION_FILE_INVALID")
                flags_ok = bool(adm is not None and all(adm.get(flag) is True for flag in SIX_FLAGS))
                if adm is not None:
                    for flag in SIX_FLAGS:
                        if adm.get(flag) is not True:
                            admission_problems.append("FLAG_" + flag)
                    if isinstance(adm.get("fit_rows"), int) and not isinstance(adm.get("fit_rows"), bool):
                        declared_fit_rows = adm.get("fit_rows")
                    if isinstance(adm.get("directions"), dict):
                        directions_declared = adm.get("directions")
                fit_name = (adm or {}).get("fit_file") or pool.get("file") or "fit.jsonl"
                file_path = dir_path / fit_name
                file_rel = logical_file_label(pool, str(fit_name))
                try:
                    fit_raw = read_limited_bytes(file_path)
                    file_sha = sha_bytes(fit_raw)
                except Exception:
                    fit_raw = None
                    integrity_present = False
                    hash_ok = False
                    admission_problems.append("SOURCE_FILE_MISSING")
                if adm is not None and file_sha is not None and adm.get("sha256") != file_sha:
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
                require(isinstance(pool.get("file"), str) and pool.get("file"), "pool.file required: " + pkey)
                file_path = resolve_under(source_root, pool["file"])
                file_rel = logical_file_label(pool)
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
                if isinstance(pool.get("fit_rows"), int) and not isinstance(pool.get("fit_rows"), bool):
                    declared_fit_rows = pool.get("fit_rows")
                elif isinstance(pool.get("expectedFitRows"), int):
                    declared_fit_rows = pool.get("expectedFitRows")
                if isinstance(pool.get("declaredDirections"), dict):
                    directions_declared = pool.get("declaredDirections")

                review_file_rel = pool.get("reviewFile") if "reviewFile" in pool else source.get("reviewFile")
                review_ok = False
                review_digest = sha_obj({"pool": pkey, "review": "missing"})
                if isinstance(review_file_rel, str) and review_file_rel:
                    try:
                        rev_raw = read_limited_bytes(resolve_under(source_root, review_file_rel))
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
                    else:
                        admission_problems.append("MISSING_REVIEW")

            source_admitted = True
            if source.get("admitted") is False:
                source_admitted = False
                admission_problems.append("SOURCE_NOT_ADMITTED")
            if pool.get("admitted") is False:
                source_admitted = False
                admission_problems.append("POOL_NOT_ADMITTED")
            status_text = str(pool.get("admissionStatus") or source.get("admissionStatus") or "").upper()
            if status_text in BAD_ADMISSION_STATUS:
                source_admitted = False
                admission_problems.append("ADMISSION_STATUS_" + status_text)
            if role == "FIT" and source.get("training_admitted") is False:
                source_admitted = False
                admission_problems.append("SOURCE_TRAINING_ADMITTED_FALSE")

            raw_rows = []
            if fit_raw is not None:
                suffix = Path(str(file_path)).suffix.lower()
                try:
                    raw_rows = parse_table_bytes(fit_raw, suffix)
                except Exception:
                    raw_rows = []
                    admission_problems.append("PARSE_ERROR")
                    hash_ok = False

            raw_count = len(raw_rows)
            actual_directions = Counter(
                item["raw"]["direction"] for item in raw_rows
                if item["raw"] is not None and isinstance(item["raw"].get("direction"), str)
            )
            actual_dir_dict = dict(sorted(actual_directions.items()))
            matches_declared = (declared_fit_rows is None or declared_fit_rows == raw_count)
            directions_match = (directions_declared is None or (isinstance(directions_declared, dict) and actual_dir_dict == directions_declared))
            if not matches_declared:
                admission_problems.append("FIT_ROWS_MISMATCH")
            if not directions_match:
                admission_problems.append("FIT_DIRECTIONS_MISMATCH")
            admission_problems = sorted(set(admission_problems))

            license_scope = pool.get("licenseScope") or source.get("licenseScope") or manifest.get("licenseScope") or ""
            license_ok = bool(str(license_scope).strip()) and str(license_scope).strip().lower() not in ("unknown", "none", "n/a")
            pool_admitted_base = source_admitted and hash_ok and integrity_present and flags_ok and matches_declared and directions_match
            pool_admitted = pool_admitted_base and (license_ok if is_dict else True)
            if is_dict and not license_ok:
                admission_problems = sorted(set(admission_problems + ["LICENSE_INVALID_OR_UNKNOWN"]))

            by_pool[pkey] = {
                "raw": raw_count, "families": 0, "loaded": 0, "filtered": 0,
                "admitted": bool(pool_admitted), "reviewOk": bool(review_ok),
                "admission_problems": admission_problems,
                "_role": role,
                "_is_dict": is_dict,
                "_fit_rows": {
                    "declared": declared_fit_rows, "raw": raw_count, "actual": raw_count,
                    "matchesDeclared": matches_declared,
                    "declaredDirections": directions_declared, "actualDirections": actual_dir_dict,
                    "directionsMatch": directions_match,
                },
                "_sourceId": sid,
            }

            # Terminology-only path (MM-Dict): per-pool admission, per-pool full content sha, never OR across pools.
            if is_dict:
                accepted_dict = 0
                entries_for_hash = []
                row_review_required = pool.get("rowReviewRequired") is True
                for item in raw_rows:
                    line, index, raw = item["line"], item["index"], item["raw"]
                    reasons = []
                    rid = None
                    gid = None
                    if item["error"] or raw is None:
                        reasons.append("INVALID_FIELD")
                    else:
                        rid = raw.get("id") if isinstance(raw.get("id"), str) else (raw.get("word") if isinstance(raw.get("word"), str) else None)
                        gid = raw.get("family") if isinstance(raw.get("family"), str) else None
                        if is_sealed_label(raw.get("role"), raw.get("split")):
                            reasons.append("SEALED_ROLE_IN_SOURCE")
                        else:
                            row_ok, row_reject = check_review_obj(raw.get("review"))
                            if row_review_required and not row_ok:
                                reasons.append("ROW_NOT_ADMITTED" if row_reject else "MISSING_REVIEW")
                            if not pool_admitted:
                                reasons.append("ROW_NOT_ADMITTED")
                            if not review_ok:
                                reasons.append("MISSING_REVIEW")
                            term = first_text(raw, ("term_my", "my", "word", "headword", "term")) or first_text(raw, ("term_zh", "zh", "gloss"))
                            gloss = first_text(raw, ("term_zh", "zh", "gloss", "translation")) or term
                            if not term:
                                reasons.append("INVALID_FIELD")
                            if not reasons:
                                accepted_dict += 1
                                entry_obj = {
                                    "id": str(rid) if rid is not None else f"{pkey}-{line}",
                                    "term": term, "gloss": gloss, "family": gid or f"line-{line}", "sourceLine": line,
                                }
                                entries_for_hash.append(entry_obj)
                    if reasons:
                        findings.append({
                            "kind": "FILTER", "pool": pkey, "sourceId": sid, "sourceSha256": file_sha,
                            "line": line, "index": index, "id": rid, "group": gid, "direction": None,
                            "reasons": sorted(set(reasons)), "loaderReasons": [], "related": [],
                        })
                        by_pool[pkey]["filtered"] += 1
                payload = b"".join(canonical_bytes(e) + b"\n" for e in entries_for_hash)
                content_sha = sha_bytes(payload) if entries_for_hash else sha_bytes(b"")
                term_ok = bool(pool_admitted and review_ok and accepted_dict > 0)
                term_pools_summary[pkey] = {
                    "admitted": term_ok, "accepted": accepted_dict, "raw": raw_count,
                    "contentSha256": content_sha, "sourceSha256": file_sha, "reviewDigest": review_digest,
                    "poolAdmittedOnly": True,
                }
                terminology_raw_total += raw_count
                terminology_accepted_total += accepted_dict
                by_pool[pkey]["loaded"] = accepted_dict
                terminology_digests_for_summary.append(content_sha)
                # Per-pool pin is collected now and filtered by global freeze later; sha binds ONLY this pool's payload.
                by_pool[pkey]["_term_pin_candidate"] = {
                    "project": manifest["project"], "version": manifest["version"],
                    "id": f"{sid}:{pkey}", "kind": "terminology-reference", "sha": content_sha,
                    "schema": "tally.r11.terminology/v1", "role": "REFERENCE", "purpose": "TERMINOLOGY",
                    "reviewDigest": review_digest, "_pool": pkey,
                }
                continue

            # Non-dictionary row loop: guard first, then filters before text normalization / comparison.
            mapping = {**(source.get("mapping") or {}), **(pool.get("mapping") or {})}
            pool_cands = []
            pool_families_set = set()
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

                candidates, guard_meta = expand_row(raw, line, index, pool_norm, source, mapping, pool_kind, pkey)
                if guard_meta is not None:
                    g_reasons = list(guard_meta.get("guardReasons") or ["SEALED_ROLE_IN_SOURCE"])
                    g_loc = {k: v for k, v in guard_meta.items() if k != "guardReasons"}
                    findings.append({
                        "kind": "FILTER", "pool": pkey, "sourceId": sid, "sourceSha256": file_sha,
                        **g_loc, "reasons": g_reasons, "loaderReasons": [], "related": [],
                    })
                    by_pool[pkey]["filtered"] += 1
                    continue

                row_review_ok, row_reject = check_review_obj(raw.get("review"))
                row_review_required = pool.get("rowReviewRequired") is True
                if role == "FIT" and is_dir_mode:
                    row_admitted_flag = raw.get("training_admitted") is True
                else:
                    row_admitted_flag = raw.get("training_admitted") is not False
                row_status = str(raw.get("admission_status") or "").upper()
                if row_status in BAD_ADMISSION_STATUS:
                    row_admitted_flag = False

                # Pool-role whitelist: if "role" key exists, value must be a non-blank string and
                # strip().upper() must EXACTLY equal canonical pool role (FIT pool allows only FIT).
                role_label_reasons = []
                if "role" in raw:
                    rv = raw["role"]
                    if not isinstance(rv, str) or not rv.strip():
                        role_label_reasons.append("INVALID_ROLE_LABEL")
                    elif ROLES_MAP.get(rv.strip().upper()) != role:
                        # Exact reviewer rule: ROLES_MAP.get(rv.strip().upper()) === canonical pool role
                        # (DEV_SELECTION compatible in DEV pools, still rejected in FIT pools).
                        role_label_reasons.append("ROLE_MISMATCH")
                raw_split_lo = raw["split"].strip().lower() if isinstance(raw.get("split"), str) else None
                if isinstance(raw.get("split"), str):
                    if role == "FIT" and raw_split_lo not in ("fit", "train"):
                        role_label_reasons.append("ROLE_MISMATCH")
                elif "split" in raw and raw.get("split") is not None:
                    role_label_reasons.append("ROLE_MISMATCH")
                role_label_reasons = sorted(set(role_label_reasons))

                for c in candidates:
                    reasons = []
                    loader_reasons = []
                    if not pool_admitted or not row_admitted_flag:
                        reasons.append("ROW_NOT_ADMITTED")
                    if not hash_ok:
                        reasons.append("SOURCE_HASH_MISMATCH")
                    if role == "FIT":
                        if row_review_required and not row_review_ok:
                            reasons.append("ROW_NOT_ADMITTED" if row_reject else "MISSING_REVIEW")
                        elif not review_ok:
                            reasons.append("MISSING_REVIEW")
                    for rr_code in role_label_reasons:
                        if rr_code not in reasons:
                            reasons.append(rr_code)

                    src, tgt, direction = c["src"], c["tgt"], c["direction"]
                    text_shape_ok = (
                        isinstance(src, str) and isinstance(tgt, str) and isinstance(direction, str)
                        and bool(DIR_RE.match(direction)) and direction.split("-")[0] != direction.split("-")[1]
                    )
                    if not (isinstance(src, str) and src.strip()) or not (isinstance(tgt, str) and tgt.strip()):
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
                    elif isinstance(src, str) and len(src) > max_chars:
                        reasons.append("INVALID_FIELD")
                    dir_valid = isinstance(direction, str) and bool(DIR_RE.match(direction)) and direction.split("-")[0] != direction.split("-")[1]
                    if not dir_valid:
                        reasons.append("INVALID_FIELD")
                    elif role == "FIT" and direction not in trainer_dirs:
                        reasons.append("DIRECTION_UNSUPPORTED")

                    d_entry = {
                        **c, "source": src if isinstance(src, str) else None,
                        "target": tgt if isinstance(tgt, str) else None,
                        "direction": direction if isinstance(direction, str) else None,
                        "sourceId": sid, "sourceSha256": file_sha, "file": file_rel,
                        "fieldMapping": {
                            "source": c["map_src"], "target": c["map_tgt"], "group": c["map_group"],
                            "direction": mapping.get("direction") or "direction",
                        },
                        "map_src": c["map_src"], "map_tgt": c["map_tgt"],
                        "loaded": False, "inTraining": False, "_raw": raw,
                        "_eligible": (not reasons) and text_shape_ok,
                    }
                    pool_cands.append(d_entry)
                    if text_shape_ok:
                        d_entry["_aidx"] = len(all_directional)
                        all_directional.append(d_entry)
                        pool_families_set.add(norm_group(c["group"]))
                    if reasons:
                        findings.append({
                            "kind": "FILTER", "pool": pkey, "sourceId": sid, "sourceSha256": file_sha,
                            "line": line, "index": index, "id": c["id"], "group": c["group"], "direction": direction,
                            "reasons": sorted(set(reasons)), "loaderReasons": sorted(set(loader_reasons)), "related": [],
                        })
                        by_pool[pkey]["filtered"] += 1
                    # Invalid text rows not added to all_directional still have exactly one FILTER finding above.

            # Quality screen runs AFTER global ID/source conflict checks and dedup (see below).
            by_pool[pkey]["_cands"] = pool_cands
            if role != "FIT":
                by_pool[pkey]["_quality"] = {"skipped": True, "reason": "assess is FIT-only; non-FIT rows never relabeled to FIT"}
            by_pool[pkey]["loaded"] = 0
            by_pool[pkey]["families"] = len(pool_families_set)
            by_pool[pkey]["_loaded_rows"] = []
            by_pool[pkey]["_review_digest"] = review_digest
            by_pool[pkey]["_pool_families_set"] = pool_families_set
            all_raw_families.update(pool_families_set)

    # Unique published IDs per pool (original ids preserved).
    used_pub_ids = defaultdict(set)
    for d in all_directional:
        base = d["id"]
        pid = base
        used = used_pub_ids[d["pool"]]
        while pid in used:
            pid = f"{base}~{d['line']}:{len(used)}"
        used.add(pid)
        d["pub_id"] = pid

    # ---------------- Cross-pool / cross-role isolation on row-valid candidates (pre-assess) ----------------
    blocker_rows = defaultdict(set)
    valid_rows = [d for d in all_directional if d["_eligible"]]  # row-valid before quality/dedup

    # 1) Family overlap across roles + SEALED declared families (O(N) maps on row-valid rows).
    fam_roles = defaultdict(set)
    fam_indices = defaultdict(list)
    for local_i, d in enumerate(valid_rows):
        gk = norm_group(d["group"])
        fam_roles[gk].add(d["role"])
        fam_indices[gk].append(local_i)
    for info in by_pool.values():
        if info.get("_sealed_pool"):
            for gk in info["_sealed_fams"]:
                fam_roles[gk].add("SEALED_TEST")

    # 2) Hash + inverted-index exact/near/reverse isolation by language (on row-valid rows).
    raw_rc, raw_rel, raw_ci, iso_stats = _run_hash_index_isolation(valid_rows, max_comp)
    row_codes = defaultdict(set)
    row_related = defaultdict(set)
    code_indices = defaultdict(set)
    for local_k, codes in raw_rc.items():
        row_codes[valid_rows[local_k]["_aidx"]] |= codes
    for local_k, peers in raw_rel.items():
        row_related[valid_rows[local_k]["_aidx"]] |= {valid_rows[j]["_aidx"] for j in peers if 0 <= j < len(valid_rows)}
    for code, locals_set in raw_ci.items():
        code_indices[code] |= {valid_rows[j]["_aidx"] for j in locals_set if 0 <= j < len(valid_rows)}

    for gk, roleset in sorted(fam_roles.items()):
        if len(roleset) > 1:
            idxs = sorted({valid_rows[i]["_aidx"] for i in fam_indices.get(gk, [])})
            for i in idxs:
                row_codes[i].add("CROSS_ROLE_FAMILY")
                code_indices["CROSS_ROLE_FAMILY"].add(i)
                for j in idxs[:16]:
                    if j != i:
                        row_related[i].add(j)

    # 3) Global ID conflict and identical-ID dedup over row-valid candidates (BEFORE assess so assess DUPLICATE_ROW_ID cannot mask it).
    by_id = defaultdict(list)
    for d in valid_rows:
        by_id[d["id"]].append(d["_aidx"])
    for rid, idxs in sorted(by_id.items()):
        if len(idxs) < 2:
            continue
        sigs = {(all_directional[i]["direction"], norm_text(all_directional[i]["source"]), norm_text(all_directional[i]["target"])) for i in idxs}
        if len(sigs) > 1:
            for i in idxs:
                row_codes[i].add("ID_CONFLICT")
                code_indices["ID_CONFLICT"].add(i)
                for j in idxs[:16]:
                    if j != i:
                        row_related[i].add(j)
        else:
            first = idxs[0]
            for j in idxs[1:]:
                dj = all_directional[j]
                if dj["role"] == all_directional[first]["role"] and dj.get("_eligible"):
                    dj["_eligible"] = False
                    findings.append({
                        "kind": "FILTER", "pool": dj["pool"], "sourceId": dj["sourceId"], "sourceSha256": dj["sourceSha256"],
                        "line": dj["line"], "index": dj["index"], "id": dj["id"], "group": dj["group"],
                        "direction": dj["direction"], "reasons": ["DUPLICATE_ID"], "loaderReasons": ["EXACT_DUPLICATE"],
                        "related": [{"pool": all_directional[first]["pool"], "line": all_directional[first]["line"],
                                     "id": all_directional[first]["id"], "direction": all_directional[first]["direction"]}],
                    })
                    by_pool[dj["pool"]]["filtered"] += 1

    # 4) Global same-source different-translation conflict over row-valid candidates (cross 96-chunk & cross pool).
    src_map = defaultdict(lambda: defaultdict(list))
    for d in valid_rows:
        key_sd = (d["direction"], norm_text(d["source"]))
        src_map[key_sd][norm_text(d["target"])].append(d["_aidx"])
    for (direction, ns), tmap in sorted(src_map.items()):
        if len(tmap) > 1:
            idxs = sorted({i for sub in tmap.values() for i in sub})
            for i in idxs:
                row_codes[i].add("SOURCE_TRANSLATION_CONFLICT")
                code_indices["SOURCE_TRANSLATION_CONFLICT"].add(i)
                for j in idxs[:16]:
                    if j != i:
                        row_related[i].add(j)

    # 5) Trilingual unit/source-id conflict over row-valid candidates.
    by_unit_roles = defaultdict(set)
    by_unit_role_rows = defaultdict(list)
    by_unit_dir_sig = defaultdict(lambda: defaultdict(list))
    for d in valid_rows:
        uid = d.get("unit_id")
        if not uid:
            continue
        idx = d["_aidx"]
        by_unit_roles[uid].add(d["role"])
        by_unit_role_rows[(uid, d["role"])].append(idx)
        by_unit_dir_sig[(uid, d["direction"])][norm_text(d["source"]) + "=>" + norm_text(d["target"])].append(idx)
    tri_rows = set()
    for uid, roleset in by_unit_roles.items():
        if len(roleset) > 1:
            for r in roleset:
                tri_rows.update(by_unit_role_rows[(uid, r)])
    for (uid, direction), smap in by_unit_dir_sig.items():
        if len(smap) > 1:
            for sub in smap.values():
                tri_rows.update(sub)
    if tri_rows:
        for i in tri_rows:
            row_codes[i].add("TRILINGUAL_SOURCE_CONFLICT")
            code_indices["TRILINGUAL_SOURCE_CONFLICT"].add(i)
            for j in sorted(tri_rows)[:16]:
                if j != i:
                    row_related[i].add(j)

    # Merge all conflict codes into blockers_map rows sets.
    for code, idxs in code_indices.items():
        blocker_rows[code] |= idxs

    if iso_stats["truncated"]:
        blocker_rows["ISOLATION_SCAN_TRUNCATED"] |= set()

    blockers = []
    for code in sorted(blocker_rows.keys()):
        idxs = sorted(blocker_rows[code])
        locs = []
        if code == "ISOLATION_SCAN_TRUNCATED":
            locs = []
            # Include top implicated conflict row locators so reviewer can see where pressure arose.
            sample_idx = sorted(code_indices.get("CROSS_ROLE_NEAR_DUPLICATE", set()))[:10]
            for i in sample_idx:
                d = all_directional[i]
                locs.append({"pool": d["pool"], "line": d["line"], "id": d["id"], "direction": d["direction"]})
        for i in idxs[:50]:
            d = all_directional[i]
            locs.append({"pool": d["pool"], "line": d["line"], "id": d["id"], "direction": d["direction"]})
        blockers.append({
            "code": code, "count": len(idxs), "locators": locs[:50],
            "truncationReason": iso_stats.get("truncationReason") if code == "ISOLATION_SCAN_TRUNCATED" else None,
        })
        blockers[-1] = {k: v for k, v in blockers[-1].items() if v is not None}

    for idx in sorted(row_codes.keys()):
        codes = row_codes[idx]
        if not codes:
            continue
        d = all_directional[idx]
        related = []
        for j in sorted(row_related[idx])[:16]:
            if j != idx and 0 <= j < len(all_directional):
                rj = all_directional[j]
                related.append({"pool": rj["pool"], "line": rj["line"], "id": rj["id"], "direction": rj["direction"]})
        findings.append({
            "kind": "CONFLICT", "pool": d["pool"], "sourceId": d["sourceId"], "sourceSha256": d["sourceSha256"],
            "line": d["line"], "index": d["index"], "id": d["id"], "group": d["group"],
            "direction": d["direction"], "reasons": sorted(codes), "loaderReasons": [], "related": related,
        })

    freeze_blocked = bool(blockers)
    # Correct ID_CONFLICT code_indices (already added above; also add SOURCE_TRANSLATION_CONFLICT/TRILINGUAL entries).
    # (code_indices updated inline for ID_CONFLICT and SOURCE_TRANSLATION_CONFLICT and TRILINGUAL.)

    # ---------------- Final per-pool FIT-only quality screen (non-FIT roles never relabeled to FIT) ----------------
    for pkey, info in by_pool.items():
        if info.get("_sealed_pool") or "_cands" not in info:
            continue
        cands = info["_cands"]
        if info.get("_role") == "FIT":
            eligible_fit = [c for c in cands if c.get("_eligible") and c["role"] == "FIT"]
            if eligible_fit:
                q_report_ids = []
                for start in range(0, len(eligible_fit), QUALITY_CHUNK):
                    chunk_cands = eligible_fit[start:start + QUALITY_CHUNK]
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
                                "kind": "FILTER", "pool": pkey, "sourceId": info["_sourceId"], "sourceSha256": c["sourceSha256"],
                                "line": c["line"], "index": c["index"], "id": c["id"], "group": c["group"],
                                "direction": c["direction"], "reasons": ["QUALITY_SCREEN_ERROR"],
                                "loaderReasons": [str(exc)[:120]], "related": [],
                            })
                            info["filtered"] += 1
                        continue
                    q_report_ids.append(q_report["report_id"])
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
                        findings.append({
                            "kind": "FILTER", "pool": pkey, "sourceId": info["_sourceId"], "sourceSha256": c["sourceSha256"],
                            "line": c["line"], "index": c["index"], "id": c["id"], "group": c["group"],
                            "direction": c["direction"], "reasons": ["QUALITY_FILTER"],
                            "loaderReasons": sorted(set(q_reasons)), "related": [],
                            "relatedRows": [chunk_cands[j]["id"] for j in related_idx if 0 <= j < len(chunk_cands)],
                        })
                        info["filtered"] += 1
                info["_quality"] = {"chunks": len(q_report_ids), "report_ids_digest": id_hash(q_report_ids)}
        info["_loaded_rows"] = [c for c in cands if c.get("_eligible")]
        info["loaded"] = len(info["_loaded_rows"])

    # ---------------- sourceMapping, roundTrip, byDirection, loaderChecks ----------------
    source_mapping = []
    round_checked = round_matched = 0
    round_by_dir = defaultdict(lambda: {"checked": 0, "matched": 0})
    by_direction = {}

    for d in all_directional:
        source_mapping.append({
            "id": d["pub_id"], "pool": d["pool"], "role": d["role"], "purpose": d["purpose"],
            "direction": d["direction"], "line": d["line"], "index": d["index"],
            "originalId": d["base_id"], "originalRowId": d["id"], "group": d["group"], "unitId": d.get("unit_id"),
            "sourceFile": d["file"], "sourceSha256": d["sourceSha256"], "fieldMapping": d["fieldMapping"],
            "loaded": bool(d.get("_eligible")), "inTraining": False,
        })
        raw = d["_raw"]
        rsrc = roundtrip_value(raw, d["map_src"])
        rtgt = roundtrip_value(raw, d["map_tgt"])
        round_checked += 1
        rbd = round_by_dir[d["direction"]]
        rbd["checked"] += 1
        if isinstance(rsrc, str) and isinstance(rtgt, str) and rsrc == d["source"] and rtgt == d["target"]:
            round_matched += 1
            rbd["matched"] += 1

    for d in all_directional:
        bd = by_direction.setdefault(d["direction"], {"raw": 0, "loaded": 0, "loadedFit": 0, "loadedIsolation": 0})
        bd["raw"] += 1
        if d.get("_eligible"):
            bd["loaded"] += 1
            if d["role"] == "FIT":
                bd["loadedFit"] += 1
            else:
                bd["loadedIsolation"] += 1
    # byDirection-domain: non-dictionary text-directional rows in all_directional (== sourceMapping, counts.directed).
    # Excludes non-string-source rows, seal-guard rows and MM-Dict terminology rows (physical counts.raw includes them).
    by_direction_clean = {
        k: {
            "raw": v["raw"], "loaded": v["loaded"], "loadedFit": v["loadedFit"],
            "loadedIsolation": v["loadedIsolation"], "filtered": v["raw"] - v["loaded"],
        }
        for k, v in sorted(by_direction.items())
    }

    per_dir = {"zh-my": {"checked": 0, "accepted": 0, "filtered": 0, "reasons": {}},
               "my-zh": {"checked": 0, "accepted": 0, "filtered": 0, "reasons": {}}}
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

    # ---------------- Locked training view & staged publication ONLY if eligible ----------------
    locked_candidates = [d for d in all_directional if d.get("_eligible") and d["role"] == "FIT"]
    pre_training_rows = []
    if not freeze_blocked:
        for d in locked_candidates:
            pre_training_rows.append({
                "id": d["pub_id"], "group": d["group"], "role": "FIT", "purpose": "FIT",
                "direction": d["direction"], "source": d["source"], "target": d["target"],
                "origin": d["origin"], "sourcePool": d["pool"], "sourceLine": d["line"],
                "sourceIndex": d["index"], "sourceSha256": d["sourceSha256"],
            })

    eligible_training = bool(pre_training_rows) and not freeze_blocked and allow_publish

    locked_fams = sorted({norm_group(c["group"]) for c in locked_candidates})
    locked_raw = len({(c["pool"], c["line"]) for c in locked_candidates})
    locked_view = {
        "denominators": {"raw": locked_raw, "families": len(locked_fams), "directed": len(locked_candidates)},
        "familyDigest": id_hash(locked_fams),
    }

    published_files = []
    published_views = []
    published_index = None
    view_pin_candidates = []
    py_mismatches = []
    total_py_read = 0
    total_py_fit_read = 0
    all_read_ids = []
    expected_ids = []

    if eligible_training and output_dir is not None:
        output_dir.mkdir(parents=True, exist_ok=True)
        default_shard_rows = manifest.get("shardRows") if isinstance(manifest.get("shardRows"), int) else 4000
        # Group locked pre-training rows per pool in deterministic order.
        pool_buckets_pub = defaultdict(list)
        pool_meta_for_pin = {}
        pool_order = []
        for c in locked_candidates:
            if c["pool"] not in pool_buckets_pub:
                pool_order.append(c["pool"])
            pool_buckets_pub[c["pool"]].append(c)
            pool_meta_for_pin[c["pool"]] = c["sourceId"]

        for pkey in pool_order:
            cands = pool_buckets_pub[pkey]
            p_shard_rows = 4000
            # Find pool shardRows override from sources.
            for s in sources:
                for pl in s["pools"]:
                    if pl["name"] == pkey and isinstance(pl.get("shardRows"), int):
                        p_shard_rows = pl["shardRows"]
            shard_limit = max(1, min(4000, int(p_shard_rows or default_shard_rows or 4000)))

            pub_rows = [{
                "id": c["pub_id"], "group": c["group"], "role": "FIT",
                "direction": c["direction"], "source": c["source"], "target": c["target"],
                "origin": c["origin"], "source_sha256": c["sourceSha256"], "source_row": c["line"],
            } for c in cands]
            expected_ids.extend(r["id"] for r in pub_rows)
            shard_list = []
            cur = []
            cur_bytes = 0
            for pr in pub_rows:
                lb = canonical_bytes(pr) + b"\n"
                if cur and (len(cur) >= shard_limit or cur_bytes + len(lb) > 8 * 1024 * 1024):
                    shard_list.append(cur)
                    cur = []
                    cur_bytes = 0
                cur.append(pr)
                cur_bytes += len(lb)
            if cur:
                shard_list.append(cur)

            shard_entries_for_vm = []
            pool_pub_entries = []
            for shard_index, chunk_rows in enumerate(shard_list):
                dest, written_sha = publish_rows(chunk_rows, str(output_dir))
                pf = {
                    "pool": pkey, "role": "FIT", "purpose": "FIT",
                    "shardIndex": shard_index, "shardCount": len(shard_list),
                    "file": Path(dest).name, "path": str(dest),
                    "sha256": written_sha, "rows": len(chunk_rows), "expectedRows": len(chunk_rows),
                    "idsDigest": id_hash([r["id"] for r in chunk_rows]),
                    "expectedIds": [r["id"] for r in chunk_rows],
                }
                pool_pub_entries.append(pf)
                shard_entries_for_vm.append({
                    "shardIndex": shard_index, "file": pf["file"], "sha256": pf["sha256"],
                    "rows": pf["rows"], "idsDigest": pf["idsDigest"],
                })

            # Verify each shard via existing read_rows + check_data on staged files (exact row equality).
            for pf, expected_chunk in zip(pool_pub_entries, shard_list):
                try:
                    raw_back = read_limited_bytes(Path(pf["path"]))
                    rr = legacy_read_rows(Path(pf["path"]))
                    check_data(rr)
                    sha_ok = sha_bytes(raw_back) == pf["sha256"]
                    rows_match = len(rr) == len(expected_chunk) and all(
                        canonical_bytes(a) == canonical_bytes(b) for a, b in zip(rr, expected_chunk)
                    )
                    if not sha_ok:
                        py_mismatches.append(f"sha:{pf['pool']}:{pf['shardIndex']}")
                    if not rows_match:
                        py_mismatches.append(f"rows:{pf['pool']}:{pf['shardIndex']}")
                    pf["shaVerified"] = bool(sha_ok and rows_match)
                    total_py_read += len(rr)
                    total_py_fit_read += len(rr)
                    all_read_ids.extend(r["id"] for r in rr)
                except Exception as exc:
                    pf["shaVerified"] = False
                    py_mismatches.append(f"read:{pf['pool']}:{pf['shardIndex']}:{str(exc)[:80]}")
                published_files.append(pf)

            source_id_for_pin = pool_meta_for_pin[pkey]
            review_digest = by_pool[pkey]["_review_digest"]
            vm_obj = {
                "schema": "tally-r11-view-manifest/v1",
                "id": f"{source_id_for_pin}:{pkey}", "pool": pkey,
                "project": manifest["project"], "version": manifest["version"],
                "role": "FIT", "purpose": "FIT", "reviewDigest": review_digest,
                "shards": shard_entries_for_vm, "shardCount": len(shard_entries_for_vm),
                "totalRows": sum(s["rows"] for s in shard_entries_for_vm),
            }
            vm_bytes = canonical_bytes(vm_obj)
            vm_sha = sha_bytes(vm_bytes)
            vm_file = f"{vm_sha}.view.json"
            write_immutable(output_dir / vm_file, vm_bytes)
            # Read back view manifest from staged disk immediately.
            try:
                rb = read_limited_bytes(output_dir / vm_file)
                assert sha_bytes(rb) == vm_sha and loads(rb.decode("utf-8")) == vm_obj
            except Exception as exc:
                py_mismatches.append(f"view-manifest:{pkey}:{str(exc)[:60]}")

            published_views.append({
                "pool": pkey, "pinId": vm_obj["id"], "file": vm_file, "path": str(output_dir / vm_file),
                "sha256": vm_sha, "rows": vm_obj["totalRows"], "shardCount": vm_obj["shardCount"],
            })
            view_pin_candidates.append({
                "pool": pkey, "id": vm_obj["id"], "role": "FIT", "purpose": "FIT",
                "sha": vm_sha, "reviewDigest": review_digest, "manifestFile": vm_file, "rows": vm_obj["totalRows"],
            })

        index_obj = {
            "schema": "tally-r11-published-index/v1",
            "project": manifest["project"], "version": manifest["version"],
            "files": [{
                "pool": pf["pool"], "role": pf["role"], "purpose": pf["purpose"],
                "shardIndex": pf["shardIndex"], "shardCount": pf["shardCount"],
                "file": pf["file"], "sha256": pf["sha256"], "rows": pf["rows"],
                "expectedRows": pf["expectedRows"], "idsDigest": pf["idsDigest"],
            } for pf in published_files],
            "viewManifests": [{"pool": v["pool"], "pinId": v["pinId"], "file": v["file"], "sha256": v["sha256"]} for v in published_views],
            "totalFiles": len(published_files), "totalRows": sum(pf["expectedRows"] for pf in published_files),
        }
        index_bytes = canonical_bytes(index_obj)
        index_sha = sha_bytes(index_bytes)
        index_file = f"{index_sha}.published.json"
        write_immutable(output_dir / index_file, index_bytes)
        try:
            rb = read_limited_bytes(output_dir / index_file)
            assert sha_bytes(rb) == index_sha and loads(rb.decode("utf-8")) == index_obj
        except Exception as exc:
            py_mismatches.append(f"index:{str(exc)[:60]}")

        published_index = {
            "file": index_file, "path": str(output_dir / index_file), "sha256": index_sha,
            "totalFiles": index_obj["totalFiles"], "totalRows": index_obj["totalRows"],
        }

    python_verified = (
        eligible_training and bool(published_files) and not py_mismatches
        and total_py_read == len(expected_ids) == len(pre_training_rows)
    )
    py_ids_digest = id_hash(all_read_ids) if eligible_training else id_hash([])
    expected_ids_digest = id_hash(expected_ids) if eligible_training else id_hash([])

    training_rows_out = pre_training_rows if eligible_training else []
    training_id_keys = {(r["sourcePool"], r["id"], r["direction"], r["sourceLine"]) for r in training_rows_out}
    for sm in source_mapping:
        sm["inTraining"] = sm["role"] == "FIT" and (sm["pool"], sm["id"], sm["direction"], sm["line"]) in training_id_keys
    # Also reflect loaded=false for deduped rows in sourceMapping.
    for sm, d in zip(source_mapping, all_directional):
        sm["loaded"] = bool(d.get("_eligible"))

    filter_reason_counter = Counter()
    conflict_reason_counter = Counter()
    for f in findings:
        if f["kind"] == "FILTER":
            for code in f["reasons"]:
                filter_reason_counter[code] += 1
        elif f["kind"] == "CONFLICT":
            for code in f["reasons"]:
                conflict_reason_counter[code] += 1

    counts_by_pool = {}
    admission_problems_out = []
    fit_rows_by_pool = {}
    for pkey, info in sorted(by_pool.items()):
        if info.get("_sealed_pool"):
            continue
        if info.get("_is_dict"):
            lf, li, lt = 0, 0, info["loaded"]
        elif info.get("_role") == "FIT":
            lf, li, lt = info["loaded"], 0, 0
        else:
            lf, li, lt = 0, info["loaded"], 0
        counts_by_pool[pkey] = {
            "raw": info["raw"], "families": info["families"], "loaded": info["loaded"], "filtered": info["filtered"],
            "loadedFit": lf, "loadedIsolation": li, "loadedTerminology": lt,
            "admitted": info["admitted"], "reviewOk": info["reviewOk"],
            "admission_problems": list(info["admission_problems"]),
        }
        fr = dict(info["_fit_rows"])
        fr["loaded"] = info["loaded"]
        fr["filtered"] = info["filtered"]
        fit_rows_by_pool[pkey] = fr
        for code in info["admission_problems"]:
            admission_problems_out.append({"pool": pkey, "code": code})

    terminology_pins_out = []
    if not freeze_blocked:
        for pkey, info in sorted(by_pool.items()):
            tp = info.get("_term_pin_candidate")
            if tp and term_pools_summary.get(pkey, {}).get("admitted"):
                terminology_pins_out.append({k: v for k, v in tp.items() if not k.startswith("_")})
    # Terminology freeze boundary: cross-pool training freeze suppresses terminology pin release (released=0),
    # while screening counts (accepted/raw) remain auditable and reconcile with byPool loaded/raw.
    released_pool_keys = {pkey for pkey, ps in term_pools_summary.items() if (not freeze_blocked and ps["admitted"])}
    require(len(released_pool_keys) == len(terminology_pins_out), "terminology pin release mismatch")
    for pkey, ps in term_pools_summary.items():
        ps["released"] = ps["accepted"] if pkey in released_pool_keys else 0

    raw_count_total = sum(v["raw"] for v in counts_by_pool.values())
    families_count = len(all_raw_families)
    directed_count = len(source_mapping)
    loaded_total = sum(v["loaded"] for v in counts_by_pool.values())
    loaded_fit_total = sum(v["loadedFit"] for v in counts_by_pool.values())
    loaded_isolation_total = sum(v["loadedIsolation"] for v in counts_by_pool.values())
    loaded_term_total = sum(v["loadedTerminology"] for v in counts_by_pool.values())
    filtered_total = sum(v["filtered"] for v in counts_by_pool.values())

    terminology_summary = {
        "sources": len(term_pools_summary),
        "rawEntries": terminology_raw_total,
        "accepted": terminology_accepted_total,
        # Strict AND across all terminology pools: never OR across pools.
        "admitted": bool(term_pools_summary) and all(p["admitted"] for p in term_pools_summary.values()),
        "frozen": bool(freeze_blocked),
        "pinsReleasedCount": len(terminology_pins_out),
        "releasedTotal": sum(p["released"] for p in term_pools_summary.values()),
        "sha256": id_hash(terminology_digests_for_summary) if terminology_digests_for_summary else None,
        "trainingRowsAdded": 0,
        "pools": term_pools_summary,
    }

    status = "BLOCKED" if freeze_blocked else ("READY" if eligible_training and filtered_total == 0 and not findings else "FILTERED")
    if not eligible_training and status == "READY":
        status = "FILTERED"

    sealed_out = dict(sealed)
    sealed_out["pins"] = [{k: v for k, v in p.items() if k != "pool"} for p in sealed_pin_candidates]

    return {
        "schema": "tally-r11-intake-core/v2",
        "loaderVersion": LOADER_VERSION,
        "freezeBlocked": freeze_blocked,
        "trainingAuthorized": python_verified,
        "eligibleTraining": eligible_training,
        "preliminaryTrainingAuthorized": bool(pre_training_rows) and not freeze_blocked,
        "status": status,
        "blockers": blockers,
        "conflictReasons": dict(sorted(conflict_reason_counter.items())),
        "filterReasons": dict(sorted(filter_reason_counter.items())),
        "findings": findings,
        "trainingRows": training_rows_out,
        "denominators": {"raw": raw_count_total, "families": families_count, "directed": directed_count},
        "lockedView": locked_view,
        "counts": {
            "raw": raw_count_total, "families": families_count, "directed": directed_count,
            "loaded": loaded_total, "filtered": filtered_total, "training": len(training_rows_out),
            "loadedFit": loaded_fit_total, "loadedIsolation": loaded_isolation_total, "loadedTerminology": loaded_term_total,
            "conflicted": sum(1 for f in findings if f["kind"] == "CONFLICT"),
            "reasons": dict(sorted(filter_reason_counter.items())),
            "byPool": counts_by_pool, "byDirection": by_direction_clean,
        },
        "admission_problems": admission_problems_out,
        "fit_rows": {
            "byPool": fit_rows_by_pool,
            "declaredTotal": sum(v["declared"] for v in fit_rows_by_pool.values() if isinstance(v["declared"], int)),
            "rawTotal": raw_count_total,
            "matchesAllDeclared": all(v["matchesDeclared"] and v["directionsMatch"] for v in fit_rows_by_pool.values()),
        },
        "sealed": sealed_out,
        "viewPinCandidates": view_pin_candidates,
        "terminologyPins": terminology_pins_out,
        "terminology": terminology_summary,
        "sourceMapping": source_mapping,
        "roundTrip": {"checked": round_checked, "matched": round_matched, "perDirection": {k: dict(v) for k, v in sorted(round_by_dir.items())}},
        "loaderChecks": {
            "version": LOADER_VERSION,
            "isolation": iso_stats,
            "qualityChunkSize": QUALITY_CHUNK,
            "nonFitRelabeledToFit": False,
            "existingModules": [
                "xmodel_ext.data.quality.assess (FIT-only rows, 96-row chunks)",
                "xmodel_ext.data.intake.publish_rows (content-addressed shards)",
                "xmodel_ext.data._legacy_jsonl.read_rows",
                "xmodel_ext.data._legacy_jsonl.check_data",
                "batch.py key/grams Jaccard >=0.75 via hash/inverted index",
            ],
            "perDirection": per_dir,
        },
        "publishedFiles": published_files,
        "publishedViews": published_views,
        "publishedIndex": published_index,
        "readback": {
            "pythonVerified": python_verified,
            "pythonRows": total_py_read,
            "pythonFitRows": total_py_fit_read,
            "expectedLoadedRows": len(expected_ids),
            "pythonIdsDigest": py_ids_digest,
            "expectedIdsDigest": expected_ids_digest,
            "mismatches": py_mismatches,
        },
    }
