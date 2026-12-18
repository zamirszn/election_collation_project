"""Bridge between the parsed workbook and the SQL import functions.

The parsing rules live in xlsx_io/import_rows; the validation and every write
live in the database functions. This module only converts the Python rows to
the JSON shape the functions document, so there is one implementation of each
rule rather than a third one here.
"""

from __future__ import annotations

import json

from django.db import DatabaseError, connection

from .import_rows import ImportRow


class ImportFailed(Exception):
    """The message is the plain sentence the console should show."""


def _payload(rows) -> str:
    converted = []
    for row in rows:
        if isinstance(row, ImportRow):
            converted.append(
                {
                    "pu_code": row.pu_code,
                    "accredited_voters": row.accredited_voters,
                    "rejected_votes": row.rejected_votes,
                    "party_votes": row.party_votes,
                }
            )
        else:
            converted.append(row)
    return json.dumps(converted, ensure_ascii=False)


def _call(sql: str, params):
    try:
        with connection.cursor() as cursor:
            cursor.execute(sql, params)
            row = cursor.fetchone()
            value = row[0] if row else None
            # The functions return jsonb, but Django's psycopg cursor hands it
            # back as text. Decode here so every caller gets the documented
            # dict rather than having to remember the adapter's behaviour.
            if isinstance(value, str):
                return json.loads(value)
            return value
    except DatabaseError as exc:
        # The functions raise with a user-facing sentence in the primary
        # message ("Nothing was imported. Fix these rows..."). Keep it; do not
        # append SQLSTATE or a Python repr.
        message = exc.diag.message_primary if getattr(exc, "diag", None) else None
        raise ImportFailed(message or "The import could not be saved. Please try again.") from exc


def import_polling_units(rows):
    """rows: dicts with state, lga, ward, pu_code, pu_name, registered_voters."""
    return _call("select import_polling_units(%s::jsonb)", [_payload(rows)])


def import_ward_results(election_id: int, rows, force: bool = False):
    """rows: ImportRow instances or the documented dicts. Returns the function's
    per-file report: added, updated, requeued and any errors it refused on."""
    return _call(
        "select import_ward_results(%s, %s::jsonb, %s)",
        [election_id, _payload(rows), bool(force)],
    )
