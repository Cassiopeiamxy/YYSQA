import type { ExamIndex, ExamIndexEntry } from "./types";
import { publicAsset } from "./public-url";

export interface ExamModuleRule {
  id: string;
  label: string;
  /** 问卷名称包含任一关键词即归入本模块；前面的规则优先。历年真题用 defaultModuleId 兜底 */
  keywords: string[];
}

export interface ExamModulesConfig {
  version: number;
  defaultModuleId: string;
  modules: ExamModuleRule[];
}

const DEFAULT_CONFIG: ExamModulesConfig = {
  version: 1,
  defaultModuleId: "sim",
  modules: [
    { id: "chapter", label: "跟章练习", keywords: ["跟章", "章节", "章测", "单元", "分章"] },
    { id: "basic", label: "基础知识", keywords: ["基础", "公基", "综合知识", "知识要点"] },
    { id: "skill", label: "职业技能", keywords: ["职业", "技能", "实务", "操作", "应用"] },
    {
      id: "sprint",
      label: "考前冲刺",
      /** 「考前冲刺」整词优先于「基础」等前缀，避免「基础知识考前冲刺」误入基础知识 */
      keywords: ["考前冲刺", "冲刺", "密卷", "预测", "押题", "考前", "模拟考场"]
    },
    { id: "sim", label: "历年真题", keywords: [] }
  ]
};

export async function loadModuleConfig(): Promise<ExamModulesConfig> {
  try {
    const r = await fetch(publicAsset("exam-modules.json"), { cache: "no-store" });
    if (r.ok) {
      const j = (await r.json()) as ExamModulesConfig;
      if (j?.modules?.length) {
        return j;
      }
    }
  } catch {
    // use default
  }
  return { ...DEFAULT_CONFIG, modules: DEFAULT_CONFIG.modules.map((m) => ({ ...m, keywords: [...m.keywords] })) };
}

export function matchModuleForTitle(title: string, config: ExamModulesConfig): string {
  const raw = title || "";
  if (raw.includes("考前冲刺")) {
    const sprint = config.modules.find((m) => m.id === "sprint" || m.label === "考前冲刺");
    if (sprint) return sprint.id;
  }
  const t = raw.toLowerCase();
  const def = config.defaultModuleId;
  for (const m of config.modules) {
    if (m.id === def) continue;
    if (!m.keywords?.length) continue;
    for (const kw of m.keywords) {
      if (kw && t.includes(String(kw).toLowerCase())) {
        return m.id;
      }
    }
  }
  return def;
}

export function getModuleLabel(id: string, config: ExamModulesConfig): string {
  return config.modules.find((m) => m.id === id)?.label || id;
}

export function validModuleIds(config: ExamModulesConfig): Set<string> {
  return new Set(config.modules.map((m) => m.id));
}

export function groupExamsByModule(
  idx: ExamIndex,
  config: ExamModulesConfig,
  getTitle: (e: ExamIndexEntry) => string
): Map<string, ExamIndexEntry[]> {
  const order = config.modules.map((m) => m.id);
  const validIds = validModuleIds(config);
  const map = new Map<string, ExamIndexEntry[]>();
  for (const id of order) {
    if (!map.has(id)) map.set(id, []);
  }
  for (const e of idx.exams || []) {
    const title = getTitle(e);
    const fromImport = e.moduleId && validIds.has(e.moduleId) ? e.moduleId : null;
    const mid = fromImport ?? matchModuleForTitle(title, config);
    if (!map.has(mid)) map.set(mid, []);
    map.get(mid)!.push(e);
  }
  return map;
}

export function getExamIdSetForModule(moduleId: string, groups: Map<string, ExamIndexEntry[]>): Set<string> {
  return new Set((groups.get(moduleId) || []).map((e) => e.id));
}
