// Copies the committed graph (data/subset/*.jsonl, the same input as the Python store) into public/data.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = join(root, "web", "public", "data");
mkdirSync(out, { recursive: true });
for (const t of ["entities", "listings", "listed_as", "owns", "same_as"])
  copyFileSync(join(root, "data", "subset", `${t}.jsonl`), join(out, `${t}.jsonl`));
console.log("data/subset copied to web/public/data");
