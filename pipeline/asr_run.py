# -*- coding: utf-8 -*-
"""ASR 引擎调用器（对应技术文档 B 篇）：读 asr_engine.json -> 跑适配器 -> schema 校验 -> 降级链。

用法: python asr_run.py --audio in.wav --out transcript.json
选择文件(与脚本同目录 asr_engine.json): {"engine": "qwen3-asr" | "faster-whisper"}
"""
import argparse, json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
PY = sys.executable
DEFAULT_CHAIN = ["qwen3-asr", "faster-whisper"]
ADAPTERS = {
    "qwen3-asr": [PY, os.path.join(HERE, "asr_qwen3.py")],
    "faster-whisper": [PY, os.path.join(HERE, "asr_whisper.py")],
}


def log(m):
    print(f"[asr_run] {m}", file=sys.stderr, flush=True)


def validate(path, audio_dur=None):
    d = json.load(open(path, encoding="utf-8"))
    segs = d.get("segments")
    if not isinstance(segs, list) or not segs:
        raise ValueError("no segments")
    last = -1.0
    for s in segs:
        st, en, tx = float(s["start"]), float(s["end"]), str(s.get("text", ""))
        if not tx.strip():
            raise ValueError("empty segment text")
        if st < last - 0.05:
            raise ValueError("segments not ascending")
        if en < st:
            raise ValueError("segment end < start")
        last = st
    if audio_dur and segs[-1]["end"] > audio_dur + 5:
        raise ValueError("coverage exceeds audio duration +5s")
    if not str(d.get("text", "")).strip():
        raise ValueError("empty full text")
    return d


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    sel = os.path.join(HERE, "asr_engine.json")
    primary = None
    if os.path.exists(sel):
        primary = json.load(open(sel, encoding="utf-8")).get("engine")
        log(f"selected engine: {primary}")
    chain = []
    if primary:
        chain.append(primary)
    chain += [e for e in DEFAULT_CHAIN if e != primary]
    log("fallback chain: " + " -> ".join(chain))

    errors = []
    for i, eng in enumerate(chain):
        if eng not in ADAPTERS:
            errors.append(f"{eng}: unknown engine")
            continue
        tmp_out = args.out + f".{eng}.tmp"
        cmd = ADAPTERS[eng] + ["--audio", args.audio, "--out", tmp_out]
        log(f"[{i+1}/{len(chain)}] running {eng}")
        try:
            r = subprocess.run(cmd, stderr=subprocess.PIPE)
            if r.returncode != 0:
                errors.append(f"{eng}: exit {r.returncode}: "
                              + r.stderr.decode("utf-8", "replace")[-1200:])
                log(errors[-1])
                continue
            try:
                d = validate(tmp_out)
            except Exception as ve:
                errors.append(f"{eng}: schema invalid: {ve}")
                log(errors[-1])
                continue
            d.setdefault("engine", eng)
            json.dump(d, open(args.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            try:
                os.remove(tmp_out)
            except OSError:
                pass
            log(f"success via {eng}: {len(d['segments'])} segments, timestamps={d.get('timestamps')}")
            return 0
        except Exception as e:
            errors.append(f"{eng}: {type(e).__name__}: {e}")
            log(errors[-1])
    print("ALL ASR ENGINES FAILED:\n" + "\n".join(errors), file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
