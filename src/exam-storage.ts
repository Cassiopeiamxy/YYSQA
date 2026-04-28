import type { ExamRecord } from "./types";

const PREFIX = "yysqa_exam_override_";

function key(id: string) {
  return PREFIX + id;
}

export async function loadExamMerged(id: string, fetcher: (id: string) => Promise<ExamRecord>): Promise<ExamRecord> {
  const base = await fetcher(id);
  try {
    const raw = localStorage.getItem(key(id));
    if (raw) {
      const o = JSON.parse(raw) as ExamRecord;
      if (o && o.id === id && Array.isArray(o.questions)) return o;
    }
  } catch {
    // ignore
  }
  return base;
}

export function saveExamOverride(exam: ExamRecord): void {
  localStorage.setItem(key(exam.id), JSON.stringify(exam));
}

export function clearExamOverride(id: string): void {
  localStorage.removeItem(key(id));
}

export function hasLocalOverride(id: string): boolean {
  return Boolean(localStorage.getItem(key(id)));
}

/** 用于模块归类：优先本机已改「试卷名称」 */
export function getMergedTitleSync(id: string, indexTitle: string): string {
  try {
    const raw = localStorage.getItem(key(id));
    if (raw) {
      const o = JSON.parse(raw) as ExamRecord;
      if (o && typeof o.title === "string" && o.title.trim()) return o.title.trim();
    }
  } catch {
    // ignore
  }
  return (indexTitle || "").trim() || "未命名试卷";
}

export function exportExamFile(exam: ExamRecord) {
  const blob = new Blob([JSON.stringify(exam, null, 2)], { type: "application/json;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  const safe = (exam.title || "exam").replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, "_").slice(0, 60) || "exam";
  a.download = `${safe}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function esc(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 仅试卷名称编辑区 */
export function buildTitleEditHtml(ex: ExamRecord): string {
  return `<div class="edit-field">
    <label class="edit-label">试卷名称
      <input type="text" id="edit-exam-title" class="edit-input" value="${esc(ex.title)}" maxlength="200" placeholder="显示在列表与答题页标题" />
    </label>
  </div>`;
}

export function applyTitleFromForm(root: ParentNode, base: ExamRecord): ExamRecord {
  const ex = JSON.parse(JSON.stringify(base)) as ExamRecord;
  const titleEl = root.querySelector("#edit-exam-title") as HTMLInputElement | null;
  if (titleEl) ex.title = titleEl.value.trim() || ex.title;
  return ex;
}
