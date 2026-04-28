import type { ExamQuestion, ExamRecord, Graded, LineResult } from "./types";

const AUTO = new Set(["single", "multi", "judge", "indefinite", "fill"]);

export function isAutoScorable(q: ExamQuestion): boolean {
  if (q.children?.length) {
    return q.children.some((c) => isAutoScorable(c));
  }
  if (!AUTO.has(q.type)) return false;
  return (q.options?.length ?? 0) > 0;
}

export function scoreQuestion(q: ExamQuestion, selected: Set<string>): boolean | null {
  if (q.children?.length) return null;
  const correct = new Set(q.correctIds);
  if (q.type === "judge" || q.type === "single") {
    if (selected.size !== 1) return false;
    const [one] = [...selected];
    return correct.size === 1 && correct.has(one);
  }
  if (q.type === "multi" || q.type === "indefinite" || q.type === "fill") {
    if (selected.size !== correct.size) return false;
    for (const id of selected) {
      if (!correct.has(id)) return false;
    }
    return true;
  }
  return null;
}

export function flattenLeafQuestions(questions: ExamQuestion[]): { path: string; q: ExamQuestion }[] {
  const out: { path: string; q: ExamQuestion }[] = [];
  for (const q of questions) {
    if (q == null || typeof q !== "object") continue;
    if (q.children && q.children.length > 0) {
      for (const c of q.children) {
        if (c == null || typeof c !== "object") continue;
        out.push({ path: `${q.id}/${c.id}`, q: c });
      }
    } else {
      out.push({ path: q.id, q });
    }
  }
  return out;
}

/** 一屏一题：每道叶子题一页；材料子题在上方重复展示材料区 */
export interface QuizSlide {
  path: string;
  q: ExamQuestion;
  label: string;
  materialHtml: string | null;
}

/**
 * slide / gradedLine 上的题目引用异常时，先用 raw（须为对象），否则按 path 从试卷回填。
 */
export function resolveLeafQuestion(ex: ExamRecord, path: string, raw: unknown): ExamQuestion | null {
  if (raw != null && typeof raw === "object") {
    return raw as ExamQuestion;
  }
  return getQuestionByLeafPath(ex, path);
}

/** 按叶子 path 从试卷还原题目（单题 id，或 `材料id/子题id`）。 */
export function getQuestionByLeafPath(ex: ExamRecord, path: string): ExamQuestion | null {
  if (!path) return null;
  const slash = path.indexOf("/");
  if (slash < 0) {
    const top = ex.questions.find((t) => t != null && typeof t === "object" && t.id === path);
    return top ?? null;
  }
  const tid = path.slice(0, slash);
  const cid = path.slice(slash + 1);
  const top = ex.questions.find((t) => t != null && typeof t === "object" && t.id === tid);
  const ch = top?.children?.find((c) => c != null && typeof c === "object" && c.id === cid);
  return ch ?? null;
}

export function buildQuizSlides(ex: ExamRecord): QuizSlide[] {
  const out: QuizSlide[] = [];
  let n = 0;
  for (const top of ex.questions) {
    if (top == null || typeof top !== "object") continue;
    if (top.children?.length) {
      const mat = top.stem || top.stemText || null;
      for (const c of top.children) {
        if (c == null || typeof c !== "object") continue;
        n += 1;
        out.push({ path: `${top.id}/${c.id}`, q: c, label: String(n), materialHtml: mat || null });
      }
    } else {
      n += 1;
      out.push({ path: top.id, q: top, label: String(n), materialHtml: null });
    }
  }
  return out;
}

function pointsForQuestion(q: ExamQuestion): number {
  const p = q.questionScore;
  return typeof p === "number" && !Number.isNaN(p) ? p : 0;
}

export function gradeExam(exam: ExamRecord, answers: Record<string, string[]>): Graded {
  const lines: LineResult[] = [];
  let earnedAuto = 0;
  let maxAuto = 0;
  const wrongObjectives: Graded["wrongObjectives"] = [];

  for (const { path, q } of flattenLeafQuestions(exam.questions)) {
    const max = pointsForQuestion(q);
    if (!isAutoScorable(q)) {
      lines.push({ path, q, correct: null, earned: 0, max });
      continue;
    }
    maxAuto += max;
    const selected = new Set(answers[path] || []);
    const ok = scoreQuestion(q, selected);
    const correct = ok === true;
    const earned = correct ? max : 0;
    if (ok === true) earnedAuto += max;
    lines.push({ path, q, correct, earned, max });
    if (ok === false) {
      const ref = exam.sourceRefs?.[path];
      wrongObjectives.push({
        examId: ref?.examId ?? exam.id,
        examTitle: ref?.examTitle ?? exam.title,
        questionPath: ref?.questionPath ?? path,
        q: JSON.parse(JSON.stringify(q)) as ExamQuestion
      });
    }
  }

  return {
    lines,
    earnedAuto,
    maxAuto,
    fullConfigured: exam.scoring?.fromQuestions?.totalConfiguredScore ?? 0,
    wrongObjectives
  };
}
