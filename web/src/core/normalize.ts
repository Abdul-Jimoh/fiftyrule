// Port of src/fiftyrule/normalize.py. Parity with the Python output is checked in test/parity.test.ts.

const LEGAL_FORMS = [
  "public joint stock company", "open joint stock company", "closed joint stock company",
  "joint stock company", "limited liability company", "limited liability partnership",
  "public limited company", "private limited company", "company limited", "co ltd",
  "limited", "ltd", "llc", "llp", "plc", "inc", "incorporated", "corporation", "corp", "company", "co",
  "pjsc", "ojsc", "cjsc", "jsc", "ooo", "oao", "zao", "pao", "ao", "gmbh", "ag", "sa", "s a", "srl", "bv", "nv",
  "fze", "fzco", "fzc", "fz llc", "fzllc", "dmcc", "pte", "pty", "sarl", "sas", "s a s", "spa", "as", "ab", "oy",
  "kft", "sro", "doo", "eood", "ead", "ltda", "sl", "s l", "kg", "bhd", "sdn bhd", "tbk", "pt", "tov", "sti",
  "ltd sti", "anonim sirketi", "limited sirketi", "sp z o o", "a s", "l l c",
];

// Python's \w and \b are Unicode-aware; JavaScript's \b is not, so the boundaries are spelled out.
const W = "[\\p{L}\\p{N}_]";
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const FORM_RE = new RegExp(
  `(?<!${W})(?:${[...LEGAL_FORMS].sort((a, b) => b.length - a.length).map(escape).join("|")})(?!${W})`,
  "gu",
);

export function fold(text: string): string {
  let t = text.normalize("NFKD").replace(/\p{Mn}/gu, "");
  t = t.toLowerCase().replaceAll("&", " and ");
  t = t.replace(new RegExp(`[^\\p{L}\\p{N}_\\s]`, "gu"), " ");
  t = t.replaceAll("_", " ");
  return t.replace(/\s+/gu, " ").trim();
}

export function entityKey(name: string): string {
  const f = fold(name);
  const key = f.replace(FORM_RE, " ").replace(/\s+/gu, " ").trim();
  return key || f;
}

// Spellings of one legal form, for comparing forms ("Public Limited Company" is "PLC"; OOO is a Russian LLC).
const FORM_CANON: Record<string, string> = {
  "public limited company": "plc", "limited liability company": "llc", ooo: "llc", tov: "llc",
  limited: "ltd", "private limited company": "ltd", incorporated: "inc", corporation: "corp",
  company: "co", "joint stock company": "jsc", "public joint stock company": "jsc", "open joint stock company": "jsc",
  "closed joint stock company": "jsc", pjsc: "jsc", ojsc: "jsc", cjsc: "jsc", ao: "jsc", oao: "jsc",
  zao: "jsc", pao: "jsc", "s a": "sa", "s l": "sl", "a s": "as", "s a s": "sas", "fz llc": "llc", "fzllc": "llc",
  "limited liability partnership": "llp", "l l c": "llc",
  "sp z o o": "spzoo", "ltd sti": "ltdsti", "limited sirketi": "ltdsti", "anonim sirketi": "as",
};

/** The legal-form words as written ("GEA OOO" -> {"ooo"}), for showing a clash to people. */
export function legalFormWords(name: string): Set<string> {
  return new Set(fold(name).match(FORM_RE) ?? []);
}

/** The legal forms in a name, in one spelling each ("GEA AG" -> {"ag"}), for telling an AG from an OOO. */
export function legalForms(name: string): Set<string> {
  // A form with no single spelling is split into words: "Co., Ltd." and "Company Limited" both give {co, ltd}.
  return new Set((fold(name).match(FORM_RE) ?? []).flatMap((f) =>
    f in FORM_CANON || !f.includes(" ") ? [FORM_CANON[f] ?? f] : f.split(" ").map((w) => FORM_CANON[w] ?? w)));
}

export const VECTOR_DIMS = 128;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const enc = new TextEncoder();

/** Character-trigram vector of a name's comparison key, hashed into `dims` signed buckets, L2-normalised. */
export function nameVector(name: string, dims = VECTOR_DIMS): number[] {
  const key = [...`  ${entityKey(name)}  `]; // code points, as Python slices them
  const v = new Array<number>(dims).fill(0);
  for (let i = 0; i + 2 < key.length; i++) {
    const h = crc32(enc.encode(key.slice(i, i + 3).join("")));
    v[h % dims] += (h >>> 16) & 1 ? 1 : -1;
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => Math.round((x / norm) * 1e5) / 1e5);
}
