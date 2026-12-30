"""Versioned explicit zh/en/X language and direction-set contract (T07A).

Isolated 0.1.x experiment scope: this contract never widens legacy.DIRECTIONS and
never grants data admission, capability or training authorization. For three
distinct languages (zh, en, X) the full directed edge set is all six ordered pairs;
an explicit subset may be declared via ``directions``. Replacing X leaves zh/en
language declarations unchanged.
"""
from dataclasses import dataclass
import re
from typing import ClassVar

from .legacy import ContractError, digest, require

DIRECTION_SET_SCHEMA = "xmodel-ext-direction-set-contract-v1"
DIRECTION_SET_SCHEMA_VERSION = 1
ANCHOR_LANGUAGES = ("zh", "en")

_X_LANG = re.compile(r"[a-z]{2,3}")
_VERSION = re.compile(r"[0-9]+(?:\.[0-9]+){0,2}")
_MANIFEST_KEYS = frozenset({
    "schema", "schema_version", "version", "base_languages", "x_language",
    "languages", "directions", "all_directions", "contract_digest",
    "data_admission", "training_authorized",
})


def _validate_x(x_language):
    require(isinstance(x_language, str) and _X_LANG.fullmatch(x_language) is not None
            and x_language not in ANCHOR_LANGUAGES,
            "x_language must be a distinct 2-3 letter lowercase language code other than zh or en")


def six_directions(x_language):
    """Canonical sorted six directed edges (src-tgt) among zh, en and X."""
    _validate_x(x_language)
    langs = (*ANCHOR_LANGUAGES, x_language)
    return tuple(sorted(a + "-" + b for a in langs for b in langs if a != b))


@dataclass(frozen=True, slots=True)
class DirectionSetContract:
    """Explicit versioned language combination and directed edge set for zh/en/X.

    ``directions=None`` selects all six directed edges of (zh, en, X); otherwise it
    must be a non-empty duplicate-free subset of those six directed edges. All
    instances carry ``training_authorized=False`` and ``data_admission=UNKNOWN``.
    """

    x_language: str
    version: str = "1.0.0"
    directions: tuple[str, ...] | None = None
    schema: ClassVar[str] = DIRECTION_SET_SCHEMA
    schema_version: ClassVar[int] = DIRECTION_SET_SCHEMA_VERSION

    def __post_init__(self):
        _validate_x(self.x_language)
        require(isinstance(self.version, str) and _VERSION.fullmatch(self.version) is not None,
                "contract version must be numeric dotted version (e.g. 1.0.0)")
        all_dirs = self.all_directions
        if self.directions is None:
            object.__setattr__(self, "directions", all_dirs)
        else:
            require(type(self.directions) in (list, tuple) and bool(self.directions),
                    "explicit direction set must be a nonempty list or tuple")
            require(all(isinstance(d, str) and d in all_dirs for d in self.directions),
                    "direction outside explicit zh/en/X directed edges")
            require(len(set(self.directions)) == len(self.directions), "duplicate direction in contract")
            object.__setattr__(self, "directions", tuple(sorted(self.directions)))

    @property
    def base_languages(self):
        return ANCHOR_LANGUAGES

    @property
    def languages(self):
        return (*ANCHOR_LANGUAGES, self.x_language)

    @property
    def all_directions(self):
        langs = self.languages
        return tuple(sorted(a + "-" + b for a in langs for b in langs if a != b))

    @property
    def excluded_directions(self):
        return tuple(d for d in self.all_directions if d not in self.directions)

    @property
    def body(self):
        return {"schema": self.schema, "schema_version": self.schema_version,
                "version": self.version, "base_languages": list(self.base_languages),
                "x_language": self.x_language, "languages": list(self.languages),
                "directions": list(self.directions), "all_directions": list(self.all_directions)}

    @property
    def contract_digest(self):
        return digest(self.body)

    @property
    def identity(self):
        return self.contract_digest

    @property
    def manifest(self):
        return {**self.body, "contract_digest": self.contract_digest,
                "data_admission": "UNKNOWN", "training_authorized": False}

    @classmethod
    def from_manifest(cls, manifest):
        require(type(manifest) is dict and set(manifest) == _MANIFEST_KEYS,
                "direction contract manifest fields mismatch")
        require(manifest["schema"] == DIRECTION_SET_SCHEMA
                and manifest["schema_version"] == DIRECTION_SET_SCHEMA_VERSION
                and manifest["data_admission"] == "UNKNOWN"
                and manifest["training_authorized"] is False,
                "direction contract manifest declaration mismatch")
        directions = manifest["directions"]
        require(type(directions) is list, "direction contract manifest directions must be list")
        obj = cls(manifest["x_language"], version=manifest["version"],
                  directions=None if directions is None else tuple(directions))
        expected_body = {**obj.body}
        require(all(manifest[k] == expected_body[k] for k in expected_body)
                and manifest["contract_digest"] == obj.contract_digest,
                "direction contract manifest digest/body mismatch")
        return obj

    @classmethod
    def for_languages(cls, languages, *, version="1.0.0", directions=None):
        """Build from explicit three-language combination containing zh and en plus X."""
        require(type(languages) in (list, tuple) and len(languages) == 3
                and all(isinstance(x, str) for x in languages)
                and len(set(languages)) == 3 and set(ANCHOR_LANGUAGES) <= set(languages),
                "languages must contain distinct zh and en plus a third X language")
        x = next(x for x in languages if x not in ANCHOR_LANGUAGES)
        return cls(x, version=version, directions=directions)

    from_languages = for_languages

    def with_x_language(self, x_language, *, version=None, directions=None):
        """Return a new contract replacing X while keeping zh and en anchors fixed."""
        return DirectionSetContract(x_language,
                                    version=self.version if version is None else version,
                                    directions=directions)

    def endpoints(self, direction):
        """Return (src_language, tgt_language) for any directed pair of this language set."""
        require(isinstance(direction, str) and bool(direction), "direction string required")
        for src in self.languages:
            for tgt in self.languages:
                if src != tgt and src + "-" + tgt == direction:
                    return src, tgt
        raise ContractError("direction %r is not a directed pair of explicit languages %s"
                            % (direction, list(self.languages)))

    def require_direction(self, direction):
        """Validate direction belongs to the declared direction set and return endpoints."""
        src, tgt = self.endpoints(direction)
        require(direction in self.directions,
                "direction %s not in explicit contract direction set" % direction)
        return src, tgt

    def __contains__(self, direction):
        return isinstance(direction, str) and direction in self.directions


LanguageDirectionSet = DirectionSetContract
