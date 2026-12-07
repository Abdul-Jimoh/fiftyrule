// Copies the committed graph (data/subset/*.jsonl, the same input as the Python store) into public/data.
import { copyFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = join(root, "web", "public", "data");
mkdirSync(out, { recursive: true });
const bytes = {};
for (const t of ["entities", "listings", "listed_as", "owns", "same_as", "sources"]) {
  copyFileSync(join(root, "data", "subset", `${t}.jsonl`), join(out, `${t}.jsonl`));
  bytes[t] = statSync(join(out, `${t}.jsonl`)).size;
}
writeFileSync(join(out, "manifest.json"), JSON.stringify({ bytes }));
console.log("data/subset copied to web/public/data");
