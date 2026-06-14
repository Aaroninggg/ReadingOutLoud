import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const maxEdgeTtsChars = 600;

function edgeTtsMiddleware() {
  return {
    name: 'edge-tts-middleware',
    configureServer(server) {
      server.middlewares.use('/api/edge-tts', async (req, res) => {
        const requestId = `edge-server-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        const startedAt = Date.now();
        res.setHeader('X-ReadOutLoud-TTS-Request-Id', requestId);
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          console.warn('[edge-tts]', requestId, '405 Method Not Allowed');
          return;
        }

        try {
          const body = await readJsonBody(req);
          const text = String(body.text ?? '').trim();
          const voice = String(body.voice ?? 'zh-CN-XiaoxiaoNeural');
          const rate = String(body.rate ?? '-8%');
          console.info('[edge-tts]', requestId, 'start', { chars: text.length, voice, rate });
          if (!text) {
            res.statusCode = 400;
            res.end('Missing text');
            console.warn('[edge-tts]', requestId, '400 Missing text');
            return;
          }
          if (text.length > maxEdgeTtsChars) {
            res.statusCode = 413;
            res.end(`Text too long for Edge TTS. Split requests to ${maxEdgeTtsChars} characters or fewer.`);
            console.warn('[edge-tts]', requestId, '413 Text too long', { chars: text.length, durationMs: Date.now() - startedAt });
            return;
          }

          const { EdgeTTS } = await import('node-edge-tts');
          const { mkdtemp, readFile, rm } = await import('node:fs/promises');
          const { tmpdir } = await import('node:os');
          const { join } = await import('node:path');
          const dir = await mkdtemp(join(tmpdir(), 'readoutloud-edge-'));
          const file = join(dir, 'speech.mp3');
          try {
            const lang = voice.split('-').slice(0, 2).join('-') || String(body.lang ?? 'zh-CN');
            const tts = new EdgeTTS({
              voice,
              lang,
              outputFormat: 'audio-24khz-96kbitrate-mono-mp3',
              rate,
              pitch: 'default',
              volume: 'default',
              timeout: 45000,
            });
            await tts.ttsPromise(text, file);
            const audio = await readFile(file);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('Cache-Control', 'no-store');
            res.end(audio);
            console.info('[edge-tts]', requestId, 'ok', { bytes: audio.byteLength, durationMs: Date.now() - startedAt });
          } finally {
            await rm(dir, { recursive: true, force: true });
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error('[edge-tts]', requestId, 'failed', { message, durationMs: Date.now() - startedAt });
          res.statusCode = 500;
          res.end(`Edge TTS failed (${requestId}): ${message}`);
        }
      });
    },
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

export default defineConfig({
  plugins: [react(), edgeTtsMiddleware()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
  },
});
