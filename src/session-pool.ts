import type { ExamIndex, ExamQuestion, ExamRecord, ExamSourceRef, SessionKind } from "./types";
import { flattenLeafQuestions } from "./score";

export interface LeafWithSource {
  q: ExamQuestion;
  source: ExamSourceRef;
}

function shuffleInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

export interface CollectPoolOpts {
  /** 仅这些试卷 id；不传则全库 */
  examIdFilter?: Set<string> | null;
}

/** 拉取 index 中全部（或按筛选）试卷的所有叶子题（去重：同 key 只保留一条） */
export async function collectAllLeafSources(
  idx: ExamIndex,
  fetchExam: (id: string) => Promise<ExamRecord>,
  opts?: CollectPoolOpts | null
): Promise<LeafWithSource[]> {
  const byKey = new Map<string, LeafWithSource>();
  for (const e of idx.exams || []) {
    if (opts?.examIdFilter && !opts.examIdFilter.has(e.id)) {
      continue;
    }
    let ex: ExamRecord;
    try {
      ex = await fetchExam(e.id);
    } catch {
      continue;
    }
    const title = ex.title || e.title;
    for (const { path, q } of flattenLeafQuestions(ex.questions)) {
      const key = `${ex.id}::${path}`;
      if (byKey.has(key)) continue;
      byKey.set(key, {
        q: JSON.parse(JSON.stringify(q)) as ExamQuestion,
        source: { examId: ex.id, examTitle: title, questionPath: path }
      });
    }
  }
  return [...byKey.values()];
}

export function pickRandomLeaves(pool: LeafWithSource[], n: number): LeafWithSource[] {
  const arr = [...pool];
  shuffleInPlace(arr);
  return arr.slice(0, Math.min(n, arr.length));
}

export function buildSessionExam(
  title: string,
  sessionKind: SessionKind,
  items: LeafWithSource[]
): ExamRecord {
  const questions: ExamQuestion[] = [];
  const sourceRefs: Record<string, ExamSourceRef> = {};
  items.forEach((it, i) => {
    const id = `s${i}`;
    const q = JSON.parse(JSON.stringify(it.q)) as ExamQuestion;
    q.id = id;
    questions.push(q);
    sourceRefs[id] = { ...it.source };
  });
  const totalConfigured = questions.reduce(
    (s, q) => s + (typeof q.questionScore === "number" && !Number.isNaN(q.questionScore) ? q.questionScore : 0),
    0
  );
  return {
    id: `__session_${sessionKind}_${Date.now()}`,
    title,
    sourceUrl: null,
    sourceNote: sessionKind,
    importedAt: new Date().toISOString(),
    questions,
    sessionKind,
    sourceRefs,
    scoring: {
      exam: { fullScore: null, passScore: null },
      fromQuestions: { leafQuestionCount: questions.length, totalConfiguredScore: totalConfigured }
    },
    _stats: {
      questionCount: questions.length,
      leafQuestionCount: questions.length,
      totalConfiguredScore: totalConfigured
    }
  };
}
