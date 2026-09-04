"""
WP3 preprocessing metadata package.

Provides modality detection (detect.py), a single-source-of-truth step
applicability registry (registry.py), and before/after preview rendering
(preview.py) so the frontend can gate steps and show left/right previews.

Everything here is fully offline and never raises into API callers.
"""

from .detect import detect_modality  # noqa: F401
from .registry import (  # noqa: F401
    STEP_SPECS,
    applicable_steps,
    recommended_pipeline,
    step_status,
)
from .preview import make_before_after  # noqa: F401
