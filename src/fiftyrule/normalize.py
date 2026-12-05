"""Name normalisation shared by every source, so the same company spelled differently compares equal."""

from __future__ import annotations

import re
import unicodedata

# Legal-form words carry no identity. They are dropped from the comparison key only, never from the stored name.
_LEGAL_FORMS = [
    "public joint stock company", "open joint stock company", "closed joint stock company",
    "joint stock company", "limited liability company", "limited liability partnership",
    "public limited company", "private limited company", "company limited", "co ltd",
    "limited", "ltd", "llc", "llp", "plc", "inc", "incorporated", "corporation", "corp", "company", "co",
    "pjsc", "ojsc", "cjsc", "jsc", "ooo", "oao", "zao", "pao", "ao", "gmbh", "ag", "sa", "s a", "srl", "bv", "nv",
    "fze", "fzco", "fzc", "fz llc", "fzllc", "dmcc", "pte", "pty", "sarl", "sas", "s a s", "spa", "as", "ab", "oy",
    "kft", "sro", "doo", "eood", "ead", "ltda", "sl", "s l", "kg", "bhd", "sdn bhd", "tbk", "pt", "tov", "sti",
    "ltd sti", "anonim sirketi", "limited sirketi", "sp z o o", "a s",
]
_FORM_RE = re.compile(r"\b(?:" + "|".join(re.escape(f) for f in sorted(_LEGAL_FORMS, key=len, reverse=True)) + r")\b")
_HONORIFICS = re.compile(r"^(?:mr|mrs|ms|miss|dr|sir|dame|lord|lady|prof)\s+")


def fold(text: str) -> str:
    """Lowercase, strip accents and punctuation, collapse spaces. Cyrillic letters are kept as they are."""
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = text.lower().replace("&", " and ")
    text = re.sub(r"[^\w\s]", " ", text)
    text = text.replace("_", " ")
    return re.sub(r"\s+", " ", text).strip()


def entity_key(name: str) -> str:
    """Comparison key for an organisation: folded name without legal-form words."""
    key = _FORM_RE.sub(" ", fold(name))
    key = re.sub(r"\s+", " ", key).strip()
    return key or fold(name)


def person_key(name: str) -> str:
    """Comparison key for a person: folded tokens without honorifics, sorted so word order doesn't matter."""
    folded = _HONORIFICS.sub("", fold(name))
    return " ".join(sorted(folded.split()))
