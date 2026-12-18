"""Formatting filters for the public pages.

Small and boring on purpose: thousands separators, dates a person reads rather
than ISO strings, and the incident vocabulary the rest of the site already uses.
"""

from __future__ import annotations

from datetime import date, datetime

from django import template
from django.utils import timezone
from django.utils.formats import date_format

from apps.incidents.labels import CATEGORY_LABELS, SEVERITY_LABELS

register = template.Library()


@register.filter
def fmt(value):
    """A whole number with thousands separators, or a dash when there is none."""
    if value is None or value == "":
        return "—"
    try:
        return f"{int(value):,}"
    except (TypeError, ValueError):
        return value


@register.filter
def fmt_date(value):
    """``6 February 2027``; never the raw ISO string."""
    if not value:
        return "no date set"
    if isinstance(value, datetime):
        if timezone.is_aware(value):
            value = timezone.localtime(value)
        value = value.date()
    elif isinstance(value, str):
        try:
            value = date.fromisoformat(value[:10])
        except ValueError:
            return value
    if not isinstance(value, date):
        return value
    return date_format(value, "j F Y")


@register.filter
def fmt_datetime(value):
    """``6 February 2027, 14:05``; the date alone when no time is known."""
    if not value:
        return "Time not recorded"
    if isinstance(value, datetime):
        if timezone.is_aware(value):
            value = timezone.localtime(value)
        return date_format(value, "j F Y, H:i")
    return fmt_date(value)


@register.filter
def title_case(value):
    if not value:
        return ""
    text = str(value)
    return text[0].upper() + text[1:]


@register.filter
def category_label(value):
    return CATEGORY_LABELS.get(value, title_case(value))


@register.filter
def severity_label(value):
    return SEVERITY_LABELS.get(value, title_case(value))
