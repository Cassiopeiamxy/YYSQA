export interface ExamOption {
  id: string;
  text: string;
  textPlain: string;
  isCorrect: boolean;
}

export interface ExamQuestion {
  id: string;
  type: string;
  typeRaw: number | string | null;
  sort: number | null;
  stem: string;
  stemText: string;
  options: ExamOption[];
  correctIds: string[];
  correctAnswer: string | string[] | null;
  analysis: string;
  questionScore: number | null;
  omitScoreRule: unknown;
  disorderMatch: number | null;
  isMaterial: boolean;
  children?: ExamQuestion[];
}

export interface ScoringInfo {
  exam: { fullScore: number | null; passScore: number | null };
  fromQuestions: { leafQuestionCount: number; totalConfiguredScore: number };
}

export type SessionKind = "random" | "wrongDrill" | "favoriteRun";

export interface ExamSourceRef {
  examId: string;
  examTitle: string;
  questionPath: string;
}

export interface ExamRecord {
  id: string;
  title: string;
  sourceUrl: string | null;
  /** xe.exam.result.conf 地址（与 sourceUrl 的 question_list 成对，便于溯源） */
  sourceConfUrl?: string | null;
  sourceNote: string;
  importedAt: string;
  questions: ExamQuestion[];
  scoring: ScoringInfo;
  _stats: {
    questionCount: number;
    leafQuestionCount: number;
    totalConfiguredScore: number;
  };
  /** 临时组卷：随机/错题/收藏练，不写入试卷 index */
  sessionKind?: SessionKind | null;
  /** 组卷中 path（如 s0）→ 原卷题目定位，供错题与收藏落库 */
  sourceRefs?: Record<string, ExamSourceRef> | null;
  /** 导入时指定；首页归类优先于按名称关键词 */
  moduleId?: string | null;
}

export interface ExamIndexEntry {
  id: string;
  title: string;
  importedAt: string;
  path: string;
  /** 与试卷 JSON 一致；缺省时按 exam-modules 规则按名称归类 */
  moduleId?: string | null;
}

export interface ExamIndex {
  exams: ExamIndexEntry[];
}

export interface LineResult {
  path: string;
  q: ExamQuestion;
  correct: boolean | null;
  earned: number;
  max: number;
}

export interface Graded {
  lines: LineResult[];
  earnedAuto: number;
  maxAuto: number;
  fullConfigured: number;
  wrongObjectives: { examId: string; examTitle: string; questionPath: string; q: ExamQuestion }[];
}
