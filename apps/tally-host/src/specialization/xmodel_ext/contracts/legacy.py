"""Small versioned common contracts. Identity is not capability proof."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

SCHEMA = 1
ROLES = frozenset({"FIT", "DEV_SELECTION", "INDEPENDENT_EVAL", "RETENTION"})
DIRECTIONS = frozenset({"zh-my", "my-zh"})

class ContractError(ValueError):
    pass

def require(condition, message):
    if not condition:
        raise ContractError(message)

def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False).encode("utf-8")

def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()

def _unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate JSON key")
        result[key] = value
    return result

def _bad(value):
    raise ContractError("non-finite JSON constant")

def loads(text):
    return json.loads(text, object_pairs_hook=_unique, parse_constant=_bad)

def read_json(path, limit=2*1024*1024):
    require(path.is_file() and path.stat().st_size <= limit,
            "missing or oversized JSON: " + path.name)
    return loads(path.read_text(encoding="utf-8"))

def project_init(root: Path, domain: str):
    require(isinstance(domain,str) and bool(domain.strip()), "domain is required")
    root.mkdir(parents=True, exist_ok=True)
    path = root / "project.json"
    value = {"schema": SCHEMA, "domain": domain.strip(),
             "acquisition_policy": "NEVER", "teacher": None, "student": None}
    # Exclusive create; never replace an existing project.
    with path.open("x", encoding="utf-8") as stream:
        stream.write(canonical(value).decode("utf-8") + "\n")
    return value
