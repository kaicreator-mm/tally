"""Finite declarative recipe validation. No execution, filesystem or plugin loading."""
from dataclasses import dataclass
from types import MappingProxyType
from math import isfinite
import re
from .legacy import ContractError, require, canonical, loads, digest
from .identity import (VIEWS, sha256, ModelRef, ProviderModelRef, model_subject_digest, DatasetManifest, EvaluationProtocol,
                       SelectionReceipt, RunSpec, record_identity)

from .data_factory import TypedDatasetRef,DataFactoryConfig

ID = re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,63}\Z")
def identifier(x):
    require(isinstance(x, str) and ID.fullmatch(x) is not None, "invalid identifier")

def fields(obj, required, optional=()):
    require(type(obj) is dict and set(required) <= obj.keys() <= set(required)|set(optional), "missing or unsupported fields")

@dataclass(frozen=True, slots=True)
class Port:
    types: tuple[str, ...]
    role: str | None = None
    view: str | None = None

@dataclass(frozen=True, slots=True)
class CapabilityDefinition:
    capability_id: str
    version: str
    owner: str
    inputs: tuple[tuple[str, Port], ...]
    outputs: tuple[tuple[str, Port], ...]
    params: tuple[tuple[str, str], ...] = ()
    input_views: tuple[tuple[str, str], ...] = ()

def port(t, role=None, view=None):
    return Port((t,) if isinstance(t, str) else t, role, view)

MODEL = port("ModelRef")
STUDENT = port("ModelRef", "student")
TEACHER = port(("ModelRef","ProviderModelRef"), "teacher")
ARTIFACT = port("ModelArtifact")
FIT = port("DatasetManifest", "FIT", "FIT_SOURCE_MANIFEST")
DEV = port("DatasetManifest", "DEV_SELECTION", "DEV_SELECTION_EVAL_ONLY")
MATCH_REF = port("DatasetManifest", "FIT", "FIT_MATCHED_REFERENCE")
MATCH_TEACH = port("DatasetManifest", "FIT", "FIT_MATCHED_TEACHER")
PROTOCOL = port("EvaluationProtocol")
REPORT = port("EvaluationReport")
BUDGET = port("MatchedBudgetPlan")
TRAIN = port("TrainingReceipt")
COMP = port("ComparisonReport")
TYPED_FIT = port("TypedDatasetRef","FIT","TYPED_FIT_CANDIDATE")
FACTORY_CONFIG = port("DataFactoryConfig")

def cap(name, owner, inputs, outputs, params=None, views=None):
    return CapabilityDefinition(name, "1", owner, tuple(inputs.items()), tuple(outputs.items()),
                                tuple((params or {}).items()), tuple((views or {}).items()))

CAPABILITIES = MappingProxyType({x.capability_id:x for x in (
    cap("evaluation.generate_score", "E01", {"model":port(("ModelRef","ProviderModelRef","ModelArtifact")), "data":DEV,"protocol":PROTOCOL}, {"report":REPORT}, {"max_new_tokens":"integer"}),
    cap("evaluation.teacher_qualification", "E01", {"teacher":REPORT,"baseline":REPORT,"protocol":PROTOCOL,"selection":port("SelectionReceipt")},{"qualification":port("TeacherQualificationReceipt")}),
    cap("generation.teacher_response", "G01", {"teacher":TEACHER,"fit":FIT,"qualification":port("TeacherQualificationReceipt")},{"raw":port("GeneratedDataset")},{"max_new_tokens":"integer"},{"fit":"FIT_PROMPTS_ONLY"}),
    cap("data.match_supervision","D01",{"raw":port("GeneratedDataset"),"fit":FIT,"protocol":PROTOCOL},{"reference":MATCH_REF,"teacher":MATCH_TEACH,"budget":BUDGET}),
    cap("training.lora_sft","T01",{"student":STUDENT,"data":port("DatasetManifest","FIT"),"budget":BUDGET},{"model":ARTIFACT,"receipt":TRAIN},{"rank":"integer","learning_rate":"number","max_steps":"integer"}),
    cap("evaluation.compare","E01",{"base":REPORT,"teacher":REPORT,"reference":REPORT,"candidate":REPORT,"reference_training":TRAIN,"candidate_training":TRAIN,"budget":BUDGET},{"report":COMP}),
    cap("pruning.depth_recovery","ST03.4",{"student":STUDENT,"fit":FIT,"dev":port("DatasetManifest","DEV_SELECTION","DEV_CORPUS_TEXT"),"retention":port("DatasetManifest","RETENTION","RETENTION_CORPUS_TEXT")},{"receipt":port("RecoveryReceipt")},{"keep_layer":"integer","max_steps":"integer","learning_rate":"number","max_length":"integer"}),
    cap("model.export_reload","T01",{"model":ARTIFACT,"comparison":COMP},{"artifact":ARTIFACT,"receipt":port("ExportReceipt")}),
    cap("data.factory_generate","DF11",{"source":TYPED_FIT,"config":FACTORY_CONFIG},{"candidate":TYPED_FIT}),
    cap("data.factory_generate_root","DF11",{"config":FACTORY_CONFIG},{"candidate":TYPED_FIT}),
    cap("data.factory_screen","DF11",{"source":TYPED_FIT,"config":FACTORY_CONFIG},{"candidate":TYPED_FIT}),
    cap("data.factory_compose","DF11",{"source":TYPED_FIT,"config":FACTORY_CONFIG},{"candidate":TYPED_FIT}),
    cap("data.factory_publish","DF11",{"source":TYPED_FIT,"config":FACTORY_CONFIG},{"candidate":TYPED_FIT}),
)})
GROUP = MappingProxyType({"evaluation":"METRIC","generation":"GEN","data":"DATA","training":"SFT","model":"SFT","pruning":"PRUNE"})
INPUT_TYPES = {"ModelRef","ProviderModelRef", "DatasetManifest", "EvaluationProtocol", "SelectionReceipt","TypedDatasetRef","DataFactoryConfig"}
@dataclass(frozen=True, slots=True)
class AdapterSupport:
    capability_id: str
    adapter_version: str | None = None
    evidence_digest: str | None = None
    state: str = "UNQUALIFIED"
    def __post_init__(self):
        require(self.capability_id in CAPABILITIES, "unknown capability")
        require(self.state in {"UNQUALIFIED","DISABLED","VERIFIED"}, "invalid support state")
        if self.state == "VERIFIED":
            require(isinstance(self.adapter_version, str) and bool(self.adapter_version.strip()), "version required")
            sha256(self.evidence_digest)
    @property
    def has_evidence(self):
        # Metadata alone is not an execution grant; W01 must resolve and authenticate evidence.
        return self.state == "VERIFIED"

def effective_registry():
    return {"schema_version":1,
            "capabilities":{k:{"definition_version":v.version,"owner":v.owner,"support":"UNQUALIFIED","runnable":False}
                            for k,v in CAPABILITIES.items()},
            "sources":{"local_jsonl":"REQUIRED_UNQUALIFIED","hub_metadata":"METADATA_ONLY_UNQUALIFIED",
                       "json":"DISABLED","csv":"DISABLED","parquet":"DISABLED","hub_import":"DISABLED","synthesis":"DISABLED"},
            "acquisition_policy":"NEVER"}

def parse_port(value):
    fields(value, ("type",), ("role","view"))
    t,r,v=value["type"],value.get("role"),value.get("view")
    require(isinstance(t,str) and t in INPUT_TYPES, "unsupported input type")
    if t=="ModelRef":
        require(isinstance(r,str) and r in {"student","teacher"} and v is None, "model role required")
    elif t=="ProviderModelRef":
        require(r=="teacher" and v is None,"provider teacher role required")
    elif t=="TypedDatasetRef":
        require(r=="FIT" and v=="TYPED_FIT_CANDIDATE","typed FIT candidate port required")
    elif t=="DatasetManifest":
        require(isinstance(r,str) and isinstance(v,str) and r in VIEWS and v in VIEWS[r], "dataset role/view required")
    else:
        require(r is None and v is None, "unexpected role/view")
    return port(t,r,v)

def compatible(actual, expected):
    return (set(actual.types)<=set(expected.types) and
            (expected.role is None or actual.role==expected.role) and
            (expected.view is None or actual.view==expected.view))

def numeric(value, kind):
    return (type(value) is int if kind=="integer" else
            type(value) in (int,float) and (type(value) is int or isfinite(value)))

def check_value(value, spec):
    require(numeric(value,spec["type"]), "wrong parameter type")
    for key,ok in (("minimum",lambda x:value>=x),("maximum",lambda x:value<=x),
                   ("exclusiveMinimum",lambda x:value>x)):
        if key in spec:
            require(ok(spec[key]), "parameter bound violation")

def check_param(spec):
    fields(spec,("type",),("default","required","minimum","maximum","exclusiveMinimum"))
    require(isinstance(spec["type"],str) and spec["type"] in {"integer","number"}, "unsupported parameter type")
    require(type(spec.get("required",False)) is bool, "invalid required")
    require("default" in spec or spec.get("required") is True, "parameter needs default or required")
    for key in ("minimum","maximum","exclusiveMinimum"):
        if key in spec:
            require(numeric(spec[key],spec["type"]), "invalid parameter bound")
    if "minimum" in spec and "maximum" in spec:
        require(spec["minimum"]<=spec["maximum"], "inconsistent bounds")
    if "exclusiveMinimum" in spec and "maximum" in spec:
        require(spec["exclusiveMinimum"]<spec["maximum"], "inconsistent exclusive bound")
    if "default" in spec:
        check_value(spec["default"],spec)

NATIVE_BOUNDS = MappingProxyType({
    "rank": MappingProxyType({"minimum":1,"maximum":64}),
    "learning_rate": MappingProxyType({"exclusiveMinimum":0}),
    "keep_layer": MappingProxyType({"minimum":0,"maximum":4095}),
    "max_length": MappingProxyType({"minimum":8,"maximum":4096}),
    "max_steps": MappingProxyType({"minimum":1}),
    "max_new_tokens": MappingProxyType({"minimum":1}),
})

class FieldError(ContractError):
    """ValueError-compatible field error carrying field, reason and allowed range."""

    def __init__(self,field,reason,range=None,*,code="INVALID_FIELD",allowed=None,details=None):
        self.field=field
        self.reason=reason
        self.range=dict(range) if isinstance(range,dict) else range
        self.code=code
        self.allowed=list(allowed) if allowed is not None else None
        self._details=[dict(d) for d in details] if details is not None else [self.field_dict()]
        super().__init__(f"{field}: {reason}; allowed range={self.range!r}")

    def field_dict(self):
        item={"field":self.field,"reason":self.reason,"range":self.range,"code":self.code}
        if self.allowed is not None:
            item["allowed"]=list(self.allowed)
        return item

    @property
    def field_errors(self):
        return [dict(d) for d in self._details]

    @property
    def errors(self):
        return self.field_errors

    @property
    def runnable(self):
        return False

    @property
    def config_valid(self):
        return False

    def to_dict(self):
        return {**self.field_dict(),"errors":self.field_errors,"runnable":False,
                "config_valid":False,"training_authorized":False}

    @classmethod
    def from_errors(cls,errors):
        items=list(errors)
        require(bool(items),"FieldError requires at least one field error")
        first=items[0]
        return cls(first.field,first.reason,first.range,code=first.code,allowed=first.allowed,
                   details=[e.field_dict() for e in items])

def _tighter_lower(a,b):
    if a is None:
        return b
    if b is None:
        return a
    if b[0]!=a[0]:
        return b if b[0]>a[0] else a
    return (a[0],a[1] or b[1])

def intersect_ranges(*ranges):
    """Intersect parameter range dicts using schema minimum/maximum/exclusiveMinimum keys."""
    lower=upper=type_name=None
    for r in ranges:
        if not r:
            continue
        type_name=type_name or r.get("type")
        if r.get("minimum") is not None:
            lower=_tighter_lower(lower,(r["minimum"],False))
        if r.get("exclusiveMinimum") is not None:
            lower=_tighter_lower(lower,(r["exclusiveMinimum"],True))
        if r.get("maximum") is not None:
            upper=r["maximum"] if upper is None else min(upper,r["maximum"])
    out={}
    if type_name is not None:
        out["type"]=type_name
    if lower is not None:
        out["exclusiveMinimum" if lower[1] else "minimum"]=lower[0]
    if upper is not None:
        out["maximum"]=upper
    return out

def parameter_range(spec=None,native_names=()):
    """Effective schema + native invariant range for a parameter."""
    ranges=[]
    if spec is not None:
        ranges.append({k:spec[k] for k in ("type","minimum","maximum","exclusiveMinimum") if k in spec})
    for name in native_names:
        if name in NATIVE_BOUNDS:
            bound=dict(NATIVE_BOUNDS[name])
            if spec is not None:
                bound["type"]=spec["type"]
            ranges.append(bound)
    return intersect_ranges(*ranges)

def _parameter_bindings(value):
    result={k:[] for k in value["parameters"]}
    for stage in value["stages"]:
        for native_name,ref in stage.get("parameters",{}).items():
            key=ref[6:]
            if key in result:
                result[key].append({"stage":stage["id"],"capability":stage["capability"],"parameter":native_name})
    for rows in result.values():
        rows.sort(key=lambda b:(b["stage"],b["parameter"]))
    return result

def _native_names_map(value):
    return {k:tuple(sorted({b["parameter"] for b in rows})) for k,rows in _parameter_bindings(value).items()}

def _validate_parameter_value(field,value,spec,native_names=()):
    rng=parameter_range(spec=spec,native_names=native_names)
    if not numeric(value,spec["type"]):
        raise FieldError(field,"wrong parameter type",rng,code="INVALID_PARAMETER_TYPE")
    try:
        check_value(value,spec)
    except ContractError as exc:
        raise FieldError(field,"parameter out of range",rng,code="PARAMETER_OUT_OF_RANGE") from exc
    for native_name in native_names:
        try:
            native_parameter(native_name,value)
        except ContractError as exc:
            raise FieldError(field,f"parameter out of range (native control: {native_name})",rng,
                             code="PARAMETER_OUT_OF_RANGE") from exc

def parameter_diff(before,after,*,sources=None):
    """Describe resolved-value changes and explicitly surface added/removed keys."""
    require(type(before) is dict and type(after) is dict,"parameter diff requires dicts")
    keys=sorted(set(before)|set(after),key=lambda k:str(k))
    changes=[];by_field={};preserved={};added={};removed={}
    for k in keys:
        if k not in before:
            added[k]=after[k]
        elif k not in after:
            removed[k]=before[k]
        elif before[k]!=after[k]:
            entry={"field":k,"before":before[k],"after":after[k]}
            if sources is not None and k in sources:
                entry["source"]=sources[k]
            changes.append(entry)
            by_field[k]={"before":before[k],"after":after[k]}
        else:
            preserved[k]=after[k]
    return {"before":dict(before),"after":dict(after),"changes":changes,
            "changed_fields":[c["field"] for c in changes],"by_field":by_field,
            "added":added,"removed":removed,"preserved":preserved,
            "complete":not added and not removed}

def native_parameter(name,value):
    # Allowlisted native controls with invariant bounds, independent of imported preset schema.
    if name=="rank":
        require(type(value) is int and 1<=value<=64, "rank out of range")
    elif name=="learning_rate":
        require(numeric(value,"number") and value>0, "learning rate must be positive")
    elif name=="keep_layer":
        require(type(value) is int and 0<=value<=4095,"layer index out of range")
    elif name=="max_length":
        require(type(value) is int and 8<=value<=4096,"length out of range")
    elif name in {"max_steps","max_new_tokens"}:
        require(type(value) is int and value>=1, "positive integer required")
    else:
        require(False,"unregistered parameter")

def validate_relationships(value, resolved=None, records=None):
    """Resolve semantic lineage through typed edges, never caller-chosen IDs.

    This is a static/plan check, not authentication of actual worker receipts.
    """
    stages = {s["id"]: s for s in value["stages"]}
    ports = value["inputs"]

    def producer(ref, capability, output):
        kind, sid, name = ref.split(".")
        require(kind == "stage" and name == output and
                stages[sid]["capability"] == capability, "unexpected lineage producer")
        return stages[sid]

    def external(ref, expected):
        parts = ref.split(".")
        require(len(parts) == 2 and parts[0] == "input" and
                compatible(parse_port(ports[parts[1]]), expected),
                "unresolved or ambiguous external lineage")
        return parts[1]

    def score(ref):
        return producer(ref, "evaluation.generate_score", "report")

    def controls_equal(a, b):
        if resolved is not None:
            aa = {k: resolved[v[6:]] for k, v in a.get("parameters", {}).items()}
            bb = {k: resolved[v[6:]] for k, v in b.get("parameters", {}).items()}
            require(aa == bb, "mismatched resolved controls")

    def eval_equal(a, b):
        require(a["inputs"]["data"] == b["inputs"]["data"] and
                a["inputs"]["protocol"] == b["inputs"]["protocol"],
                "mismatched evaluation manifest/protocol")
        controls_equal(a, b)

    def qualification(q):
        qi = q["inputs"]
        teacher, baseline = score(qi["teacher"]), score(qi["baseline"])
        ti, bi = teacher["inputs"], baseline["inputs"]
        teacher_key = external(ti["model"], TEACHER)
        student_key = external(bi["model"], STUDENT)
        dev_key = external(ti["data"], DEV)
        protocol_key = external(qi["protocol"], PROTOCOL)
        selection_key = external(qi["selection"], port("SelectionReceipt"))
        eval_equal(teacher, baseline)
        require(ti["protocol"] == qi["protocol"], "qualification protocol mismatch")
        if records is not None:
            s = records[selection_key]
            require(s.teacher_digest == model_subject_digest(records[teacher_key]) and
                    s.student_digest == records[student_key].content_digest and
                    s.dev_manifest_digest == records[dev_key].manifest_digest and
                    s.protocol_digest == records[protocol_key].protocol_digest,
                    "selection identity mismatch")
        return teacher, baseline

    def generation(g):
        gi = g["inputs"]
        q = producer(gi["qualification"], "evaluation.teacher_qualification", "qualification")
        teacher, baseline = qualification(q)
        require(gi["teacher"] == teacher["inputs"]["model"],
                "generation teacher differs from qualified teacher")
        return teacher, baseline

    def match(m):
        mi = m["inputs"]
        g = producer(mi["raw"], "generation.teacher_response", "raw")
        teacher, baseline = generation(g)
        require(mi["fit"] == g["inputs"]["fit"] and
                mi["protocol"] == baseline["inputs"]["protocol"],
                "matched FIT/protocol lineage mismatch")
        return teacher, baseline

    for stage in stages.values():
        cap_id = stage["capability"]
        si = stage["inputs"]
        if cap_id.startswith("data.factory_"):
            config=external(si["config"],FACTORY_CONFIG)
            if cap_id=="data.factory_generate":
                external(si["source"],TYPED_FIT)
            elif cap_id=="data.factory_generate_root":
                pass
            else:
                predecessor={"data.factory_screen":"data.factory_generate",
                             "data.factory_compose":"data.factory_screen",
                             "data.factory_publish":"data.factory_compose"}[cap_id]
                if cap_id=="data.factory_screen" and si["source"].startswith("stage."):
                    parts=si["source"].split(".")
                    if len(parts)==3 and parts[1] in stages and stages[parts[1]]["capability"]=="data.factory_generate_root":
                        predecessor="data.factory_generate_root"
                upstream=producer(si["source"],predecessor,"candidate")
                require(upstream["inputs"]["config"]==si["config"],"factory config lineage mismatch")
        elif cap_id == "evaluation.teacher_qualification":
            qualification(stage)
        elif cap_id == "generation.teacher_response":
            generation(stage)
        elif cap_id == "data.match_supervision":
            match(stage)
        elif cap_id == "evaluation.compare":
            reference = producer(si["reference_training"], "training.lora_sft", "receipt")
            candidate = producer(si["candidate_training"], "training.lora_sft", "receipt")
            ri, ci = reference["inputs"], candidate["inputs"]
            require(reference["id"] != candidate["id"], "comparison requires distinct training arms")
            budget = producer(si["budget"], "data.match_supervision", "budget")
            prefix = "stage." + budget["id"] + "."
            require(ri["budget"] == ci["budget"] == si["budget"] and
                    ri["data"] == prefix + "reference" and ci["data"] == prefix + "teacher",
                    "comparison arms must consume the same matched budget and correct FIT views")
            require(ri["student"] == ci["student"], "comparison student/base mismatch")
            controls_equal(reference, candidate)
            teacher, baseline = match(budget)
            require(si["teacher"] == "stage." + teacher["id"] + ".report" and
                    si["base"] == "stage." + baseline["id"] + ".report" and
                    ri["student"] == baseline["inputs"]["model"],
                    "comparison baseline/teacher selection lineage mismatch")
            for arm, score_port in ((reference, "reference"), (candidate, "candidate")):
                report = score(si[score_port])
                require(report["inputs"]["model"] == "stage." + arm["id"] + ".model",
                        "comparison score-to-training lineage mismatch")
                eval_equal(baseline, report)

def validate_graph(value):
    fields(value,("schema_version","recipe_id","revision","title","objective","method_refs","inputs","parameters","stages","execution"),
           ("status","notes"))
    require(type(value["schema_version"]) is int and value["schema_version"]==1, "unsupported schema")
    identifier(value["recipe_id"])
    require(isinstance(value["revision"],str) and re.fullmatch(r"\d+\.\d+\.\d+",value["revision"]), "invalid revision")
    require(isinstance(value["title"],str) and bool(value["title"].strip()),"title required")
    require(value["objective"]=="domain_specialization","unsupported objective")
    require(type(value["method_refs"]) is list and all(isinstance(x,str) and re.fullmatch(r"R\d{2}",x) for x in value["method_refs"]), "invalid method refs")
    require(type(value["inputs"]) is dict and type(value["parameters"]) is dict, "invalid inputs/params")
    require(len(value["inputs"])<=64 and len(value["parameters"])<=64, "input/parameter limit")
    for k in (*value["inputs"],*value["parameters"]): identifier(k)
    inputs={k:parse_port(v) for k,v in value["inputs"].items()}
    params=value["parameters"]
    for spec in params.values(): check_param(spec)
    expected_execution={"gpu_policy":"serial_resource_admission","acquisition_policy":"NEVER","on_error":"stop_affected_dependents","approval":"explicit_run","resume":"verified_stage_or_native_checkpoint"}
    require(value["execution"]==expected_execution,"unsupported execution policy")
    require(value.get("status","DESIGN_EXAMPLE_NOT_EXECUTABLE") in {"DESIGN_EXAMPLE_NOT_EXECUTABLE","CONTRACT_VALIDATED_NOT_EXECUTABLE"},"unsupported recipe status")
    require(type(value.get("notes",[])) is list and all(isinstance(x,str) for x in value.get("notes",[])),"invalid notes")
    require(type(value["stages"]) is list and 0<len(value["stages"])<=128,"invalid stage count")
    stages={}
    for stage in value["stages"]:
        fields(stage,("id","capability","tool_group","inputs","outputs"),("parameters","input_view"))
        identifier(stage["id"])
        require(stage["id"] not in stages,"duplicate stage id")
        require(isinstance(stage["capability"],str) and stage["capability"] in CAPABILITIES,"unknown capability")
        definition=CAPABILITIES[stage["capability"]]
        require(stage["tool_group"]==GROUP[stage["capability"].split(".")[0]],"wrong tool group")
        require(stage["outputs"]=={k:v.types[0] for k,v in definition.outputs},"output port mismatch")
        require(stage.get("input_view",{})==dict(definition.input_views),"required role-filter view mismatch")
        stages[stage["id"]]=(stage,definition)
    edges={k:set() for k in stages}
    def resolve(ref, target):
        require(isinstance(ref,str),"reference must be string")
        parts=ref.split(".")
        if len(parts)==2 and parts[0]=="input":
            require(parts[1] in inputs,"missing input")
            return inputs[parts[1]]
        require(len(parts)==3 and parts[0]=="stage" and parts[1] in stages,"missing stage")
        outputs=dict(stages[parts[1]][1].outputs)
        require(parts[2] in outputs,"missing stage output")
        edges[target].add(parts[1])
        return outputs[parts[2]]
    for sid,(stage,definition) in stages.items():
        required=dict(definition.inputs)
        fields(stage["inputs"],required)
        for name,ref in stage["inputs"].items():
            actual=resolve(ref,sid)
            require(compatible(actual,required[name]),"port type/role/view mismatch")
            if definition.capability_id=="training.lora_sft" and name=="data":
                require(actual.view in {"FIT_MATCHED_REFERENCE","FIT_MATCHED_TEACHER"},"training requires matched FIT")
        if definition.capability_id=="training.lora_sft":
            data_ref=stage["inputs"]["data"].split(".")
            budget_ref=stage["inputs"]["budget"].split(".")
            require(len(data_ref)==3 and len(budget_ref)==3 and data_ref[1]==budget_ref[1], "matched data and budget must share producer")
        pmap=stage.get("parameters",{})
        fields(pmap,dict(definition.params))
        for name,ref in pmap.items():
            require(isinstance(ref,str) and ref.startswith("param.") and ref[6:] in params,"missing parameter reference")
            spec=params[ref[6:]]
            require(spec["type"]==dict(definition.params)[name],"parameter type mismatch")
            if "default" in spec: native_parameter(name,spec["default"])
    pending={k:set(v) for k,v in edges.items()}
    order=[]
    while pending:
        ready=sorted(k for k,v in pending.items() if not v)
        require(bool(ready),"recipe cycle")
        order.extend(ready)
        for k in ready: del pending[k]
        for v in pending.values(): v.difference_update(ready)
    validate_relationships(value)
    return tuple(order)

@dataclass(frozen=True, slots=True)
class RecipeDefinition:
    canonical_json: str
    def __post_init__(self):
        require(isinstance(self.canonical_json,str),"canonical recipe required")
        value=loads(self.canonical_json)
        require(canonical(value).decode()==self.canonical_json,"recipe not canonical")
        validate_graph(value)
    @classmethod
    def from_json(cls,text):
        require(isinstance(text,str) and len(text.encode())<=1024*1024,"recipe import size")
        return cls(canonical(loads(text)).decode())
    @property
    def identity(self):
        return digest(loads(self.canonical_json))
    @property
    def order(self):
        return validate_graph(loads(self.canonical_json))
    def describe_parameters(self):
        """Describe schema v1 parameters, effective ranges, native bindings and sources.

        Template-level policy (which native parameters are currently editable)
        is layered by contracts.studio; this view reflects native Recipe wiring.
        """
        value=loads(self.canonical_json)
        bindings=_parameter_bindings(value)
        names=_native_names_map(value)
        out={}
        for key,spec in value["parameters"].items():
            rng=parameter_range(spec=spec,native_names=names[key])
            has_default="default" in spec
            wired=bool(bindings[key])
            default_source=f"recipe.parameters.{key}.default" if has_default else None
            item={"name":key,"field":key,"type":spec["type"],"default":spec.get("default"),
                  "recipe_default":spec.get("default"),"has_default":has_default,
                  "required":bool(spec.get("required",False)) and not has_default,
                  "range":rng,"default_source":default_source,"source":f"recipe.parameters.{key}",
                  "sources":{"default":default_source,
                             "range":["recipe.parameters."+key]+[f"recipe.native_parameter.{n}" for n in names[key]]},
                  "native_wired":wired,"recipe_wired":wired,"in_recipe_schema":True,
                  "bindings":[dict(b) for b in bindings[key]],"editable":wired,"read_only":not wired,
                  "reason":"native_stage_wired" if wired else "unwired_no_native_stage_binding"}
            for bound in ("minimum","maximum","exclusiveMinimum"):
                if bound in rng:
                    item[bound]=rng[bound]
            out[key]=item
        return out

    def resolve_parameters(self, overrides):
        value=loads(self.canonical_json)
        specs=value["parameters"]
        if type(overrides) is not dict:
            raise FieldError("overrides","parameter overrides must be a dict",None,code="INVALID_OVERRIDES")
        native_names=_native_names_map(value)
        errors=[]
        for key in sorted((k for k in overrides if k not in specs),key=lambda k:str(k)):
            errors.append(FieldError(key,"unknown parameter override",None,code="UNKNOWN_PARAMETER",
                                     allowed=sorted(specs)))
        result={}
        for key in sorted(specs):
            spec=specs[key]
            rng=parameter_range(spec=spec,native_names=native_names[key])
            if key not in overrides and "default" not in spec:
                errors.append(FieldError(key,"missing required parameter",rng,code="MISSING_REQUIRED_PARAMETER"))
                continue
            v=overrides[key] if key in overrides else spec["default"]
            try:
                _validate_parameter_value(key,v,spec,native_names[key])
            except FieldError as exc:
                errors.append(exc)
                continue
            result[key]=v
        if errors:
            raise FieldError.from_errors(errors)
        validate_relationships(value, resolved=result)
        return result

    def validate_overrides(self,overrides):
        """Non-raising validation view; configuration errors never grant run admission."""
        try:
            resolved=self.resolve_parameters(overrides)
        except FieldError as exc:
            return {"config_valid":False,"valid":False,"field_errors":exc.field_errors,
                    "error":exc.to_dict(),"parameters":None,"runnable":False,"training_authorized":False}
        except ContractError as exc:
            return {"config_valid":False,"valid":False,
                    "field_errors":[{"field":None,"reason":str(exc),"range":None,"code":"PARAMETER_RELATIONSHIP"}],
                    "error":None,"parameters":None,"runnable":False,"training_authorized":False}
        return {"config_valid":True,"valid":True,"field_errors":[],"parameters":resolved,
                "runnable":False,"training_authorized":False}

    def resolve_with_diff(self,overrides=None,*,base_overrides=None):
        """Resolve parameters via resolve_parameters and report before/after differences."""
        overrides={} if overrides is None else overrides
        base_overrides={} if base_overrides is None else base_overrides
        if type(overrides) is not dict:
            raise FieldError("overrides","parameter overrides must be a dict",None,code="INVALID_OVERRIDES")
        if type(base_overrides) is not dict:
            raise FieldError("base_overrides","base parameter overrides must be a dict",None,code="INVALID_OVERRIDES")
        effective={**base_overrides,**overrides}
        after=self.resolve_parameters(effective)
        specs=loads(self.canonical_json)["parameters"]
        baseline=dict(base_overrides)
        for key,spec in specs.items():
            if key not in baseline and "default" not in spec and key in effective:
                baseline[key]=effective[key]
        before=self.resolve_parameters(baseline)
        sources={k:("override" if k in overrides else "base_override" if k in base_overrides else "default") for k in after}
        diff=parameter_diff(before,after,sources=sources)
        value=loads(self.canonical_json)
        return {"recipe":self,"recipe_digest":self.identity,"recipe_id":value["recipe_id"],
                "revision":value["revision"],"schema_version":value["schema_version"],
                "parameters":after,"resolved_parameters":after,"before":before,"diff":diff,
                "overrides":dict(overrides),"base_overrides":dict(base_overrides),"sources":sources,
                "runnable":False,"training_authorized":False}

    def clone(self, revision, overrides):
        value=loads(self.canonical_json)
        if not isinstance(revision,str) or re.fullmatch(r"\d+\.\d+\.\d+",revision) is None:
            raise FieldError("revision","invalid revision",{"pattern":r"\d+\.\d+\.\d+"},code="INVALID_REVISION")
        if revision==value["revision"]:
            raise FieldError("revision","clone requires new revision",None,code="REVISION_UNCHANGED")
        if type(overrides) is not dict:
            raise FieldError("overrides","clone overrides must be a dict",None,code="INVALID_OVERRIDES")
        specs=value["parameters"]
        native_names=_native_names_map(value)
        errors=[]
        for key in sorted((k for k in overrides if k not in specs),key=lambda k:str(k)):
            errors.append(FieldError(key,"unsupported clone override field",None,code="UNKNOWN_PARAMETER",
                                     allowed=sorted(specs)))
        for key in sorted(k for k in overrides if k in specs):
            try:
                _validate_parameter_value(key,overrides[key],specs[key],native_names[key])
            except FieldError as exc:
                errors.append(exc)
        if errors:
            raise FieldError.from_errors(errors)
        for key,v in overrides.items():
            value["parameters"][key]["default"]=v
        value["revision"]=revision
        return RecipeDefinition.from_json(canonical(value).decode())

    def clone_with_diff(self,revision,overrides):
        """Clone into a new immutable revision and report default diffs without drops."""
        value=loads(self.canonical_json)
        cloned=self.clone(revision,overrides)
        before={k:s.get("default") for k,s in value["parameters"].items()}
        after={k:s.get("default") for k,s in loads(cloned.canonical_json)["parameters"].items()}
        return {"recipe":cloned,"diff":parameter_diff(before,after),"defaults_diff":parameter_diff(before,after),
                "previous_revision":value["revision"],"revision":revision,
                "parent_identity":self.identity,"identity":cloned.identity}

    def build_plan(self, project_id, namespace, inputs, adapters, overrides):
        """Build a typed immutable plan; W01 separately checks actual route and authority."""
        value=loads(self.canonical_json)
        fields(inputs,value["inputs"])
        required_caps={stage["capability"] for stage in value["stages"]}
        fields(adapters,required_caps)
        classes={"ModelRef":ModelRef,"ProviderModelRef":ProviderModelRef,"DatasetManifest":DatasetManifest,
                 "EvaluationProtocol":EvaluationProtocol,"SelectionReceipt":SelectionReceipt,
                 "TypedDatasetRef":TypedDatasetRef,"DataFactoryConfig":DataFactoryConfig}
        identities={}
        for key,raw in value["inputs"].items():
            expected=parse_port(raw)
            actual=inputs[key]
            require(type(actual) is classes[expected.types[0]],"wrong input record type")
            require(expected.role is None or actual.role==expected.role,"wrong input role")
            require(expected.view is None or actual.view==expected.view,"wrong input view")
            require(getattr(actual,"namespace",namespace)==namespace,"cross-namespace plan input")
            if isinstance(actual,(TypedDatasetRef,DataFactoryConfig)):
                require(actual.project==project_id,"cross-project factory plan")
            if isinstance(actual, EvaluationProtocol):
                require(actual.role=="DEV_SELECTION","research recipe requires DEV protocol")
            identities[key]=record_identity(actual)
        parameters = self.resolve_parameters(overrides)
        validate_relationships(value, resolved=parameters, records=inputs)
        return RunSpec.create(project_id,namespace,self.identity,identities,adapters,parameters)
