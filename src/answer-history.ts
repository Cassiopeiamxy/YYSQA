import type { ExamRecord } from "./types";

const LS_KEY = "yysqa_answer_history_v1";
const MAX = 500;

export interface AnswerHistoryEntry {
  id: string;
  examId: string;
  title: string;
  completedAt: string;
  earnedAuto: number;
  maxAuto: number;
  fullConfigured: number;
  elapsedMs: number;
  leafCount: number;
  sessionKind: ExamRecord["sessionKind"] | null;
}

export function loadAnswerHistory(): AnswerHistoryEntry[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as AnswerHistoryEntry[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveList(list: AnswerHistoryEntry[]) {
  localStorage.setItem(LS_KEY, JSON.stringify(list.slice(0, MAX)));
}

/** 交卷时写入一条（本机 localStorage，含随机/错题/收藏组卷） */
export function recordAnswerAttempt(args: {
  examId: string;
  title: string;
  earnedAuto: number;
  maxAuto: number;
  fullConfigured: number;
  elapsedMs: number;
  leafCount: number;
  sessionKind: ExamRecord["sessionKind"] | null;
}): void {
  const id = `h_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const completedAt = new Date().toISOString();
  const entry: AnswerHistoryEntry = { id, completedAt, ...args };
  const list = loadAnswerHistory();
  list.unshift(entry);
  saveList(list);
}

export function clearAnswerHistory(): void {
  localStorage.removeItem(LS_KEY);
}
