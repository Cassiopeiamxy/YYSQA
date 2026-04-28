import type { ExamQuestion } from "./types";

/** 深拷贝题目快照；避免 JSON.stringify(undefined) 导致 JSON.parse 报「undefined is not valid JSON」 */
export function cloneQuestionSnapshot(q: ExamQuestion | null | undefined): ExamQuestion {
  if (q == null || typeof q !== "object") {
    throw new Error("题目数据缺失或损坏");
  }
  try {
    return JSON.parse(JSON.stringify(q)) as ExamQuestion;
  } catch {
    throw new Error("题目无法序列化（可能含异常字段）");
  }
}
