// dsh-meeting-recorder-card — Host half
// 会议录音卡的宿主端：6 条 connection.fetch 路由 + archive.json 状态机 + 本地流水线子进程管理。
import { createWriteStream, existsSync, readFileSync } from "node:fs";
import { promises as fsp } from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";

export const name = "meeting-recorder";
export const inject = ["connection"];

const API = "/api/meeting-recorder";
const DEFAULT_ARGS = ["{audio}", "{transcript}", "{outMd}", "{outDocx}"];
const EXT_ALLOWED = new Set([
  "wav", "mp3", "m4a", "webm", "ogg", "opus", "flac", "aac", "mp4", "amr", "wma",
]);
const KINDS = ["transcript", "minutesMd", "minutesDocx"];
const ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
function ok(value) { return jsonResponse({ ok: true, value }); }
function fail(code, message, status = 200) {
  return jsonResponse({ ok: false, error: { code, message: String(message) } }, status);
}
function nowIso() { return new Date().toISOString(); }

function normalizeConfig(cfg) {
  const c = cfg && typeof cfg === "object" ? cfg : {};
  const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  const dataDir = c.dataDir
    ? path.resolve(String(c.dataDir))
    : path.join(os.homedir(), ".dsh", "profiles", process.env.DSH_PROFILE || "desktop", "meeting-recordings");
  return {
    dataDir,
    pipelineCommand: c.pipelineCommand ? String(c.pipelineCommand) : null,
    pipelineArgs: Array.isArray(c.pipelineArgs) && c.pipelineArgs.length
      ? c.pipelineArgs.map(String) : DEFAULT_ARGS.slice(),
    pipelineTimeoutMs: num(c.pipelineTimeoutMs, 7200000),
    maxRecordingBytes: num(c.maxRecordingBytes, 268435456),
    maxDurationSeconds: num(c.maxDurationSeconds, 7200),
  };
}

function safeJoin(root, rel) {
  const p = path.resolve(root, rel);
  return p === root || p.startsWith(root + path.sep) ? p : null;
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") {
      const k = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        windowsHide: true, stdio: "ignore",
      });
      k.on("error", () => { try { child.kill(); } catch {} });
    } else {
      child.kill("SIGKILL");
    }
  } catch { try { child.kill(); } catch {} }
}

function probeDuration(absPath) {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let p;
    try {
      p = spawn("ffprobe", ["-v", "error", "-show_entries", "format=duration",
        "-of", "csv=p=0", absPath], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    } catch { finish(null); return; }
    p.stdout.on("data", (d) => { out += d.toString(); });
    p.on("error", () => finish(null));
    p.on("close", (code) => {
      const v = parseFloat(out.trim());
      finish(code === 0 && Number.isFinite(v) && v > 0 ? Math.round(v * 10) / 10 : null);
    });
    setTimeout(() => { try { p.kill(); } catch {} finish(null); }, 15000).unref?.();
  });
}

async function streamToFile(body, dest, maxBytes) {
  const ws = createWriteStream(dest);
  const reader = body.getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        const err = new Error(`upload exceeds ${maxBytes} bytes`);
        err.code = "too_large";
        throw err;
      }
      if (!ws.write(Buffer.from(value))) {
        await new Promise((res, rej) => { ws.once("drain", res); ws.once("error", rej); });
      }
    }
    await new Promise((res, rej) => {
      ws.once("error", rej);
      ws.end(() => res());
    });
    return size;
  } catch (e) {
    try { ws.destroy(); } catch {}
    await fsp.rm(dest, { force: true }).catch(() => {});
    throw e;
  }
}

export function apply(ctx, config) {
  const cfg = normalizeConfig(config);
  const { dataDir } = cfg;
  const recordingsDir = path.join(dataDir, "recordings");
  const transcriptsDir = path.join(dataDir, "transcripts");
  const minutesDir = path.join(dataDir, "minutes");
  const archiveFile = path.join(dataDir, "archive.json");
  const abs = (rel) => (rel ? path.resolve(dataDir, rel) : null);

  let chain = Promise.resolve();
  const running = new Map(); // id -> { child, timer }

  async function ensureDirs() {
    await fsp.mkdir(recordingsDir, { recursive: true });
    await fsp.mkdir(transcriptsDir, { recursive: true });
    await fsp.mkdir(minutesDir, { recursive: true });
  }

  async function readArchive() {
    try {
      let txt = await fsp.readFile(archiveFile, "utf8");
      if (txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1); // 兼容带 BOM 的手工编辑存档
      const data = JSON.parse(txt);
      if (!data || !Array.isArray(data.entries)) return { entries: [] };
      return data;
    } catch (e) {
      if (e && e.code === "ENOENT") return { entries: [] };
      // 归档损坏时不覆盖它：先把坏文件改名留档，再起新档
      try { await fsp.rename(archiveFile, archiveFile + ".corrupt-" + Date.now()); } catch {}
      return { entries: [] };
    }
  }

  async function writeArchive(data) {
    const tmp = archiveFile + ".tmp-" + process.pid;
    await fsp.writeFile(tmp, JSON.stringify(data, null, 1), "utf8");
    try { await fsp.rename(tmp, archiveFile); }
    catch {
      await fsp.writeFile(archiveFile, JSON.stringify(data, null, 1), "utf8");
      await fsp.rm(tmp, { force: true }).catch(() => {});
    }
  }

  // 串行化的读-改-写
  function mutate(fn) {
    const p = chain.then(async () => {
      await ensureDirs();
      const data = await readArchive();
      const res = await fn(data);
      await writeArchive(data);
      return res;
    });
    chain = p.then(() => {}, () => {});
    return p;
  }

  // 宿主启动恢复：上次中断的 transcribing → saved
  const ready = mutate((data) => {
    for (const e of data.entries) {
      if (e && e.status === "transcribing") {
        e.status = "saved";
        e.startedAt = null;
        e.finishedAt = null;
        e.error = null;
        e.errorCode = null;
      }
    }
  }).catch((e) => console.error("[meeting-recorder] startup recovery failed:", e));

  function view(e) {
    const present = (rel) => !!rel && existsSync(abs(rel));
    return Object.assign({}, e, {
      outputs: {
        transcript: present(e.transcript),
        minutesMd: present(e.minutesMd),
        minutesDocx: present(e.minutesDocx),
      },
    });
  }

  async function getEntry(id) {
    const data = await readArchive();
    return data.entries.find((e) => e && e.id === id) || null;
  }

  function detectEngine() {
    try {
      const script = cfg.pipelineArgs.find((a) => /\.(py|js|mjs|sh|ps1)$/i.test(a) && !a.includes("{"));
      if (!script) return null;
      const p = path.join(path.dirname(script), "asr_engine.json");
      const j = JSON.parse(readFileSync(p, "utf8"));
      return typeof j === "object" && j ? j.engine || null : null;
    } catch { return null; }
  }

  // ---------- handlers ----------

  async function handleUpload(request) {
    const url = new URL(request.url);
    const id = url.searchParams.get("id") || "";
    const ext = (url.searchParams.get("ext") || "").toLowerCase().replace(/^\./, "");
    if (!ID_RE.test(id)) return fail("bad_request", "id 非法：需为 4-64 位字母数字或 _ -");
    if (!EXT_ALLOWED.has(ext)) return fail("bad_request", `不支持的音频扩展名：${ext || "(空)"}`);
    if (request.body == null) return fail("bad_request", "缺少上传内容");
    await ensureDirs();
    if (await getEntry(id)) return fail("already_exists", "该存档 id 已存在");

    const destAbs = path.join(recordingsDir, `${id}.${ext}`);
    let bytes;
    try {
      bytes = await streamToFile(request.body, destAbs, cfg.maxRecordingBytes);
    } catch (e) {
      if (e && e.code === "too_large") return fail("too_large", `录音超过上限 ${cfg.maxRecordingBytes} 字节`);
      return fail("io_error", "写入录音文件失败：" + (e && e.message ? e.message : e));
    }
    if (!bytes) { await fsp.rm(destAbs, { force: true }).catch(() => {}); return fail("bad_request", "上传内容为空"); }

    const qDur = Number(url.searchParams.get("durationSeconds"));
    const durationSeconds = Number.isFinite(qDur) && qDur > 0
      ? Math.round(qDur * 10) / 10 : await probeDuration(destAbs);
    const fallbackTitle = "录音 " + new Date().toLocaleString("zh-CN", { hour12: false });
    const sourceName = (url.searchParams.get("sourceName") || "").slice(0, 200) || null;
    const title = ((url.searchParams.get("title") || "").trim() || sourceName
      || fallbackTitle).slice(0, 120);
    const source = url.searchParams.get("source") === "recording" ? "recording" : "import";
    const mimeType = (url.searchParams.get("mimeType") || request.headers.get("content-type") || "").slice(0, 120) || null;

    const entry = {
      id, title, source, sourceName, mimeType, ext, bytes, durationSeconds,
      createdAt: nowIso(), status: "saved",
      recording: `recordings/${id}.${ext}`,
      transcript: null, minutesMd: null, minutesDocx: null,
      startedAt: null, finishedAt: null, error: null, errorCode: null,
    };
    await mutate((data) => { data.entries.push(entry); });
    return ok(view(entry));
  }

  async function handleTranscribe(request) {
    let body;
    try { body = await request.json(); } catch { return fail("bad_request", "请求体需为 JSON"); }
    const id = body && body.id;
    if (!id || typeof id !== "string") return fail("bad_request", "缺少 id");
    const entry = await getEntry(id);
    if (!entry) return fail("not_found", "存档不存在");
    if (running.has(id)) return fail("busy", "该录音正在转写中");
    if (!cfg.pipelineCommand) return fail("not_configured", "未配置本地转写流水线 pipelineCommand");
    const audioAbs = abs(entry.recording);
    if (!audioAbs || !existsSync(audioAbs)) return fail("not_found", "录音文件不存在");

    await ensureDirs();
    const relTxt = `transcripts/${id}.txt`;
    const relMd = `minutes/${id}.md`;
    const relDocx = `minutes/${id}.docx`;
    const absTxt = abs(relTxt), absMd = abs(relMd), absDocx = abs(relDocx);

    await mutate((data) => {
      const e = data.entries.find((x) => x && x.id === id);
      if (!e) return;
      e.status = "transcribing";
      e.startedAt = nowIso();
      e.finishedAt = null;
      e.error = null;
      e.errorCode = null;
      e.transcript = relTxt;
      e.minutesMd = relMd;
      e.minutesDocx = relDocx;
    });

    const replace = (s, holder, val) => String(s).split(`{${holder}}`).join(val);
    const args = cfg.pipelineArgs.map((a) => {
      let s = String(a);
      s = replace(s, "audio", audioAbs);
      s = replace(s, "transcript", absTxt);
      s = replace(s, "outMd", absMd);
      s = replace(s, "outDocx", absDocx);
      return s;
    });

    let child;
    try {
      child = spawn(cfg.pipelineCommand, args, {
        cwd: path.dirname(cfg.pipelineCommand),
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: Object.assign({}, process.env, { PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" }),
      });
    } catch (e) {
      await settleFailure(id, "spawn_failed", "无法启动流水线：" + (e && e.message ? e.message : e));
      return fail("spawn_failed", "无法启动流水线：" + (e && e.message ? e.message : e));
    }

    let errTail = "";
    let timedOut = false;
    let settled = false;
    const rec = { child, timer: null, id };
    running.set(id, rec);

    child.stderr.on("data", (d) => { errTail = (errTail + d.toString("utf8")).slice(-4000); });
    child.stdout.on("data", () => {});
    child.on("error", (e) => { errTail = (errTail + "\n[spawn error] " + (e && e.message ? e.message : e)).slice(-4000); });
    child.on("close", async (code, signal) => {
      if (settled) return;
      settled = true;
      if (rec.timer) clearTimeout(rec.timer);
      running.delete(id);

      let success = code === 0 && !timedOut
        && [absTxt, absMd, absDocx].every((p) => existsSync(p));
      let errorCode = success ? null : (timedOut ? "timeout" : "pipeline_failed");
      let errorMsg = null;
      if (!success) {
        errorMsg = (errTail || (timedOut
          ? `流水线超时：超过 ${cfg.pipelineTimeoutMs} ms，已终止。`
          : `流水线退出码 ${code}${signal ? "（signal " + signal + "）" : ""}，未生成全部产出。`)).slice(-2000);
      }
      await mutate((data) => {
        const e = data.entries.find((x) => x && x.id === id);
        if (!e) return; // 已被删除
        e.finishedAt = nowIso();
        if (success) { e.status = "done"; e.error = null; e.errorCode = null; }
        else { e.status = "error"; e.error = errorMsg; e.errorCode = errorCode; }
      }).catch((e) => console.error("[meeting-recorder] finalize failed:", e));
    });

    rec.timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, cfg.pipelineTimeoutMs);

    const fresh = await getEntry(id);
    return ok(view(fresh || entry));
  }

  async function settleFailure(id, code, message) {
    await mutate((data) => {
      const e = data.entries.find((x) => x && x.id === id);
      if (!e) return;
      e.status = "error";
      e.finishedAt = nowIso();
      e.errorCode = code;
      e.error = String(message).slice(-2000);
    }).catch(() => {});
  }

  async function handleDelete(request) {
    let body;
    try { body = await request.json(); } catch { return fail("bad_request", "请求体需为 JSON"); }
    const id = body && body.id;
    if (!id || typeof id !== "string") return fail("bad_request", "缺少 id");
    const entry = await getEntry(id);
    if (!entry) return fail("not_found", "存档不存在");
    if (running.has(id)) {
      const rec = running.get(id);
      try { if (rec.timer) clearTimeout(rec.timer); } catch {}
      killTree(rec.child);
      running.delete(id);
    }
    await mutate((data) => { data.entries = data.entries.filter((e) => !e || e.id !== id); });
    const toRemove = [entry.recording, entry.transcript, entry.minutesMd, entry.minutesDocx];
    for (const rel of toRemove) {
      if (!rel) continue;
      const p = safeJoin(dataDir, rel);
      if (p) await fsp.rm(p, { force: true }).catch(() => {});
    }
    return ok({ id, deleted: true });
  }

  async function handleFile(request) {
    const url = new URL(request.url);
    const id = url.searchParams.get("id") || "";
    const kind = url.searchParams.get("kind") || "";
    if (!KINDS.includes(kind)) return fail("bad_request", "kind 需为 transcript / minutesMd / minutesDocx");
    const entry = await getEntry(id);
    if (!entry) return fail("not_found", "存档不存在");
    const rel = entry[kind];
    if (!rel) return fail("not_found", "该产出尚未生成");
    const p = safeJoin(dataDir, rel);
    let buf;
    try { buf = await fsp.readFile(p); }
    catch { return fail("not_found", "产出文件不存在"); }
    const types = {
      transcript: "text/plain; charset=utf-8",
      minutesMd: "text/markdown; charset=utf-8",
      minutesDocx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
    const suffix = { transcript: "转写稿.txt", minutesMd: "纪要.md", minutesDocx: "纪要.docx" }[kind];
    const cleanTitle = String(entry.title || id).replace(/[\\/:*?"<>|\r\n]+/g, "_").slice(0, 60);
    const asciiName = `meeting-${id}-${kind}${kind === "minutesDocx" ? ".docx" : ".txt"}`;
    return new Response(buf, {
      status: 200,
      headers: {
        "content-type": types[kind],
        "content-length": String(buf.length),
        "cache-control": "no-store",
        "content-disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(cleanTitle + "-" + suffix)}`,
      },
    });
  }

  async function handleArchive() {
    await ready;
    const data = await readArchive();
    const entries = data.entries
      .filter(Boolean)
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .map(view);
    return ok({ entries });
  }

  async function handleConfig() {
    return ok({
      pipelineConfigured: Boolean(cfg.pipelineCommand),
      dataDir: cfg.dataDir,
      pipelineCommand: cfg.pipelineCommand,
      pipelineArgs: cfg.pipelineArgs,
      pipelineTimeoutMs: cfg.pipelineTimeoutMs,
      maxRecordingBytes: cfg.maxRecordingBytes,
      maxDurationSeconds: cfg.maxDurationSeconds,
      engine: detectEngine(),
      offline: true,
    });
  }

  const connection = (ctx.connection) || (typeof ctx.get === "function" ? ctx.get("connection") : undefined);
  if (!connection || !connection.fetch) {
    console.error("[meeting-recorder] connection service unavailable; routes not registered");
    return;
  }

  const routes = [
    { path: `${API}/upload`, methods: ["POST"], requestBody: "streaming", fetch: handleUpload },
    { path: `${API}/transcribe`, methods: ["POST"], requestBody: "buffered", fetch: handleTranscribe },
    { path: `${API}/archive`, methods: ["GET"], requestBody: "buffered", fetch: handleArchive },
    { path: `${API}/delete`, methods: ["POST"], requestBody: "buffered", fetch: handleDelete },
    { path: `${API}/file`, methods: ["GET"], requestBody: "buffered", fetch: handleFile },
    { path: `${API}/config`, methods: ["GET"], requestBody: "buffered", fetch: handleConfig },
  ];
  for (const r of routes) {
    ctx.effect(() => connection.fetch.register(r), `meeting-recorder: route ${r.path}`);
  }
  ctx.effect(() => () => {
    for (const [, rec] of running) {
      try { if (rec.timer) clearTimeout(rec.timer); } catch {}
      killTree(rec.child);
    }
    running.clear();
  }, "meeting-recorder: running pipelines");

  // 就绪探测：把数据目录建好（不阻塞）
  ensureDirs().catch((e) => console.error("[meeting-recorder] ensureDirs failed:", e));
}
