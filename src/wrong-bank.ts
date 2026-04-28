import type { ExamQuestion } from "./types";
import { cloneQuestionSnapshot } from "./question-clone";

const LS_KEY = "yysqa_wrong_v1";

export interface WrongItem {
  key: string;
  examId: string;
  examTitle: string;
  questionPath: string;
  question: ExamQuestion;
  lastWrongAt: string;
}

export function wrongItemKey(examId: string, questionPath: string): string {
  return `${examId}::${questionPath}`;
}

export function loadWrongList(): WrongItem[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as WrongItem[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveList(list: WrongItem[]) {
  localStorage.setItem(LS_KEY, JSON.stringify(list));
}

/** 合并错题：同一试卷同一题只保留一条，重复答题只更新最后错题时间与题目快照 */
export function mergeWrongs(
  items: { examId: string; examTitle: string; questionPath: string; q: ExamQuestion }[]
): void {
  if (!items.length) return;
  const map = new Map(loadWrongList().map((x) => [x.key, x] as const));
  const now = new Date().toISOString();
  for (const it of items) {
    const key = wrongItemKey(it.examId, it.questionPath);
    const qSnap = cloneQuestionSnapshot(it.q);
    if (map.has(key)) {
      const prev = map.get(key)!;
      map.set(key, {
        ...prev,
        question: qSnap,
        examTitle: it.examTitle,
        lastWrongAt: now
      });
    } else {
      map.set(key, {
        key,
        examId: it.examId,
        examTitle: it.examTitle,
        questionPath: it.questionPath,
        question: qSnap,
        lastWrongAt: now
      });
    }
  }
  const next = [...map.values()].sort((a, b) => b.lastWrongAt.localeCompare(a.lastWrongAt));
  saveList(next);
}

export function removeWrong(key: string): void {
  saveList(loadWrongList().filter((x) => x.key !== key));
}

export function clearAllWrongs(): void {
  localStorage.removeItem(LS_KEY);
}
