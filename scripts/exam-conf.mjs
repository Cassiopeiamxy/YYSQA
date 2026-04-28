/**
 * 小鹅通 xe.exam.result.conf 响应中解析「问卷/试卷显示名称」
 */

/**
 * @param {unknown} raw
 * @returns {string}
 */
export function extractTitleFromExamResultConf(raw) {
  if (!raw || typeof raw !== "object") return "";
  const d = /** @type {Record<string, unknown>} */ (raw).data ?? raw;
  if (!d || typeof d !== "object") return "";
  const obj = /** @type {Record<string, unknown>} */ (d);

  const tryObj = (o) => {
    if (!o || typeof o !== "object") return "";
    const x = /** @type {Record<string, unknown>} */ (o);
    const keys = [
      "title",
      "exam_title",
      "exam_name",
      "name",
      "uexam_name",
      "paper_title",
      "content_title",
      "examTitle"
    ];
    for (const k of keys) {
      const v = x[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  };

  let t = tryObj(obj);
  if (t) return t;

  const nested = ["exam_info", "exam", "uexam", "paper", "config"];
  for (const k of nested) {
    t = tryObj(obj[k]);
    if (t) return t;
  }
  return "";
}

/**
 * 由 question_list 同款域名与 query 中的 exam_id、app_id 拼 result.conf
 * @param {string} questionListUrl
 * @returns {string | null}
 */
export function resultConfUrlFromQuestionListUrl(questionListUrl) {
  try {
    const u = new URL(questionListUrl);
    if (!/question_list/i.test(u.pathname)) return null;
    const examId = u.searchParams.get("exam_id");
    const appId = u.searchParams.get("app_id");
    if (!examId || !appId) return null;
    return `${u.origin}/xe.exam.result.conf/1.0.0?exam_id=${encodeURIComponent(examId)}&app_id=${encodeURIComponent(appId)}`;
  } catch {
    return null;
  }
}
