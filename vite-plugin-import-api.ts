import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Plugin, ResolvedConfig } from "vite";

const __dirname = dirname(fileURLToPath(import.meta.url));
const importExamHref = pathToFileURL(join(__dirname, "scripts", "import-exam.mjs")).href;

/** 与 `import.meta.env.BASE_URL` + `api/import` 一致，保证 dev/preview/非根 base 时路径对齐 */
function apiImportPathname(base: string): string {
  const b = base.endsWith("/") ? base : `${base}/`;
  try {
    return new URL("api/import", "http://vite.local" + b).pathname;
  } catch {
    return "/api/import";
  }
}

function readJsonBody(req: IncomingMessage, maxBytes = 1_000_000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on("data", (ch: Buffer) => {
      n += ch.length;
      if (n > maxBytes) {
        reject(new Error("请求体过大"));
        return;
      }
      chunks.push(ch);
    });
    req.on("end", () => {
      try {
        const t = Buffer.concat(chunks).toString("utf8").trim();
        if (!t) {
          resolve({});
          return;
        }
        const o = JSON.parse(t) as Record<string, unknown>;
        resolve(o);
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, code: number, data: object) {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(data));
}

function requestPathname(req: IncomingMessage): string {
  const raw = req.url || "/";
  try {
    return new URL(raw, "http://localhost").pathname;
  } catch {
    return raw.split("?")[0] || "/";
  }
}

function createImportApiHandler(expectedPath: string) {
  return function importApiHandler(
    req: IncomingMessage,
    res: ServerResponse,
    next: (err?: unknown) => void
  ) {
    if (req.method !== "POST") {
      return next();
    }
    const pathname = requestPathname(req);
    if (pathname !== expectedPath) {
      return next();
    }
    void (async () => {
      try {
        const { runOnlineImport } = await import(importExamHref);
        const body = await readJsonBody(req);
        const questionListUrl = String(body.questionListUrl ?? "");
        const confUrl = String(body.confUrl ?? "");
        const cookie = String(body.cookie ?? "");
        const noFetchName = Boolean(body.noFetchName);
        const saveRaw = Boolean(body.saveRaw);
        const ex = body.examId;
        const idOpt =
          ex == null || (typeof ex === "string" && ex.trim() === "")
            ? null
            : String(ex).trim();
        const modRaw = body.moduleId;
        const moduleId =
          modRaw == null || (typeof modRaw === "string" && modRaw.trim() === "")
            ? null
            : String(modRaw).trim();
        const record = await runOnlineImport({
          questionListUrl,
          confUrl,
          cookie,
          noFetchName,
          saveRaw,
          examId: idOpt,
          moduleId
        });
        sendJson(res, 200, {
          ok: true,
          id: record.id,
          title: record.title
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        sendJson(res, 400, { ok: false, error: msg });
      }
    })();
  };
}

export function importApiPlugin(): Plugin {
  let config: ResolvedConfig | null = null;
  return {
    name: "yysqa-import-api",
    enforce: "pre",
    configResolved(c) {
      config = c;
    },
    configureServer(server) {
      const c = config;
      if (!c) return;
      const expected = apiImportPathname(c.base);
      server.middlewares.use(createImportApiHandler(expected));
    },
    configurePreviewServer(server) {
      const c = config;
      if (!c) return;
      const expected = apiImportPathname(c.base);
      server.middlewares.use(createImportApiHandler(expected));
    }
  };
}
