import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { extname, join } from "node:path";

const IMG_SRC_RE = /<img\b[^>]*?\bsrc=(["'])(.*?)\1[^>]*>/gis;

function isRemoteHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || ""));
}

function safeSegment(value) {
  return String(value || "exam")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 80);
}

function extensionFrom(url, contentType) {
  try {
    const pathname = new URL(url).pathname;
    const ext = extname(pathname).toLowerCase();
    if (/^\.(png|jpe?g|gif|webp|svg)$/.test(ext)) return ext === ".jpeg" ? ".jpg" : ext;
  } catch {
    // fall through to content type
  }
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("jpeg")) return ".jpg";
  if (ct.includes("png")) return ".png";
  if (ct.includes("gif")) return ".gif";
  if (ct.includes("webp")) return ".webp";
  if (ct.includes("svg")) return ".svg";
  return ".img";
}

async function defaultFetchImage(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下载图片失败：HTTP ${res.status} ${url}`);
  return {
    bytes: Buffer.from(await res.arrayBuffer()),
    contentType: res.headers.get("content-type") || ""
  };
}

async function localPathForImage(url, examId, publicDir, fetchImage, cache) {
  if (cache.has(url)) return cache.get(url);
  const fetched = await fetchImage(url);
  const hash = createHash("sha256").update(url).digest("hex").slice(0, 16);
  const relDir = `exam-images/${safeSegment(examId)}`;
  const relPath = `${relDir}/${hash}${extensionFrom(url, fetched.contentType)}`;
  const absDir = join(publicDir, relDir);
  await mkdir(absDir, { recursive: true });
  await writeFile(join(publicDir, relPath), fetched.bytes);
  cache.set(url, relPath);
  return relPath;
}

async function rewriteHtmlImages(html, args) {
  if (typeof html !== "string" || !html.includes("<img")) return html;
  const replacements = [];
  for (const match of html.matchAll(IMG_SRC_RE)) {
    const src = match[2];
    if (!isRemoteHttpUrl(src)) continue;
    const local = await localPathForImage(src, args.examId, args.publicDir, args.fetchImage, args.cache);
    replacements.push({ from: match[0], to: match[0].replace(src, local) });
  }
  return replacements.reduce((next, r) => next.replace(r.from, r.to), html);
}

async function visitQuestion(q, args) {
  if (!q || typeof q !== "object") return;
  q.stem = await rewriteHtmlImages(q.stem, args);
  q.analysis = await rewriteHtmlImages(q.analysis, args);
  if (Array.isArray(q.options)) {
    for (const opt of q.options) {
      if (opt && typeof opt === "object") opt.text = await rewriteHtmlImages(opt.text, args);
    }
  }
  if (Array.isArray(q.children)) {
    for (const child of q.children) await visitQuestion(child, args);
  }
}

export async function localizeExamImages(exam, options = {}) {
  const next = JSON.parse(JSON.stringify(exam));
  const args = {
    examId: next.id || "exam",
    publicDir: options.publicDir || "public",
    fetchImage: options.fetchImage || defaultFetchImage,
    cache: new Map()
  };
  for (const q of next.questions || []) await visitQuestion(q, args);
  return next;
}
