# -*- coding: utf-8 -*-
"""ASR 适配器：本地 faster-whisper（ctranslate2，RTX 5060 CUDA float16 / CPU int8 兜底）。

用法: python asr_whisper.py --audio in.wav --out transcript.json [--model medium] [--device auto]
输出统一 schema；时间戳 real（词级段）。
"""
import argparse, json, os, sys, time, wave

HERE = os.path.dirname(os.path.abspath(__file__))
# 让 ctranslate2 找到 pip 装的 CUDA 12 运行库（Blackwell 需要 CUDA12.8+）
SP = os.path.join(HERE, ".venv", "Lib", "site-packages", "nvidia")
if os.path.isdir(SP):
    for sub in ("cublas/bin", "cudnn/bin", "cuda-nvrtc/bin"):
        d = os.path.abspath(os.path.join(SP, sub))
        if os.path.isdir(d):
            os.add_dll_directory(d)
            os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
os.environ.setdefault("HF_HOME", os.path.join(HERE, "models", "hf-cache"))


def log(m):
    print(f"[whisper] {m}", file=sys.stderr, flush=True)


def die(m, code=1):
    log("ERROR: " + str(m)); sys.exit(code)


def load_wav_f32(path):
    import numpy as np
    with wave.open(path, "rb") as w:
        ch, sw, sr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
        raw = w.readframes(n)
    if sw != 2:
        die(f"expect 16-bit PCM, got {sw * 8}-bit")
    a = np.frombuffer(raw, dtype=np.int16).astype("float32") / 32768.0
    if ch > 1:
        a = a.reshape(-1, ch).mean(axis=1)
    return a, sr


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default=os.environ.get("WHISPER_MODEL", "medium"))
    ap.add_argument("--device", default="auto")
    args = ap.parse_args()
    if not os.path.exists(args.audio):
        die(f"audio not found: {args.audio}")

    audio, sr = load_wav_f32(args.audio)
    log(f"audio {len(audio)/sr:.1f}s @ {sr}Hz")
    from faster_whisper import WhisperModel

    attempts = []
    if args.device in ("auto", "cuda"):
        attempts += [("cuda", "float16"), ("cuda", "int8_float16")]
    attempts.append(("cpu", "int8"))

    model = None
    used = None
    for device, ct in attempts:
        try:
            t0 = time.time()
            model = WhisperModel(args.model, device=device, compute_type=ct)
            used = (device, ct)
            log(f"model {args.model} loaded on {device}/{ct} in {time.time()-t0:.0f}s")
            break
        except Exception as e:
            log(f"{device}/{ct} unavailable: {type(e).__name__}: {str(e)[:200]}")
    if model is None:
        die("all whisper backends failed")

    t0 = time.time()
    segs, info = model.transcribe(audio, language="zh", beam_size=5, vad_filter=True)
    segments = []
    for s in segs:
        segments.append({"start": round(float(s.start), 3),
                         "end": round(float(s.end), 3),
                         "text": s.text.strip()})
    out = {
        "engine": f"faster-whisper-{args.model}-{used[0]}",
        "offline": True,
        "language": getattr(info, "language", "zh"),
        "timestamps": "real",
        "text": "\n".join(s["text"] for s in segments),
        "segments": segments,
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    log(f"done {time.time()-t0:.1f}s -> {args.out} ({len(segments)} segments)")


if __name__ == "__main__":
    main()
