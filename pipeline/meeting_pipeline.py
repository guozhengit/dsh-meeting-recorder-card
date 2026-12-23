# -*- coding: utf-8 -*-
"""会议录音卡 -> 本地流水线（Windows 版）。进度/错误全写 stderr。

用法: python meeting_pipeline.py <audio> <transcript.txt> <minutes.md> <minutes.docx>
退出码 0 = 成功；stderr 尾部会被宿主端写入 archive.json 的 error 字段。
"""
import os, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
PY = sys.executable


def log(m):
    print(f"[pipeline] {m}", file=sys.stderr, flush=True)


def die(m):
    print(f"[pipeline] FATAL: {m}", file=sys.stderr, flush=True)
    sys.exit(1)


def run(cmd, env_extra=None, label=""):
    log(f"step start: {label or ' '.join(os.path.basename(c) for c in cmd[:2])}")
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    if env_extra:
        env.update(env_extra)
    t0 = time.time()
    r = subprocess.run(cmd, env=env, stderr=subprocess.PIPE)
    el = time.time() - t0
    if r.returncode != 0:
        tail = r.stderr.decode("utf-8", "replace")[-2000:]
        die(f"step failed ({el:.0f}s): {' '.join(cmd)}\n{tail}")
    # 子进程日志透传到本进程 stderr
    err = r.stderr.decode("utf-8", "replace")
    if err:
        print(err.rstrip()[-2000:], file=sys.stderr, flush=True)
    log(f"step ok ({el:.0f}s)")


def main():
    if len(sys.argv) != 5:
        die("usage: meeting_pipeline.py <audio> <transcript.txt> <minutes.md> <minutes.docx>")
    audio, out_txt, out_md, out_docx = sys.argv[1:5]
    for p in (audio,):
        if not os.path.exists(p):
            die(f"audio not found: {p}")

    work = tempfile.mkdtemp(prefix="meeting_pipe_")
    wav = os.path.join(work, "audio.wav")
    asr_json = os.path.join(work, "transcript.json")
    corrected = os.path.join(work, "corrected.json")
    minutes_md_tmp = os.path.join(work, "minutes.md")
    log(f"workdir: {work}")

    # ① ffmpeg -> 16kHz mono s16 WAV（依赖 PATH 中的 ffmpeg）
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", audio,
         "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav], label="ffmpeg")

    # ② ASR（引擎选择器：qwen3-asr -> faster-whisper 降级链）
    run([PY, os.path.join(HERE, "asr_run.py"), "--audio", wav, "--out", asr_json],
        env_extra={"MEETING_CHUNK_DIR": os.path.join(work, "chunks")}, label="asr")

    # ③ 纠错（可选；无本地文本模型时内部透传，不失败）
    run([PY, os.path.join(HERE, "correct.py"), asr_json, corrected], label="correct(optional)")

    # ④ 带时间戳转写稿
    run([PY, os.path.join(HERE, "meeting_assemble.py"), corrected, out_txt], label="assemble")

    # ⑤ 规则式纪要
    run([PY, os.path.join(HERE, "minutes.py"), corrected, out_md], label="minutes")

    # ⑥ Word
    run([PY, os.path.join(HERE, "md2docx.py"), out_md, out_docx], label="docx")

    for p in (out_txt, out_md, out_docx):
        if not (os.path.exists(p) and os.path.getsize(p) > 0):
            die(f"expected output missing/empty: {p}")
    log("ALL DONE")


if __name__ == "__main__":
    main()
