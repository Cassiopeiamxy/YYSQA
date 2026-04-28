import type { ExamQuestion, ExamRecord } from "./types";
import { cloneQuestionSnapshot } from "./question-clone";
import { wrongItemKey } from "./wrong-bank";

export interface CanonicalQuestionRef {
  key: string;
  examId: string;
  examTitle: string;
  questionPath: string;
  q: ExamQuestion;
}

/** 收藏/错题用的稳定 key，只依赖 path 与 sourceRefs（不要求内存中有题目对象） */
export function canonicalFavoriteKey(ex: ExamRecord, path: string): string {
  const ref = ex.sourceRefs?.[path];
  if (ref) return wrongItemKey(ref.examId, ref.questionPath);
  return wrongItemKey(ex.id, path);
}

/** 错题/收藏统一用「原卷 id + 原题 path」定位；组卷 session 用 sourceRefs 还原 */
export function getCanonicalQuestionRef(ex: ExamRecord, path: string, q: ExamQuestion): CanonicalQuestionRef {
  const ref = ex.sourceRefs?.[path];
  const qSnap = cloneQuestionSnapshot(q);
  if (ref) {
    return {
      key: wrongItemKey(ref.examId, ref.questionPath),
      examId: ref.examId,
      examTitle: ref.examTitle,
      questionPath: ref.questionPath,
      q: qSnap
    };
  }
  return {
    key: wrongItemKey(ex.id, path),
    examId: ex.id,
    examTitle: ex.title,
    questionPath: path,
    q: qSnap
  };
}
