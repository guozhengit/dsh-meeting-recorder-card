window.__ModuleLoader__.load({
  id: 'dsh-meeting-recorder-card',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React
    const {
      Button: DshButton,
      IconMicrophoneOutlineRegular,
      IconStopFillRegular,
      IconUploadOutlineRegular,
      IconDownloadOutlineRegular,
      IconTrashOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client')

    const API = '/api/meeting-recorder'
    const NS = 'meetingRecorder'
    const PANEL_ID = 'meeting-recorder'

    const zh = {
      panel: '会议录音卡',
      heading: '会议录音卡',
      subtitle: '本机录音 / 导入音频 → 离线转写 → 会议纪要（TXT · MD · DOCX）',
      sectionNew: '新建录音',
      startRecord: '开始录音',
      stopRecord: '停止录音',
      recording: '录音中',
      chooseFile: '导入音频文件',
      uploading: '上传中…',
      hint: '录音与转写全程在本机完成，音频不会离开这台电脑。',
      sectionArchives: '录音存档',
      empty: '还没有录音存档。点击上方「开始录音」，或导入一个音频文件。',
      sourceRecording: '麦克风',
      sourceImport: '导入',
      statusSaved: '已保存',
      statusTranscribing: '转写中…',
      statusDone: '已完成',
      statusError: '转写失败',
      transcribe: '转写',
      retranscribe: '重新转写',
      working: '处理中…',
      transcribingHint: '正在本机转写…',
      transcript: '转写稿 TXT',
      minutesMd: '纪要 MD',
      minutesDocx: '纪要 DOCX',
      delete: '删除',
      deleteConfirm: '删除这条录音及其全部产出文件？',
      notConfigured: '未配置本地转写流水线：请在插件配置中设置 pipelineCommand。',
      engine: '转写引擎',
      dataDir: '数据目录',
      micFailed: '麦克风录音失败：',
      uploadFailed: '上传失败：',
      transcribeFailed: '转写启动失败：',
      deleteFailed: '删除失败：',
      downloadFailed: '下载失败：',
    }

    const en = {
      panel: 'Meeting recorder',
      heading: 'Meeting recorder card',
      subtitle: 'Local recording / imported audio → offline transcription → meeting minutes (TXT · MD · DOCX)',
      sectionNew: 'New recording',
      startRecord: 'Start recording',
      stopRecord: 'Stop recording',
      recording: 'Recording',
      chooseFile: 'Import audio file',
      uploading: 'Uploading…',
      hint: 'Recording and transcription run on this machine only; audio never leaves this computer.',
      sectionArchives: 'Recordings',
      empty: 'No recordings yet. Click “Start recording” above or import an audio file.',
      sourceRecording: 'Microphone',
      sourceImport: 'Import',
      statusSaved: 'Saved',
      statusTranscribing: 'Transcribing…',
      statusDone: 'Done',
      statusError: 'Failed',
      transcribe: 'Transcribe',
      retranscribe: 'Transcribe again',
      working: 'Working…',
      transcribingHint: 'Transcribing on this machine…',
      transcript: 'Transcript TXT',
      minutesMd: 'Minutes MD',
      minutesDocx: 'Minutes DOCX',
      delete: 'Delete',
      deleteConfirm: 'Delete this recording and all its outputs?',
      notConfigured: 'No local pipeline configured: set pipelineCommand in the plugin config.',
      engine: 'Engine',
      dataDir: 'Data directory',
      micFailed: 'Microphone recording failed: ',
      uploadFailed: 'Upload failed: ',
      transcribeFailed: 'Could not start transcription: ',
      deleteFailed: 'Delete failed: ',
      downloadFailed: 'Download failed: ',
    }

    const CSS = [
      '.mr-page{height:100%;overflow:auto;padding:28px 32px;box-sizing:border-box;color:var(--dsw-alias-label-primary)}',
      '.mr-wrap{max-width:920px;margin:0 auto}',
      '.mr-h1{font-size:22px;font-weight:600;margin:0 0 6px;letter-spacing:.2px}',
      '.mr-sub{margin:0 0 16px;font-size:13px;color:var(--dsw-alias-label-secondary)}',
      '.mr-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:16px 18px;margin-bottom:16px}',
      '.mr-card-title{font-size:14px;font-weight:600;margin-bottom:12px}',
      '.mr-newrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
      '.mr-hint{margin:10px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.mr-list{display:flex;flex-direction:column;gap:10px}',
      '.mr-item{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:12px 14px;background:var(--dsw-alias-bg-layer-2)}',
      '.mr-item-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}',
      '.mr-item-main{min-width:0}',
      '.mr-item-title{font-size:14px;font-weight:600;word-break:break-word}',
      '.mr-item-meta{font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:4px}',
      '.mr-badge{font-size:12px;padding:2px 8px;border-radius:999px;white-space:nowrap;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}',
      '.mr-status-transcribing{color:var(--dsw-alias-state-warn-primary)}',
      '.mr-status-done{color:var(--dsw-alias-state-success-primary)}',
      '.mr-status-error{color:var(--dsw-alias-state-error-primary)}',
      '.mr-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;align-items:center}',
      '.mr-error{margin:8px 0 0;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-state-error-primary);font-size:12px;white-space:pre-wrap;word-break:break-word;max-height:120px;overflow:auto}',
      '.mr-banner{padding:8px 12px;border-radius:8px;margin-bottom:12px;font-size:13px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}',
      '.mr-banner-error{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}',
      '.mr-banner-warn{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}',
      '.mr-cfg{font-size:12px;color:var(--dsw-alias-label-secondary);margin-bottom:12px;word-break:break-all}',
      '.mr-empty{font-size:13px;color:var(--dsw-alias-label-secondary);padding:14px 0}',
      '.mr-muted{font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.mr-rec-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-error-primary);margin-right:6px;animation:mr-pulse 1s infinite}',
      '@keyframes mr-pulse{0%,100%{opacity:1}50%{opacity:.25}}',
    ].join('\n')

    const EXT_ALLOWED = ['wav', 'mp3', 'm4a', 'webm', 'ogg', 'opus', 'flac', 'aac', 'mp4', 'amr', 'wma']

    function fmtDur(sec) {
      const s = Math.max(0, Math.round(Number(sec) || 0))
      const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60
      const p = (n) => String(n).padStart(2, '0')
      return hh > 0 ? `${hh}:${p(mm)}:${p(ss)}` : `${p(mm)}:${p(ss)}`
    }
    function fmtBytes(n) {
      const v = Number(n) || 0
      if (v >= 1048576) return (v / 1048576).toFixed(1) + ' MB'
      if (v >= 1024) return (v / 1024).toFixed(0) + ' KB'
      return v + ' B'
    }
    function fmtDate(iso) {
      if (!iso) return ''
      const d = new Date(iso)
      if (isNaN(d.getTime())) return String(iso)
      const p = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }
    function extForMime(m) {
      const s = String(m || '').toLowerCase()
      if (s.includes('webm')) return 'webm'
      if (s.includes('ogg')) return 'ogg'
      if (s.includes('mp4')) return 'mp4'
      if (s.includes('mpeg')) return 'mp3'
      if (s.includes('wav')) return 'wav'
      if (s.includes('flac')) return 'flac'
      return ''
    }
    function newId() {
      try {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
      } catch {}
      return 'rec-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
    }
    async function api(route, opts) {
      const res = await fetch(API + route, opts)
      let data = null
      try { data = await res.json() } catch {}
      if (!data || data.ok !== true) {
        const err = (data && data.error) || { code: 'http_' + res.status, message: 'HTTP ' + res.status }
        const e = new Error(err.message || err.code || 'request failed')
        e.code = err.code
        throw e
      }
      return data.value
    }
    function getAudioDuration(file) {
      return new Promise((resolve) => {
        const url = URL.createObjectURL(file)
        const au = new Audio()
        au.preload = 'metadata'
        au.onloadedmetadata = () => { const d = isFinite(au.duration) ? au.duration : 0; URL.revokeObjectURL(url); resolve(d) }
        au.onerror = () => { URL.revokeObjectURL(url); resolve(0) }
        au.src = url
      })
    }
    function statusText(t, st) {
      if (st === 'saved') return t('statusSaved')
      if (st === 'transcribing') return t('statusTranscribing')
      if (st === 'done') return t('statusDone')
      if (st === 'error') return t('statusError')
      return String(st || '')
    }

    function MeetingRecorderPage(props) {
      const t = typeof props.t === 'function' ? props.t : (k) => zh[k] || k
      const [cfg, setCfg] = useState(null)
      const [entries, setEntries] = useState([])
      const [loadError, setLoadError] = useState('')
      const [actionError, setActionError] = useState('')
      const [uploading, setUploading] = useState(false)
      const [recording, setRecording] = useState(false)
      const [recSecs, setRecSecs] = useState(0)
      const [busy, setBusy] = useState({})
      const recRef = useRef(null)
      const fileRef = useRef(null)

      const refresh = useCallback(async () => {
        try {
          const v = await api('/archive')
          setEntries(Array.isArray(v && v.entries) ? v.entries : [])
          setLoadError('')
        } catch (e) {
          setLoadError('加载失败：' + (e && e.message ? e.message : e))
        }
      }, [])

      useEffect(() => {
        let alive = true
        ;(async () => {
          try { const c = await api('/config'); if (alive) setCfg(c) }
          catch (e) { if (alive) setLoadError('加载失败：' + (e && e.message ? e.message : e)) }
        })()
        refresh()
        const timer = setInterval(() => { refresh() }, 1500)
        return () => { alive = false; clearInterval(timer) }
      }, [refresh])

      useEffect(() => () => {
        const r = recRef.current
        if (r) {
          try {
            if (r.tick) clearInterval(r.tick)
            if (r.autoTimer) clearTimeout(r.autoTimer)
            if (r.stream && r.stream.getTracks) r.stream.getTracks().forEach((tr) => tr.stop())
            if (r.mr && r.mr.state !== 'inactive') r.mr.stop()
          } catch {}
        }
      }, [])

      async function uploadBlob(blob, meta) {
        setUploading(true); setActionError('')
        try {
          const id = newId()
          const q = new URLSearchParams({
            id,
            ext: meta.ext,
            title: meta.title || '',
            source: meta.source,
            sourceName: meta.sourceName || '',
            mimeType: blob.type || '',
            durationSeconds: String(meta.durationSeconds || ''),
          })
          const res = await fetch(API + '/upload?' + q.toString(), {
            method: 'POST',
            headers: { 'content-type': 'application/octet-stream' },
            body: blob,
          })
          let data = null
          try { data = await res.json() } catch {}
          if (!data || !data.ok) throw new Error((data && data.error && data.error.message) || ('HTTP ' + res.status))
          await refresh()
        } catch (e) {
          setActionError(t('uploadFailed') + (e && e.message ? e.message : e))
        } finally {
          setUploading(false)
        }
      }

      async function startRecording() {
        setActionError('')
        try {
          if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
            throw new Error('current environment has no browser microphone API')
          if (typeof MediaRecorder === 'undefined') throw new Error('MediaRecorder is not available')
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']
          let mime = ''
          for (const c of candidates) {
            if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(c)) { mime = c; break }
          }
          const mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
          const chunks = []
          mr.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunks.push(ev.data) }
          const startedAt = Date.now()
          const recObj = { stream, mr, chunks, startedAt, tick: null, autoTimer: null }
          recRef.current = recObj
          mr.onstop = () => {
            try {
              if (recObj.tick) clearInterval(recObj.tick)
              if (recObj.autoTimer) clearTimeout(recObj.autoTimer)
              if (recObj.stream && recObj.stream.getTracks) recObj.stream.getTracks().forEach((tr) => tr.stop())
            } catch {}
            recRef.current = null
            setRecording(false); setRecSecs(0)
            const blob = new Blob(chunks, { type: mr.mimeType || mime || 'audio/webm' })
            const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000))
            uploadBlob(blob, {
              source: 'recording', ext: extForMime(mr.mimeType || mime) || 'webm',
              title: '录音 ' + new Date(startedAt).toLocaleString('zh-CN', { hour12: false }),
              sourceName: '麦克风录音', durationSeconds: elapsed,
            })
          }
          mr.start(1000)
          setRecording(true); setRecSecs(0)
          recObj.tick = setInterval(() => setRecSecs(Math.floor((Date.now() - startedAt) / 1000)), 500)
          const maxSec = (cfg && cfg.maxDurationSeconds) || 7200
          recObj.autoTimer = setTimeout(() => { try { mr.stop() } catch {} }, maxSec * 1000)
        } catch (e) {
          setActionError(t('micFailed') + (e && e.message ? e.message : e))
        }
      }

      function stopRecording() {
        const r = recRef.current
        if (r && r.mr && r.mr.state !== 'inactive') { try { r.mr.stop() } catch {} }
      }

      async function onFilePicked(ev) {
        const f = ev.target.files && ev.target.files[0]
        try { ev.target.value = '' } catch {}
        if (!f) return
        setActionError('')
        const name = f.name || 'audio'
        let ext = name.includes('.') ? name.split('.').pop().toLowerCase() : ''
        if (!EXT_ALLOWED.includes(ext)) ext = extForMime(f.type)
        if (!EXT_ALLOWED.includes(ext)) { setActionError('不支持的音频格式：' + name); return }
        if (cfg && f.size > cfg.maxRecordingBytes) { setActionError('文件超过大小上限：' + fmtBytes(cfg.maxRecordingBytes)); return }
        let dur = 0
        try { dur = await getAudioDuration(f) } catch {}
        await uploadBlob(f, {
          source: 'import', ext, title: name.replace(/\.[^.]+$/, ''),
          sourceName: name, durationSeconds: Math.round(dur * 10) / 10,
        })
      }

      async function transcribe(id) {
        setBusy((b) => ({ ...b, [id]: true })); setActionError('')
        try {
          await api('/transcribe', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id }),
          })
          await refresh()
        } catch (e) {
          setActionError(t('transcribeFailed') + (e && e.message ? e.message : e))
        } finally {
          setBusy((b) => { const n = { ...b }; delete n[id]; return n })
        }
      }

      async function remove(id) {
        if (!window.confirm(t('deleteConfirm'))) return
        setActionError('')
        try {
          await api('/delete', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id }),
          })
          await refresh()
        } catch (e) {
          setActionError(t('deleteFailed') + (e && e.message ? e.message : e))
        }
      }

      async function download(e, kind) {
        setActionError('')
        try {
          const res = await fetch(API + '/file?id=' + encodeURIComponent(e.id) + '&kind=' + kind)
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const ct = res.headers.get('content-type') || ''
          if (ct.indexOf('application/json') === 0) {
            let j = null
            try { j = await res.json() } catch {}
            throw new Error((j && j.error && j.error.message) || 'file unavailable')
          }
          const blob = await res.blob()
          const base = String(e.title || e.id).replace(/[\\/:*?"<>|]+/g, '_')
          const suffix = kind === 'transcript' ? '-转写稿.txt' : kind === 'minutesMd' ? '-纪要.md' : '-纪要.docx'
          const a = document.createElement('a')
          a.href = URL.createObjectURL(blob)
          a.download = base + suffix
          document.body.appendChild(a); a.click(); a.remove()
          setTimeout(() => URL.revokeObjectURL(a.href), 5000)
        } catch (err) {
          setActionError(t('downloadFailed') + (err && err.message ? err.message : err))
        }
      }

      const children = [
        h('style', { key: 'css' }, CSS),
        h('div', { key: 'wrap', className: 'mr-wrap' },
          h('h1', { className: 'mr-h1' }, t('heading')),
          h('p', { className: 'mr-sub' }, t('subtitle')),
          loadError ? h('div', { className: 'mr-banner mr-banner-error' }, loadError) : null,
          cfg && !cfg.pipelineConfigured
            ? h('div', { className: 'mr-banner mr-banner-warn' }, t('notConfigured')) : null,
          cfg ? h('div', { className: 'mr-cfg' },
            t('engine') + '：' + (cfg.engine || '—') + '　·　' + t('dataDir') + '：' + cfg.dataDir) : null,
          actionError ? h('div', { className: 'mr-banner mr-banner-error' }, actionError) : null,

          h('section', { className: 'mr-card', key: 'new' },
            h('div', { className: 'mr-card-title' }, t('sectionNew')),
            h('div', { className: 'mr-newrow' },
              recording
                ? h(DshButton, { variant: 'primary', size: 'md', icon: h(IconStopFillRegular), onClick: stopRecording }, t('stopRecord'))
                : h(DshButton, { variant: 'primary', size: 'md', icon: h(IconMicrophoneOutlineRegular), onClick: startRecording, disabled: uploading }, t('startRecord')),
              recording
                ? h('span', { className: 'mr-muted' },
                    h('span', { className: 'mr-rec-dot' }), t('recording') + ' ' + fmtDur(recSecs))
                : null,
              h('input', {
                ref: fileRef, type: 'file', style: { display: 'none' }, onChange: onFilePicked,
                accept: 'audio/*,.mp3,.wav,.m4a,.webm,.ogg,.opus,.flac,.aac,.mp4,.amr,.wma',
              }),
              h(DshButton, {
                variant: 'outline', size: 'md', icon: h(IconUploadOutlineRegular),
                disabled: uploading || recording,
                onClick: () => { if (fileRef.current) fileRef.current.click() },
              }, t('chooseFile')),
              uploading ? h('span', { className: 'mr-muted' }, t('uploading')) : null
            ),
            h('p', { className: 'mr-hint' }, t('hint'))
          ),

          h('section', { className: 'mr-card', key: 'list' },
            h('div', { className: 'mr-card-title' },
              t('sectionArchives') + (entries.length ? ' (' + entries.length + ')' : '')),
            entries.length === 0
              ? h('div', { className: 'mr-empty' }, t('empty'))
              : h('div', { className: 'mr-list' }, entries.map((e) => {
                  const outs = e.outputs || {}
                  const isBusy = !!busy[e.id]
                  const metaParts = [
                    e.durationSeconds ? fmtDur(e.durationSeconds) : null,
                    e.bytes ? fmtBytes(e.bytes) : null,
                    e.source === 'recording' ? t('sourceRecording') : t('sourceImport'),
                    fmtDate(e.createdAt),
                  ].filter(Boolean)
                  return h('div', { className: 'mr-item', key: e.id },
                    h('div', { className: 'mr-item-head' },
                      h('div', { className: 'mr-item-main' },
                        h('div', { className: 'mr-item-title' }, e.title || e.id),
                        h('div', { className: 'mr-item-meta' }, metaParts.join(' · '))),
                      h('span', { className: 'mr-badge mr-status-' + e.status }, statusText(t, e.status))),
                    (e.status === 'error' && e.error)
                      ? h('pre', { className: 'mr-error' }, e.error) : null,
                    h('div', { className: 'mr-actions' },
                      e.status !== 'transcribing'
                        ? h(DshButton, {
                            variant: 'primary', size: 'sm', disabled: isBusy || uploading,
                            onClick: () => transcribe(e.id),
                          }, isBusy ? t('working') : (e.status === 'done' ? t('retranscribe') : t('transcribe')))
                        : h('span', { className: 'mr-muted' }, t('transcribingHint')),
                      outs.transcript ? h(DshButton, { variant: 'outline', size: 'sm', icon: h(IconDownloadOutlineRegular), onClick: () => download(e, 'transcript') }, t('transcript')) : null,
                      outs.minutesMd ? h(DshButton, { variant: 'outline', size: 'sm', icon: h(IconDownloadOutlineRegular), onClick: () => download(e, 'minutesMd') }, t('minutesMd')) : null,
                      outs.minutesDocx ? h(DshButton, { variant: 'outline', size: 'sm', icon: h(IconDownloadOutlineRegular), onClick: () => download(e, 'minutesDocx') }, t('minutesDocx')) : null,
                      h(DshButton, {
                        variant: 'ghost', size: 'sm', icon: h(IconTrashOutlineRegular),
                        style: { color: 'var(--dsw-alias-state-error-primary)' },
                        onClick: () => remove(e.id),
                      }, t('delete'))
                    )
                  )
                }))
          )
        ),
      ]
      return h('div', { className: 'mr-page' }, children)
    }

    function MeetingRecorderIcon(props) {
      const size = props && props.size ? props.size : 20
      return h('svg', {
        width: size, height: size, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': true,
      },
        h('rect', { x: 13, y: 5.5, width: 10, height: 16.5, rx: 5, fill: 'currentColor' }),
        h('path', {
          d: 'M8.5 17.5a9.5 9.5 0 0 0 19 0', fill: 'none', stroke: 'currentColor',
          strokeWidth: 2.4, strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M18 27v4.5M13.5 31.5h9', fill: 'none', stroke: 'currentColor',
          strokeWidth: 2.4, strokeLinecap: 'round',
        }))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en, ja: en, es: en, fr: en, de: en, ru: en, pt: en }),
          'meeting-recorder: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID, locale: NS,
        }, MeetingRecorderPage))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 15, locale: NS,
          label: () => t('panel'),
        }, MeetingRecorderIcon))
      },
    }
  },
})
