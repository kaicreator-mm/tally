"""Explicit local candidate import, field mapping and content-bound reuse.

FIT only; no implicit evaluation role, admission, download or training.
"""
from pathlib import Path
from collections import Counter
import csv,hashlib,io,os,re,tempfile
from ..contracts import canonical,digest,loads,require,DIRECTIONS

MAX_BYTES=16*1024*1024
MAX_ROWS=10000
FIELDS={"translation":("source","target"),"instruction":("instruction","input","output")}

def read_table(path):
    path=Path(path);require(path.is_file() and path.stat().st_size<=MAX_BYTES,"missing or oversized data file")
    raw=path.read_bytes();require(len(raw)<=MAX_BYTES,"data file too large")
    suffix=path.suffix.lower()
    if suffix==".jsonl":
        rows=[]
        for line in raw.decode("utf-8-sig").splitlines():
            if line.strip():
                require(len(rows)<MAX_ROWS,"row limit exceeded")
                rows.append(loads(line))
    elif suffix==".json":rows=loads(raw.decode("utf-8-sig"))
    elif suffix==".csv":
        reader=csv.DictReader(io.StringIO(raw.decode("utf-8-sig"),newline=""),strict=True)
        require(reader.fieldnames and len(set(reader.fieldnames))==len(reader.fieldnames) and all(reader.fieldnames),"invalid CSV headers")
        rows=[]
        for r in reader:
            require(len(rows)<MAX_ROWS and None not in r and None not in r.values(),"invalid CSV row or row limit")
            rows.append(r)
    elif suffix==".parquet":
        try:import pyarrow.parquet as pq
        except ImportError as e:raise ValueError("Parquet backend unavailable; install configured datasets dependency") from e
        file=pq.ParquetFile(io.BytesIO(raw))
        require(file.metadata.num_rows<=MAX_ROWS and sum(file.metadata.row_group(i).total_byte_size for i in range(file.metadata.num_row_groups))<=MAX_BYTES,"Parquet decoded size or row limit exceeded")
        require(len(set(file.schema_arrow.names))==len(file.schema_arrow.names),"duplicate parquet columns")
        rows=file.read().to_pylist()
    else:raise ValueError("supported formats: JSONL, JSON array, CSV, Parquet")
    require(type(rows) is list and 0<len(rows)<=MAX_ROWS and all(type(r) is dict for r in rows),"nonempty table of objects required")
    # Do not permit mixing or relabeling held-out rows.
    require(all("role" not in r or r["role"]=="FIT" for r in rows),"source must be FIT-only or unlabeled")
    return hashlib.sha256(raw).hexdigest(),rows

def describe(path):
    source,rows=read_table(path)
    fields=sorted(set().union(*(r.keys() for r in rows)))
    require(len(fields)<=128,"column limit exceeded")
    return {"scope":"LOCAL_FIT_CANDIDATE","source_sha256":source,"rows":len(rows),
            "fields":[{"name":k,"present":sum(k in r for r in rows),"string_values":sum(isinstance(r.get(k),str) for r in rows)} for k in fields],
            "training_authorized":False,"data_admission":"UNKNOWN"}

def mapped(path,schema,mapping,direction=None,group_field=None,stratum_field=None,expected_source=None):
    require(schema in FIELDS,"unknown data schema")
    required=set(FIELDS[schema])-({"input"} if schema=="instruction" else set())
    require(type(mapping) is dict and required<=set(mapping)<=set(FIELDS[schema]) and all(isinstance(v,str) and v for v in mapping.values()),"invalid field mapping")
    require(len(set(mapping.values()))==len(mapping),"mapping must use distinct columns")
    require(direction in DIRECTIONS if schema=="translation" else direction is None,"invalid direction")
    source,raw=read_table(path)
    require(expected_source is None or expected_source==source,"source changed since preview")
    require(group_field is None or isinstance(group_field,str) and group_field,"invalid group field")
    require(stratum_field is None or isinstance(stratum_field,str) and stratum_field,"invalid stratum field")
    for col in list(mapping.values())+[v for v in (group_field,stratum_field) if v]:
        require(any(col in r for r in raw),"unknown mapped column: "+col)
    identity={"source":source,"schema":schema,"mapping":mapping,"direction":direction,"group_field":group_field,"stratum_field":stratum_field}
    mid=digest(identity);accepted=[];rejected=[]
    for i,row in enumerate(raw):
        try:
            require(row.get("direction",direction)==direction,"source direction mismatch")
            out={}
            for k in FIELDS[schema]:
                v=row.get(mapping[k]) if k in mapping else ""
                require(isinstance(v,str) and len(v)<=4096 and (k=="input" or bool(v.strip())),"invalid "+k)
                out[k]=v.strip()
            g=row.get(group_field) if group_field else str(i)
            require(isinstance(g,str) and 0<len(g.strip())<=256,"invalid group")
            rid=mid[:20]+"-"+str(i)
            out.update(id=rid,group=mid[:20]+"-"+digest(g.strip())[:20],role="FIT",origin="local_import_candidate",source_sha256=source,source_row=i)
            if schema=="translation":out["direction"]=direction
            if stratum_field:
                label=row.get(stratum_field)
                require(isinstance(label,str) and 0<len(label.strip())<=64,"invalid stratum")
                out["factory_stratum"]=label.strip()
            accepted.append(out)
        except (ValueError,TypeError) as exc:rejected.append({"row":i,"reason":str(exc)})
    return {"scope":"LOCAL_FIT_CANDIDATE","mapping_id":mid,"source_sha256":source,"rows":len(raw),"accepted":len(accepted),
            "rejected":rejected,"preview":accepted[:5],"data_admission":"UNKNOWN","training_authorized":False},accepted

def candidate_asset(path):
    p=Path(path)
    require(p.is_file() and not p.is_symlink() and p.suffix==".jsonl" and re.fullmatch(r"[0-9a-f]{64}",p.stem) and p.stat().st_size<=MAX_BYTES,"invalid candidate asset")
    require(hashlib.sha256(p.read_bytes()).hexdigest()==p.stem,"candidate asset drift")
    return p

def publish_rows(rows,output_root):
    require(bool(rows),"no candidate rows")
    payload=b"".join(canonical(r)+b"\n" for r in rows)
    require(len(payload)<=MAX_BYTES,"converted data too large")
    sha=hashlib.sha256(payload).hexdigest()
    root=Path(output_root);root.mkdir(parents=True,exist_ok=True)
    dest=root/(sha+".jsonl")
    # Publish complete immutable content, never leave a partially written hash path.
    fd,tmp=tempfile.mkstemp(prefix=".candidate-",dir=root)
    try:
        with os.fdopen(fd,"wb") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        try:os.link(tmp,dest)
        except FileExistsError:candidate_asset(dest)
    finally:os.unlink(tmp)
    return dest,sha

def convert(path,output_root,*,schema,mapping,direction=None,group_field=None,stratum_field=None,expected_source,expected_mapping):
    report,rows=mapped(path,schema,mapping,direction,group_field,stratum_field,expected_source)
    require(report["mapping_id"]==expected_mapping,"mapping changed since preview")
    dest,sha=publish_rows(rows,output_root)
    return {**report,"candidate_path":str(dest),"candidate_sha256":sha,"schema":schema,"state":"CANDIDATE_SAVED"}
