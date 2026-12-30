"""Deterministic FIT candidate quality screening; not semantic qualification."""
from collections import Counter,defaultdict
from math import isfinite
from pathlib import Path
import hashlib,re,unicodedata
from ..contracts import canonical,digest,loads,require,DIRECTIONS
from .intake import MAX_BYTES,MAX_ROWS,FIELDS,publish_rows

VERSION="fit-quality-v1"
MAX_COMPARISONS=50000
MAX_POSTINGS=512
MAX_INDEX_TERMS=500000
MIN_NEAR_CHARS=16

def _clean(value):
    return unicodedata.normalize("NFC",value).strip()

def _key(value):
    # Preserve case and internal whitespace: names/code and task semantics may depend on them.
    return _clean(value)

def _grams(value):
    t="".join(c for c in unicodedata.normalize("NFC",value.casefold()) if unicodedata.category(c)[0] in "LMN")
    return frozenset(t[i:i+3] for i in range(len(t)-2)) if len(t)>=MIN_NEAR_CHARS else frozenset()

def _language_warning(text,lang):
    letters=[c for c in text if unicodedata.category(c)[0]=="L"]
    if len(letters)<4:return False
    if lang=="zh":return not any("CJK UNIFIED IDEOGRAPH" in unicodedata.name(c,"") or "CJK COMPATIBILITY IDEOGRAPH" in unicodedata.name(c,"") for c in letters)
    return not any("MYANMAR" in unicodedata.name(c,"") for c in letters)

def read_fit(path):
    p=Path(path);require(p.is_file() and p.suffix.lower()==".jsonl" and p.stat().st_size<=MAX_BYTES,"select bounded normalized FIT JSONL")
    raw=p.read_bytes();require(len(raw)<=MAX_BYTES,"data file too large")
    return parse_fit(raw),hashlib.sha256(raw).hexdigest()

def parse_fit(raw):
    require(isinstance(raw,bytes) and len(raw)<=MAX_BYTES,"data file too large")
    rows=[]
    for line in raw.decode("utf-8-sig").splitlines():
        if not line.strip():continue
        require(len(rows)<MAX_ROWS,"quality row limit exceeded")
        r=loads(line);require(type(r) is dict and r.get("role")=="FIT","quality requires FIT-only data")
        rows.append(r)
    require(bool(rows),"empty FIT data")
    return rows

def assess(rows,schema,*,source_sha256,near_threshold=.85,check_language=True,repairs=None):
    require(schema in FIELDS,"unknown quality schema")
    require(type(near_threshold) in (int,float) and isfinite(near_threshold) and .7<=near_threshold<=1,"near threshold must be .7..1")
    require(type(check_language) is bool,"invalid language policy")
    require(type(rows) is list and 1<=len(rows)<=MAX_ROWS and all(type(r) is dict and r.get("role")=="FIT" for r in rows),"FIT-only rows required")
    require(isinstance(source_sha256,str) and re.fullmatch(r"[0-9a-f]{64}",source_sha256),"invalid source identity")
    fields=FIELDS[schema];inputs=fields[:-1];answer=fields[-1]
    repairs=[] if repairs is None else repairs
    require(type(repairs) is list and len(repairs)<=100,"repair limit")
    edits={}
    for e in repairs:
        require(type(e) is dict and set(e)=={"row","changes"} and type(e["row"]) is int and 0<=e["row"]<len(rows) and e["row"] not in edits,"invalid repair row")
        changes=e["changes"];require(type(changes) is dict and bool(changes) and set(changes)<=set(fields) and all(isinstance(v,str) and len(v)<=4096 for v in changes.values()),"repair must edit content fields only")
        edits[e["row"]]=changes
    issues=defaultdict(list);related=defaultdict(set);cleaned={};buckets=defaultdict(list);ids=defaultdict(list);normalized_count=0
    def flag(i,code,level,peer=None):
        if (code,level) not in issues[i]:issues[i].append((code,level))
        if peer is not None and len(related[i])<8:related[i].add(peer)
    for i,original in enumerate(rows):
        r=dict(original);r.update(edits.get(i,{}))
        if i in edits:
            r.update(quality_parent_row_digest=digest(original),quality_repair_fields=sorted(edits[i]),origin="manual_quality_repair_candidate")
        rid=r.get("id");group=r.get("group")
        if not isinstance(rid,str) or not rid.strip() or len(rid)>256 or not isinstance(group,str) or not group.strip() or len(group)>256:flag(i,"INVALID_ID_OR_GROUP","REJECT")
        else:ids[rid].append(i)
        if not isinstance(r.get("origin"),str) or not r["origin"].strip():flag(i,"INVALID_ORIGIN","REJECT")
        direction=r.get("direction")
        if not (direction in DIRECTIONS if schema=="translation" and isinstance(direction,str) else direction is None and schema=="instruction"):flag(i,"INVALID_DIRECTION","REJECT")
        changed=False
        for field in fields:
            value=r.get(field)
            if not isinstance(value,str) or len(value)>4096 or (field!="input" and not value.strip()):
                flag(i,"INVALID_"+field.upper(),"REJECT");continue
            value_clean=_clean(value);changed=changed or value_clean!=value;r[field]=value_clean
            if any(unicodedata.category(c)=="Cc" and c not in "\t\n\r" for c in value_clean):flag(i,"CONTROL_CHARACTERS","REJECT")
            if re.search(r"(.)\1{11,}",value_clean):flag(i,"REPEATED_CHARACTER_NOISE","REVIEW")
        if changed:
            normalized_count+=1
            r.setdefault("quality_parent_row_digest",digest(original))
            r["quality_normalized"]=True
        cleaned[i]=r
        if any(level=="REJECT" for _,level in issues[i]):continue
        if schema=="translation" and check_language:
            a,b=direction.split("-")
            if _language_warning(r["source"],a):flag(i,"SOURCE_SCRIPT_UNEXPECTED","REVIEW")
            if _language_warning(r["target"],b):flag(i,"TARGET_SCRIPT_UNEXPECTED","REVIEW")
        buckets[(direction,tuple(_key(r[k]) for k in inputs))].append(i)
    for group in ids.values():
        if len(group)>1:
            for i in group:flag(i,"DUPLICATE_ROW_ID","REJECT")
    # Exact input conflicts quarantine every answer; exact duplicates retain one
    # candidate only if its structural state is otherwise usable.
    representatives=[]
    for group in buckets.values():
        valid=[i for i in group if not any(level=="REJECT" for _,level in issues[i])]
        if not valid:continue
        answers={_key(cleaned[i][answer]) for i in valid}
        if len(answers)>1:
            for i in valid:flag(i,"CONFLICTING_SUPERVISION","REVIEW",next(j for j in valid if _key(cleaned[j][answer])!=_key(cleaned[i][answer])))
            continue
        first=min(valid,key=lambda i:(bool(issues[i]),i))
        for i in valid:
            if i!=first:flag(i,"EXACT_DUPLICATE","REJECT",first)
        representatives.append(first)
    # Candidate generation by shared trigrams, bounded postings and comparisons.
    # Missing near matches are possible, and never auto-delete lexical matches.
    postings=defaultdict(list);sigs={};compared=0;indexed_terms=0;truncated=False
    for i in sorted(representatives):
        if compared>=MAX_COMPARISONS:truncated=True;break
        r=cleaned[i];direction=r.get("direction")
        grams=_grams("\n".join(r[k] for k in inputs))
        if not grams:continue
        if indexed_terms+len(grams)>MAX_INDEX_TERMS:truncated=True;break
        indexed_terms+=len(grams)
        possible=set()
        for g in sorted(grams):
            possible.update(postings[(direction,g)])
        for j in sorted(possible):
            if compared>=MAX_COMPARISONS:truncated=True;break
            compared+=1
            other=sigs[j];score=len(grams&other)/len(grams|other)
            if score>=near_threshold:
                flag(i,"NEAR_INPUT_MATCH","REVIEW",j);flag(j,"NEAR_INPUT_MATCH","REVIEW",i)
        sigs[i]=grams
        for g in sorted(grams):
            bucket=postings[(direction,g)]
            if len(bucket)<MAX_POSTINGS:bucket.append(i)
            else:truncated=True
    result=[];decisions=[];counts=Counter();reasons=Counter();coverage=defaultdict(set);review_preview=[]
    for i,r in cleaned.items():
        flags=issues[i];status="REJECT" if any(level=="REJECT" for _,level in flags) else "REVIEW" if flags else "ACCEPT_CANDIDATE"
        codes=sorted(code for code,_ in flags);counts[status]+=1;reasons.update(codes)
        decision={"row":i,"id":r.get("id") if isinstance(r.get("id"),str) else None,"status":status,"reasons":codes,"related_rows":sorted(related[i])}
        decisions.append(decision)
        if status=="ACCEPT_CANDIDATE":
            result.append(r)
            if isinstance(r.get("factory_stratum"),str) and r["factory_stratum"]:coverage[(r["factory_stratum"],r.get("direction"))].add(r["group"])
        elif len(review_preview)<20:
            review_preview.append({**decision,"content":{k:r.get(k) if isinstance(r.get(k),str) else "" for k in fields}})
    policy={"version":VERSION,"schema":schema,"near_threshold":near_threshold,"check_language":check_language,"near_comparison_limit":MAX_COMPARISONS,"near_index_term_limit":MAX_INDEX_TERMS}
    identity={"source_sha256":source_sha256,"rows_digest":digest(rows),"policy":policy,"repairs":sorted(repairs,key=lambda e:e["row"]),"decisions":decisions,"accepted_digest":digest(result)}
    report={"scope":"FIT_QUALITY_CANDIDATE","state":"SCREENED","report_id":digest(identity),"source_sha256":source_sha256,"policy":policy,
            "rows":len(rows),"accepted":counts["ACCEPT_CANDIDATE"],"review":counts["REVIEW"],"rejected":counts["REJECT"],"normalized":normalized_count,
            "reason_counts":dict(sorted(reasons.items())),"near_comparisons":compared,"near_scan_truncated":truncated,
            "coverage":[{"stratum":k[0],"direction":k[1],"accepted_groups":len(v)} for k,v in sorted(coverage.items(),key=lambda x:(x[0][0],str(x[0][1])))],
            "findings":[d for d in decisions if d["status"]!="ACCEPT_CANDIDATE"][:100],"review_preview":review_preview,"preview":result[:5],
            "semantic_quality":"NOT_EVALUATED","data_admission":"UNKNOWN","training_authorized":False}
    return report,result

def save_screened(report,rows,root,expected_report):
    require(report["report_id"]==expected_report,"quality report changed; screen again")
    require(bool(rows),"no accepted candidate rows")
    dest,sha=publish_rows(rows,root)
    return {**report,"state":"CANDIDATE_SAVED","candidate_path":str(dest),"candidate_sha256":sha}
