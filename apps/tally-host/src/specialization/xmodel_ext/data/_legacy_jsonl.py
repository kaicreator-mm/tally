"""Strict JSONL intake and scoped role/overlap checks (no corpus acquisition)."""
from __future__ import annotations

from collections import Counter
import hashlib
import unicodedata
from pathlib import Path
from ..contracts import ROLES, DIRECTIONS, loads, require, digest

def normalized(text):
    return " ".join(unicodedata.normalize("NFC", text).split())

def read_rows(path: Path, max_rows=100_000):
    require(path.is_file() and path.stat().st_size<=128*1024*1024,
            "missing or oversized JSONL")
    rows=[]
    with path.open(encoding="utf-8") as stream:
        for n,line in enumerate(stream,1):
            if not line.strip():
                continue
            require(len(rows)<max_rows, "row limit exceeded")
            try:
                r=loads(line)
                require(isinstance(r,dict), "expected object")
                for k in ("id","group","role","direction","source","target","origin"):
                    require(isinstance(r.get(k),str) and bool(r[k].strip()),
                            "missing field: "+k)
                require(r["role"] in ROLES, "invalid role")
                require(r["direction"] in DIRECTIONS, "invalid direction")
                require(r["role"]=="FIT" or r["origin"]!="selected_teacher",
                        "teacher supervision is FIT only")
            except ValueError as exc:
                raise ValueError(f"line {n}: {exc}") from exc
            rows.append(r)
    require(bool(rows), "empty dataset")
    return rows

def check_data(rows):
    ids=set()
    groups={}
    sides={}
    counts=Counter()
    overlaps=set()
    for r in rows:
        require(r["id"] not in ids, "duplicate row id: "+r["id"])
        ids.add(r["id"])
        old=groups.setdefault(r["group"],r["role"])
        require(old==r["role"], "scenario family crosses roles: "+r["group"])
        counts[r["role"]]+=1
        for side in ("source","target"):
            h=hashlib.sha256(normalized(r[side]).encode()).hexdigest()
            roles=sides.setdefault(h,set())
            roles.add(r["role"])
            if len(roles)>1:
                overlaps.add(h)
    return {"schema":1,"rows":len(rows),"groups":len(groups),
            "role_counts":dict(sorted(counts.items())),
            "cross_role_exact_side_hashes":sorted(overlaps),
            "structural_status":"REVIEW_OVERLAP" if overlaps else "PASS_STRUCTURAL",
            "data_admission":"UNKNOWN",
            "records_digest":digest(rows)}

def check_file(path: Path):
    return check_data(read_rows(path))
