# -*- coding: utf-8 -*-
"""后处理⑥：简易 Markdown -> docx（标题/列表/正文），中文使用微软雅黑。

用法: python md2docx.py in.md out.docx
"""
import re, sys

from docx import Document
from docx.oxml.ns import qn
from docx.shared import Pt

FONT = "微软雅黑"


def set_font(run, size=None, bold=False):
    run.font.name = FONT
    run._element.rPr.rFonts.set(qn("w:eastAsia"), FONT)
    if size:
        run.font.size = Pt(size)
    run.font.bold = bold


def main():
    src, dst = sys.argv[1], sys.argv[2]
    lines = open(src, encoding="utf-8").read().splitlines()
    doc = Document()
    style = doc.styles["Normal"]
    style.font.name = FONT
    style.element.rPr.rFonts.set(qn("w:eastAsia"), FONT)
    style.font.size = Pt(11)

    for line in lines:
        line = line.rstrip()
        if not line:
            continue
        m = re.match(r"^(#{1,6})\s+(.*)$", line)
        if m:
            level = len(m.group(1))
            p = doc.add_heading(level=min(level, 4))
            r = p.add_run(m.group(2).strip())
            set_font(r, size={1: 18, 2: 15, 3: 13}.get(level, 12), bold=True)
            continue
        mb = re.match(r"^[-*]\s+(.*)$", line)
        if mb:
            p = doc.add_paragraph(style="List Bullet")
            r = p.add_run(mb.group(1).strip())
            set_font(r)
            continue
        p = doc.add_paragraph()
        r = p.add_run(line)
        set_font(r)

    doc.save(dst)
    print(f"[md2docx] -> {dst}", file=sys.stderr)


if __name__ == "__main__":
    main()
