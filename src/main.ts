import "./app.css";
import type { ExamIndex, ExamIndexEntry, ExamRecord, ExamQuestion, Graded, LineResult } from "./types";
import {
  getExamIdSetForModule,
  getModuleLabel,
  groupExamsByModule,
  loadModuleConfig,
  type ExamModulesConfig
} from "./exam-modules";
import { buildQuizSlides, flattenLeafQuestions, gradeExam, resolveLeafQuestion } from "./score";
import { clearAllWrongs, loadWrongList, mergeWrongs, removeWrong, type WrongItem } from "./wrong-bank";
import {
  clearAllFavorites,
  isFavoriteKey,
  loadFavoriteList,
  removeFavorite,
  toggleFavorite
} from "./favorite-bank";
import { canonicalFavoriteKey, getCanonicalQuestionRef } from "./question-ref";
import { buildSessionExam, collectAllLeafSources, pickRandomLeaves, type LeafWithSource } from "./session-pool";
import {
  applyTitleFromForm,
  buildTitleEditHtml,
  clearExamOverride,
  exportExamFile,
  getMergedTitleSync,
  hasLocalOverride,
  loadExamMerged,
  saveExamOverride
} from "./exam-storage";
import { clearAnswerHistory, loadAnswerHistory, recordAnswerAttempt } from "./answer-history";
import { publicAsset } from "./public-url";

const app = document.getElementById("app");
if (!app) throw new Error("#app");

/** 导入页：Cookie 存本机，避免每次手填 */
const LS_IMPORT_COOKIE = "yysqa.import.cookie";

type View =
  | { v: "list" }
  | { v: "wrong" }
  | { v: "favorites" }
  | { v: "history" }
  | { v: "import" }
  | { v: "quiz"; exam: ExamRecord; pageIndex: number; answers: Record<string, string[]>; startedAtMs: number }
  | { v: "result"; exam: ExamRecord; answers: Record<string, string[]>; graded: Graded; elapsedMs: number }
  | { v: "edit"; examId: string };

let view: View = { v: "list" };
let unbind: (() => void) | null = null;
/** 编辑页保存时基于的快照 */
let editExamCache: ExamRecord | null = null;

function esc(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 答题用时（毫秒）→ 中文可读，用于界面与结卷展示 */
function formatDurationMs(ms: number): string {
  if (ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const sec = s % 60;
  const min = m % 60;
  if (h > 0) return `${h} 时 ${min} 分 ${sec} 秒`;
  if (m > 0) return `${m} 分 ${sec} 秒`;
  return `${sec} 秒`;
}

/** 点击可能落在按钮内文本节点，不能用 target 直接当 Element */
function clickTargetElement(e: MouseEvent): Element | null {
  const n = e.target;
  if (n instanceof Element) return n;
  if (n instanceof Text && n.parentElement) return n.parentElement;
  return null;
}

function closestFromEvent(e: MouseEvent, selector: string): Element | null {
  return clickTargetElement(e)?.closest(selector) ?? null;
}

function wrBadge() {
  const n = loadWrongList().length;
  return n ? `<span class="badge" data-count="${n}">${n}</span>` : `<span class="badge" data-count="0"></span>`;
}

function favBadge() {
  const n = loadFavoriteList().length;
  return n ? `<span class="badge" data-count="${n}">${n}</span>` : `<span class="badge" data-count="0"></span>`;
}

async function loadIndex(): Promise<ExamIndex> {
  const url = publicAsset("exams/index.json");
  const r = await fetch(url);
  if (!r.ok) throw new Error(`无法加载 ${url}。本地开发请执行：npm run sync:web`);
  return r.json();
}

async function fetchExamFromNetwork(id: string): Promise<ExamRecord> {
  const r = await fetch(publicAsset(`exams/${id}.json`));
  if (!r.ok) throw new Error("找不到试卷。");
  return r.json();
}

const ICON_EDIT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;

/** 首页宫格用：简笔图标（与 {@link exam-modules} 的 id 对应） */
function tileIconSvgForModuleId(id: string): string {
  const stroke = (inner: string) =>
    `<svg class="mod-tile-ico" xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  const map: Record<string, string> = {
    chapter: stroke(
      '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="11" x2="14" y2="11"/>'
    ),
    basic: stroke(
      '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>'
    ),
    skill: stroke(
      '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><line x1="6" y1="13" x2="10" y2="13"/><line x1="14" y1="13" x2="18" y2="13"/>'
    ),
    sprint: stroke("<polygon points='13 2 3 14 12 14 11 22 21 10 12 10 13 2'/>"),
    sim: stroke(
      '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="12" y2="17"/>'
    )
  };
  return map[id] ?? stroke('<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/>');
}

function tileIconSvgForTool(kind: "random" | "fav" | "drill"): string {
  const stroke = (inner: string) =>
    `<svg class="mod-tile-ico" xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  if (kind === "random")
    return stroke(
      '<polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/>'
    );
  if (kind === "fav")
    return stroke(
      '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>'
    );
  return stroke(
    '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/><circle cx="12" cy="12" r="3"/>'
  );
}

function renderExamCard(e: ExamIndexEntry): string {
  return `<div class="card exam-card" data-exam-id="${esc(e.id)}">
              <div class="exam-card-head">
                <h3 class="exam-card-title">
                  <span class="exam-card-title-text">${esc(e.title)}</span>
                  <button type="button" class="btn-exam-edit" data-exam-edit data-exam-id="${esc(
                    e.id
                  )}" title="改名称" aria-label="改名称">${ICON_EDIT_SVG}</button>
                </h3>
                ${
                  hasLocalOverride(e.id)
                    ? '<span class="local-pill" title="本浏览器中已保存修改">已本地修改</span>'
                    : ""
                }
              </div>
              <div class="exam-actions">
                <button type="button" class="btn btn-primary btn-tap" data-start-exam data-exam-id="${esc(
                  e.id
                )}">开始答题</button>
              </div>
            </div>`;
}

function homeModTileSummary(title: string, sub: string, iconSvg: string, showDot: boolean): string {
  return `<summary class="mod-details-summary mod-tile-summary">
  <span class="mod-tile-left">
    <span class="mod-tile-title">${esc(title)}</span>
    <span class="mod-tile-sub">${esc(sub)}</span>
  </span>
  <span class="mod-tile-icon-wrap">${iconSvg}${
    showDot ? '<span class="mod-tile-dot" aria-hidden="true"></span>' : ""
  }</span>
</summary>`;
}

function buildHomeContentHtml(
  idx: ExamIndex,
  modConfig: ExamModulesConfig,
  groups: Map<string, ExamIndexEntry[]>,
  favN: number,
  wrongN: number
): string {
  const sections = modConfig.modules
    .map((m) => {
      const list = groups.get(m.id) || [];
      const body = list.length
        ? `<div class="exam-list">${list.map((e) => renderExamCard(e)).join("")}</div>`
        : `<p class="empty mod-empty">暂无归入「${esc(
            m.label
          )}」的试卷。可编辑 <code>public/exam-modules.json</code> 的 <code>keywords</code>，或通过名称旁的「改名称」使问卷名包含对应关键词，然后刷新本页。</p>`;
      return `<details class="mod-details mod-tile" data-module-id="${esc(m.id)}">
${homeModTileSummary(m.label, `${list.length} 套`, tileIconSvgForModuleId(m.id), list.length > 0)}
  <div class="mod-details-body mod-tile-body">${body}</div>
</details>`;
    })
    .join("");

  const randOptions = [
    `<option value="">全部已导入</option>`,
    ...modConfig.modules.map((m) => `<option value="${esc(m.id)}">仅：${esc(m.label)}</option>`)
  ].join("");

  const poolOk = (idx.exams?.length ?? 0) > 0;

  const tools = `<details class="mod-details mod-tile" id="mod-random">
${homeModTileSummary("随机出题", "不记卷 · 可限范围", tileIconSvgForTool("random"), poolOk)}
  <div class="mod-details-body mod-tile-body">
    <p class="mod-desc tight-desc">在范围内随机抽题；错题进错题本。</p>
    <div class="mod-row mod-rand-row">
      <label class="mod-label">题量</label>
      <input type="number" id="rand-count" class="import-input mod-num" min="1" max="500" value="20" />
      <label class="mod-label">范围</label>
      <select id="rand-module" class="import-input mod-select">${randOptions}</select>
      <button type="button" class="btn btn-primary" id="btn-start-random">开始</button>
    </div>
  </div>
</details>
<details class="mod-details mod-tile" id="mod-fav-home">
${homeModTileSummary("试题收藏", `${favN} 题`, tileIconSvgForTool("fav"), favN > 0)}
  <div class="mod-details-body mod-tile-body">
    <p class="mod-desc tight-desc">答题/交卷时可收藏题目；在此进入列表或练习。</p>
    <button type="button" class="btn btn-primary btn-tap" data-go="favorites">进入试题收藏</button>
  </div>
</details>
<details class="mod-details mod-tile" id="mod-drill">
${homeModTileSummary("错题强化", `${wrongN} 道在册`, tileIconSvgForTool("drill"), wrongN > 0)}
  <div class="mod-details-body mod-tile-body">
    <p class="mod-desc tight-desc">从错题本随机组卷，不记列表。</p>
    <div class="mod-row">
      <label class="mod-label">题量</label>
      <input type="number" id="drill-count" class="import-input mod-num" min="1" max="500" value="20" />
      <button type="button" class="btn btn-primary" id="btn-start-drill">开始</button>
    </div>
  </div>
</details>`;

  return `<p class="hint">题目在 <code>public/exams</code>。点击下方宫格进入各模块，展开后见问卷或操作。导入可写 <strong>moduleId</strong> 或按 <code>exam-modules.json</code> 归类。</p>
<div class="home-tile-grid">
${sections}
${tools}
</div>`;
}

function historyBadge() {
  const n = loadAnswerHistory().length;
  return n ? `<span class="badge" data-count="${n}">${n}</span>` : `<span class="badge" data-count="0"></span>`;
}

function renderHeader(active: "list" | "wrong" | "import" | "favorites" | "history") {
  return `<header class="top">
    <h1 class="brand">YYSQA</h1>
    <nav class="top-nav">
      <button type="button" class="nav-btn ${active === "list" ? "active" : ""}" data-go="list">首页</button>
      <button type="button" class="nav-btn ${active === "favorites" ? "active" : ""}" data-go="favorites">收藏${favBadge()}</button>
      <button type="button" class="nav-btn ${active === "wrong" ? "active" : ""}" data-go="wrong">错题本${wrBadge()}</button>
      <button type="button" class="nav-btn ${active === "history" ? "active" : ""}" data-go="history">记录${historyBadge()}</button>
      <button type="button" class="nav-btn ${active === "import" ? "active" : ""}" data-go="import">导入</button>
    </nav>
  </header>`;
}

function renderQuestionDo(q: ExamQuestion, path: string, label: string, selected?: Set<string> | null) {
  const isMulti = q.type === "multi" || q.type === "indefinite";
  const isSingle = q.type === "single" || q.type === "judge" || (!isMulti && (q.options?.length ?? 0) > 0);
  const sel = selected ?? new Set<string>();
  const hasOpts = (q.options?.length ?? 0) > 0;
  let opts = "";
  if (hasOpts) {
    const nm = `q-${esc(path).replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    opts = `<ul class="options">${q.options
      .map((o) => {
        if (isSingle) {
          const ch = sel.has(o.id) ? " checked" : "";
          return `<li class="opt"><label class="opt-label">
            <input type="radio" name="${nm}" data-path="${esc(path)}" data-id="${esc(o.id)}"${ch} />
            <span class="opt-text">${o.text}</span>
          </label></li>`;
        }
        const ch = sel.has(o.id) ? " checked" : "";
        return `<li class="opt"><label class="opt-label">
            <input type="checkbox" data-path="${esc(path)}" data-id="${esc(o.id)}"${ch} />
            <span class="opt-text">${o.text}</span>
          </label></li>`;
      })
      .join("")}</ul>`;
  } else {
    opts = `<p class="muted" style="margin:0.5rem 0 0 0">本题无客观选项，不计入自动判分。</p>`;
  }
  return `<article class="q-block card" data-qpath="${esc(path)}">
    <div class="stem q-stem-m"><span class="q-num">第 ${esc(label)} 题</span><span class="content">${q.stem || esc(q.stemText)}</span></div>
    ${opts}
  </article>`;
}

function renderQuestionResult(
  q: ExamQuestion,
  path: string,
  label: string,
  line: LineResult,
  userAns: string[],
  fav?: { key: string; on: boolean }
) {
  const hasOpts = (q.options?.length ?? 0) > 0;
  const u = new Set(userAns);
  let opts = "";
  if (hasOpts) {
    opts = `<ul class="options">${q.options
      .map((o) => {
        const picked = u.has(o.id);
        let cls = "opt";
        if (o.isCorrect) cls += " result-solution";
        else if (picked) cls += " result-bad";
        return `<li class="${cls}"><span>${o.text}</span> ${o.isCorrect ? '<span class="icon-ok">(答案)</span>' : ""} ${picked && !o.isCorrect ? '<span class="icon-bad">(你的选择)</span>' : ""}</li>`;
      })
      .join("")}</ul>`;
  } else {
    opts = `<p class="muted">无选项，未自动判分</p>`;
  }
  const tag =
    line.correct === true ? '<span class="icon-ok">正确</span>' : line.correct === false ? '<span class="icon-bad">错误</span>' : '<span class="muted">未自动判分</span>';
  const pts =
    line.correct == null
      ? `<span class="muted">— / ${line.max} 分</span>`
      : `<span>${line.earned} / ${line.max} 分</span> ${tag}`;
  const an = q.analysis
    ? `<div class="analysis-box"><strong>解析</strong><div class="content" style="margin-top:0.35rem">${q.analysis}</div></div>`
    : "";
  const favRow = fav
    ? `<p class="result-favrow"><button type="button" class="btn-fav" data-fav-toggle data-fav-key="${esc(
        fav.key
      )}"><span class="btn-fav-inner">${fav.on ? "★ 已收藏" : "☆ 收藏本题"}</span></button></p>`
    : "";
  return `<article class="q-block card" data-qpath="${esc(path)}">
    <div class="stem"><span class="q-num">${esc(label)}</span> ${pts}</div>
    <div class="stem content" style="margin-top:0.4rem">${q.stem || esc(q.stemText)}</div>
    ${opts}
    ${an}
    ${favRow}
  </article>`;
}

function buildResultBody(ex: ExamRecord, graded: Graded, answers: Record<string, string[]>) {
  const map = new Map(graded.lines.map((l) => [l.path, l]));
  const parts: string[] = [];
  let n = 0;
  for (const q of ex.questions) {
    if (q.children?.length) {
      parts.push(
        `<div class="card material-card"><p class="muted" style="margin:0 0 0.4rem 0">材料题</p><div class="stem content">${q.stem || esc(q.stemText)}</div></div>`
      );
      for (const c of q.children) {
        n += 1;
        const p = `${q.id}/${c.id}`;
        const line =
          map.get(p) ?? ({ path: p, q: c, correct: null, earned: 0, max: 0 } as LineResult);
        const cr = getCanonicalQuestionRef(ex, p, c);
        const fav = { key: cr.key, on: isFavoriteKey(cr.key) };
        parts.push(renderQuestionResult(c, p, String(n), line, answers[p] || [], fav));
      }
    } else {
      n += 1;
      const p = q.id;
      const line = map.get(p) ?? ({ path: p, q, correct: null, earned: 0, max: 0 } as LineResult);
      const cr = getCanonicalQuestionRef(ex, p, q);
      const fav = { key: cr.key, on: isFavoriteKey(cr.key) };
      parts.push(renderQuestionResult(q, p, String(n), line, answers[p] || [], fav));
    }
  }
  return parts.join("");
}

function collectAnswersFromDom(): Record<string, string[]> {
  const m = new Map<string, Set<string>>();
  app.querySelectorAll<HTMLInputElement>("input[data-path][data-id]:checked").forEach((inp) => {
    const path = inp.getAttribute("data-path");
    const id = inp.getAttribute("data-id");
    if (!path || !id) return;
    if (!m.has(path)) m.set(path, new Set());
    m.get(path)!.add(id);
  });
  return Object.fromEntries([...m.entries()].map(([k, v]) => [k, [...v]]));
}

function go(v: View) {
  unbind?.();
  unbind = null;
  view = v;
  render();
}

function bindNav() {
  const h = (e: MouseEvent) => {
    const t = closestFromEvent(e, "[data-go]");
    if (!t) return;
    e.preventDefault();
    const g = t.getAttribute("data-go");
    if (g === "list") go({ v: "list" });
    if (g === "import") go({ v: "import" });
    if (g === "wrong") go({ v: "wrong" });
    if (g === "favorites") go({ v: "favorites" });
    if (g === "history") go({ v: "history" });
  };
  app.addEventListener("click", h);
  unbind = () => app.removeEventListener("click", h);
}

function bindList() {
  const h = (e: MouseEvent) => {
    const t = closestFromEvent(e, "[data-exam-id]");
    if (!t) return;
    const id = t.getAttribute("data-exam-id");
    if (!id) return;
    if (t.hasAttribute("data-exam-edit")) {
      e.preventDefault();
      go({ v: "edit", examId: id });
      return;
    }
    if (t.hasAttribute("data-start-exam")) {
      e.preventDefault();
      loadExamMerged(id, fetchExamFromNetwork).then((exam) =>
        go({ v: "quiz", exam, pageIndex: 0, answers: {}, startedAtMs: Date.now() })
      );
    }
  };
  app.addEventListener("click", h);
  const prev = unbind;
  unbind = () => {
    prev?.();
    app.removeEventListener("click", h);
  };
}

function bindEdit() {
  const h = (e: MouseEvent) => {
    if (view.v !== "edit") return;
    const id = view.examId;
    if (closestFromEvent(e, "#btn-save-edit")) {
      e.preventDefault();
      const root = app.querySelector("#edit-main");
      if (!root || !editExamCache) return;
      const next = applyTitleFromForm(root, editExamCache);
      saveExamOverride(next);
      editExamCache = null;
      go({ v: "list" });
      return;
    }
    if (closestFromEvent(e, "#btn-export-edit")) {
      e.preventDefault();
      const root = app.querySelector("#edit-main");
      if (!root || !editExamCache) return;
      const next = applyTitleFromForm(root, editExamCache);
      exportExamFile(next);
      return;
    }
    if (closestFromEvent(e, "#btn-reset-edit")) {
      e.preventDefault();
      if (confirm("放弃本地修改并从已导入文件重新加载？")) {
        clearExamOverride(id);
        editExamCache = null;
        go({ v: "edit", examId: id });
      }
    }
  };
  app.addEventListener("click", h);
  const prev = unbind;
  unbind = () => {
    prev?.();
    app.removeEventListener("click", h);
  };
}

function mergePageAnswers(answers: Record<string, string[]>): Record<string, string[]> {
  return { ...answers, ...collectAnswersFromDom() };
}

function bindQuizPager() {
  /** 收藏单独绑定在按钮上（捕获），避免委托链 / #app 上多个监听顺序导致无效 */
  const onQuizFav = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (view.v !== "quiz") return;
    const ex = view.exam;
    const slides = buildQuizSlides(ex);
    const idx = Math.max(0, Math.min(view.pageIndex, Math.max(0, slides.length - 1)));
    const slide = slides[idx];
    if (!slide?.path) return;
    const qLeaf = resolveLeafQuestion(ex, slide.path, slide.q);
    if (!qLeaf) {
      window.alert("无法读取本题数据，请刷新页面或重新打开试卷。");
      return;
    }
    const r = getCanonicalQuestionRef(ex, slide.path, qLeaf);
    const answers = mergePageAnswers(view.answers);
    try {
      toggleFavorite({
        examId: r.examId,
        examTitle: r.examTitle,
        questionPath: r.questionPath,
        q: r.q
      });
    } catch (err) {
      window.alert(`收藏失败：${(err as Error).message || String(err)}`);
      return;
    }
    go({
      v: "quiz",
      exam: ex,
      pageIndex: view.pageIndex,
      answers,
      startedAtMs: view.startedAtMs
    });
  };

  const favBtn = document.getElementById("btn-quiz-fav");
  favBtn?.addEventListener("click", onQuizFav, true);

  const h = (e: MouseEvent) => {
    if (view.v !== "quiz") return;
    const ex = view.exam;
    const slides = buildQuizSlides(ex);
    const t = clickTargetElement(e)?.closest("button");
    if (!t) return;

    if (t.id === "btn-quiz-prev") {
      e.preventDefault();
      if (view.pageIndex <= 0) return;
      const answers = mergePageAnswers(view.answers);
      go({
        v: "quiz",
        exam: ex,
        pageIndex: view.pageIndex - 1,
        answers,
        startedAtMs: view.startedAtMs
      });
      return;
    }
    if (t.id === "btn-quiz-next") {
      e.preventDefault();
      if (view.pageIndex >= slides.length - 1) return;
      const answers = mergePageAnswers(view.answers);
      go({
        v: "quiz",
        exam: ex,
        pageIndex: view.pageIndex + 1,
        answers,
        startedAtMs: view.startedAtMs
      });
      return;
    }
    if (t.id === "btn-submit-quiz") {
      e.preventDefault();
      const answers = mergePageAnswers(view.answers);
      const graded = gradeExam(ex, answers);
      mergeWrongs(graded.wrongObjectives);
      const elapsedMs = Date.now() - view.startedAtMs;
      recordAnswerAttempt({
        examId: ex.id,
        title: ex.title,
        earnedAuto: graded.earnedAuto,
        maxAuto: graded.maxAuto,
        fullConfigured: graded.fullConfigured,
        elapsedMs,
        leafCount: graded.lines.length,
        sessionKind: ex.sessionKind ?? null
      });
      go({ v: "result", exam: ex, answers, graded, elapsedMs });
      return;
    }
  };
  app.addEventListener("click", h);
  const prev = unbind;
  unbind = () => {
    favBtn?.removeEventListener("click", onQuizFav, true);
    prev?.();
    app.removeEventListener("click", h);
  };
}

function bindQuizTimer() {
  if (view.v !== "quiz") return;
  const { startedAtMs } = view;
  const el = document.getElementById("quiz-timer-el");
  if (!el) return;
  const tick = () => {
    el.textContent = formatDurationMs(Date.now() - startedAtMs);
  };
  tick();
  const id = window.setInterval(tick, 1000);
  const prev = unbind;
  unbind = () => {
    window.clearInterval(id);
    prev?.();
  };
}

function bindResult() {
  const h = (e: MouseEvent) => {
    const el = clickTargetElement(e);
    const ft = el?.closest("[data-fav-toggle][data-fav-key]");
    if (ft) {
      e.preventDefault();
      if (view.v !== "result") return;
      const { exam: ex, graded } = view;
      const key = ft.getAttribute("data-fav-key");
      if (!key) return;
      let line = graded.lines.find((l) => canonicalFavoriteKey(ex, l.path) === key);
      if (!line) {
        const hit = flattenLeafQuestions(ex.questions).find(
          (f) => canonicalFavoriteKey(ex, f.path) === key
        );
        if (hit)
          line = { path: hit.path, q: hit.q, correct: null, earned: 0, max: 0 } as LineResult;
      }
      if (!line) return;
      const qResolved = resolveLeafQuestion(ex, line.path, line.q);
      if (!qResolved) return;
      const r = getCanonicalQuestionRef(ex, line.path, qResolved);
      try {
        toggleFavorite({
          examId: r.examId,
          examTitle: r.examTitle,
          questionPath: r.questionPath,
          q: r.q
        });
      } catch (err) {
        window.alert(`收藏失败：${(err as Error).message || String(err)}`);
        return;
      }
      go({ v: "result", exam: ex, answers: view.answers, graded: view.graded, elapsedMs: view.elapsedMs });
      return;
    }
    if (closestFromEvent(e, "#btn-back-list")) {
      e.preventDefault();
      go({ v: "list" });
    }
    if (closestFromEvent(e, "#btn-retry")) {
      e.preventDefault();
      if (view.v === "result")
        go({ v: "quiz", exam: view.exam, pageIndex: 0, answers: {}, startedAtMs: Date.now() });
    }
  };
  app.addEventListener("click", h);
  const prev = unbind;
  unbind = () => {
    prev?.();
    app.removeEventListener("click", h);
  };
}

function bindWrong() {
  const h = (e: MouseEvent) => {
    const rm = closestFromEvent(e, "[data-remove-wrong]");
    if (rm) {
      e.preventDefault();
      const k = rm.getAttribute("data-remove-wrong");
      if (k) removeWrong(k);
      go({ v: "wrong" });
      return;
    }
    if (clickTargetElement(e)?.id === "btn-clear-wrongs") {
      e.preventDefault();
      if (confirm("确定清空全部错题？")) {
        clearAllWrongs();
        go({ v: "wrong" });
      }
    }
  };
  app.addEventListener("click", h);
  const prev = unbind;
  unbind = () => {
    prev?.();
    app.removeEventListener("click", h);
  };
}

function bindImport() {
  const form = app.querySelector<HTMLFormElement>("#form-import");
  const status = app.querySelector<HTMLDivElement>("#import-status");
  if (!form || !status) return;
  const noFetch = form.querySelector<HTMLInputElement>('input[name="noFetchName"]');
  const conf = form.querySelector<HTMLInputElement>('input[name="confUrl"]');
  const setConfRequired = () => {
    if (conf) conf.required = !noFetch?.checked;
  };
  noFetch?.addEventListener("change", setConfRequired);
  setConfRequired();
  const ta = form.querySelector<HTMLTextAreaElement>("#imp-ck");
  try {
    const saved = localStorage.getItem(LS_IMPORT_COOKIE);
    if (ta && saved) ta.value = saved;
  } catch {
    // private mode
  }
  const onClearCookie = (e: Event) => {
    e.preventDefault();
    try {
      localStorage.removeItem(LS_IMPORT_COOKIE);
    } catch {
      // ignore
    }
    if (ta) ta.value = "";
  };
  const clearCookieBtn = document.getElementById("btn-clear-cookie");
  clearCookieBtn?.addEventListener("click", onClearCookie);
  const impMod = document.getElementById("imp-module");
  void loadModuleConfig().then((c) => {
    const sel = impMod;
    if (!sel || !("options" in sel)) return;
    for (const m of c.modules) {
      const o = document.createElement("option");
      o.value = m.id;
      o.textContent = `${m.label}（${m.id}）`;
      sel.appendChild(o);
    }
  });
  const onSubmit = (e: Event) => {
    e.preventDefault();
    void (async () => {
      const fd = new FormData(form);
      const noFetchName = fd.get("noFetchName") === "on";
      const mod = String(fd.get("moduleId") ?? "").trim();
      const payload = {
        questionListUrl: String(fd.get("questionListUrl") ?? "").trim(),
        confUrl: String(fd.get("confUrl") ?? "").trim(),
        cookie: String(fd.get("cookie") ?? "").trim(),
        noFetchName,
        saveRaw: fd.get("saveRaw") === "on",
        ...(mod ? { moduleId: mod } : {})
      };
      const submitBtn = form.querySelector<HTMLButtonElement>("#btn-do-import");
      const prevD = submitBtn?.disabled;
      if (submitBtn) submitBtn.disabled = true;
      status.hidden = false;
      status.className = "import-status import-status--pending";
      status.textContent = "正在请求接口并写入本地…";
      try {
        const apiUrl = `${import.meta.env.BASE_URL}api/import`;
        const r = await fetch(apiUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          cache: "no-store"
        });
        const text = await r.text();
        let j: { ok?: boolean; error?: string; id?: string; title?: string };
        try {
          j = JSON.parse(text) as typeof j;
        } catch {
          status.className = "import-status import-status--err";
          status.innerHTML = `服务返回了非 JSON（HTTP ${r.status}）。请确认用 <code>npm run dev</code> 或 <code>npm run preview</code> 打开本站，且不要静态打开 <code>dist/index.html</code>。`;
          if (submitBtn) submitBtn.disabled = prevD ?? false;
          return;
        }
        if (r.ok && j.ok) {
          try {
            if (payload.cookie) localStorage.setItem(LS_IMPORT_COOKIE, payload.cookie);
          } catch {
            // private mode
          }
          status.className = "import-status import-status--ok";
          const id = esc(j.id ?? "");
          const title = esc(j.title ?? "");
          status.innerHTML = `<p><strong>导入成功</strong> · ID <code>${id}</code></p><p>标题：${title}</p><p class="hint" style="margin-top:0.5rem">Cookie 已写入本机，下次进入「导入」可自动填充。若列表未自动更新，可点下方返回「题库」或刷新页面。</p><p><button type="button" class="btn btn-primary" data-go="list">回题库</button></p>`;
        } else {
          const err = esc(j.error || `HTTP ${r.status}`);
          status.className = "import-status import-status--err";
          status.innerHTML = `<p><strong>导入失败</strong></p><p>${err}</p>`;
        }
      } catch (err) {
        status.className = "import-status import-status--err";
        status.textContent = (err as Error).message || String(err);
      }
      if (submitBtn) submitBtn.disabled = prevD ?? false;
    })();
  };
  form.addEventListener("submit", onSubmit);
  const prev = unbind;
  unbind = () => {
    prev?.();
    noFetch?.removeEventListener("change", setConfRequired);
    form.removeEventListener("submit", onSubmit);
    clearCookieBtn?.removeEventListener("click", onClearCookie);
  };
}

function bindHomeModules() {
  const startRand = document.getElementById("btn-start-random");
  const startDrill = document.getElementById("btn-start-drill");
  const onRand = (e: Event) => {
    e.preventDefault();
    void (async () => {
      const n = Math.max(
        1,
        Math.min(500, parseInt((document.getElementById("rand-count") as HTMLInputElement)?.value || "20", 10) || 20)
      );
      if (startRand) startRand.setAttribute("disabled", "true");
      try {
        const modScope = (document.getElementById("rand-module") as HTMLSelectElement | null)?.value || "";
        const [idx, modConfig] = await Promise.all([loadIndex(), loadModuleConfig()]);
        if (!idx.exams?.length) {
          window.alert("暂无试卷。请先通过「导入」或命令行拉取。");
          return;
        }
        const groups = groupExamsByModule(idx, modConfig, (e) => getMergedTitleSync(e.id, e.title));
        let filter: Set<string> | null = null;
        if (modScope) {
          filter = getExamIdSetForModule(modScope, groups);
          if (filter.size === 0) {
            window.alert("该范围下没有试卷。请检查关键词与问卷名称，或先导入试卷。");
            return;
          }
        }
        const pool = await collectAllLeafSources(
          idx,
          (id) => loadExamMerged(id, fetchExamFromNetwork),
          filter && filter.size > 0 ? { examIdFilter: filter } : null
        );
        if (!pool.length) {
          window.alert("该范围内没有可抽取的题目。");
          return;
        }
        const pick = pickRandomLeaves(pool, n);
        const labelScope = modScope ? getModuleLabel(modScope, modConfig) : "全库";
        const ex = buildSessionExam(
          `随机练习 · ${labelScope}（${pick.length} 题）`,
          "random",
          pick
        );
        go({ v: "quiz", exam: ex, pageIndex: 0, answers: {}, startedAtMs: Date.now() });
      } catch (er) {
        window.alert((er as Error).message || String(er));
      } finally {
        if (startRand) startRand.removeAttribute("disabled");
      }
    })();
  };
  const onDrill = (e: Event) => {
    e.preventDefault();
    void (async () => {
      const wrongs = loadWrongList();
      if (!wrongs.length) {
        window.alert("错题本为空。请先完成任一卷子的答题。");
        return;
      }
      const n = Math.max(
        1,
        Math.min(500, parseInt((document.getElementById("drill-count") as HTMLInputElement)?.value || "20", 10) || 20)
      );
      if (startDrill) startDrill.setAttribute("disabled", "true");
      try {
        const pool: LeafWithSource[] = wrongs.map((w) => ({
          q: w.question,
          source: { examId: w.examId, examTitle: w.examTitle, questionPath: w.questionPath }
        }));
        const pick = pickRandomLeaves(pool, Math.min(n, pool.length));
        const ex = buildSessionExam(`错题强化（${pick.length} 题）`, "wrongDrill", pick);
        go({ v: "quiz", exam: ex, pageIndex: 0, answers: {}, startedAtMs: Date.now() });
      } catch (er) {
        window.alert((er as Error).message || String(er));
      } finally {
        if (startDrill) startDrill.removeAttribute("disabled");
      }
    })();
  };
  startRand?.addEventListener("click", onRand);
  startDrill?.addEventListener("click", onDrill);
  const prev = unbind;
  unbind = () => {
    prev?.();
    startRand?.removeEventListener("click", onRand);
    startDrill?.removeEventListener("click", onDrill);
  };
}

function bindFavorites() {
  const h = (e: MouseEvent) => {
    const rm = closestFromEvent(e, "[data-remove-fav]");
    if (rm) {
      e.preventDefault();
      const k = rm.getAttribute("data-remove-fav");
      if (k) removeFavorite(k);
      go({ v: "favorites" });
      return;
    }
    if (clickTargetElement(e)?.id === "btn-clear-favs") {
      e.preventDefault();
      if (window.confirm("确定清空全部收藏？")) {
        clearAllFavorites();
        go({ v: "favorites" });
      }
      return;
    }
    if (clickTargetElement(e)?.id === "btn-fav-practice") {
      e.preventDefault();
      const list = loadFavoriteList();
      if (!list.length) {
        window.alert("暂无收藏。");
        return;
      }
      const pool: LeafWithSource[] = list.map((f) => ({
        q: f.question,
        source: { examId: f.examId, examTitle: f.examTitle, questionPath: f.questionPath }
      }));
      const pick = pickRandomLeaves(pool, pool.length);
      const ex = buildSessionExam(`收藏练习（${pick.length} 题）`, "favoriteRun", pick);
      go({ v: "quiz", exam: ex, pageIndex: 0, answers: {}, startedAtMs: Date.now() });
    }
  };
  app.addEventListener("click", h);
  const prev = unbind;
  unbind = () => {
    prev?.();
    app.removeEventListener("click", h);
  };
}

function bindHistory() {
  const h = (e: MouseEvent) => {
    if (clickTargetElement(e)?.id !== "btn-clear-history") return;
    e.preventDefault();
    if (!loadAnswerHistory().length) return;
    if (!window.confirm("确定清空全部答题记录？（不可恢复）")) return;
    clearAnswerHistory();
    go({ v: "history" });
  };
  app.addEventListener("click", h);
  const prev = unbind;
  unbind = () => {
    prev?.();
    app.removeEventListener("click", h);
  };
}

async function render() {
  unbind?.();
  unbind = null;

  if (view.v === "list") {
    const favN = loadFavoriteList().length;
    const wrongN = loadWrongList().length;
    app.innerHTML =
      renderHeader("list") + `<div id="main" class="home-wrap home-loading"><p class="hint">正在加载模块与试卷列表…</p></div>`;
    bindNav();
    try {
      const [idx, modConfig] = await Promise.all([loadIndex(), loadModuleConfig()]);
      const main = app.querySelector("#main");
      if (main) {
        if (!idx.exams?.length) {
          main.classList.remove("home-loading");
          main.innerHTML = `<p class="empty">暂无整卷。请先通过「<strong>导入</strong>」或命令行 <code>npm run import</code> 添加试卷。</p>`;
        } else {
          const groups = groupExamsByModule(idx, modConfig, (e) => getMergedTitleSync(e.id, e.title));
          main.classList.remove("home-loading");
          main.innerHTML = buildHomeContentHtml(idx, modConfig, groups, favN, wrongN);
        }
      }
    } catch (e) {
      const main = app.querySelector("#main");
      if (main) {
        main.classList.remove("home-loading");
        main.innerHTML = `<p class="empty">${esc((e as Error).message)}</p>`;
      }
    }
    bindList();
    bindHomeModules();
    return;
  }

  if (view.v === "wrong") {
    const list: WrongItem[] = loadWrongList();
    const cards = list
      .map(
        (w) => `<div class="card" data-key="${esc(w.key)}">
      <div class="wrong-head">
        <div><strong>${esc(w.examTitle)}</strong> <span class="muted" style="font-size:0.8rem">${esc(
          w.lastWrongAt.slice(0, 19)
        )}</span></div>
        <div class="wrong-item-actions">
          <button type="button" class="btn danger" data-remove-wrong="${esc(w.key)}">移除</button>
        </div>
      </div>
      <p class="stem" style="margin:0.4rem 0;font-size:0.95rem">${
        w.question.stem || esc(w.question.stemText)
      }</p>
      <p class="muted" style="margin:0">同一试卷同一题只显示一条，再次答错会更新记录时间。</p>
    </div>`
      )
      .join("");
    app.innerHTML =
      renderHeader("wrong") +
      `<div id="main">
      <div class="wrong-head">
        <h2 style="margin:0;font-size:1.1rem">错题本 <span class="muted">共 ${list.length} 题（已去重）</span></h2>
        <button type="button" class="btn danger" id="btn-clear-wrongs" ${
          list.length ? "" : "disabled"
        }>清空</button>
      </div>
      ${
        list.length
          ? cards
          : '<p class="empty">还没有错题。完成一次答题后，客观题答错的题目会出现在这里（每题只保留一条）。</p>'
      }
    </div>`;
    bindNav();
    bindWrong();
    return;
  }

  if (view.v === "favorites") {
    const favs = loadFavoriteList();
    const cards = favs
      .map(
        (f) => `<div class="card" data-fav-key="${esc(f.key)}">
      <div class="wrong-head">
        <div><strong>${esc(f.examTitle)}</strong> <span class="muted" style="font-size:0.8rem">${esc(
          f.favoritedAt.slice(0, 19)
        )}</span></div>
        <div class="wrong-item-actions">
          <button type="button" class="btn danger" data-remove-fav="${esc(f.key)}">移除</button>
        </div>
      </div>
      <p class="stem" style="margin:0.4rem 0;font-size:0.95rem">${f.question.stem || esc(f.question.stemText)}</p>
    </div>`
      )
      .join("");
    app.innerHTML =
      renderHeader("favorites") +
      `<div id="main" class="fav-page">
      <div class="wrong-head">
        <h2 style="margin:0;font-size:1.1rem">试题收藏 <span class="muted">共 ${favs.length} 题</span></h2>
        <div class="btn-row" style="margin:0;gap:0.5rem">
          <button type="button" class="btn btn-primary" id="btn-fav-practice" ${favs.length ? "" : "disabled"}>练一遍</button>
          <button type="button" class="btn danger" id="btn-clear-favs" ${favs.length ? "" : "disabled"}>清空</button>
        </div>
      </div>
      <p class="hint" style="margin:0.75rem 0">与错题本不同：收藏不随答对清除；题目按原卷去重。点击「练一遍」将随机顺序练全部收藏题，不记试卷列表。</p>
      ${
        favs.length
          ? cards
          : '<p class="empty">还没有收藏。在答题页或交卷后详情中点击「收藏本题」.</p>'
      }
    </div>`;
    bindNav();
    bindFavorites();
    return;
  }

  if (view.v === "history") {
    const rows = loadAnswerHistory();
    const sessionKindLabel = (sk: ExamRecord["sessionKind"] | null) => {
      if (!sk) return "整卷";
      if (sk === "random") return "随机练习";
      if (sk === "wrongDrill") return "错题强化";
      if (sk === "favoriteRun") return "收藏练习";
      return "—";
    };
    const table = rows
      .map((r) => {
        const when = esc(r.completedAt.slice(0, 19).replace("T", " "));
        return `<tr class="history-row">
          <td data-label="试卷">${esc(r.title)}</td>
          <td data-label="类型"><span class="history-kind">${esc(sessionKindLabel(r.sessionKind))}</span></td>
          <td data-label="得分">${r.earnedAuto} / ${r.maxAuto}</td>
          <td data-label="题数">${r.leafCount}</td>
          <td data-label="用时">${esc(formatDurationMs(r.elapsedMs))}</td>
          <td data-label="完成时间" class="history-when">${when}</td>
        </tr>`;
      })
      .join("");
    app.innerHTML =
      renderHeader("history") +
      `<div id="main" class="history-page">
      <div class="wrong-head">
        <h2 style="margin:0;font-size:1.1rem">答题记录 <span class="muted">共 ${rows.length} 次</span></h2>
        <button type="button" class="btn danger" id="btn-clear-history" ${rows.length ? "" : "disabled"}>清空</button>
      </div>
      <p class="hint" style="margin:0.75rem 0">每次<strong>交卷</strong>后自动记一条（存于本机浏览器）。整卷、随机、错题、收藏练习均会记录。</p>
      ${
        rows.length
          ? `<div class="history-table-wrap"><table class="history-table">
        <thead><tr><th>试卷</th><th>类型</th><th>客观得分</th><th>题数</th><th>用时</th><th>完成时间</th></tr></thead>
        <tbody>${table}</tbody>
      </table></div>`
          : '<p class="empty">还没有记录。完成任意一份问卷并交卷后，会出现在这里。</p>'
      }
    </div>`;
    bindNav();
    bindHistory();
    return;
  }

  if (view.v === "import") {
    app.innerHTML =
      renderHeader("import") +
      `<div id="main" class="import-page">
  <p class="hint">在浏览器 F12 → <strong>Network</strong> 中打开试卷页，分别找到 <code>xe.exam.question_list</code> 与 <code>xe.exam.result.conf</code>，将<strong>完整请求 URL</strong> 粘贴到下面；在任一接口请求的 <strong>Request Headers</strong> 中复制 <strong>Cookie</strong> 整段。导入会写入本项目的 <code>data/exams</code> 与 <code>public/exams</code>。仅本机 <code>npm run dev</code> / <code>npm run preview</code> 时可用，勿在公网未授权环境暴露本页。</p>
  <form id="form-import" class="import-form" autocomplete="off">
    <label class="import-label" for="imp-ql">question_list URL <span class="muted">(题目)</span></label>
    <input id="imp-ql" class="import-input" name="questionListUrl" type="url" inputmode="url" required placeholder="https://.../xe.exam.question_list/..." />
    <label class="import-label" for="imp-cf">result.conf URL <span class="muted">(试卷名)</span></label>
    <input id="imp-cf" class="import-input" name="confUrl" type="url" inputmode="url" placeholder="https://.../xe.exam.result.conf/1.0.0?..." />
    <label class="import-check"><input name="noFetchName" type="checkbox" /> 不拉取试卷名称（只导入题目，可不填 result.conf）</label>
    <div class="import-label import-label-row">
      <label for="imp-ck">Cookie <span class="muted">(勿发给别人)</span></label>
      <button type="button" class="import-clear-cookie" id="btn-clear-cookie" title="清除本机已保存的 Cookie">清除已保存</button>
    </div>
    <p class="hint import-cookie-hint">已保存的 Cookie 仅存在当前浏览器、仅本机导入用；换浏览器或点「清除」后需重新粘贴。</p>
    <textarea id="imp-ck" class="import-textarea" name="cookie" rows="4" required placeholder="从请求头里整段复制，或先成功导入一次后会自动记住"></textarea>
    <label class="import-check"><input name="saveRaw" type="checkbox" /> 同时保存题目原始 JSON 到 <code>data/sources</code></label>
    <label class="import-label" for="imp-module">归入模块 <span class="muted">(可选)</span></label>
    <select id="imp-module" name="moduleId" class="import-input import-select-module">
      <option value="">自动：按问卷名称与 <code>exam-modules.json</code> 关键词归类</option>
    </select>
    <p class="hint" style="font-size:0.8rem;margin:0.25rem 0 0.5rem 0">指定后优先进入该模块，不受名称关键词影响；id 与 <code>public/exam-modules.json</code> 中一致。</p>
    <div class="import-actions">
      <button type="submit" class="btn btn-primary btn-tap" id="btn-do-import">开始导入</button>
    </div>
  </form>
  <div id="import-status" class="import-status" hidden></div>
</div>`;
    bindNav();
    bindImport();
    return;
  }

  if (view.v === "quiz") {
    const ex = view.exam;
    const slides = buildQuizSlides(ex);
    if (!slides.length) {
      app.innerHTML =
        renderHeader("list") +
        `<div id="main" class="empty">该试卷没有题目。 <button type="button" class="btn" data-go="list">返回</button></div>`;
      bindNav();
      return;
    }
    const idx = Math.max(0, Math.min(view.pageIndex, Math.max(0, slides.length - 1)));
    const page = slides[idx];
    if (!page?.path) {
      app.innerHTML =
        renderHeader("list") +
        `<div id="main" class="empty">当前试卷题目索引异常。 <button type="button" class="btn" data-go="list">返回</button></div>`;
      bindNav();
      return;
    }
    const qResolved = resolveLeafQuestion(ex, page.path, page.q);
    if (!qResolved) {
      app.innerHTML =
        renderHeader("list") +
        `<div id="main" class="empty">无法加载本题数据（path ${esc(page.path)}）。 <button type="button" class="btn" data-go="list">返回</button></div>`;
      bindNav();
      return;
    }
    const selected = new Set(view.answers[page.path] || []);
    const matBlock = page.materialHtml
      ? `<div class="card material-bar"><p class="material-tag">材料</p><div class="stem content material-scroll">${page.materialHtml}</div></div>`
      : "";
    const questionCard = renderQuestionDo(qResolved, page.path, page.label, selected);
    const total = slides.length;
    const cur = idx + 1;
    const pct = (cur / total) * 100;
    const isFirst = idx === 0;
    const isLast = idx === total - 1;
    const full = ex.scoring?.fromQuestions?.totalConfiguredScore ?? "—";
    const cRef = getCanonicalQuestionRef(ex, page.path, qResolved);
    const favOn = isFavoriteKey(cRef.key);
    app.innerHTML =
      renderHeader("list") +
      `<div class="quiz-page">
        <div class="quiz-top">
          <h2 class="quiz-title">${esc(ex.title)}</h2>
          <p class="quiz-progress-txt">第 <strong>${cur}</strong> / <strong>${total}</strong> 题 · 卷面满分 ${full} 分</p>
          <p class="quiz-timer-line" title="自进入本题卷起累计">用时 <span id="quiz-timer-el" class="quiz-timer-mono">${esc(
            formatDurationMs(Date.now() - view.startedAtMs)
          )}</span></p>
          <div class="progress-line" role="progressbar" aria-valuenow="${cur}" aria-valuemin="1" aria-valuemax="${total}">
            <div class="progress-fill" style="width:${pct}%"></div>
          </div>
          <div class="quiz-top-actions">
            <button type="button" class="btn link-back" data-go="list">← 返回首页</button>
            <button type="button" class="btn-fav" id="btn-quiz-fav"><span class="btn-fav-inner">${favOn ? "★ 已收藏" : "☆ 收藏本题"}</span></button>
          </div>
        </div>
        <div class="quiz-scroll">
          ${matBlock}
          ${questionCard}
        </div>
        <div class="quiz-pager">
          <button type="button" class="btn btn-tap" id="btn-quiz-prev" ${isFirst ? "disabled" : ""}>上一题</button>
          <div class="pager-spacer"></div>
          <button type="button" class="btn btn-tap btn-ghost" id="btn-quiz-next" style="${
            isLast ? "display:none" : ""
          }">下一题</button>
          <button type="button" class="btn btn-tap btn-primary" id="btn-submit-quiz" style="${
            isLast ? "" : "display:none"
          }">交卷</button>
        </div>
      </div>`;
    bindNav();
    bindQuizPager();
    bindQuizTimer();
    return;
  }

  if (view.v === "result") {
    const { exam: ex, answers, graded, elapsedMs } = view;
    const body = buildResultBody(ex, graded, answers);
    const passHint =
      ex.scoring?.exam?.passScore != null
        ? ` · 及格线 ${ex.scoring.exam.passScore} 分`
        : "";
    app.innerHTML =
      renderHeader("list") +
      `<div id="main" class="result-main">
      <div class="score-hero">
        <div class="num">${graded.earnedAuto}</div>
        <div class="sub">自动判分得分 / 可自动判分满分：${graded.earnedAuto} / ${graded.maxAuto}</div>
        <div class="sub">试卷配置总分：${graded.fullConfigured} 分${passHint}</div>
        <div class="result-duration">本次用时 <strong>${esc(formatDurationMs(elapsedMs))}</strong></div>
        <p class="hint" style="margin:0.75rem 0 0 0">客观题已自动比对；无选项题型未计分。错题已写入错题本。可在答题详情中点击「收藏本题」。</p>
      </div>
      <div class="btn-row" style="margin-top:0">
        <button type="button" class="btn" id="btn-back-list">回首页</button>
        <button type="button" class="btn btn-primary" id="btn-retry">再答一次</button>
        <button type="button" class="btn" data-go="favorites">试题收藏 ${favBadge()}</button>
        <button type="button" class="btn" data-go="wrong">去错题本 ${wrBadge()}</button>
      </div>
      <h3 style="font-size:1rem;margin:1.5rem 0 0.6rem 0">答题详情</h3>
      ${body}
    </div>`;
    bindNav();
    bindResult();
    return;
  }

  if (view.v === "edit") {
    const eid = view.examId;
    editExamCache = null;
    app.innerHTML =
      renderHeader("list") +
      `<div id="main"><p class="muted">加载中…</p></div>`;
    bindNav();
    try {
      const ex = await loadExamMerged(eid, fetchExamFromNetwork);
      editExamCache = ex;
      const hint = hasLocalOverride(eid)
        ? "名称若已在本机保存，列表会显示「已本地修改」。可点「恢复导入文件」恢复为原始 JSON 中的名称。"
        : "仅修改显示用的试卷名称；题目内容仍以导入的 JSON 为准。保存后写入本机浏览器，并可导出覆盖 <code>public/exams</code> 下文件。";
      app.innerHTML =
        renderHeader("list") +
        `<div id="main" class="edit-page">
        <p class="hint">${hint}</p>
        <div class="edit-toolbar">
          <button type="button" class="btn btn-tap" data-go="list">← 返回题库</button>
        </div>
        <div id="edit-main">${buildTitleEditHtml(ex)}</div>
        <div class="edit-footer btn-row" style="margin-top:1rem">
          <button type="button" class="btn btn-primary btn-tap" id="btn-save-edit">保存名称</button>
          <button type="button" class="btn btn-tap" id="btn-export-edit">导出 JSON</button>
          <button type="button" class="btn danger btn-tap" id="btn-reset-edit">恢复导入文件</button>
        </div>
      </div>`;
      bindNav();
      bindEdit();
    } catch (err) {
      app.innerHTML =
        renderHeader("list") +
        `<div id="main" class="empty">${esc((err as Error).message)} <button type="button" class="btn" data-go="list">返回</button></div>`;
      bindNav();
    }
    return;
  }
}

void render().catch(() => {});
