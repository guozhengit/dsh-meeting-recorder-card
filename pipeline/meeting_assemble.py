# -*- coding: utf-8 -*-
"""后处理④：统一转写 JSON -> 带时间戳的 transcript.txt（[mm:ss] 文本行）。

用法: python meeting_assemble.py transcript.json out.txt
按约 400 字符聚合段落到行，行首时间戳取该行第一段的 start。
"""
import json, sys

GROUP_CHARS = 400


def mmss(t):
    t = int(float(t))
    return f"{t // 60:02d}:{t % 60:02d}"


def main():
    src, dst = sys.argv[1], sys.argv[2]
    d = json.load(open(src, encoding="utf-8"))
    segs = d.get("segments", [])
    lines = []
    buf, buf_start, buf_len = [], None, 0
    for s in segs:
        text = s["text"].strip()
        if not text:
            continue
        if buf_start is None:
            buf_start = s["start"]
        buf.append(text)
        buf_len += len(text)
        if buf_len >= GROUP_CHARS:
            lines.append(f"[{mmss(buf_start)}] {''.join(buf)}")
            buf, buf_start, buf_len = [], None, 0
    if buf:
        lines.append(f"[{mmss(buf_start or 0)}] {''.join(buf)}")
    with open(dst, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print(f"[assemble] {len(segs)} segments -> {len(lines)} lines -> {dst}", file=sys.stderr)


if __name__ == "__main__":
    main()
