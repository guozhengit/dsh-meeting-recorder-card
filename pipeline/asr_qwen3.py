# -*- coding: utf-8 -*-
"""ASR 适配器：本地 Qwen3-ASR-1.7B（llama.cpp server，Vulkan/NVIDIA）。

用法: python asr_qwen3.py --audio in.wav --out transcript.json
约定: 成功=写出 out + 退出0；失败=stderr 原因 + 非零。
输出统一 schema: {engine, offline, language, timestamps, text, segments:[{start,end,text}]}
特性: 5 分钟分块 + 断点续传(chunks 目录) + 重叠边界去重；自动按需启停 llama-server。
"""
import argparse, base64, json, os, subprocess, sys, tempfile, time, urllib.request, urllib.error, wave

HERE = os.path.dirname(os.path.abspath(__file__))
QWEN_ROOT = os.environ.get("QWEN3_ASR_ROOT", r"D:\AI-Models\qwen3-asr")
LLAMA_SERVER = os.path.join(QWEN_ROOT, "llama", "llama-server.exe")
MODEL = os.path.join(QWEN_ROOT, "Qwen3-ASR-1.7B-Q8_0.gguf")
MMPROJ = os.path.join(QWEN_ROOT, "mmproj-Qwen3-ASR-1.7B-Q8_0.gguf")
PORT = int(os.environ.get("QWEN3_ASR_PORT", "8137"))
BASE = f"http://127.0.0.1:{PORT}"
CHUNK_SEC = int(os.environ.get("ASR_CHUNK_SEC", "300"))   # 5 分钟/块
OVERLAP_SEC = 1.0
MAX_TOKENS = 4096
CREATE_NEW_PROCESS_GROUP = 0x00000200


def log(msg):
    print(f"[qwen3-asr] {msg}", file=sys.stderr, flush=True)


def die(msg, code=1):
    log("ERROR: " + str(msg))
    sys.exit(code)


def http_json(path, payload=None, timeout=30):
    url = BASE + path
    if payload is None:
        req = urllib.request.Request(url)
    else:
        req = urllib.request.Request(
            url, data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def server_up():
    try:
        with urllib.request.urlopen(BASE + "/health", timeout=3) as r:
            return json.loads(r.read().decode("utf-8")).get("status") == "ok"
    except Exception:
        return False


def wait_ready(timeout=180):
    t0 = time.time()
    while time.time() - t0 < timeout:
        if server_up():
            return True
        time.sleep(1.5)
    return False


def ensure_server():
    """服务已在运行则复用；否则启动一个并返回子进程句柄（结束时关闭）。"""
    if server_up():
        log("reuse running llama-server")
        return None
    for p in (LLAMA_SERVER, MODEL, MMPROJ):
        if not os.path.exists(p):
            die(f"missing file: {p}")
    log(f"starting llama-server on port {PORT} (Vulkan)")
    logf = open(os.path.join(HERE, "qwen3-asr-server.log"), "ab")
    proc = subprocess.Popen(
        [LLAMA_SERVER, "-m", MODEL, "--mmproj", MMPROJ, "-ngl", "99",
         "-c", "8192", "--host", "127.0.0.1", "--port", str(PORT)],
        stdout=logf, stderr=subprocess.STDOUT,
        creationflags=CREATE_NEW_PROCESS_GROUP, cwd=QWEN_ROOT)
    if not wait_ready():
        try:
            proc.terminate()
        except Exception:
            pass
        die("llama-server did not become ready in 180s")
    log("server ready")
    return proc


def read_wav(path):
    with wave.open(path, "rb") as w:
        ch, sw, sr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
        raw = w.readframes(n)
    if sw != 2:
        die(f"expect 16-bit PCM, got {sw * 8}-bit")
    import numpy as np
    a = np.frombuffer(raw, dtype=np.int16)
    if ch > 1:
        a = a.reshape(-1, ch).mean(axis=1).astype(np.int16)
    return a, sr


def write_wav(path, pcm16, sr):
    with wave.open(path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes(pcm16.tobytes())


def transcribe_chunk(wav_path, retries=2):
    b64 = base64.b64encode(open(wav_path, "rb").read()).decode("ascii")
    payload = {
        "model": "qwen3-asr",
        "messages": [{"role": "user", "content": [
            {"type": "input_audio", "input_audio": {"data": b64, "format": "wav"}}]}],
        "temperature": 0, "max_tokens": MAX_TOKENS,
    }
    last = None
    for attempt in range(retries + 1):
        try:
            r = http_json("/v1/chat/completions", payload, timeout=900)
            txt = r["choices"][0]["message"]["content"].strip()
            if txt:
                return txt
            last = "empty transcript"
        except Exception as e:
            last = f"{type(e).__name__}: {e}"
            time.sleep(2 + attempt * 3)
    raise RuntimeError(f"chunk failed after retries: {last}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    if not os.path.exists(args.audio):
        die(f"audio not found: {args.audio}")

    pcm, sr = read_wav(args.audio)
    total = len(pcm) / sr
    log(f"audio {total:.1f}s @ {sr}Hz")

    chunk_dir = os.environ.get("MEETING_CHUNK_DIR")
    own_tmp = None
    if not chunk_dir:
        own_tmp = tempfile.mkdtemp(prefix="qwen3_chunks_")
        chunk_dir = own_tmp
    os.makedirs(chunk_dir, exist_ok=True)

    proc = ensure_server()
    segments = []
    try:
        step = CHUNK_SEC
        starts = list(range(0, max(1, int(total)), step))
        for i, st in enumerate(starts):
            cache = os.path.join(chunk_dir, f"chunk_{i:03d}.json")
            if os.path.exists(cache):
                d = json.load(open(cache, encoding="utf-8"))
            else:
                a = max(0, int((st - (OVERLAP_SEC if i else 0)) * sr))
                b = min(len(pcm), int((st + step) * sr))
                tmp = os.path.join(chunk_dir, f"chunk_{i:03d}.wav")
                write_wav(tmp, pcm[a:b], sr)
                t0 = time.time()
                txt = transcribe_chunk(tmp)
                d = {"start": st, "end": round(b / sr, 3), "text": txt}
                json.dump(d, open(cache, "w", encoding="utf-8"), ensure_ascii=False)
                try:
                    os.remove(tmp)
                except OSError:
                    pass
                log(f"chunk {i+1}/{len(starts)} {d['start']}-{d['end']}s "
                    f"{time.time()-t0:.1f}s chars={len(txt)}")
            # 时间戳：无词级时间戳，按字符时长在块内线性摊分（标注 estimated）
            t0, t1, text = d["start"], d["end"], d["text"]
            if text:
                segments.append({"start": round(float(t0), 3), "end": round(float(t1), 3), "text": text})
    finally:
        if proc is not None:
            log("stopping spawned llama-server")
            try:
                proc.terminate()
                proc.wait(timeout=10)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    # 简单边界去重：去掉相邻块开头完全重复的 ≤12 字短句
    cleaned = []
    for s in segments:
        if cleaned:
            prev = cleaned[-1]["text"]
            cur = s["text"]
            for k in range(min(12, len(cur)), 3, -1):
                if prev.endswith(cur[:k]):
                    s = dict(s, text=cur[k:].lstrip("，。、,. "))
                    break
        if s["text"]:
            cleaned.append(s)

    out = {
        "engine": "qwen3-asr-1.7b",
        "offline": True,
        "language": "auto",
        "timestamps": "estimated",
        "text": "\n".join(s["text"] for s in cleaned),
        "segments": cleaned,
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    log(f"done -> {args.out} ({len(cleaned)} segments)")


if __name__ == "__main__":
    main()
