#!/usr/bin/env node
/**
 * 按行读取 URL 表，对每行调用 import-exam（需 Cookie）。
 * 每行须包含两个完整 URL，用 **Tab 分隔**:
 *   1) xe.exam.question_list
 *   2) xe.exam.result.conf
 * 亦支持一行内连续写两个 http(s) 地址（会按顺序取前两个）。
 * 以 # 开头为注释，空行忽略。
 *
 * 用法:
 *   npm run import:all
 *   node scripts/batch-import.mjs data/exam-urls.txt
 *   node scripts/batch-import.mjs --save-raw
 * 可选: --cookie-file ./cookie.txt   (默认项目根目录 cookie.txt)
 */

import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, isAbsolute, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

function parseArgs(argv) {
  const a = argv.slice(2);
  let listPath = join(root, "data", "exam-urls.txt");
  let saveRaw = false;
  let cookieFile = join(root, "cookie.txt");
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "--save-raw") saveRaw = true;
    else if (a[i] === "--cookie-file" && a[i + 1]) {
      const p = a[++i];
      cookieFile = isAbsolute(p) ? p : resolve(root, p);
    } else if (!a[i].startsWith("-")) {
      listPath = isAbsolute(a[i]) ? a[i] : resolve(root, a[i]);
    }
  }
  return { listPath, saveRaw, cookieFile };
}

/**
 * @param {string} line
 * @returns {{ questionListUrl: string, confUrl: string } | null}
 */
function parseLineTwoUrls(line) {
  const t = line.trim();
  if (!t) return null;
  const byTab = t.split(/\t+/);
  if (byTab.length >= 2) {
    return {
      questionListUrl: byTab[0].trim(),
      confUrl: byTab[1].trim()
    };
  }
  const urls = t.match(/https?:\/\/\S+/g);
  if (urls && urls.length >= 2) {
    return { questionListUrl: urls[0], confUrl: urls[1] };
  }
  return null;
}

async function main() {
  const { listPath, saveRaw, cookieFile } = parseArgs(process.argv);
  let text;
  try {
    text = await readFile(listPath, "utf8");
  } catch (e) {
    console.error("读不到 URL 列表:", listPath, (e && e.message) || e);
    process.exit(1);
  }
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

  if (!lines.length) {
    console.error("没有有效的 URL 行。编辑", listPath, "后重试。");
    process.exit(1);
  }

  console.log("共", lines.length, "条 URL，使用 Cookie 文件:", cookieFile, "\n");

  for (let i = 0; i < lines.length; i++) {
    const row = lines[i];
    const pair = parseLineTwoUrls(row);
    if (!pair) {
      console.error("无法解析为两个 URL，请用 Tab 分隔 question_list 与 result.conf，或一行内写两个 http 链接：\n", row);
      process.exit(1);
    }
    const { questionListUrl, confUrl } = pair;
    console.log(`\n-------- [${i + 1}/${lines.length}] --------`);
    const args = [
      join(__dirname, "import-exam.mjs"),
      "--url",
      questionListUrl,
      "--conf-url",
      confUrl,
      "--cookie-file",
      cookieFile
    ];
    if (saveRaw) args.push("--save-raw");
    const r = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit", env: process.env });
    if (r.status !== 0) {
      console.error(
        "\n本条失败，已停止。请检查 Cookie / 网络，或对该行单独重试: npm run import -- --url \"<question_list>\" --conf-url \"<result.conf>\" --cookie-file ./cookie.txt"
      );
      process.exit(r.status || 1);
    }
  }
  console.log("\n全部完成。");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
