# -*- coding: utf-8 -*-
"""后处理③：逐组同音错别字纠正（可选）。

用法: python correct.py transcript.json corrected.json
- 输入/输出均为统一转写 JSON（segments 不变长，仅逐段改 text）
- 后端：本地 llama.cpp server（HTTP），默认 Qwen3.5-4B Q4_K_M，Vulkan 按需启停
- 无模型/服务不可用时直接透传原文（步骤可选，不阻塞流水线）
- 防退化护栏：非标点字数缩水>3% / 膨胀>2.2x / 连续重复 -> 回退原文
"""
import json, os, re, subprocess, sys, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
LLAMA_DIR = os.environ.get("LLAMA_DIR", r"D:\AI-Models\qwen3-asr\llama")
LLAMA_SERVER = os.path.join(LLAMA_DIR, "llama-server.exe")
CORRECT_GGUF = os.environ.get(
    "CORRECT_GGUF",
    r"D:\AI-Models\lmstudio\lmstudio-community\unsloth__Qwen3.5-4B-GGUF\Qwen3.5-4B-Q4_K_M.gguf")
PORT = int(os.environ.get("CORRECT_PORT", "8138"))
BASE = f"http://127.0.0.1:{PORT}"
GROUP_CHARS = 400
CREATE_NEW_PROCESS_GROUP = 0x00000200

PROMPT = (
    "你是中文会议转写稿校对器。输入是语音识别出的文本，只允许修正明显的同音错别字、"
    "专有名词错误和断句标点，严禁增删信息、严禁改写、严禁输出解释。"
    "拿不准的地方保持原样。直接输出修正后的文本本身，不要任何前缀或引号。\n\n原文：\n"
)


def log(m):
    print(f"[correct] {m}", file=sys.stderr, flush=True)


def cjk_len(s):
    return len(re.sub(r"[\s，。、；：？！,.;:?!\"'“”‘’（）()【】\[\]\-—…·]", "", s))


def degenerated(new, old):
    if cjk_len(new) < cjk_len(old) * 0.97:
        return "shrink"
    if len(new) > len(old) * 2.2:
        return "bloat"
    if re.search(r"(.{2,4})\1{4,}", new):
        return "loop"
    return None


def http_chat(text, timeout=180):
    payload = {
        "model": "corrector",
        "messages": [
            {"role": "system", "content": "你是严格的中文转写稿校对器，只输出校对后的文本。"},
            {"role": "user", "content": PROMPT + text},
        ],
        "temperature": 0.1, "max_tokens": int(len(text) * 2.2) + 128,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    req = urllib.request.Request(
        BASE + "/v1/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        d = json.loads(r.read().decode("utf-8"))
    out = d["choices"][0]["message"]["content"].strip()
    out = re.sub(r"^(修正后文本|校对后文本|文本)[：:]\s*", "", out)
    return out.strip("\"'“” \n")


def health():
    try:
        with urllib.request.urlopen(BASE + "/health", timeout=3) as r:
            return json.loads(r.read()).get("status") == "ok"
    except Exception:
        return False


def start_server():
    if health():
        return None
    if not (os.path.exists(LLAMA_SERVER) and os.path.exists(CORRECT_GGUF)):
        log("corrector model/server unavailable -> passthrough")
        return "passthrough"
    logf = open(os.path.join(HERE, "correct-server.log"), "ab")
    proc = subprocess.Popen(
        [LLAMA_SERVER, "-m", CORRECT_GGUF, "-ngl", "99", "-c", "4096",
         "--host", "127.0.0.1", "--port", str(PORT)],
        stdout=logf, stderr=subprocess.STDOUT,
        creationflags=CREATE_NEW_PROCESS_GROUP)
    t0 = time.time()
    while time.time() - t0 < 240:
        if health():
            log("corrector server ready")
            return proc
        time.sleep(2)
    proc.kill()
    log("corrector server timeout -> passthrough")
    return "passthrough"


def main():
    src, dst = sys.argv[1], sys.argv[2]
    data = json.load(open(src, encoding="utf-8"))
    segs = data["segments"]

    # 纠错默认关闭（避免每次冷启动文本模型的开销）；MEETING_ENABLE_CORRECT=1 时开启
    if os.environ.get("MEETING_ENABLE_CORRECT") != "1":
        out = dict(data)
        out["correction"] = {"enabled": False}
        json.dump(out, open(dst, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        log("disabled (set MEETING_ENABLE_CORRECT=1 to enable) -> passthrough")
        return

    # 按字符聚合成组，记录每组覆盖的 segment 下标
    groups, cur, idxs = [], [], []
    n = 0
    for i, s in enumerate(segs):
        cur.append(s["text"]); idxs.append(i); n += len(s["text"])
        if n >= GROUP_CHARS:
            groups.append(("".join(cur), idxs)); cur, idxs, n = [], [], 0
    if cur:
        groups.append(("".join(cur), idxs))
    if groups and len(groups[0][0]) < 20 and len(groups) == 1:
        pass  # 短录音也成组

    proc = start_server()
    corrected = [s["text"] for s in segs]
    if proc == "passthrough":
        stats = {"changed": 0, "rollback": 0}
    else:
        stats = {"changed": 0, "rollback": 0}
        try:
            for gi, (text, idxs_) in enumerate(groups):
                try:
                    new = http_chat(text)
                    reason = degenerated(new, text)
                    if reason:
                        stats["rollback"] += 1
                        log(f"group {gi+1}/{len(groups)} rollback ({reason})")
                        continue
                    if new and new != text:
                        stats["changed"] += 1
                    # 按比例摊分回各段（无词级对齐：组内各段保留原文本不可行时，
                    # 统一将整组结果放在首段、其余段置空会破坏时间轴；因此采用字符比例切分）
                    _distribute(new, idxs_, corrected)
                except Exception as e:
                    stats["rollback"] += 1
                    log(f"group {gi+1} failed: {type(e).__name__}: {str(e)[:160]}")
        finally:
            if proc is not None:
                try:
                    proc.terminate(); proc.wait(timeout=10)
                except Exception:
                    proc.kill()

    out = dict(data)
    out["correction"] = stats
    out["segments"] = [dict(s, text=corrected[i]) for i, s in enumerate(segs) if corrected[i].strip() or True]
    # 合并空文本段（防止切分产生空段）
    merged = []
    for s in out["segments"]:
        t = s["text"].strip()
        if not t:
            continue
        if merged and merged[-1]["end"] >= s["start"]:
            merged[-1]["end"] = s["end"]; merged[-1]["text"] += t
        else:
            merged.append(dict(s, text=t))
    out["segments"] = merged
    out["text"] = "\n".join(s["text"] for s in merged)
    json.dump(out, open(dst, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    log(f"done {stats} -> {dst}")


def _distribute(group_text, idxs, corrected):
    """将组校对文本按原段字符数比例切回各段。"""
    orig_lens = [max(1, len(corrected[i])) for i in idxs]
    total = sum(orig_lens)
    pos = 0
    for k, i in enumerate(idxs):
        if k == len(idxs) - 1:
            corrected[i] = group_text[pos:]
        else:
            take = round(len(group_text) * orig_lens[k] / total)
            corrected[i] = group_text[pos:pos + take]
            pos += take


if __name__ == "__main__":
    main()
