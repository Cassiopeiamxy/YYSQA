#!/usr/bin/env node
/** 将 data/exams 复制到 public/exams，供刷题页读取（导入脚本已自动双写，此脚本用于历史数据或手动同步） */
import { cp, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "data", "exams");
const dest = join(root, "public", "exams");

async function main() {
  await mkdir(dest, { recursive: true });
  await cp(src, dest, { recursive: true, force: true });
  console.log("已同步:", src, "->", dest);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
