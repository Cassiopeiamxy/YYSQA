#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Export the 历年真题 module to a PDF with questions, answers, analysis, and images."""

from __future__ import annotations

import html
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

from reportlab.lib.enums import TA_JUSTIFY
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Image, KeepTogether, Paragraph, SimpleDocTemplate, Spacer

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT / "public"
EXAMS_DIR = PUBLIC_DIR / "exams"
INDEX_FILE = EXAMS_DIR / "index.json"
OUT_PDF = ROOT / "历年真题题目答案与解析.pdf"
MODULE_ID = "sim"

FONT_CANDIDATES = [
    (Path(r"C:\Windows\Fonts\msyh.ttc"), 0),
    (Path(r"C:\Windows\Fonts\msyhbd.ttc"), 0),
    (Path(r"C:\Windows\Fonts\simsun.ttc"), 0),
    (Path(r"C:\Windows\Fonts\simhei.ttf"), None),
]


class RichHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.items: list[tuple[str, Any]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() == "br":
            self.items.append(("text", "\n"))
            return
        if tag.lower() != "img":
            return
        attr = {k.lower(): v or "" for k, v in attrs}
        src = html.unescape(attr.get("src", "")).strip()
        if src:
            self.items.append(("img", src))

    def handle_data(self, data: str) -> None:
        if data:
            self.items.append(("text", data))


def register_cjk_font() -> str:
    for path, sub_idx in FONT_CANDIDATES:
        if not path.is_file():
            continue
        try:
            if sub_idx is None:
                pdfmetrics.registerFont(TTFont("ExamCJK", str(path)))
            else:
                pdfmetrics.registerFont(TTFont("ExamCJK", str(path), subfontIndex=sub_idx))
            return "ExamCJK"
        except Exception:
            continue
    print("ERROR: No usable CJK font found. Install Microsoft YaHei or SimSun.", file=sys.stderr)
    sys.exit(1)


def clean_text(value: str) -> str:
    value = html.unescape(value or "")
    value = re.sub(r"[ \t\f\v]+", " ", value)
    value = re.sub(r"\n{3,}", "\n\n", value)
    return value.strip()


def para_text(value: str) -> str:
    value = escape(clean_text(value))
    return value.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "<br/>")


def strip_html(value: str) -> str:
    parser = RichHTMLParser()
    parser.feed(value or "")
    return clean_text("".join(str(v) for kind, v in parser.items if kind == "text"))


def image_path_from_src(src: str) -> Path | None:
    if not src or re.match(r"^https?://", src, re.I):
        return None
    rel = src.split("?", 1)[0].split("#", 1)[0].lstrip("/")
    path = (PUBLIC_DIR / rel).resolve()
    try:
        path.relative_to(PUBLIC_DIR.resolve())
    except ValueError:
        return None
    return path if path.is_file() else None


def append_image(story: list[Any], src: str, max_width: float, max_height: float) -> None:
    path = image_path_from_src(src)
    if not path:
        return
    try:
        img = Image(str(path))
        scale = min(max_width / img.imageWidth, max_height / img.imageHeight, 1.0)
        img.drawWidth = img.imageWidth * scale
        img.drawHeight = img.imageHeight * scale
        story.append(img)
        story.append(Spacer(1, 0.12 * cm))
    except Exception as exc:
        story.append(Paragraph(para_text(f"[图片无法写入 PDF: {path.name} - {exc}]"), STY_BODY))


def append_rich_html(story: list[Any], label: str, raw_html: str, max_width: float) -> None:
    parser = RichHTMLParser()
    parser.feed(raw_html or "")
    text_buf: list[str] = []

    def flush() -> None:
        text = clean_text("".join(text_buf))
        text_buf.clear()
        if text:
            prefix = f"{label}：" if label else ""
            story.append(Paragraph(para_text(prefix + text), STY_BODY))

    if label and not parser.items:
        story.append(Paragraph(para_text(f"{label}："), STY_BODY))
        return

    first_text = True
    for kind, value in parser.items:
        if kind == "text":
            text_buf.append(str(value))
            continue
        flush()
        if label and first_text:
            story.append(Paragraph(para_text(f"{label}："), STY_BODY))
        first_text = False
        append_image(story, str(value), max_width=max_width, max_height=12 * cm)
    flush()


def walk_questions(q: dict[str, Any], material_html: str = ""):
    children = q.get("children") or []
    stem_html = q.get("stem") or q.get("stemText") or ""
    next_material = material_html
    if children:
        next_material = f"{material_html}<br/>{stem_html}" if material_html else stem_html
        for child in children:
            yield from walk_questions(child, next_material)
    else:
        yield material_html, q


def correct_labels(q: dict[str, Any]) -> str:
    opts = q.get("options") or []
    letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    parts: list[str] = []
    for i, opt in enumerate(opts):
        if opt.get("isCorrect"):
            label = letters[i] if i < len(letters) else str(i + 1)
            text = strip_html(opt.get("textPlain") or opt.get("text") or "")
            parts.append(f"{label}. {text}")
    if parts:
        return "；".join(parts)

    ids = set(q.get("correctIds") or [])
    for i, opt in enumerate(opts):
        if opt.get("id") in ids:
            label = letters[i] if i < len(letters) else str(i + 1)
            text = strip_html(opt.get("textPlain") or opt.get("text") or "")
            parts.append(f"{label}. {text}")
    return "；".join(parts) if parts else "（未标注）"


def load_sim_exam_files() -> list[Path]:
    index = json.loads(INDEX_FILE.read_text(encoding="utf-8"))
    files: list[Path] = []
    for row in index.get("exams") or []:
        if row.get("moduleId") != MODULE_ID:
            continue
        exam_id = row.get("id")
        if not exam_id:
            continue
        fpath = EXAMS_DIR / f"{exam_id}.json"
        if fpath.is_file():
            files.append(fpath)
    return files


def build_styles(font: str) -> None:
    global STY_BODY
    global STY_H1
    global STY_H2
    global STY_LABEL
    global STY_TITLE

    styles = getSampleStyleSheet()
    base = styles["Normal"]
    STY_TITLE = ParagraphStyle("TitleCJK", parent=base, fontName=font, fontSize=18, leading=23, spaceAfter=12)
    STY_H1 = ParagraphStyle("ExamTitle", parent=base, fontName=font, fontSize=14, leading=18, spaceAfter=8, spaceBefore=16)
    STY_H2 = ParagraphStyle("QuestionTitle", parent=base, fontName=font, fontSize=11, leading=15, spaceAfter=6, spaceBefore=10)
    STY_BODY = ParagraphStyle(
        "BodyCJK",
        parent=base,
        fontName=font,
        fontSize=9.5,
        leading=13.5,
        alignment=TA_JUSTIFY,
        spaceAfter=4,
    )
    STY_LABEL = ParagraphStyle("LabelCJK", parent=STY_BODY, fontName=font, textColor=0x333333)


def main() -> None:
    font = register_cjk_font()
    build_styles(font)

    files = load_sim_exam_files()
    if not files:
        print("No 历年真题 exam JSON files found.", file=sys.stderr)
        sys.exit(1)

    doc = SimpleDocTemplate(
        str(OUT_PDF),
        pagesize=A4,
        leftMargin=1.7 * cm,
        rightMargin=1.7 * cm,
        topMargin=1.6 * cm,
        bottomMargin=1.6 * cm,
        title="历年真题题目答案与解析",
    )
    usable_width = A4[0] - doc.leftMargin - doc.rightMargin
    story: list[Any] = [
        Paragraph(para_text("历年真题题目、答案与解析"), STY_TITLE),
        Paragraph(para_text(f"共 {len(files)} 套试卷。内容包含题目、选项、正确答案、解析和题目图片。"), STY_BODY),
        Spacer(1, 0.35 * cm),
    ]

    global_idx = 0
    for fpath in files:
        data = json.loads(fpath.read_text(encoding="utf-8"))
        title = (data.get("title") or fpath.stem).strip()
        story.append(Paragraph(para_text(f"试卷：{title}"), STY_H1))

        local_i = 0
        for q in data.get("questions") or []:
            for material_html, leaf in walk_questions(q):
                local_i += 1
                global_idx += 1
                block: list[Any] = [
                    Paragraph(para_text(f"第 {local_i} 题（总序号 {global_idx}）"), STY_H2)
                ]
                if material_html:
                    append_rich_html(block, "材料", material_html, usable_width)

                append_rich_html(block, "题目", leaf.get("stem") or leaf.get("stemText") or "", usable_width)

                letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
                for i, opt in enumerate(leaf.get("options") or []):
                    label = letters[i] if i < len(letters) else str(i + 1)
                    mark = " ✓" if opt.get("isCorrect") else ""
                    append_rich_html(block, f"{label}.{mark}", opt.get("text") or opt.get("textPlain") or "", usable_width)

                qtype = leaf.get("type") or ""
                block.append(Paragraph(para_text(f"题型：{qtype}    正确答案：{correct_labels(leaf)}"), STY_BODY))
                analysis = leaf.get("analysis") or ""
                if analysis:
                    append_rich_html(block, "解析", analysis, usable_width)
                block.append(Spacer(1, 0.16 * cm))
                story.append(KeepTogether(block[:2]))
                story.extend(block[2:])

    doc.build(story)
    print(f"Wrote {OUT_PDF} ({len(files)} exams, {global_idx} questions)")


STY_TITLE: ParagraphStyle
STY_H1: ParagraphStyle
STY_H2: ParagraphStyle
STY_BODY: ParagraphStyle
STY_LABEL: ParagraphStyle


if __name__ == "__main__":
    main()
