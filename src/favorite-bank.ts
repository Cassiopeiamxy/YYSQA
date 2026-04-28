import type { ExamQuestion } from "./types";
import { cloneQuestionSnapshot } from "./question-clone";
import { wrongItemKey } from "./wrong-bank";

const LS_KEY = "yysqa_favorite_v1";

export interface FavoriteItem {
  key: string;
  examId: string;
  examTitle: string;
  questionPath: string;
  question: ExamQuestion;
  favoritedAt: string;
}

export function loadFavoriteList(): FavoriteItem[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as FavoriteItem[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveList(list: FavoriteItem[]) {
  localStorage.setItem(LS_KEY, JSON.stringify(list));
}

export function isFavoriteKey(key: string): boolean {
  return loadFavoriteList().some((x) => x.key === key);
}

export function upsertFavorite(it: Omit<FavoriteItem, "favoritedAt" | "key"> & { key: string }): void {
  const list = loadFavoriteList();
  const now = new Date().toISOString();
  const qSnap = cloneQuestionSnapshot(it.question);
  const next: FavoriteItem = {
    key: it.key,
    examId: it.examId,
    examTitle: it.examTitle,
    questionPath: it.questionPath,
    question: qSnap,
    favoritedAt: now
  };
  const rest = list.filter((x) => x.key !== it.key);
  rest.push(next);
  rest.sort((a, b) => b.favoritedAt.localeCompare(a.favoritedAt));
  saveList(rest);
}

export function removeFavorite(key: string): void {
  saveList(loadFavoriteList().filter((x) => x.key !== key));
}

export function toggleFavorite(args: {
  examId: string;
  examTitle: string;
  questionPath: string;
  q: ExamQuestion;
}): boolean {
  const key = wrongItemKey(args.examId, args.questionPath);
  if (isFavoriteKey(key)) {
    removeFavorite(key);
    return false;
  }
  upsertFavorite({
    key,
    examId: args.examId,
    examTitle: args.examTitle,
    questionPath: args.questionPath,
    question: args.q
  });
  return true;
}

export function clearAllFavorites(): void {
  localStorage.removeItem(LS_KEY);
}
