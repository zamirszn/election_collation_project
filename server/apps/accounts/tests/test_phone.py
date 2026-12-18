import pytest

from apps.accounts.phone import normalize_phone


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("08012345678", "+2348012345678"),
        ("0801 234 5678", "+2348012345678"),
        ("0801-234-5678", "+2348012345678"),
        ("+2348012345678", "+2348012345678"),
        ("2348012345678", "+2348012345678"),
        ("", ""),
        (None, ""),
        ("+447700900000", "+447700900000"),
        ("  08012345678  ", "+2348012345678"),
    ],
)
def test_normalize_phone(raw, expected):
    assert normalize_phone(raw) == expected
