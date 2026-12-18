"""The incident vocabulary, in one place.

Three screens read this and none of them should own it: the console's incident
list and edit pages, the public incidents page, and the agent's own list. A
category relabelled on one screen and not the others is how the same event ends
up described two different ways on two adjacent pages.

The values must match the check constraint on ``incidents``. Changing a label
here is free; changing or adding a value is a migration.
"""

from __future__ import annotations

CATEGORY_LABELS = {
    "violence": "Violence or thuggery",
    "intimidation": "Voter intimidation or harassment",
    "ballot_snatching": "Ballot snatching or destruction of materials",
    "vote_buying": "Vote buying",
    "bvas_failure": "BVAS malfunction or failure",
    "late_materials": "Late arrival of officials or materials",
    "material_shortage": "Missing or insufficient materials",
    "result_manipulation": "Falsification or alteration of results",
    "observer_obstruction": "Obstruction of agents or observers",
    "accreditation_irregularity": "Irregular accreditation",
    "security_interference": "Security agent interference",
    "other": "Other",
}

SEVERITY_LABELS = {
    "minor": "Minor",
    "serious": "Serious",
    "critical": "Critical",
}

STATUS_LABELS = {
    "reported": "Awaiting review",
    "confirmed": "Confirmed",
    "dismissed": "Dismissed",
}
