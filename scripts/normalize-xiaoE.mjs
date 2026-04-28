/**
 * Normalize 小鹅通 H5 考试 / 题目接口返回为统一结构，供本地问卷系统使用。
 * 支持：question_list 根级或 data.question_list，以及 type=6 材料题 child_info 递归。
 *
 * 题型参考（与接口常见约定一致，若不一致会在导入时以原始 type 字符串保留）:
 * 0 单选, 1 多选, 2 简答, 3 判断, 4 填空, 5 不定项, 6 材料/阅读
 */

const TYPE_MAP = {
  0: "single",
  1: "multi",
  2: "text",
  3: "judge",
  4: "fill",
  5: "indefinite",
  6: "material"
};

function stripHtmlToText(s) {
  if (s == null) return "";
  const str = String(s);
  return str
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getStem(q) {
  return q.content ?? q.title ?? q.question ?? q.stem ?? q.topic ?? "";
}

function getDescrib(q) {
  return q.describ ?? q.describe ?? "";
}

function getAnalysis(q) {
  return q.analysis ?? q.parse ?? q.explain ?? "";
}

function getCorrectAnswerString(q) {
  return q.correct_answer ?? q.correctAnswer ?? q.answer ?? q.right_answer ?? "";
}

/** 接口里 correct_answer 常见为嵌套二维数组，如 [[ "op_xxx" ]] */
function flattenCorrectAnswer(val) {
  if (val == null) return [];
  if (typeof val === "string") {
    return val
      .split(/[,，;；\s|]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  if (Array.isArray(val)) {
    const out = [];
    for (const item of val) {
      if (Array.isArray(item)) out.push(...flattenCorrectAnswer(item));
      else if (item != null && item !== "") out.push(String(item).trim());
    }
    return out;
  }
  return [String(val)];
}

function getOptionList(q) {
  const list = q.option_list ?? q.option ?? q.options ?? q.optionList;
  return Array.isArray(list) ? list : [];
}

/**
 * 从 option / option_list 构建选项，并与 correct_answer、answerType 等对齐
 */
function optionsFromList(optionList, q) {
  const fromAnswer = new Set(flattenCorrectAnswer(getCorrectAnswerString(q)));

  if (!Array.isArray(optionList) || !optionList.length) {
    const onlyIds = [...fromAnswer];
    return { options: [], correctIds: onlyIds };
  }

  const options = optionList.map((o, i) => {
    const id = o.id != null ? String(o.id) : o.key != null ? String(o.key) : String.fromCharCode(65 + i);
    const text = o.content ?? o.text ?? o.title ?? o.describ ?? "";
    const at = o.answerType;
    let isCorrect =
      at === 0 ||
      at === "0" ||
      o.is_correct === true ||
      o.isRight === 1 ||
      o.isRight === "1" ||
      o.correct === 1;
    if (!isCorrect && fromAnswer.size > 0) isCorrect = fromAnswer.has(id);
    return {
      id,
      text,
      textPlain: stripHtmlToText(text),
      isCorrect: Boolean(isCorrect)
    };
  });

  let correctIds = options.filter((o) => o.isCorrect).map((o) => o.id);
  if (correctIds.length === 0 && fromAnswer.size > 0) {
    correctIds = [...fromAnswer];
  }

  return {
    options: options.map(({ id, text, textPlain, isCorrect }) => ({ id, text, textPlain, isCorrect })),
    correctIds
  };
}

function mapType(t) {
  if (t === null || t === undefined) return "unknown";
  const n = Number(t);
  if (!Number.isNaN(n) && TYPE_MAP[n]) return TYPE_MAP[n];
  return String(t);
}

function toFiniteNumber(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** 本题配置分值（答对可得的满分），用于后续计分 */
function getQuestionScore(q) {
  return toFiniteNumber(
    q.question_score ?? q.questionScore ?? q.item_score ?? q.score_value ?? q.topic_score
  );
}

/** 多选漏选等规则，接口常为 JSON 字符串 */
function parseOmitScore(raw) {
  if (raw == null || raw === "") return null;
  if (Array.isArray(raw) || (typeof raw === "object" && raw !== null)) return raw;
  if (typeof raw === "string") {
    const t = raw.trim();
    if (t === "" || t === "[]") return [];
    try {
      return JSON.parse(t);
    } catch {
      return raw;
    }
  }
  return raw;
}

/**
 * 从 data 根上取试卷总分、及格分等（若接口未返回则为 null）
 */
export function extractExamScoringMeta(raw) {
  const d = raw?.data ?? raw;
  if (!d || typeof d !== "object") {
    return { fullScore: null, passScore: null };
  }
  const tryKeys = (names) => {
    for (const k of names) {
      const v = toFiniteNumber(d[k]);
      if (v != null) return v;
    }
    return null;
  };
  return {
    fullScore: tryKeys([
      "full_score",
      "exam_total_score",
      "total_score",
      "paper_score",
      "exam_score",
      "score_total",
      "uexam_total_score"
    ]),
    passScore: tryKeys(["pass_score", "passing_score", "qualified_score", "pass_line_score", "qualified_line"])
  };
}

/**
 * 汇总各「叶子题」分值（材料题只计子题），供与 exam 层 fullScore 对照
 */
export function aggregateScoringFromQuestions(questions) {
  let leafCount = 0;
  let totalConfigured = 0;
  const walk = (list) => {
    for (const q of list) {
      if (Array.isArray(q.children) && q.children.length) {
        walk(q.children);
      } else {
        leafCount += 1;
        if (typeof q.questionScore === "number") {
          totalConfigured += q.questionScore;
        }
      }
    }
  };
  walk(questions);
  return { leafQuestionCount: leafCount, totalConfiguredScore: totalConfigured };
}

function normalizeOne(q, index) {
  const id = q.id ?? q.question_id ?? q.bank_question_id ?? `q_${index}`;
  const typeRaw = q.type ?? q.question_type;
  const type = mapType(typeRaw);
  const stem = getStem(q) || getDescrib(q);
  const stemText = stripHtmlToText(stem) || stripHtmlToText(getDescrib(q));
  const optionList = getOptionList(q);
  const { options, correctIds } = optionsFromList(optionList, q);
  const analysis = getAnalysis(q);
  const caRaw = getCorrectAnswerString(q);
  let correctAnswer = null;
  if (typeof caRaw === "string" && String(caRaw).trim()) {
    correctAnswer = String(caRaw).trim();
  } else if (Array.isArray(caRaw) && caRaw.length) {
    const flat = flattenCorrectAnswer(caRaw);
    correctAnswer = flat.length === 1 ? flat[0] : flat;
  } else if (caRaw != null && caRaw !== "" && typeof caRaw !== "object") {
    correctAnswer = String(caRaw);
  }

  const sort = toFiniteNumber(q.sort);
  const questionScore = getQuestionScore(q);
  const omitScoreRule = parseOmitScore(q.omit_score);
  const disorderMatch = toFiniteNumber(q.disorder_match);

  const base = {
    id: String(id),
    type,
    typeRaw: typeRaw != null ? typeRaw : null,
    sort: sort != null ? sort : null,
    stem,
    stemText,
    options,
    correctIds,
    correctAnswer,
    analysis,
    questionScore,
    omitScoreRule,
    disorderMatch: disorderMatch != null ? disorderMatch : null,
    isMaterial: type === "material" || String(q.is_material_question) === "1" || q.is_material_question === 1
  };

  const childInfo = q.child_info ?? q.children ?? q.sub_questions;
  if (Array.isArray(childInfo) && childInfo.length) {
    base.children = childInfo.map((c, j) => normalizeOne(c, `${index}_${j}`));
  }

  return base;
}

/**
 * 从整段接口 JSON 提取题目数组
 */
export function extractQuestionList(raw) {
  if (!raw || typeof raw !== "object") return [];
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw.question_list)) return raw.question_list;
  if (raw.data && typeof raw.data === "object") {
    const d = raw.data;
    if (Array.isArray(d.question_list)) return d.question_list;
    if (Array.isArray(d.list)) return d.list;
  }
  if (Array.isArray(raw.list)) return raw.list;
  return [];
}

export function extractMeta(raw) {
  const d = raw?.data ?? raw;
  const title =
    d?.title ??
    d?.exam_title ??
    d?.name ??
    d?.uexam_name ??
    d?.content_title ??
    "";
  return { title: title || "未命名试卷" };
}

export function normalizeExamPayload(raw) {
  const list = extractQuestionList(raw);
  const meta = extractMeta(raw);
  const questions = list.map((q, i) => normalizeOne(q, i));
  const exam = extractExamScoringMeta(raw);
  const fromQuestions = aggregateScoringFromQuestions(questions);
  const scoring = { exam, fromQuestions };
  return { meta, questions, scoring };
}
