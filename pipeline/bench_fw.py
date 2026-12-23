# -*- coding: utf-8 -*-
"""faster-whisper medium 在 RTX 5060 上的基准测试，结果写 UTF-8 JSON。"""
import os, sys, time, json, wave

os.environ["HF_ENDPOINT"] = "https://hf-mirror.com"
os.environ["HF_HOME"] = r"D:\meeting-pipeline\models\hf-cache"
SP = os.path.join(os.path.dirname(sys.executable), "..", "Lib", "site-packages", "nvidia")
for sub in ("cublas/bin", "cudnn/bin", "cuda-nvrtc/bin"):
    d = os.path.abspath(os.path.join(SP, sub))
    if os.path.isdir(d):
        os.add_dll_directory(d)
        os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")

import numpy as np

def load_wav_f32(path):
    with wave.open(path, "rb") as w:
        ch, sw, sr = w.getnchannels(), w.getsampwidth(), w.getframerate()
        raw = w.readframes(w.getnframes())
    a = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if ch > 1:
        a = a.reshape(-1, ch).mean(axis=1)
    return a, sr

from faster_whisper import WhisperModel

result = {"model": "medium", "clips": []}
t0 = time.time()
model = WhisperModel("medium", device="cuda", compute_type="float16")
result["load_s"] = round(time.time() - t0, 1)

for path in [r"C:\Users\gyz\AppData\Local\Temp\bench_zh_60.wav",
             r"C:\Users\gyz\AppData\Local\Temp\bench_zh_5m.wav"]:
    audio, sr = load_wav_f32(path)
    dur = len(audio) / sr
    t1 = time.time()
    segs, info = model.transcribe(audio, language="zh", beam_size=5, vad_filter=True)
    out = [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text} for s in segs]
    el = time.time() - t1
    full = "".join(s["text"] for s in out)
    result["clips"].append({
        "file": os.path.basename(path), "duration_s": round(dur, 1),
        "elapsed_s": round(el, 1), "rtf": round(el / dur, 3), "speed_x": round(dur / el, 1),
        "n_segments": len(out), "first_seg": out[0] if out else None,
        "head_text": full[:200],
    })

with open(r"D:\meeting-pipeline\bench_fw_result.json", "w", encoding="utf-8") as f:
    json.dump(result, f, ensure_ascii=False, indent=2)
print("done")
