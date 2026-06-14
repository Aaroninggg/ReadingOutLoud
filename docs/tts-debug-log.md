# TTS Debug Log

## 2026-06-13

### User-visible issue

Chrome still shows:

- Title: `TTS 失败`
- Body: `语音生成或播放遇到了问题。`

This message was too coarse. It did not show whether the failure happened while requesting Edge TTS, receiving audio, decoding MP3, or starting browser playback.

### Current evidence

Direct Edge TTS middleware check:

- URL: `POST http://localhost:5174/api/edge-tts`
- Text: `诊断日志确认。`
- Voice: `zh-CN-XiaoxiaoNeural`
- Result: `200 audio/mpeg`
- File: valid MP3

Server log from the same request:

```text
[edge-tts] edge-server-mqbym2rw-k2x9z start { chars: 7, voice: 'zh-CN-XiaoxiaoNeural', rate: '-14%' }
[edge-tts] edge-server-mqbym2rw-k2x9z ok { bytes: 27936, durationMs: 1543 }
```

Interpretation:

- The local Vite middleware can reach `node-edge-tts`.
- The online Edge TTS service can return MP3.
- The remaining failure can still happen on a specific book/text/voice request, or in the browser audio playback stage.

### Instrumentation added

Frontend logs are now recorded in two places:

- Browser console entries prefixed with `[readoutloud:tts]`
- `localStorage` key: `readingoutloud-tts-log-v1`

Each log entry includes:

- `id`
- `engine`
- `step`
- `message`
- `bookTitle`
- `chapterTitle`
- `sentenceIndex`
- `textLength`
- `textSample`
- `voice`
- `lang`
- `rate`
- `requestId`
- `status`
- `durationMs`
- `blobSize`
- media error fields when the browser audio element fails

The error page now renders the latest failed TTS log directly inside the UI and provides a `复制诊断日志` button.

Server logs now include:

- Request ID
- Input text length
- Voice
- Rate
- Success byte size
- Duration
- Error message

The server also returns `X-ReadOutLoud-TTS-Request-Id` so frontend logs can be matched with server logs.

### Fixes applied in this pass

- Added detailed frontend logging around Edge TTS request, response, MP3 blob creation, audio playback, and system speech errors.
- Added detailed server logging around `/api/edge-tts`.
- Added a diagnostic panel on the TTS error page.
- Kept Edge TTS text chunks short (`160` chars client side).
- Kept middleware hard limit (`600` chars server side).
- Kept temporary Edge TTS files cleaned up in `finally`.
- Kept parser long-text splitting so newly uploaded books do not produce very large sentence chunks.

### How to diagnose the next failure

1. Reproduce the failure in Chrome.
2. On the error page, read `最近一次 TTS 诊断`.
3. Click `复制诊断日志`.
4. Match the frontend `requestId` with the terminal `[edge-tts]` log.

Important steps:

- `edge-request-start`: frontend started requesting `/api/edge-tts`.
- `edge-response-ok`: server returned an MP3 blob.
- `edge-audio-playing`: browser started playing the MP3.
- `edge-audio-error`: browser could not decode or play the MP3.
- `edge-autoplay-blocked`: Chrome blocked playback because the audio started too late after the user gesture.
- `edge-failed`: fetch, server, or unknown Edge TTS failure.
- `system-speech-error`: local `speechSynthesis` failed.

### Current next hypothesis

If the next failure log is:

- `edge-failed` with `HTTP 500`: solve the specific Edge TTS service error shown by the server log.
- `edge-audio-error` with `MEDIA_ERR_DECODE` or `MEDIA_ERR_SRC_NOT_SUPPORTED`: inspect returned MP3 and switch output format if needed.
- `edge-autoplay-blocked`: change the playback flow to prepare/unlock the audio element from the user's click, or use a two-step "generated, tap to play" flow.
- `system-speech-error`: the selected local voice is failing; fallback to a recommended local voice or Edge online.

