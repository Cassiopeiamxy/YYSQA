#!/usr/bin/env node
/**
 * 获取（或从文件读取）考试题目 API 返回，标准化后存储到 data/exams/，并同步一份到 public/exams/ 供刷题页读取
 *
 * 用法:
 *   node scripts/import-exam.mjs --file path/to/response.json
 *
 * 在线拉取时须成对提供两个接口（与浏览器 Network 中一致）:
 *   --url    xe.exam.question_list 的完整 URL（题目）
 *   --conf-url  xe.exam.result.conf 的完整 URL（试卷显示名称）
 *   并任选 Cookie: --cookie / --cookie-file / 环境变量 XIAOE_COOKIE（优先级同左顺序）
 *   例:
 *   node scripts/import-exam.mjs --url "https://...question_list/..." --conf-url "https://...xe.exam.result.conf/1.0.0?..." --cookie-file ./cookie.txt
 *
 * 可选:
 *   --id uexam_xxx     覆盖试卷 ID（默认从 URL/响应字段推断）
 *   --save-raw         同时把本次原始 JSON 存到 data/sources/<id>.raw.json
 *   --no-fetch-name    不请求 result.conf，标题仅用 question_list 响应（调试或仅需题目时）
 *   --file 时若需官方试卷名: 加 --conf-url 与 Cookie，脚本会多请求一次名称接口
 *   --module <id>    指定归入的模块（与 public/exam-modules.json 中 modules[].id 一致；不填则仅按问卷名关键词归类）
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeExamPayload } from "./normalize-xiaoE.mjs";
import { extractTitleFromExamResultConf } from "./exam-conf.mjs";
import { localizeExamImages } from "./image-localizer.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const dataDir = join(root, "data", "exams");
const publicDir = join(root, "public");
/** 与前端静态站一致，构建/开发时从 /exams/ 读取题库 */
const publicExamsDir = join(root, "public", "exams");
const rawDir = join(root, "data", "sources");

async function mirrorExamToPublic(fileName, body) {
  await mkdir(publicExamsDir, { recursive: true });
  await writeFile(join(publicExamsDir, fileName), body, "utf8");
}

/** @returns {Promise<Set<string>>} */
async function readValidModuleIdSet() {
  try {
    const p = join(root, "public", "exam-modules.json");
    const t = await readFile(p, "utf8");
    const j = JSON.parse(t);
    return new Set((j.modules || []).map((m) => m.id).filter(Boolean));
  } catch {
    return new Set(["chapter", "basic", "skill", "sprint", "sim"]);
  }
}

function parseArgs() {
  const a = process.argv.slice(2);
  const o = {
    file: null,
    url: null,
    cookie: null,
    cookieFile: null,
    id: null,
    saveRaw: false,
    confUrl: null,
    noFetchName: false,
    module: null
  };
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "--file" && a[i + 1]) o.file = a[++i];
    else if (a[i] === "--url" && a[i + 1]) o.url = a[++i];
    else if (a[i] === "--cookie" && a[i + 1]) o.cookie = a[++i];
    else if (a[i] === "--cookie-file" && a[i + 1]) o.cookieFile = a[++i];
    else if (a[i] === "--id" && a[i + 1]) o.id = a[++i];
    else if (a[i] === "--save-raw") o.saveRaw = true;
    else if (a[i] === "--conf-url" && a[i + 1]) o.confUrl = a[++i];
    else if (a[i] === "--no-fetch-name") o.noFetchName = true;
    else if (a[i] === "--module" && a[i + 1]) o.module = a[++i];
  }
  return o;
}

/** 解析后 Cookie 字符串：--cookie 优先，其次 --cookie-file，再环境变量 */
async function resolveCookie(args) {
  if (args.cookie) {
    const t = String(args.cookie).trim();
    if (!t) throw new Error("--cookie 为空，请粘贴完整 Cookie 字符串。");
    return t;
  }
  if (args.cookieFile) {
    const p = isAbsolute(args.cookieFile) ? args.cookieFile : resolve(root, args.cookieFile);
    let raw;
    try {
      raw = await readFile(p, "utf8");
    } catch (e) {
      const err = /** @type {NodeJS.ErrnoException} */ (e);
      if (err.code === "ENOENT") {
        throw new Error(`找不到 Cookie 文件: ${p}。请确认路径相对项目根目录，或改成绝对路径。`);
      }
      throw e;
    }
    const t = raw.replace(/^\uFEFF/, "").trim();
    if (!t) {
      throw new Error(
        `Cookie 文件内容为空: ${p}\n` +
          "请打开浏览器 F12 → Network → 选中 question_list 请求 → Request Headers → 复制 Cookie 整段（一行）粘贴保存，不要留空文件。"
      );
    }
    return t;
  }
  if (process.env.XIAOE_COOKIE) {
    const t = String(process.env.XIAOE_COOKIE).trim();
    if (!t) throw new Error("环境变量 XIAOE_COOKIE 已设置但为空。");
    return t;
  }
  return null;
}

function guessExamIdFromUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const ue = u.searchParams.get("uexam_id");
    const ex = u.searchParams.get("exam_id");
    return ue || ex || "exam_imported";
  } catch {
    return "exam_imported";
  }
}

async function importPayload(
  raw,
  { sourceLabel, examId: forcedId, saveRaw, titleOverride = "", sourceConfUrl = null, moduleId: rawModuleId = null }
) {
  const { meta, questions, scoring } = normalizeExamPayload(raw);
  const examId =
    forcedId ||
    raw?.data?.uexam_id ||
    raw?.uexam_id ||
    raw?.data?.exam_id ||
    raw?.exam_id ||
    guessExamIdFromUrl(sourceLabel || "");
  const id = String(examId);
  const finalTitle = (String(titleOverride || "").trim() || meta.title);

  if (saveRaw) {
    await mkdir(rawDir, { recursive: true });
    const rawFile = join(rawDir, `${id}.raw.json`);
    await writeFile(rawFile, JSON.stringify(raw, null, 2), "utf8");
    console.log("原始响应已存:", rawFile);
  }

  const conf =
    sourceConfUrl && String(sourceConfUrl).trim().startsWith("http")
      ? String(sourceConfUrl).trim()
      : null;

  const validIds = await readValidModuleIdSet();
  /** @type {string | null} */
  let resolvedModuleId = null;
  if (rawModuleId != null && String(rawModuleId).trim() !== "") {
    const m = String(rawModuleId).trim();
    if (validIds.has(m)) {
      resolvedModuleId = m;
    } else {
      console.warn(
        "忽略无效模块 id:",
        m,
        "（须为 public/exam-modules.json 中 modules[].id，或检查拼写）"
      );
    }
  }

  let record = {
    id,
    title: finalTitle,
    sourceUrl: sourceLabel && sourceLabel.startsWith("http") ? sourceLabel : null,
    sourceConfUrl: conf,
    sourceNote: "import",
    importedAt: new Date().toISOString(),
    questions,
    scoring,
    _stats: {
      questionCount: questions.length,
      leafQuestionCount: scoring.fromQuestions.leafQuestionCount,
      totalConfiguredScore: scoring.fromQuestions.totalConfiguredScore
    },
    ...(resolvedModuleId ? { moduleId: resolvedModuleId } : {})
  };

  record = await localizeExamImages(record, { publicDir });

  const recordJson = JSON.stringify(record, null, 2);
  await mkdir(dataDir, { recursive: true });
  const outFile = join(dataDir, `${id}.json`);
  await writeFile(outFile, recordJson, "utf8");
  await mirrorExamToPublic(`${id}.json`, recordJson);

  const indexPath = join(dataDir, "index.json");
  let index = { exams: [] };
  try {
    index = JSON.parse(await readFile(indexPath, "utf8"));
  } catch {
    // ignore
  }
  if (!Array.isArray(index.exams)) index.exams = [];
  const rest = index.exams.filter((e) => e.id !== record.id);
  /** @type {{ id: string; title: string; importedAt: string; path: string; moduleId?: string }} */
  const row = {
    id: record.id,
    title: record.title,
    importedAt: record.importedAt,
    path: `data/exams/${record.id}.json`
  };
  if (record.moduleId) row.moduleId = record.moduleId;
  rest.push(row);
  index.exams = rest.sort((a, b) => a.id.localeCompare(b.id));
  const indexJson = JSON.stringify(index, null, 2);
  await writeFile(indexPath, indexJson, "utf8");
  await mirrorExamToPublic("index.json", indexJson);

  console.log("已写入:", outFile);
  console.log(
    "题目数(顶层项):",
    record._stats.questionCount,
    "| 叶子题:",
    record._stats.leafQuestionCount,
    "| 配置总分(各题 questionScore 之和):",
    record._stats.totalConfiguredScore,
    "| 标题:",
    record.title,
    record.moduleId ? `| 模块: ${record.moduleId}` : ""
  );
  return record;
}

async function fetchUrl(url, cookie) {
  const headers = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*"
  };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(url, { headers, redirect: "follow" });
  const text = await res.text();
  if (text.trim().startsWith("<")) {
    throw new Error(
      "返回为 HTML（常见原因：需要登录）。请在已登录的浏览器中复制该请求的响应保存为 .json，使用 --file 导入；或设置 Cookie 后重试。"
    );
  }
  let j;
  try {
    j = JSON.parse(text);
  } catch (e) {
    throw new Error("响应不是 JSON: " + String(e.message));
  }
  return j;
}

/**
 * 请求 result.conf 并返回解析出的试卷显示名称，失败时返回空串并打警告
 * @param {string} confUrl
 * @param {string} cookie
 * @returns {Promise<string>}
 */
async function fetchTitleFromResultConf(confUrl, cookie) {
  try {
    const j = await fetchUrl(confUrl, cookie);
    const t = extractTitleFromExamResultConf(j);
    if (t) console.log("问卷名称 (xe.exam.result.conf):", t);
    else
      console.warn(
        "result.conf 已返回 JSON，但未识别到 title 类字段，仍使用 question_list 中的名称。"
      );
    return t;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn("获取 result.conf 失败，使用题目接口中的名称:", msg);
    return "";
  }
}

/**
 * @param {{ confUrl?: string | null, noFetchName?: boolean }} args
 * @param {string | null} cookie
 */
async function resolveTitleOverride(args, cookie) {
  if (args.noFetchName) return "";
  if (args.confUrl && cookie) {
    return fetchTitleFromResultConf(String(args.confUrl), cookie);
  }
  if (args.confUrl && !cookie) {
    console.warn("已忽略 --conf-url：未提供 Cookie（--cookie / --cookie-file / XIAOE_COOKIE）。");
  }
  return "";
}

/**
 * 供开发服务器「页面导入」使用，与 CLI 的 --url + --conf-url + Cookie 行为一致。
 * @param {{
 *   questionListUrl: string;
 *   confUrl?: string;
 *   cookie: string;
 *   noFetchName?: boolean;
 *   saveRaw?: boolean;
 *   examId?: string | null;
 *   moduleId?: string | null;
 * }} opts
 */
export async function runOnlineImport(opts) {
  const questionListUrl = String(opts.questionListUrl || "").trim();
  const confUrl = opts.confUrl != null ? String(opts.confUrl).trim() : "";
  const cookie = String(opts.cookie || "")
    .replace(/^\uFEFF/, "")
    .trim();
  const noFetchName = Boolean(opts.noFetchName);
  const saveRaw = Boolean(opts.saveRaw);
  const examId =
    opts.examId != null && String(opts.examId).trim() !== "" ? String(opts.examId).trim() : null;
  const moduleId =
    opts.moduleId != null && String(opts.moduleId).trim() !== "" ? String(opts.moduleId).trim() : null;

  if (!cookie) throw new Error("请填写登录 Cookie。");
  if (!questionListUrl.startsWith("http")) {
    throw new Error("question_list URL 须为以 http(s) 开头的完整地址。");
  }
  if (!noFetchName && !confUrl.startsWith("http")) {
    throw new Error("请填写 result.conf 的完整 URL，或勾选「不拉取试卷名称」。");
  }

  const raw = await fetchUrl(questionListUrl, cookie);
  const args = { confUrl: noFetchName ? null : confUrl, noFetchName, url: questionListUrl };
  const titleOverride = await resolveTitleOverride(args, cookie);
  let sourceConfUrl = null;
  if (!noFetchName && confUrl.startsWith("http")) {
    sourceConfUrl = confUrl;
  }
  return importPayload(raw, {
    sourceLabel: questionListUrl,
    examId,
    saveRaw,
    titleOverride,
    sourceConfUrl,
    moduleId
  });
}

async function main() {
  const args = parseArgs();
  if (!args.file && !args.url) {
    console.error(
      "请指定 --file 保存的接口 JSON，或同时提供 --url（question_list）+ --conf-url（result.conf）与 Cookie。\n" +
        "在浏览器 F12 -> Network 找到两个请求，将 question_list 的 Response 另存为 .json 后：\n" +
        "  npm run import -- --file ./raw.json\n" +
        "在线导入示例：\n" +
        "  node scripts/import-exam.mjs --url \"<question_list URL>\" --conf-url \"<result.conf URL>\" --cookie-file ./cookie.txt"
    );
    process.exit(1);
  }

  let raw;
  let source = "";
  /** @type {string | null} */
  let cookie = null;
  if (args.file) {
    const fp = isAbsolute(args.file) ? args.file : resolve(root, args.file);
    raw = JSON.parse(await readFile(fp, "utf8"));
    source = args.file;
    if (args.confUrl) {
      try {
        cookie = await resolveCookie(args);
      } catch (e) {
        console.error((e && /** @type {{ message?: string }} */ (e).message) || e);
        process.exit(1);
      }
    }
  } else {
    try {
      cookie = await resolveCookie(args);
    } catch (e) {
      console.error((e && /** @type {{ message?: string }} */ (e).message) || e);
      process.exit(1);
    }
    if (!cookie) {
      console.error(
        "使用 --url 时必须提供登录 Cookie（任选一种）：\n" +
          "  --cookie \"...\"  或  --cookie-file ./cookie.txt  或  环境变量 XIAOE_COOKIE\n" +
          "勿在聊天/截图中泄露 Cookie。"
      );
      process.exit(1);
    }
    if (!args.noFetchName && !args.confUrl) {
      console.error(
        "使用 --url 时须同时提供 --conf-url，指向同一张试卷的 xe.exam.result.conf 接口（用于官方试卷名）。\n" +
          "  --url \"<question_list 完整 URL>\" --conf-url \"<result.conf 完整 URL>\" ...\n" +
          "若只需题目、不拉取名称接口，请添加: --no-fetch-name"
      );
      process.exit(1);
    }
    source = args.url;
    raw = await fetchUrl(args.url, cookie);
  }

  const titleOverride = await resolveTitleOverride(args, cookie);
  let sourceConfUrl = null;
  if (!args.noFetchName && args.confUrl && String(args.confUrl).trim().startsWith("http")) {
    sourceConfUrl = String(args.confUrl).trim();
  }
  await importPayload(raw, {
    sourceLabel: source,
    examId: args.id,
    saveRaw: args.saveRaw,
    titleOverride,
    sourceConfUrl,
    moduleId: args.module
  });
}

/** 仅在被 `node scripts/import-exam.mjs` 直接执行时跑 CLI；被 Vite 动态 import 时不要执行 main */
const __importExamFile = fileURLToPath(import.meta.url);
const runAsCli =
  Boolean(process.argv[1]) && resolve(__importExamFile) === resolve(process.argv[1]);
if (runAsCli) {
  main().catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}

export { importPayload };
