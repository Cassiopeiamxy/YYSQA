import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { localizeExamImages } from "./image-localizer.mjs";

test("downloads remote question images and rewrites src to public-local paths", async () => {
  const root = await mkdtemp(join(tmpdir(), "yysqa-images-"));
  const calls = [];
  try {
    const exam = {
      id: "exam_1",
      questions: [
        {
          stem:
            '<p>A</p><p><img src="https://cdn.example.com/a/table.png?sign=1" width="300"/></p>',
          stemText: "A",
          options: [
            {
              id: "op1",
              text: '<img alt="same" src="https://cdn.example.com/a/table.png?sign=1"/>',
              textPlain: "",
              isCorrect: true
            }
          ],
          analysis: '<p><img src="/already-local.png"/></p>',
          children: []
        }
      ]
    };

    const next = await localizeExamImages(exam, {
      publicDir: root,
      fetchImage: async (url) => {
        calls.push(url);
        return { bytes: Buffer.from("image-bytes"), contentType: "image/png" };
      }
    });

    assert.equal(calls.length, 1);
    assert.match(next.questions[0].stem, /src="exam-images\/exam_1\/[a-f0-9]{16}\.png"/);
    assert.match(next.questions[0].options[0].text, /src="exam-images\/exam_1\/[a-f0-9]{16}\.png"/);
    assert.equal(next.questions[0].analysis, '<p><img src="/already-local.png"/></p>');

    const src = next.questions[0].stem.match(/src="([^"]+)"/)?.[1];
    assert.ok(src);
    assert.equal(await readFile(join(root, src), "utf8"), "image-bytes");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
