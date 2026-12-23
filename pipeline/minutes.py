# -*- coding: utf-8 -*-
"""后处理⑤：规则式会议纪要。

用法: python minutes.py corrected.json out.md
议程切分：真实时间戳按段间隙>=60s；估算时间戳按字数块退化为等分块。
要点抽取：含决议/待办/待议关键词的句子分类标注。
"""
import json, re, sys

GAP_SEC = 60
CHARS_PER_BLOCK = 1200

KW_DECISION = ["决定", "决议", "确定", "通过", "批准", "结论是", "最终", "拍板", "确认"]
KW_TODO = ["待办", "需要", "接下来", "下一步", "负责", "跟进", "落实", "安排", "计划", "todo", "TODO",
           "要做", "得做", "着手", "推进", "完成"]
KW_PENDING = ["待议", "待定", "后续讨论", "下次", "存疑", "暂时没有", "还不确定", "再讨论", "进一步确认"]


def split_sentences(text):
    parts = re.split(r"(?<=[。！？；\n!?;])", text)
    return [p.strip() for p in parts if p and p.strip()]


def agenda_blocks(segs, ts_mode):
    if ts_mode == "real":
        blocks, cur, prev_end = [], [], None
        for s in segs:
            if prev_end is not None and s["start"] - prev_end >= GAP_SEC and cur:
                blocks.append(cur); cur = []
            cur.append(s)
            prev_end = s["end"]
        if cur:
            blocks.append(cur)
    else:
        # 等分块（估算时间戳不可信用于停顿切分）
        blocks, cur, n = [], [], 0
        for s in segs:
            cur.append(s); n += len(s["text"])
            if n >= CHARS_PER_BLOCK:
                blocks.append(cur); cur, n = [], 0
        if cur:
            blocks.append(cur)
    return blocks


def classify(sent):
    tags = []
    if any(k in sent for k in KW_DECISION):
        tags.append("决议")
    if any(k in sent for k in KW_TODO):
        tags.append("待办")
    if any(k in sent for k in KW_PENDING):
        tags.append("待议")
    return tags


def mmss(t):
    t = int(float(t))
    return f"{t // 60:02d}:{t % 60:02d}"


def main():
    src, dst = sys.argv[1], sys.argv[2]
    d = json.load(open(src, encoding="utf-8"))
    segs = d["segments"]
    blocks = agenda_blocks(segs, d.get("timestamps", "real"))

    decisions, todos, pendings = [], [], []
    md = ["# 会议纪要", "",
          f"- 转写引擎：{d.get('engine', 'unknown')}",
          f"- 时间戳：{d.get('timestamps', 'unknown')}",
          f"- 时长约：{mmss(segs[-1]['end']) if segs else '00:00'}", ""]
    md.append("## 议程与要点")
    md.append("")
    for bi, block in enumerate(blocks, 1):
        t0 = block[0]["start"]
        full = "".join(s["text"] for s in block)
        md.append(f"### {bi}. [{mmss(t0)}] 议程 {bi}")
        md.append("")
        sents = split_sentences(full)
        highlights = 0
        for sent in sents:
            tags = classify(sent)
            for tg in tags:
                if tg == "决议":
                    decisions.append(sent)
                elif tg == "待办":
                    todos.append(sent)
                else:
                    pendings.append(sent)
            if tags:
                md.append(f"- 【{'/'.join(tags)}】{sent}")
                highlights += 1
        if highlights == 0:
            # 取前两句作为本段概述
            for sent in sents[:2]:
                md.append(f"- {sent}")
        md.append("")

    md.append("## 决议事项")
    md.append("")
    md += [f"- {x}" for x in decisions] or ["- （未识别到明确决议）"]
    md.append("")
    md.append("## 待办事项")
    md.append("")
    md += [f"- {x}" for x in todos] or ["- （未识别到明确待办）"]
    md.append("")
    md.append("## 待议事项")
    md.append("")
    md += [f"- {x}" for x in pendings] or ["- （未识别到待议内容）"]
    md.append("")

    with open(dst, "w", encoding="utf-8") as f:
        f.write("\n".join(md))
    print(f"[minutes] {len(blocks)} agenda blocks, "
          f"{len(decisions)} decisions / {len(todos)} todos / {len(pendings)} pending -> {dst}",
          file=sys.stderr)


if __name__ == "__main__":
    main()
