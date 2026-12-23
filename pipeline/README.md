# pipeline — 本地转写流水线

被插件以 `pipelineCommand` + 4 个占位符参数调用：

```
python meeting_pipeline.py <audio> <transcript.txt> <minutes.md> <minutes.docx>
```

退出码 0 = 成功；进度/失败原因全部写 stderr（宿主只取 stderr 尾部存 `archive.json.error`）。

## 步骤

| 步骤 | 脚本 | 输入 → 输出 |
|---|---|---|
| ① 转码 | `ffmpeg`（PATH） | 任意音视频 → 16kHz mono s16 WAV |
| ② ASR | `asr_run.py` → `asr_qwen3.py` / `asr_whisper.py` | WAV → 统一转写 JSON（`text` + `segments[{start,end,text}]`） |
| ③ 纠错（可选） | `correct.py` | 统一 JSON → 统一 JSON（默认透传；`MEETING_ENABLE_CORRECT=1` 才启本地文本模型） |
| ④ 组装 | `meeting_assemble.py` | → `transcript.txt`（`[mm:ss] 文本` 行，约 400 字/行） |
| ⑤ 纪要 | `minutes.py` | → `minutes.md`（议程 / 要点 / 决议 / 待办 / 待议） |
| ⑥ Word | `md2docx.py` | → `minutes.docx`（微软雅黑） |

统一转写 JSON schema：`{engine, offline, language, timestamps: "real"|"estimated", text, segments:[{start,end,text}]}`；
`asr_run.py` 会校验（段非空、start 升序、end≥start、覆盖合理），不通过或适配器非零退出就**降级到另一引擎**。

## 引擎选择

`asr_engine.json`（与脚本同目录）：

```json
{ "engine": "qwen3-asr" }
```

可改为 `"faster-whisper"`。降级链 = 首选 + 另一引擎。

### 1) qwen3-asr（默认，推荐）

- 模型：Qwen3-ASR-1.7B GGUF（Q8_0，~2.06GB）+ `mmproj-Qwen3-ASR-1.7B-Q8_0.gguf`（~339MB）
- 运行：llama.cpp `llama-server.exe`（Vulkan），需要含 Qwen3-ASR 支持的版本（PR #32571；测试用 b13559 / llama 1.2.0-dev）
- 目录结构（`QWEN3_ASR_ROOT` 指向这个目录）：

  ```
  <QWEN3_ASR_ROOT>/
    llama/llama-server.exe (+ 其余 llama.cpp 文件)
    Qwen3-ASR-1.7B-Q8_0.gguf
    mmproj-Qwen3-ASR-1.7B-Q8_0.gguf
  ```

- `asr_qwen3.py` **按需启动 / 结束** llama-server（`127.0.0.1:8137`，`-ngl 99 -c 8192 --mmproj …`）；
  已有一个在跑则复用。
- 5 分钟分块（`ASR_CHUNK_SEC=300`），每块独立缓存（`MEETING_CHUNK_DIR`，默认临时目录），断点续传 + 边界去重。
- 输出 `timestamps: "estimated"`（块级时间戳，由 `minutes.py` 退化为等分块）。

### 2) faster-whisper（真实时间戳 + CUDA/CPU 降级）

- `WHISPER_MODEL`（默认 `medium`），ctranslate2 `cuda/float16` → `cuda/int8_float16` → `cpu/int8` 逐级降级。
- 模型缓存：`HF_HOME`（默认 `<pipeline>/models/hf-cache`），`HF_ENDPOINT` 默认 `https://hf-mirror.com`。
- PyAV 若与新 av 不兼容（`metadata_errors` 错误）：本脚本不用 PyAV，**wave+numpy 直读 WAV**。
- Windows 上 ctranslate2 wheel 只带 `cudnn64_9.dll`；Blackwell（RTX 50 系，sm_120）需另装
  `nvidia-cublas-cu12`（我们装的是 12.9.2.10），脚本会自动 `os.add_dll_directory` 加入
  `.venv/Lib/site-packages/nvidia/*/bin`。

## 安装依赖

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -i https://pypi.tuna.tsinghua.edu.cn/simple faster-whisper python-docx
# 可选：Windows + NVIDIA（Blackwell 建议）
.venv\Scripts\python.exe -m pip install -i https://pypi.tuna.tsinghua.edu.cn/simple nvidia-cublas-cu12
```

还需要：`ffmpeg`、`ffprobe` 在 PATH；Qwen3-ASR llama.cpp 目录（如上）或首次联网下载 whisper 模型。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `QWEN3_ASR_ROOT` | `D:/AI-Models/qwen3-asr` | Qwen3-ASR 根目录（模型 + llama/） |
| `QWEN3_ASR_PORT` | `8137` | llama-server 端口 |
| `ASR_CHUNK_SEC` | `300` | qwen3 分块秒数 |
| `MEETING_CHUNK_DIR` | 自动临时目录 | 分块缓存目录（由 `meeting_pipeline.py` 传入） |
| `WHISPER_MODEL` | `medium` | faster-whisper 模型名/路径 |
| `HF_HOME` | `<pipeline>/models/hf-cache` | whisper 模型缓存 |
| `HF_ENDPOINT` | `https://hf-mirror.com` | 模型下载镜像 |
| `MEETING_ENABLE_CORRECT` | 未设置 = 关闭 | `1` 时启用纠错层（见下） |
| `LLAMA_DIR` | `D:/AI-Models/qwen3-asr/llama` | 纠错层共用 llama.cpp |
| `CORRECT_GGUF` | `D:/AI-Models/lmstudio/.../Qwen3.5-4B-Q4_K_M.gguf` | 纠错 GGUF |
| `CORRECT_PORT` | `8138` | 纠错 llama-server 端口 |

## 纠错层（可选）

`MEETING_ENABLE_CORRECT=1` 时 `correct.py` 会按 ~400 字分组，调本地 llama.cpp（Qwen3.5-4B，
`127.0.0.1:8138`）做**同音错别字/断句**修正，并带防退化护栏：

- 非标点字数缩水 >3% → 回退原文
- 长度膨胀 >2.2 倍 → 回退
- 连续重复 `(.{2,4})\1{4,}` → 回退
- 服务/模型不可用 → 透传原文（步骤可选、不导致流水线失败）

## 实测基准（Win11 / Ryzen 9 8945HX / RTX 5060 Laptop 8GB）

| 引擎 | 60s 音频 | 5min 音频 | 速度 |
|---|---|---|---|
| qwen3-asr-1.7b (Q8_0, Vulkan) | 6.4s | 12.5s | ~24× 实时 |
| faster-whisper medium (CUDA fp16) | 4.5s | 21.3s | ~14× 实时 |

端到端（含 ffmpeg/组装/纪要/docx）: 60s → 10.7s；5min → 23.0s。
`bench_fw.py` + `bench_fw_result.json` 是 faster-whisper 基准脚本与结果。

## 已知限制

- Windows 为主的路径/DLL 处理；Linux/macOS 需按上面环境变量与 CUDA 库位置调整。
- Qwen3-ASR 时间戳是块级估算；需要词级真实时间戳时把 `asr_engine.json` 指到 `faster-whisper`。
- 纠错层按组改字，再按原段字符比例摊分回各段（没有词级对齐）。
