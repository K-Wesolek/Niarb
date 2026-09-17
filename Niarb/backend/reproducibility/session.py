"""
Session model & persistent store for reproducibility recording.

An ``Action`` is a single recorded operation; a ``Session`` is an ordered,
thread-safe list of actions persisted to disk on every append so it survives
process restarts and can be reloaded.

DATA_DIR resolution mirrors backend/server.py exactly:
    DATA_DIR = Path(os.environ.get("NIARB_DATA_DIR", Path.home() / "niarb-output"))
Sessions live under ``<DATA_DIR>/sessions/<session_id>.json``.
"""
from __future__ import annotations

import json
import logging
import os
import threading
import uuid
from dataclasses import dataclass, field, asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger("neurovis.reproducibility")


# ===== DATA_DIR resolution (must match server.py) =====

def _data_dir() -> Path:
    """Resolve the output data directory exactly as server.py does."""
    return Path(os.environ.get("NIARB_DATA_DIR", Path.home() / "niarb-output"))


def sessions_dir() -> Path:
    """``<DATA_DIR>/sessions`` — created on demand."""
    d = _data_dir() / "sessions"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ===== Action =====

@dataclass
class Action:
    """A single recorded operation.

    category is "data_op" for operations that touch/produce data (these get
    faithful reproduction code generated) or "ui" for UI-only actions
    (navigation / viewer / atlas toggles — rendered only as Markdown
    narrative, never code).
    """

    id: str
    ordinal: int
    timestamp: str
    kind: str
    category: str  # "data_op" | "ui"
    label: str
    why: Optional[str] = None
    params: dict = field(default_factory=dict)
    inputs: list = field(default_factory=list)
    outputs: list = field(default_factory=list)
    metrics: dict = field(default_factory=dict)
    status: str = "ok"
    # P3-1: the REAL results of this operation, ready to be printed as notebook
    # cell outputs (figures, measured-value tables, printed lines). See
    # reproducibility/outputs.py for the record schema.
    outputs_rich: list = field(default_factory=list)
    # P3-2: the exact library call that produced this action. Empty when the
    # per-kind emitter in codegen.py is already the faithful reproduction.
    code: str = ""

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: dict) -> "Action":
        return cls(
            id=d["id"],
            ordinal=int(d["ordinal"]),
            timestamp=d["timestamp"],
            kind=d["kind"],
            category=d.get("category", "data_op"),
            label=d.get("label", d.get("kind", "")),
            why=d.get("why"),
            params=d.get("params", {}) or {},
            inputs=d.get("inputs", []) or [],
            outputs=d.get("outputs", []) or [],
            metrics=d.get("metrics", {}) or {},
            status=d.get("status", "ok"),
            outputs_rich=d.get("outputs_rich", []) or [],
            code=d.get("code", "") or "",
        )


# ===== Session =====

@dataclass
class Session:
    """An ordered, thread-safe, disk-persisted list of actions."""

    session_id: str
    started_at: str
    actions: list = field(default_factory=list)
    # P3-5: block editing. A block the user deleted from the Results Overview
    # is MOVED here, never destroyed — the notebook then says how many blocks
    # were hidden, so a tidied report can never be mistaken for the full record.
    removed_actions: list = field(default_factory=list)
    user_reordered: bool = False

    def __post_init__(self) -> None:
        # Re-entrant so persistence (which reads self.* ) can be called while
        # the append lock is held.
        self._lock = threading.RLock()

    # ----- factory -----

    @classmethod
    def new(cls) -> "Session":
        return cls(session_id=str(uuid.uuid4()), started_at=_now_iso(), actions=[])

    # ----- paths -----

    @property
    def path(self) -> Path:
        return sessions_dir() / f"{self.session_id}.json"

    # ----- mutation -----

    def append(
        self,
        kind: str,
        category: str,
        label: str,
        params: Optional[dict] = None,
        inputs: Optional[list] = None,
        outputs: Optional[list] = None,
        metrics: Optional[dict] = None,
        why: Optional[str] = None,
        status: str = "ok",
        outputs_rich: Optional[list] = None,
        code: Optional[str] = None,
    ) -> Action:
        """Append a new action and persist the whole session. Thread-safe."""
        with self._lock:
            ordinal = len(self.actions) + 1
            action = Action(
                id=str(uuid.uuid4()),
                ordinal=ordinal,
                timestamp=_now_iso(),
                kind=kind,
                category=category,
                label=label,
                why=why,
                params=_jsonable(params or {}),
                inputs=_jsonable(inputs or []),
                outputs=_jsonable(outputs or []),
                metrics=_jsonable(metrics or {}),
                status=status,
                outputs_rich=_jsonable([r for r in (outputs_rich or []) if r]),
                code=str(code or ""),
            )
            self.actions.append(action)
            self._persist_locked()
            return action

    # ----- block editing (P3-5: the Results Overview is editable) -----

    def _renumber_locked(self) -> None:
        for i, a in enumerate(self.actions, start=1):
            a.ordinal = i

    def remove_action(self, action_id: str) -> bool:
        """Hide one recorded block. Returns False when the id is unknown.

        The action is moved to ``removed_actions`` rather than dropped: the
        user asked for a tidy report (CLAUDE.md §4.5, "a plot done twice by
        mistake"), not for the record of what they ran to be falsified.
        """
        with self._lock:
            for i, a in enumerate(self.actions):
                if a.id == action_id:
                    self.removed_actions.append(self.actions.pop(i))
                    self._renumber_locked()
                    self._persist_locked()
                    return True
            return False

    def restore_action(self, action_id: str) -> bool:
        """Put a hidden block back at the end of the feed."""
        with self._lock:
            for i, a in enumerate(self.removed_actions):
                if a.id == action_id:
                    self.actions.append(self.removed_actions.pop(i))
                    self._renumber_locked()
                    self._persist_locked()
                    return True
            return False

    def reorder(self, ids: list) -> bool:
        """Reorder the visible blocks. ``ids`` must be a permutation of them.

        Returns False (and changes nothing) if it is not — a partial reorder
        would silently lose steps.
        """
        with self._lock:
            by_id = {a.id: a for a in self.actions}
            wanted = [str(i) for i in ids]
            if len(wanted) != len(by_id) or set(wanted) != set(by_id):
                return False
            self.actions = [by_id[i] for i in wanted]
            self.user_reordered = True
            self._renumber_locked()
            self._persist_locked()
            return True

    # ----- counts -----

    @property
    def data_op_count(self) -> int:
        return sum(1 for a in self.actions if a.category == "data_op")

    @property
    def ui_count(self) -> int:
        return sum(1 for a in self.actions if a.category == "ui")

    # ----- persistence -----

    def to_dict(self) -> dict:
        return {
            "session_id": self.session_id,
            "started_at": self.started_at,
            "actions": [a.to_dict() for a in self.actions],
            "removed_actions": [a.to_dict() for a in self.removed_actions],
            "user_reordered": bool(self.user_reordered),
        }

    def _persist_locked(self) -> None:
        """Atomically write the session JSON. Caller must hold the lock."""
        try:
            p = self.path
            tmp = p.with_suffix(".json.tmp")
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.to_dict(), f, indent=2, ensure_ascii=False)
            os.replace(tmp, p)
        except Exception as e:  # never break the caller because of disk I/O
            logger.error("Failed to persist session %s: %s", self.session_id, e)

    def persist(self) -> None:
        with self._lock:
            self._persist_locked()

    @classmethod
    def from_dict(cls, d: dict) -> "Session":
        s = cls(
            session_id=d["session_id"],
            started_at=d["started_at"],
            actions=[Action.from_dict(a) for a in d.get("actions", [])],
            removed_actions=[Action.from_dict(a)
                             for a in d.get("removed_actions", []) or []],
            user_reordered=bool(d.get("user_reordered", False)),
        )
        return s

    @classmethod
    def load(cls, path: Path | str) -> "Session":
        with open(path, "r", encoding="utf-8") as f:
            return cls.from_dict(json.load(f))


# ===== JSON-safety (avoid the WP1 float32 500 bug) =====

def _jsonable(obj: Any) -> Any:
    """Recursively cast numpy scalars/arrays & Paths to native JSON types.

    WP1 had a bug where np.float32 leaked into a JSON response and FastAPI
    raised "Object of type float32 is not JSON serializable" (HTTP 500).
    Everything stored in a Session passes through here.
    """
    # numpy is optional at import time but always present at runtime here
    try:
        import numpy as np  # local import keeps module import cheap
    except Exception:  # pragma: no cover
        np = None

    if isinstance(obj, dict):
        return {str(k): _jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_jsonable(v) for v in obj]
    if isinstance(obj, Path):
        return str(obj)
    if np is not None:
        if isinstance(obj, np.generic):
            return obj.item()
        if isinstance(obj, np.ndarray):
            return _jsonable(obj.tolist())
    if isinstance(obj, (str, int, float, bool)) or obj is None:
        return obj
    # Last resort: stringify unknown objects so persistence never fails.
    # Even repr()/str() can raise on pathological objects, so guard that too.
    try:
        json.dumps(obj)
        return obj
    except Exception:
        try:
            return str(obj)
        except Exception:
            return f"<unserializable {type(obj).__name__}>"


# ===== Module-level current-session registry =====

_registry_lock = threading.Lock()
_current_session: Optional[Session] = None


def get_current_session() -> Session:
    """Return the process-wide current session, creating one if needed."""
    global _current_session
    with _registry_lock:
        if _current_session is None:
            _current_session = Session.new()
            _current_session.persist()
        return _current_session


def reset_session() -> Session:
    """Archive the current session to disk and start a fresh one.

    The old session JSON is already on disk (every append persisted it); we
    additionally copy it to an ``archive/`` subdir so a reset is explicit and
    the active sessions/ dir only holds live work.
    """
    global _current_session
    with _registry_lock:
        old = _current_session
        if old is not None:
            try:
                old.persist()
                archive = sessions_dir() / "archive"
                archive.mkdir(parents=True, exist_ok=True)
                dest = archive / f"{old.session_id}.json"
                with open(dest, "w", encoding="utf-8") as f:
                    json.dump(old.to_dict(), f, indent=2, ensure_ascii=False)
            except Exception as e:
                logger.error("Failed to archive session on reset: %s", e)
        _current_session = Session.new()
        _current_session.persist()
        return _current_session
