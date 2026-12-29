"""Versioned immutable identities; these are contracts, never runtime admission."""
from dataclasses import dataclass, asdict
from typing import ClassVar
import re
from .legacy import require, digest, canonical, loads, ROLES

NAMESPACES = frozenset({"engineering_fixture", "application"})
VIEWS = {
    "FIT": frozenset({"FIT_SOURCE_MANIFEST", "FIT_PROMPTS_ONLY", "FIT_MATCHED_REFERENCE", "FIT_MATCHED_TEACHER", "FIT_CORPUS_TEXT"}),
    "DEV_SELECTION": frozenset({"DEV_SELECTION_EVAL_ONLY", "DEV_CORPUS_TEXT"}),
    "INDEPENDENT_EVAL": frozenset({"INDEPENDENT_EVAL_ONLY"}),
    "RETENTION": frozenset({"RETENTION_ONLY", "RETENTION_CORPUS_TEXT"}),
}

def nonempty(x):
    require(isinstance(x, str) and bool(x.strip()), "nonempty string required")

def sha256(x):
    require(isinstance(x, str) and re.fullmatch(r"[0-9a-f]{64}", x) is not None, "invalid SHA256")

def namespace(x):
    require(isinstance(x, str) and x in NAMESPACES, "invalid evidence namespace")

@dataclass(frozen=True, slots=True)
class ProjectSpec:
    project_id: str
    domain: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        nonempty(self.project_id)
        nonempty(self.domain)

@dataclass(frozen=True, slots=True)
class ModelRef:
    model_id: str
    content_digest: str
    tokenizer_digest: str
    role: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        nonempty(self.model_id)
        sha256(self.content_digest)
        sha256(self.tokenizer_digest)
        require(self.role in {"student", "teacher"}, "invalid model role")

@dataclass(frozen=True, slots=True)
class ProviderModelRef:
    """Hosted teacher identity, not a claimed weight or tokenizer checksum.

    deployment_label is documented configuration, not observed server identity.
    expected_fingerprint is optional provider evidence pinned by the service.
    """
    provider: str
    model_id: str
    deployment_label: str
    expected_fingerprint: str | None = None
    role: str = "teacher"
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        nonempty(self.provider)
        nonempty(self.model_id)
        nonempty(self.deployment_label)
        require(self.role=="teacher","hosted route is teacher only")
        if self.expected_fingerprint is not None:nonempty(self.expected_fingerprint)

def model_subject_digest(model):
    """Local subjects retain their exact content hash; remote subjects use a typed identity."""
    require(isinstance(model,(ModelRef,ProviderModelRef)),"model reference required")
    return model.content_digest if isinstance(model,ModelRef) else record_identity(model)

@dataclass(frozen=True, slots=True)
class ModelArtifact:
    base_digest: str
    artifact_digest: str
    tokenizer_digest: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        for x in (self.base_digest, self.artifact_digest, self.tokenizer_digest):
            sha256(x)

@dataclass(frozen=True, slots=True)
class DatasetManifest:
    manifest_digest: str
    role: str
    view: str
    namespace: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        sha256(self.manifest_digest)
        require(isinstance(self.role,str) and isinstance(self.view,str) and self.role in ROLES and self.view in VIEWS[self.role], "invalid dataset role/view")
        namespace(self.namespace)

@dataclass(frozen=True, slots=True)
class EvaluationProtocol:
    protocol_digest: str
    role: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        sha256(self.protocol_digest)
        require(self.role in {"DEV_SELECTION", "INDEPENDENT_EVAL", "RETENTION"}, "invalid evaluation role")

@dataclass(frozen=True, slots=True)
class MethodRef:
    method_id: str
    revision: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        nonempty(self.method_id)
        nonempty(self.revision)

@dataclass(frozen=True, slots=True)
class SelectionReceipt:
    namespace: str
    teacher_digest: str
    student_digest: str
    protocol_digest: str
    route_digest: str
    dev_manifest_digest: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        namespace(self.namespace)
        for x in (self.teacher_digest, self.student_digest, self.protocol_digest, self.route_digest, self.dev_manifest_digest):
            sha256(x)

@dataclass(frozen=True, slots=True)
class TeacherQualificationReceipt:
    selection: SelectionReceipt
    evidence_digest: str
    qualified: bool
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        require(isinstance(self.selection, SelectionReceipt), "selection required")
        sha256(self.evidence_digest)
        require(type(self.qualified) is bool, "qualified must be bool")
    def require_for(self, selected):
        require(isinstance(selected, SelectionReceipt) and self.qualified and self.selection == selected,
                "qualification mismatch or nonpositive result")

@dataclass(frozen=True, slots=True)
class MatchedBudgetPlan:
    namespace: str
    common_fit_digest: str
    reference_manifest_digest: str
    teacher_manifest_digest: str
    base_digest: str
    tokenizer_digest: str
    parameters_digest: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        namespace(self.namespace)
        for x in (self.common_fit_digest, self.reference_manifest_digest, self.teacher_manifest_digest,
                  self.base_digest, self.tokenizer_digest, self.parameters_digest):
            sha256(x)

@dataclass(frozen=True, slots=True)
class RunSpec:
    """Plan identity; does not grant permission to launch."""
    project_id: str
    namespace: str
    recipe_digest: str
    input_identities_json: str
    adapter_versions_json: str
    parameters_json: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        nonempty(self.project_id)
        namespace(self.namespace)
        sha256(self.recipe_digest)
        for name in ("input_identities_json", "adapter_versions_json", "parameters_json"):
            raw = getattr(self, name)
            require(isinstance(raw, str), "canonical JSON string required")
            obj = loads(raw)
            require(isinstance(obj, dict) and canonical(obj).decode() == raw, "noncanonical plan map")
        require(all(isinstance(k, str) and k and isinstance(v, str) and v for k,v in loads(self.adapter_versions_json).items()), "adapter versions required")
        for value in loads(self.input_identities_json).values():
            sha256(value)
    @classmethod
    def create(cls, project_id, namespace, recipe_digest, inputs, adapters, parameters):
        return cls(project_id, namespace, recipe_digest, *(canonical(x).decode() for x in (inputs, adapters, parameters)))
    @property
    def identity(self):
        return digest({"v":1, "project":self.project_id, "namespace":self.namespace, "recipe":self.recipe_digest,
                       "inputs":loads(self.input_identities_json), "adapters":loads(self.adapter_versions_json),
                       "params":loads(self.parameters_json)})

@dataclass(frozen=True, slots=True)
class StageReceipt:
    run_digest: str
    namespace: str
    stage_id: str
    stage_input_digest: str
    adapter_version: str
    upstream_receipt_digests: tuple[str, ...]
    artifact_digests: tuple[str, ...]
    status: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        namespace(self.namespace)
        nonempty(self.stage_id)
        nonempty(self.adapter_version)
        require(type(self.upstream_receipt_digests) is tuple and type(self.artifact_digests) is tuple, "immutable digests required")
        for x in (self.run_digest, self.stage_input_digest, *self.upstream_receipt_digests, *self.artifact_digests):
            sha256(x)
        require(self.status in {"COMPLETE", "FAILED", "CANCELLED", "BLOCKED", "UNKNOWN"}, "invalid stage status")
        if self.status == "COMPLETE":
            require(bool(self.artifact_digests), "complete stage requires artifact identities")
    def matches_plan(self, plan):
        return isinstance(plan, RunSpec) and self.run_digest == plan.identity and self.namespace == plan.namespace

    @property
    def identity(self):
        return record_identity(self)
    def matches_stage(self, plan, stage_id, stage_input_digest, adapter_version, upstream_receipt_digests):
        return (self.matches_plan(plan) and self.stage_id == stage_id and
                self.stage_input_digest == stage_input_digest and self.adapter_version == adapter_version and
                self.upstream_receipt_digests == upstream_receipt_digests)

def record_identity(record):
    """Stable typed digest; a declared record is not a service-authenticated receipt."""
    return digest({"type":type(record).__name__,"schema_version":record.schema_version,"fields":asdict(record)})

@dataclass(frozen=True, slots=True)
class EvaluationReport:
    namespace: str
    role: str
    protocol_digest: str
    model_digest: str
    manifest_digest: str
    result_digest: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        namespace(self.namespace)
        require(self.role in {"DEV_SELECTION","INDEPENDENT_EVAL","RETENTION"}, "invalid evaluation role")
        for x in (self.protocol_digest,self.model_digest,self.manifest_digest,self.result_digest): sha256(x)

@dataclass(frozen=True, slots=True)
class GeneratedDataset:
    namespace: str
    fit_prompt_digest: str
    teacher_digest: str
    qualification_digest: str
    artifact_digest: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        namespace(self.namespace)
        for x in (self.fit_prompt_digest,self.teacher_digest,self.qualification_digest,self.artifact_digest): sha256(x)

@dataclass(frozen=True, slots=True)
class TrainingReceipt:
    namespace: str
    budget_digest: str
    base_digest: str
    manifest_digest: str
    artifact_digest: str
    actual_updates: int
    actual_tokens: int
    seed: int
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        namespace(self.namespace)
        for x in (self.budget_digest,self.base_digest,self.manifest_digest,self.artifact_digest): sha256(x)
        require(type(self.actual_updates) is int and self.actual_updates>=0,"invalid updates")
        require(type(self.actual_tokens) is int and self.actual_tokens>=0,"invalid tokens")
        require(type(self.seed) is int,"invalid seed")

@dataclass(frozen=True, slots=True)
class ComparisonReport:
    namespace: str
    budget_digest: str
    result_digest: str
    comparable: bool
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        namespace(self.namespace)
        sha256(self.budget_digest)
        sha256(self.result_digest)
        require(type(self.comparable) is bool,"invalid comparison flag")

@dataclass(frozen=True, slots=True)
class ExportReceipt:
    namespace: str
    model_digest: str
    artifact_digest: str
    reload_evidence_digest: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        namespace(self.namespace)
        for x in (self.model_digest,self.artifact_digest,self.reload_evidence_digest): sha256(x)

@dataclass(frozen=True, slots=True)
class RecoveryReceipt:
    """Completed engineering experiment; never an adoption or export grant."""
    namespace: str
    base_digest: str
    candidate_digest: str
    fit_manifest_digest: str
    dev_manifest_digest: str
    retention_manifest_digest: str
    result_digest: str
    decision: str
    schema_version: ClassVar[int] = 1
    def __post_init__(self):
        namespace(self.namespace)
        for x in (self.base_digest,self.candidate_digest,self.fit_manifest_digest,
                  self.dev_manifest_digest,self.retention_manifest_digest,self.result_digest): sha256(x)
        require(self.decision in {"CANDIDATE_ONLY","ROLLBACK_TO_BASELINE"},"invalid recovery decision")
