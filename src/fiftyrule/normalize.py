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
    "ltd sti", "anonim sirketi", "limited sirketi", "sp z o o", "a s", "l l c",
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


# Spellings of one legal form, for comparing forms ("Public Limited Company" is "PLC"; OOO is a Russian LLC).
_FORM_CANON = {
    "public limited company": "plc", "limited liability company": "llc", "ooo": "llc", "tov": "llc",
    "limited": "ltd", "private limited company": "ltd", "incorporated": "inc", "corporation": "corp",
    "company": "co", "joint stock company": "jsc", "public joint stock company": "jsc", "open joint stock company": "jsc",
    "closed joint stock company": "jsc", "pjsc": "jsc", "ojsc": "jsc", "cjsc": "jsc", "ao": "jsc", "oao": "jsc",
    "zao": "jsc", "pao": "jsc", "s a": "sa", "s l": "sl", "a s": "as", "s a s": "sas", "fz llc": "llc", "fzllc": "llc",
    "limited liability partnership": "llp", "l l c": "llc",
    "sp z o o": "spzoo", "ltd sti": "ltdsti", "limited sirketi": "ltdsti", "anonim sirketi": "as",
}


def legal_form_words(name: str) -> set[str]:
    """The legal-form words as written ("GEA OOO" -> {"ooo"}), for showing a clash to people."""
    return set(_FORM_RE.findall(fold(name)))


def legal_forms(name: str) -> set[str]:
    """The legal forms in a name, in one spelling each ("GEA AG" -> {"ag"}), for telling an AG from an OOO.
    A form with no single spelling is split into words, so "Co., Ltd." and "Company Limited" both give {"co", "ltd"}."""
    out: set[str] = set()
    for f in _FORM_RE.findall(fold(name)):
        if f in _FORM_CANON or " " not in f:
            out.add(_FORM_CANON.get(f, f))
        else:
            out.update(_FORM_CANON.get(w, w) for w in f.split())
    return out


def person_key(name: str) -> str:
    """Comparison key for a person: folded tokens without honorifics, sorted so word order doesn't matter."""
    folded = _HONORIFICS.sub("", fold(name))
    return " ".join(sorted(folded.split()))


VECTOR_DIMS = 128


def name_vector(name: str, dims: int = VECTOR_DIMS) -> list[float]:
    """Character-trigram vector of a name's comparison key, hashed into `dims` buckets and L2-normalised.
    Cosine similarity between two vectors measures spelling overlap, so "Persia Intl Bank" lands near
    "Persia International Bank" without any language model. Deterministic: the same name always gives the same vector."""
    import math
    import zlib

    key = f"  {entity_key(name)}  "
    v = [0.0] * dims
    for i in range(len(key) - 2):
        h = zlib.crc32(key[i : i + 3].encode())
        v[h % dims] += 1.0 if (h >> 16) & 1 else -1.0  # signed hashing keeps collisions from all piling up
    norm = math.sqrt(sum(x * x for x in v)) or 1.0
    return [round(x / norm, 5) for x in v]
