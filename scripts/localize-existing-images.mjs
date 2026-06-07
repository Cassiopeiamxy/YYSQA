#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { localizeExamImages } from "./image-localizer.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const dataExamsDir = join(root, "data", "exams");
const publicExamsDir = join(root, "public", "exams");
const publicDir = join(root, "public");

async function readIndex() {
  const text = await readFile(join(dataExamsDir, "index.json"), "utf8");
  const index = JSON.parse(text);
  return Array.isArray(index.exams) ? index.exams : [];
}

async function localizeOne(id) {
  const fileName = `${id}.json`;
  const dataPath = join(dataExamsDir, fileName);
  const publicPath = join(publicExamsDir, fileName);
  const exam = JSON.parse(await readFile(dataPath, "utf8"));
  const next = await localizeExamImages(exam, { publicDir });
  const body = JSON.stringify(next, null, 2);
  await writeFile(dataPath, body, "utf8");
  await writeFile(publicPath, body, "utf8");
}

async function main() {
  const only = new Set(process.argv.slice(2).filter((v) => v && !v.startsWith("-")));
  const exams = await readIndex();
  let n = 0;
  for (const row of exams) {
    if (!row?.id) continue;
    if (only.size && !only.has(row.id)) continue;
    await localizeOne(row.id);
    n += 1;
    console.log("localized", row.id);
  }
  console.log(`done: ${n} exam(s)`);
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
