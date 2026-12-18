import re

_NG_LOCAL = re.compile(r"0\d{10}")
_NG_COUNTRY = re.compile(r"234\d{10}")


def normalize_phone(raw):
    """Match the old web app's rule: Nigerian local numbers become +234.

    Kept deliberately small. Anything already international is left alone,
    because guessing at another country's format is worse than storing what
    the person typed.
    """
    value = re.sub(r"[\s()\-]", "", str(raw or "").strip())
    if not value:
        return ""
    if value.startswith("+"):
        return value
    if _NG_LOCAL.fullmatch(value):
        return "+234" + value[1:]
    if _NG_COUNTRY.fullmatch(value):
        return "+" + value
    return value
