import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { generateTeachers } from "./teacher-design";

const dataset = generateTeachers("alternating");
const output = "public/sena-examples/sena-showcase-contract.json";
const raw = JSON.stringify(dataset, null, 1) + "\n";
if (process.argv.includes("--check")) {
  assert(readFileSync(output, "utf8") === raw, "Regenerate teacher tables with npm run sena:teachers");
} else {
  writeFileSync(output, raw);
}
console.log(output, createHash("sha256").update(raw).digest("hex"));
