"""Typed candidate-only contracts for the DF11 native integration preflight."""
from dataclasses import dataclass
from typing import ClassVar
from .legacy import require,loads,canonical
from .identity import namespace,sha256,nonempty

@dataclass(frozen=True,slots=True)
class TypedDatasetRef:
    project:str
    namespace:str
    version_id:str
    asset_id:str
    role:str="FIT"
    view:str="TYPED_FIT_CANDIDATE"
    schema_version:ClassVar[int]=1
    def __post_init__(self):
        nonempty(self.project);namespace(self.namespace)
        sha256(self.version_id);sha256(self.asset_id)
        require(self.role=="FIT" and self.view=="TYPED_FIT_CANDIDATE","FIT candidate port required")

@dataclass(frozen=True,slots=True)
class DataFactoryConfig:
    project:str
    namespace:str
    teacher_subject:str
    settings_json:str
    schema_version:ClassVar[int]=1
    def __post_init__(self):
        nonempty(self.project);namespace(self.namespace);sha256(self.teacher_subject)
        s=loads(self.settings_json)
        require(type(s) is dict and canonical(s).decode()==self.settings_json,"canonical factory settings required")
        require(set(s)=={"method","kind","brief","count","seed_ids","direction","include_seed_labels","max_new_tokens","row_budget","seed","weights","near_threshold","check_language","limits"},"factory settings mismatch")
        require(type(s["limits"]) is dict,"batch limits required")
