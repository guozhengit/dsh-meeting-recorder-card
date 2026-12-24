# dsh-meeting-recorder-card · 会议录音卡

DeepSeek Harness（DSH）的左侧栏页面插件：**本机麦克风录音 / 导入音频 → 离线转写 → 会议纪要（TXT · MD · DOCX）**。
录音、转写、纪要全过程在本机完成，音频不会离开这台电脑。

- 适用：DSH `^0.4.0-alpha.1`（`engines.dsh` 已声明；1.0.0 仅支持 `^0.3.0-rc.4`）
- 形态：dual-half bundle（`index.js` 宿主端 + `client.js` 浏览器端 + `cordis.patch.yml`）
- 许可证：MIT

## 功能

- 侧栏「会议录音卡」入口（麦克风图标）+ `main` 独立页面
- **浏览器麦克风录音**（MediaRecorder，默认上限 2 小时 / 256 MB，超限自动停止）或**导入音频文件**
  （支持 `wav mp3 m4a webm ogg opus flac aac mp4 amr wma`）
- 录音存档列表：标题、来源（麦克风 / 导入）、时长、大小、时间、状态
- 一键**转写** → 完成后下载三个文件：**转写稿 TXT、纪要 MD、纪要 DOCX**（带中文时间戳段落 + 规则式议程/决议/待办/待议）
- **删除**存档及全部产出文件
- 状态机：`saved → transcribing → done / error`；宿主重启时把中断的 `transcribing` 置回 `saved`
- 仅注册 6 条经 `connection.fetch` 认证的接口，不新增匿名路由
- UI 使用 DSH 官方 `@deepseek-ai/dsh-client-ui-primitives` 的 `Button`/图标，自适应浅色/深色主题

## 目录结构

```
.
├── package.json          DSH bundle 清单（dsh.bundle.patch / dsh.client / engines.dsh）
├── cordis.patch.yml      loader patch：insert 行 meeting-recorder（inject: [connection]）
├── index.js              宿主端：6 条 connection.fetch 路由 + archive.json 状态机 + spawn 流水线
├── client.js             浏览器端：main 页面 + sidebar.panellist 图标 + locale 词典
├── locale/{zh,en}.json   Plugins 页显示元数据（meta.title / meta.description）
├── icon.svg              bundle 图标
├── pipeline/             本地转写流水线（Python，见 pipeline/README.md）
└── LICENSE
```

## 安装

### 1. 安装插件 bundle

任选其一：

- **本地目录**：克隆本仓库到本地，在 DSH 的 **Plugins** 页添加该目录安装（或让 agent 调用
  `plugin_manager install_bundle`，`target` 为仓库绝对路径）。
- **从 Git 安装**（建议钉住 commit）：

  ```
  git+https://github.com/guozhengit/dsh-meeting-recorder-card.git#<40位commit>
  ```

  （`plugin_manager install_bundle` 的 `target` 传这个 spec；等价于 `pnpm add git+…`）
- **npm**：如已发布到 npm，可在 Plugins 页搜索/安装包名 `dsh-meeting-recorder-card`。
- **DSH 插件市场索引（Discover）**：本仓库自带 format-1 索引 `market/index.json`，在
  **Plugins → Discover** 添加索引源即可搜到并安装：
  - 直接 JSON：`https://raw.githubusercontent.com/guozhengit/dsh-meeting-recorder-card/main/market/index.json`
  - 或 Git 源：`git+https://github.com/guozhengit/dsh-meeting-recorder-card.git?path=market%2Findex.json`

安装后左侧栏会出现「会议录音卡」入口；未配置流水线前页面顶部会提示「未配置本地转写流水线」。

### 2. 配置本地流水线

默认的 bundle patch 不带任何本机路径（`pipelineCommand: null`）。在**profile 用户层
`cordis.patch.yml`** 覆盖该行的 `config`（config 是整体替换，需重述所有字段）：

```yaml
- id: meeting-recorder
  name: dsh-meeting-recorder-card
  config:
    dataDir: 'D:/meeting-pipeline/data'
    pipelineCommand: 'D:/meeting-pipeline/.venv/Scripts/python.exe'
    pipelineArgs:
      - 'D:/meeting-pipeline/pipeline/meeting_pipeline.py'
      - '{audio}'
      - '{transcript}'
      - '{outMd}'
      - '{outDocx}'
    pipelineTimeoutMs: 7200000
    maxRecordingBytes: 268435456
    maxDurationSeconds: 7200
```

> 路径在 YAML 中**用单引号或正斜杠**（双引号内 `\t`/`\f` 会被当转义）；
> 入口必须是 `python.exe` 直启，不要指向 `.bat/.cmd`（Node spawn 会对批处理抛 EINVAL）。

### 配置字段

| 字段 | 默认 | 说明 |
|---|---|---|
| `dataDir` | `null` → `~/.dsh/profiles/<profile>/meeting-recordings` | 数据目录：`archive.json`、`recordings/`、`transcripts/`、`minutes/` |
| `pipelineCommand` | `null` | 流水线可执行文件；`null` = 未配置（转写按钮禁用） |
| `pipelineArgs` | `["{audio}","{transcript}","{outMd}","{outDocx}"]` | 参数占位符，替换为绝对路径 |
| `pipelineTimeoutMs` | `7200000` | 硬超时（到点 taskkill 进程树），写入 `errorCode: timeout` |
| `maxRecordingBytes` | `268435456` | 上传大小上限（256 MB） |
| `maxDurationSeconds` | `7200` | 录音时长上限（2 小时，页面自动停止） |

流水线约定：**退出码 0 且三个产出文件都存在 = done**；否则 `status: error`，
`error` = stderr 尾部（≤2000 字符）、`errorCode` = `pipeline_failed` / `timeout`。

## 本地流水线（pipeline/）

要求 Python 3.12 与 `ffmpeg`；ASR 引擎二选一（先 qwen3-asr，失败自动降级 faster-whisper）：

1. **qwen3-asr**（推荐）：Qwen3-ASR-1.7B GGUF + llama.cpp（Vulkan），5 分钟分块 + 断点续传，
   速度约 24× 实时，中文标点/术语质量更好（时间戳为块级 `estimated`）；
2. **faster-whisper**：medium + ctranslate2（CUDA fp16 → CPU int8 降级），词级**真实时间戳**。

详细安装、环境变量与引擎切换见 **[pipeline/README.md](pipeline/README.md)**（含 `QWEN3_ASR_ROOT`、
`WHISPER_MODEL`、`ASR_CHUNK_SEC`、`MEETING_ENABLE_CORRECT` 等）。

快速验证命令行（不经插件）：

```
python pipeline/meeting_pipeline.py <audio> <transcript.txt> <minutes.md> <minutes.docx>
```

## 宿主端 HTTP 契约（6 条，均走 connection 认证通道）

统一响应封套：`{"ok": true, "value": ...}` / `{"ok": false, "error": {code, message}}`

| 路由 | 方法 | 说明 |
|---|---|---|
| `/api/meeting-recorder/upload?id=&ext=` | POST (streaming) | 原始字节流落盘 `recordings/<id>.<ext>`，条目 `saved` |
| `/api/meeting-recorder/transcribe` | POST `{id}` | 后台启动流水线；状态 `transcribing` → `done` / `error` |
| `/api/meeting-recorder/archive` | GET | 全量条目（createdAt 倒序），每项附 `outputs.{transcript,minutesMd,minutesDocx}` 存在性 |
| `/api/meeting-recorder/delete` | POST `{id}` | 删除条目与全部文件（转写中会先杀子进程） |
| `/api/meeting-recorder/file?id=&kind=transcript\|minutesMd\|minutesDocx` | GET | 产出文件内容（带 Content-Disposition / UTF-8 文件名） |
| `/api/meeting-recorder/config` | GET | `{pipelineConfigured, dataDir, engine, pipelineTimeoutMs, ...}` |

上传还支持 `source=recording|import`、`sourceName`、`title`、`mimeType`、`durationSeconds` 查询参数。

条目 schema：

```json
{ "id","title","source":"recording|import","sourceName","mimeType","ext","bytes","durationSeconds",
  "createdAt","status":"saved|transcribing|done|error","recording",
  "transcript","minutesMd","minutesDocx","startedAt","finishedAt","error","errorCode" }
```

## 数据与隐私

- 全程离线：ffmpeg → 本地 ASR（llama.cpp `127.0.0.1:8137` 或 ctranslate2）→ 本地规则纪要 → docx
- 不下云、不上传；页面/接口只接受已认证的 owner 连接
- 模型只从本地磁盘读取（下载走 hf-mirror / ModelScope 等镜像，属一次性准备）

## 兼容性与已知限制

- 在 Windows 11 + DSH 0.3.0-rc.4 + RTX 5060 实测（见仓库 Issue/README 记录）；
  pipeline 的 CUDA DLL 路径针对 Windows 书写，Linux/macOS 需按 pipeline/README 调整。
- 麦克风录音需要浏览器授权；录制的 webm/wav 时长由 ffprobe 兜底探测。
- 纠错层（可选，本地 Qwen3.5-4B via llama.cpp）默认关闭。
- 没有实时流式转写；转录为整段异步任务。

## License

MIT © 2026 guozhengit
