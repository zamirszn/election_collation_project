"""Small helpers for reading the SQL views.

The views are the interface: their columns are documented in db/README.md and
db/views.sql, and they already enforce the rules that matter (flagged rows
excluded, scope applied, over-voting counted per unit). Wrapping them in
unmanaged models would add a second place to keep in step for no gain.
"""

from __future__ import annotations

from django.db import connection


def rows(sql: str, params=None):
    with connection.cursor() as cursor:
        cursor.execute(sql, params or [])
        columns = [column.name for column in cursor.description]
        return [dict(zip(columns, row)) for row in cursor.fetchall()]


def one(sql: str, params=None):
    found = rows(sql, params)
    return found[0] if found else None


def scalar(sql: str, params=None, default=None):
    with connection.cursor() as cursor:
        cursor.execute(sql, params or [])
        row = cursor.fetchone()
        return row[0] if row else default
