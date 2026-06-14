import { ChangeEvent, DragEvent, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Bookmark as BookmarkIcon,
  CheckCircle2,
  ChevronDown,
  Clock,
  CloudOff,
  FileText,
  FolderOpen,
  Gauge,
  Library,
  ListMusic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings as SettingsIcon,
  ShieldCheck,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Trash2,
  UploadCloud,
  Volume2,
  XCircle,
} from 'lucide-react';
import { clearState, loadState, makeInitialState, saveState, speeds } from './storage';
import { estimateDuration, formatBytes, formatTime, parseUpload, validateFile } from './parser';
import { Bookmark, Book, ErrorKind, LibraryState, Speed, TtsEngine, UploadFileInfo, View } from './types';

const engineLabel: Record<TtsEngine, string> = {
  edge: '系统内置语音',
  'edge-online': 'Edge TTS 在线语音',
  minimax: 'MiniMax',
  other: '其他引擎',
};

const edgeVoices = [
  { value: 'zh-CN-XiaoxiaoNeural', label: '推荐 · 高质量 · 晓晓 Xiaoxiao · 女声 · 中文普通话' },
  { value: 'zh-CN-YunxiNeural', label: '高质量 · 云希 Yunxi · 男声 · 中文普通话' },
  { value: 'zh-CN-YunyangNeural', label: '高质量 · 云扬 Yunyang · 男声 · 中文普通话' },
  { value: 'zh-CN-XiaoyiNeural', label: '高质量 · 晓伊 Xiaoyi · 女声 · 中文普通话' },
  { value: 'zh-HK-HiuGaaiNeural', label: '高质量 · HiuGaai · 女声 · 粤语' },
  { value: 'zh-TW-HsiaoChenNeural', label: '高质量 · HsiaoChen · 女声 · 台湾国语' },
  { value: 'en-US-JennyNeural', label: 'High quality · Jenny · Female · English US' },
  { value: 'en-US-AriaNeural', label: 'High quality · Aria · Female · English US' },
  { value: 'en-US-GuyNeural', label: 'High quality · Guy · Male · English US' },
];

const edgeTtsChunkMaxChars = 160;
const ttsLogStorageKey = 'readingoutloud-tts-log-v1';
const maxTtsLogEntries = 40;

type TtsLogLevel = 'info' | 'warn' | 'error';

interface TtsLogEntry {
  id: string;
  at: string;
  level: TtsLogLevel;
  engine: TtsEngine;
  step: string;
  message: string;
  bookId?: string;
  bookTitle?: string;
  chapterTitle?: string;
  sentenceIndex?: number;
  textLength?: number;
  textSample?: string;
  voice?: string;
  lang?: string;
  rate?: string;
  requestId?: string;
  status?: number;
  durationMs?: number;
  blobSize?: number;
  errorName?: string;
  errorMessage?: string;
  mediaErrorCode?: number;
  mediaNetworkState?: number;
  mediaReadyState?: number;
}

const errorContent: Record<ErrorKind, { title: string; body: string; tone: 'amber' | 'red' | 'yellow'; icon: 'file' | 'wave' | 'cloud' | 'play' }> = {
  'unsupported-format': { title: '文件格式不支持', body: '请上传 EPUB、文本型 PDF 或 TXT 文件。', tone: 'amber', icon: 'file' },
  'file-too-large': { title: '文件超过 50MB', body: '这本书超过了当前 MVP 的大小限制。', tone: 'amber', icon: 'file' },
  'scanned-pdf': { title: '扫描版 PDF', body: '这个 PDF 是图片扫描版，暂时无法提取文字。', tone: 'amber', icon: 'file' },
  'txt-encoding': { title: 'TXT 编码乱码', body: '文件内容出现乱码，可能是编码不匹配。', tone: 'amber', icon: 'file' },
  'tts-failed': { title: 'TTS 失败', body: '语音生成或播放遇到了问题。', tone: 'red', icon: 'wave' },
  network: { title: '网络中断', body: '网络连接已断开，播放暂停。进度已保存。', tone: 'red', icon: 'cloud' },
  autoplay: { title: '浏览器阻止自动播放', body: '浏览器限制了自动播放，请点击按钮开始。', tone: 'yellow', icon: 'play' },
  'parse-failed': { title: '解析失败', body: '无法提取文本内容，可能是文件损坏或加密。', tone: 'red', icon: 'file' },
};

export function App() {
  const [state, setState] = useState<LibraryState>(() => loadState());
  const [view, setView] = useState<View>(() => ({ name: 'home' }));
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speechRunId, setSpeechRunId] = useState(0);
  const [ttsLogs, setTtsLogs] = useState<TtsLogEntry[]>(() => readTtsLogEntries());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const boundaryIndexRef = useRef(-1);

  useEffect(() => saveState(state), [state]);

  useEffect(() => {
    document.body.classList.toggle('low-stim', state.settings.lowStimMode);
  }, [state.settings.lowStimMode]);

  const activeBookId = 'bookId' in view ? view.bookId : undefined;
  const activeBook = activeBookId ? state.books.find((book) => book.id === activeBookId) : state.books[0];
  const activeSentences = activeBook ? state.sentences.filter((sentence) => sentence.bookId === activeBook.id) : [];
  const activeChapters = activeBook ? state.chapters.filter((chapter) => chapter.bookId === activeBook.id) : [];
  const activeProgress = activeBook ? state.progress[activeBook.id] : undefined;
  const totalDuration = activeSentences.reduce((sum, sentence) => sum + sentence.durationSec, 0);
  const currentSentenceIndex = activeProgress
    ? Math.max(0, activeSentences.findIndex((sentence) => sentence.id === activeProgress.sentenceId))
    : 0;
  const currentSentence = activeSentences[currentSentenceIndex] ?? activeSentences[0];
  const currentChapter = activeChapters.find((chapter) => chapter.id === currentSentence?.chapterId) ?? activeChapters[0];

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return undefined;
    const loadVoices = () => setVoices(sortVoices(window.speechSynthesis.getVoices()));
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
  }, []);

  useEffect(() => {
    const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
    if (!isPlaying || !activeBook || !currentSentence || !activeProgress || view.name !== 'player' || activeProgress.ttsEngine === 'edge-online' || canSpeak) return undefined;
    const timer = window.setInterval(() => {
      setState((prev) => advancePlayback(prev, activeBook.id, 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeBook, activeProgress, currentSentence, isPlaying, view.name]);

  useEffect(() => {
    if (activeProgress?.ttsEngine === 'edge-online') return undefined;
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return undefined;
    window.speechSynthesis.cancel();
    utteranceRef.current = null;
    boundaryIndexRef.current = -1;
    if (!isPlaying || view.name !== 'player' || !activeBook || !currentSentence || !currentChapter || !activeProgress) return undefined;

    const narration = buildNarration(activeSentences, currentSentenceIndex, currentChapter.endSentenceIndex, 4200);
    const utterance = new SpeechSynthesisUtterance(narration.text);
    utterance.lang = activeBook.language === 'en' ? 'en-US' : 'zh-CN';
    utterance.rate = naturalRate(activeProgress.speed, activeBook.language);
    utterance.pitch = 1;
    utterance.volume = 1;
    const availableVoices = voices.length ? voices : window.speechSynthesis.getVoices();
    const preferredVoice = chooseVoice(availableVoices, activeBook.language, state.settings.preferredVoiceURI);
    if (preferredVoice) utterance.voice = preferredVoice;
    utterance.onboundary = (event) => {
      if (typeof event.charIndex !== 'number') return;
      const localIndex = findNarrationSentenceIndex(narration.offsets, event.charIndex);
      const sentence = activeSentences[localIndex];
      if (!sentence || boundaryIndexRef.current === localIndex) return;
      boundaryIndexRef.current = localIndex;
      setState((prev) => saveBookProgress(prev, activeBook.id, sentence.startTimeSec, sentence.id, sentence.chapterId));
    };
    utterance.onend = () => {
      const nextIndex = narration.endIndex + 1;
      if (nextIndex >= activeSentences.length) {
        setIsPlaying(false);
        return;
      }
      const next = activeSentences[nextIndex];
      setState((prev) => saveBookProgress(prev, activeBook.id, next.startTimeSec, next.id, next.chapterId));
      setSpeechRunId((value) => value + 1);
    };
    utterance.onerror = (event) => {
      addTtsLog({
        level: 'error',
        engine: 'edge',
        step: 'system-speech-error',
        message: `系统内置语音播放失败：${event.error || 'unknown'}`,
        bookId: activeBook.id,
        bookTitle: activeBook.title,
        chapterTitle: currentChapter.title,
        sentenceIndex: currentSentence.index + 1,
        textLength: narration.text.length,
        textSample: narration.text.slice(0, 80),
        voice: utterance.voice?.name,
        lang: utterance.lang,
        rate: String(utterance.rate),
        errorName: 'SpeechSynthesisErrorEvent',
        errorMessage: event.error,
      });
      setIsPlaying(false);
      setView({ name: 'error', kind: 'tts-failed', source: 'player', bookId: activeBook.id });
    };
    utteranceRef.current = utterance;
    window.speechSynthesis.speak(utterance);
    return () => {
      utterance.onend = null;
      utterance.onerror = null;
      utterance.onboundary = null;
      window.speechSynthesis.cancel();
      utteranceRef.current = null;
    };
  }, [activeBook?.id, activeProgress?.speed, activeProgress?.sentenceId, activeProgress?.ttsEngine, currentChapter?.id, isPlaying, speechRunId, state.settings.preferredVoiceURI, view.name, voices]);

  useEffect(() => {
    cleanupEdgeAudio();
    boundaryIndexRef.current = -1;
    if (!isPlaying || view.name !== 'player' || !activeBook || !currentSentence || !currentChapter || !activeProgress || activeProgress.ttsEngine !== 'edge-online') return undefined;
    let cancelled = false;
    const bookId = activeBook.id;
    const bookLanguage = activeBook.language;
    const narration = buildNarration(activeSentences, currentSentenceIndex, currentChapter.endSentenceIndex, edgeTtsChunkMaxChars);
    const requestId = makeTtsLogId('edge');
    const startedAt = performance.now();
    const lang = bookLanguage === 'en' ? 'en-US' : 'zh-CN';
    const rate = edgeRate(activeProgress?.speed ?? state.settings.defaultSpeed);
    const logContext = {
      engine: 'edge-online' as TtsEngine,
      bookId,
      bookTitle: activeBook.title,
      chapterTitle: currentChapter.title,
      sentenceIndex: currentSentence.index + 1,
      textLength: narration.text.length,
      textSample: narration.text.slice(0, 80),
      voice: state.settings.edgeVoice,
      lang,
      rate,
      requestId,
    };

    async function playEdgeAudio() {
      try {
        if (!narration.text) throw new Error('Edge TTS 文本为空');
        addTtsLog({
          ...logContext,
          level: 'info',
          step: 'edge-request-start',
          message: '开始请求 Edge TTS 在线语音。',
        });
        setNotice(`正在生成 Edge TTS 语音（${narration.text.length} 字）…`);
        const response = await fetch('/api/edge-tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: narration.text,
            voice: state.settings.edgeVoice,
            lang,
            rate,
          }),
        });
        const serverRequestId = response.headers.get('X-ReadOutLoud-TTS-Request-Id') ?? undefined;
        if (!response.ok) {
          const body = await response.text();
          throw new Error(`Edge TTS HTTP ${response.status}${serverRequestId ? ` (${serverRequestId})` : ''}: ${body}`);
        }
        const blob = await response.blob();
        addTtsLog({
          ...logContext,
          requestId: serverRequestId ?? requestId,
          level: 'info',
          step: 'edge-response-ok',
          message: 'Edge TTS 已返回音频。',
          status: response.status,
          durationMs: Math.round(performance.now() - startedAt),
          blobSize: blob.size,
        });
        if (!blob.size) throw new Error('Edge TTS 返回了空音频。');
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.ontimeupdate = () => {
          if (!audio.duration || !Number.isFinite(audio.duration)) return;
          const charIndex = Math.floor((audio.currentTime / audio.duration) * narration.text.length);
          const sentenceIndex = findNarrationSentenceIndex(narration.offsets, charIndex);
          const sentence = activeSentences[sentenceIndex];
          if (!sentence || boundaryIndexRef.current === sentenceIndex) return;
          boundaryIndexRef.current = sentenceIndex;
          setState((prev) => saveBookProgress(prev, bookId, sentence.startTimeSec, sentence.id, sentence.chapterId));
        };
        audio.onplaying = () => {
          addTtsLog({
            ...logContext,
            requestId: serverRequestId ?? requestId,
            level: 'info',
            step: 'edge-audio-playing',
            message: 'Edge TTS 音频开始播放。',
            status: response.status,
            durationMs: Math.round(performance.now() - startedAt),
            blobSize: blob.size,
          });
        };
        audio.onended = () => {
          const nextIndex = narration.endIndex + 1;
          if (nextIndex >= activeSentences.length) {
            setIsPlaying(false);
            return;
          }
          const next = activeSentences[nextIndex];
          setState((prev) => saveBookProgress(prev, bookId, next.startTimeSec, next.id, next.chapterId));
          setSpeechRunId((value) => value + 1);
        };
        audio.onerror = () => {
          const mediaDetails = mediaErrorDetails(audio);
          const log = addTtsLog({
            ...logContext,
            requestId: serverRequestId ?? requestId,
            level: 'error',
            step: 'edge-audio-error',
            message: 'Edge TTS 音频解码或播放失败。',
            status: response.status,
            durationMs: Math.round(performance.now() - startedAt),
            blobSize: blob.size,
            ...mediaDetails,
          });
          setNotice(`${log.message}（日志 ${log.id}）`);
          setIsPlaying(false);
          setView({ name: 'error', kind: 'tts-failed', source: 'player', bookId });
        };
        setNotice('');
        await audio.play();
      } catch (error) {
        if (cancelled) return;
        const message = edgePlaybackErrorMessage(error);
        const log = addTtsLog({
          ...logContext,
          level: 'error',
          step: isAutoplayError(error) ? 'edge-autoplay-blocked' : 'edge-failed',
          message,
          durationMs: Math.round(performance.now() - startedAt),
          ...errorDetails(error),
        });
        setNotice(`${message}（日志 ${log.id}）`);
        setIsPlaying(false);
        setView({ name: 'error', kind: isAutoplayError(error) ? 'autoplay' : 'tts-failed', source: 'player', bookId });
      }
    }

    void playEdgeAudio();
    return () => {
      cancelled = true;
      cleanupEdgeAudio();
    };
  }, [activeBook?.id, activeProgress?.sentenceId, activeProgress?.speed, activeProgress?.ttsEngine, activeSentences.length, currentChapter?.id, isPlaying, speechRunId, state.settings.edgeVoice, view.name]);

  useEffect(() => {
    if (view.name !== 'uploading') return undefined;
    setUploadProgress(8);
    const timer = window.setInterval(() => {
      setUploadProgress((value) => Math.min(92, value + 14));
    }, 220);
    const done = window.setTimeout(async () => {
      try {
        const parsed = await parseUpload(view.file);
        const firstSentence = parsed.sentences[0];
        const firstChapter = parsed.chapters[0];
        setState((prev) => ({
          ...prev,
          books: [parsed.book, ...prev.books],
          chapters: [...parsed.chapters, ...prev.chapters],
          sentences: [...parsed.sentences, ...prev.sentences],
          progress: {
            ...prev.progress,
            [parsed.book.id]: {
              bookId: parsed.book.id,
              chapterId: firstChapter.id,
              sentenceId: firstSentence.id,
              currentTimeSec: 0,
              totalDurationSec: parsed.sentences.reduce((sum, sentence) => sum + sentence.durationSec, 0),
              progressPercent: 0,
              speed: prev.settings.defaultSpeed,
              ttsEngine: prev.settings.defaultTtsEngine,
              updatedAt: new Date().toISOString(),
            },
          },
        }));
        setUploadProgress(100);
        setView({ name: 'ready', bookId: parsed.book.id });
      } catch (error) {
        const kind = error instanceof Error && ['scanned-pdf', 'txt-encoding'].includes(error.message)
          ? (error.message as ErrorKind)
          : 'parse-failed';
        setView({ name: 'error', kind, source: view.source === 'empty' ? 'empty' : 'shelf' });
      }
    }, 1200);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(done);
    };
  }, [view]);

  function goHome() {
    stopPlaybackAudio();
    setIsPlaying(false);
    setView({ name: 'home' });
  }

  function cleanupEdgeAudio() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
  }

  function stopPlaybackAudio() {
    cancelSpeech();
    cleanupEdgeAudio();
  }

  function goSettings(previous: View['name'], bookId?: string) {
    setView({ name: 'settings', previous, bookId });
  }

  async function startUpload(file: File, source: 'empty' | 'shelf' | 'error') {
    const checked = validateFile(file);
    if (!checked.ok) {
      setView({ name: 'error', kind: checked.kind, source: source === 'empty' ? 'empty' : 'shelf' });
      return;
    }
    const text = checked.format === 'TXT' ? await readTextFile(file) : undefined;
    const data = checked.format === 'TXT' ? undefined : await file.arrayBuffer();
    setView({ name: 'uploading', file: { name: file.name, size: file.size, format: checked.format, text, data }, source });
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>, source: 'empty' | 'shelf' | 'error') {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file) void startUpload(file, source);
  }

  function onDrop(event: DragEvent<HTMLElement>, source: 'empty' | 'shelf') {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void startUpload(file, source);
  }

  function startPlayer(book: Book, play = true, applyCurrentSettings = false) {
    if (!preparePlayback(book.id)) {
      setView({ name: 'error', kind: 'parse-failed', source: 'shelf', bookId: book.id });
      return;
    }
    if (applyCurrentSettings) {
      setState((prev) => {
        const progress = prev.progress[book.id];
        if (!progress) return prev;
        return {
          ...prev,
          progress: {
            ...prev.progress,
            [book.id]: {
              ...progress,
              speed: prev.settings.defaultSpeed,
              ttsEngine: prev.settings.defaultTtsEngine,
              updatedAt: new Date().toISOString(),
            },
          },
        };
      });
    }
    setIsPlaying(play);
    setSpeechRunId((value) => value + 1);
    setView({ name: 'player', bookId: book.id });
  }

  function preparePlayback(bookId: string) {
    const sentences = state.sentences.filter((sentence) => sentence.bookId === bookId);
    if (!sentences.length) return false;
    if (state.progress[bookId]) return true;
    const first = sentences[0];
    setState((prev) => ({
      ...prev,
      progress: {
        ...prev.progress,
        [bookId]: {
          bookId,
          chapterId: first.chapterId,
          sentenceId: first.id,
          currentTimeSec: 0,
          totalDurationSec: sentences.reduce((sum, sentence) => sum + sentence.durationSec, 0),
          progressPercent: 0,
          speed: prev.settings.defaultSpeed,
          ttsEngine: prev.settings.defaultTtsEngine,
          updatedAt: new Date().toISOString(),
        },
      },
    }));
    return true;
  }

  function updateProgress(bookId: string, sentenceIndex: number, shouldPlay = isPlaying) {
    const sentences = state.sentences.filter((sentence) => sentence.bookId === bookId);
    const target = sentences[Math.max(0, Math.min(sentences.length - 1, sentenceIndex))];
    if (!target) return;
    if (shouldPlay) stopPlaybackAudio();
    setState((prev) => saveBookProgress(prev, bookId, target.startTimeSec, target.id, target.chapterId));
    setIsPlaying(shouldPlay);
    if (shouldPlay) setSpeechRunId((value) => value + 1);
  }

  function addBookmark(bookId: string) {
    const sentence = currentSentence;
    if (!sentence || !currentChapter) return;
    const bookmark: Bookmark = {
      id: `bookmark-${Date.now()}`,
      bookId,
      chapterId: sentence.chapterId,
      sentenceId: sentence.id,
      chapterTitle: currentChapter.title,
      sentenceIndex: sentence.index + 1,
      snippet: sentence.text,
      createdAt: new Date().toISOString(),
    };
    setState((prev) => ({ ...prev, bookmarks: [bookmark, ...prev.bookmarks] }));
    setNotice('已添加书签');
    setView({ name: 'bookmarks', bookId, source: 'expanded' });
  }

  function deleteBookmark(bookmarkId: string) {
    setState((prev) => ({ ...prev, bookmarks: prev.bookmarks.filter((bookmark) => bookmark.id !== bookmarkId) }));
  }

  function deleteBook(bookId: string) {
    setState((prev) => {
      const nextProgress = { ...prev.progress };
      delete nextProgress[bookId];
      return {
        ...prev,
        books: prev.books.filter((book) => book.id !== bookId),
        chapters: prev.chapters.filter((chapter) => chapter.bookId !== bookId),
        sentences: prev.sentences.filter((sentence) => sentence.bookId !== bookId),
        bookmarks: prev.bookmarks.filter((bookmark) => bookmark.bookId !== bookId),
        progress: nextProgress,
      };
    });
    setView({ name: 'home' });
  }

  function clearAll() {
    clearState();
    clearTtsLogEntries();
    setTtsLogs([]);
    setState(makeInitialState());
    setConfirmClear(false);
    setView({ name: 'home' });
  }

  function addTtsLog(entry: Omit<TtsLogEntry, 'id' | 'at'>) {
    const log: TtsLogEntry = { ...entry, id: makeTtsLogId(entry.engine), at: new Date().toISOString() };
    setTtsLogs((prev) => {
      const next = [log, ...prev].slice(0, maxTtsLogEntries);
      writeTtsLogEntries(next);
      return next;
    });
    const consoleMethod = log.level === 'error' ? console.error : log.level === 'warn' ? console.warn : console.info;
    consoleMethod('[readoutloud:tts]', log);
    return log;
  }

  function copyTtsLogs() {
    const payload = JSON.stringify(ttsLogs.slice(0, 20), null, 2);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(payload).then(() => setNotice('TTS 诊断日志已复制'), () => setNotice('复制失败，请打开控制台查看日志'));
      return;
    }
    setNotice('当前浏览器不支持复制，请打开控制台查看日志');
  }

  const sourceForInput: 'empty' | 'shelf' | 'error' = view.name === 'error' ? 'error' : state.books.length ? 'shelf' : 'empty';
  const latestTtsError = ttsLogs.find((log) => log.level === 'error');

  return (
    <main className="app-shell">
      <input
        ref={fileInputRef}
        className="hidden-input"
        type="file"
        accept=".epub,.pdf,.txt"
        onChange={(event) => onFileChange(event, sourceForInput)}
        aria-label="选择文件"
      />

      {view.name === 'home' && state.books.length === 0 && (
        <WindowFrame onSettings={() => goSettings('home')}>
          <section className="empty-page">
            <h1>ReadingOutLoud</h1>
            <p className="lead">上传一本书，我会把它读给你听。</p>
            <button
              className={`dropzone ${dragActive ? 'active' : ''}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(event) => onDrop(event, 'empty')}
            >
              <span className="upload-icon"><UploadCloud /></span>
              <strong>拖拽文件到这里</strong>
              <span>或点击下方按钮选择文件</span>
              <span className="primary-button inline"><FolderOpen size={20} />选择文件</span>
              <small><FileText size={16} /> EPUB · PDF（文本型）· TXT <ShieldCheck size={16} /> 最大 50MB</small>
            </button>
            <p className="privacy"><ShieldCheck size={18} />你的文件仅用于解析和生成语音，不会上传到任何第三方。</p>
          </section>
        </WindowFrame>
      )}

      {view.name === 'home' && state.books.length > 0 && (
        <WindowFrame onSettings={() => goSettings('home')}>
          <section className="shelf-page">
            <div className="section-title">
              <div>
                <h1>我的书架</h1>
                <p>共 {state.books.length} 本书 · 按最近收听排序</p>
              </div>
            </div>
            <div className="book-list">
              {[...state.books].sort(sortBooks(state.progress)).map((book) => (
                <article
                  className="book-card"
                  key={book.id}
                  tabIndex={0}
                  role="button"
                  aria-label={`打开《${book.title}》继续播放`}
                  onClick={() => startPlayer(book)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      startPlayer(book);
                    }
                  }}
                >
                  <BookCover book={book} />
                  <div className="book-meta">
                    <h2>{book.title}</h2>
                    <p>{book.author || '未知作者'}</p>
                    <div className="tag-row"><span>{book.format}</span><ProgressBar value={state.progress[book.id]?.progressPercent ?? 0} /></div>
                    <small>最近收听：{formatRecent(state.progress[book.id]?.updatedAt)} · 已听 {Math.round(state.progress[book.id]?.progressPercent ?? 0)}%</small>
                  </div>
                  <button className="primary-button compact" onClick={(event) => {
                    event.stopPropagation();
                    startPlayer(book);
                  }}>
                    <Play size={18} />继续播放《{book.title}》
                  </button>
                  <button className="icon-button" onClick={(event) => {
                    event.stopPropagation();
                    setNotice('更多书籍操作暂未开放');
                  }} aria-label="更多操作">···</button>
                </article>
              ))}
            </div>
            <button className="fab" onClick={() => fileInputRef.current?.click()}><Plus />添加新书</button>
          </section>
        </WindowFrame>
      )}

      {view.name === 'uploading' && (
        <WindowFrame onSettings={() => goSettings('uploading')}>
          <section className="center-page">
            <h1>ReadingOutLoud</h1>
            <p className="lead">正在上传并解析文件，请稍候…</p>
            <div className="processing-card">
              <FileText className="teal" size={52} />
              <div>
                <h2>{view.file.name}</h2>
                <p>{formatBytes(view.file.size)}</p>
              </div>
              <div className="progress-line"><span>上传中…</span><span>{uploadProgress}%</span></div>
              <ProgressBar value={uploadProgress} />
              <p className="spinner-line"><span className="spinner" />正在提取文字，请稍候…</p>
              <p><CheckCircle2 size={18} />检测到 {view.file.format} 格式</p>
              <button className="secondary-button wide" onClick={() => setView({ name: 'home' })}><XCircle size={18} />取消</button>
            </div>
            <p className="privacy">请勿关闭窗口，上传与解析完成后将自动进入下一步。</p>
          </section>
        </WindowFrame>
      )}

      {view.name === 'ready' && activeBook && (
        <WindowFrame onSettings={() => goSettings('ready', activeBook.id)} showBack onBack={goHome}>
          <section className="ready-page">
            <header className="center-title">
              <h1>解析完成，准备播放</h1>
              <p>内容已就绪，选择朗读设置后即可开始。</p>
            </header>
            <div className="ready-layout">
              <BookCover book={activeBook} large />
              <div className="ready-info">
                <h2>《{activeBook.title}》</h2>
                <p>{activeBook.author}</p>
                <div className="stats">
                  <span>检测语言<strong>{languageLabel(activeBook.language)}</strong></span>
                  <span>字数<strong>{activeBook.wordCount.toLocaleString()} 字</strong></span>
                  <span>预计时长<strong>约 {Math.ceil(estimateDuration(activeBook.wordCount, activeBook.language, state.settings.defaultSpeed) / 60)} 分钟</strong></span>
                </div>
              </div>
            </div>
            <TtsPanel
              settings={state.settings}
              voices={voices}
              language={activeBook.language}
              onEngine={(engine) => setState((prev) => ({ ...prev, settings: { ...prev.settings, defaultTtsEngine: engine } }))}
              onApiKey={(apiKey) => setState((prev) => ({ ...prev, settings: { ...prev.settings, apiKey, hasStoredApiKey: Boolean(apiKey) } }))}
              onVoice={(preferredVoiceURI) => setState((prev) => ({ ...prev, settings: { ...prev.settings, preferredVoiceURI } }))}
              onEdgeVoice={(edgeVoice) => setState((prev) => ({ ...prev, settings: { ...prev.settings, edgeVoice } }))}
            />
            <SpeedPicker value={state.settings.defaultSpeed} onChange={(speed) => setState((prev) => ({ ...prev, settings: { ...prev.settings, defaultSpeed: speed } }))} />
            <button
              className="primary-button hero-action"
              onClick={() => {
                if (requiresApiKey(state.settings.defaultTtsEngine) && !state.settings.apiKey) {
                  setNotice('请先输入 API Key');
                  return;
                }
                startPlayer(activeBook, true, true);
              }}
            >
              <Volume2 />开始朗读
            </button>
            <button className="link-button" onClick={() => goSettings('ready', activeBook.id)}>前往设置中心</button>
          </section>
        </WindowFrame>
      )}

      {view.name === 'player' && activeBook && currentSentence && currentChapter && activeProgress && (
        <WindowFrame onSettings={() => goSettings('player', activeBook.id)} showBack onBack={goHome} title={`${activeBook.title} · ${activeBook.author}`}>
          <section className="player-page">
            <div className="chapter-head">
              <span>第 {currentChapter.index} 章</span>
              <h1>{currentChapter.title}</h1>
            </div>
            <div className="reader-text">
              {activeSentences.map((sentence) => (
                <button
                  key={sentence.id}
                  className={`sentence ${sentence.id === currentSentence.id ? 'current' : ''}`}
                  onClick={() => updateProgress(activeBook.id, sentence.index, false)}
                >
                  {sentence.text}
                </button>
              ))}
            </div>
            <div className="player-bar">
              <div className="time-row">
                <span>{formatTime(activeProgress.currentTimeSec)}</span>
                <input
                  aria-label="播放进度"
                  type="range"
                  min={0}
                  max={totalDuration}
                  value={activeProgress.currentTimeSec}
                  onChange={(event) => setState((prev) => seekProgress(prev, activeBook.id, Number(event.target.value)))}
                  onMouseUp={() => isPlaying && setSpeechRunId((value) => value + 1)}
                  onKeyUp={() => isPlaying && setSpeechRunId((value) => value + 1)}
                />
                <span>{formatTime(totalDuration)}</span>
                <select
                  aria-label="语速"
                  value={activeProgress.speed}
                  onChange={(event) => setState((prev) => updateBookSpeed(prev, activeBook.id, Number(event.target.value) as Speed))}
                >
                  {speeds.map((speed) => <option key={speed} value={speed}>{speed.toFixed(speed === 1 ? 1 : 2).replace('.00', '.0')}x</option>)}
                </select>
              </div>
              <div className="controls">
                <button onClick={() => {
                  if (isPlaying) stopPlaybackAudio();
                  setState((prev) => seekProgress(prev, activeBook.id, activeProgress.currentTimeSec - 15));
                  if (isPlaying) setSpeechRunId((value) => value + 1);
                }}><RotateCcw size={18} />后退15秒</button>
                <button onClick={() => updateProgress(activeBook.id, currentSentenceIndex - 1)}><StepBack />上一句</button>
                <button className="round-play" aria-label={isPlaying ? '暂停并展开更多' : '播放'} onClick={() => {
                  if (isPlaying) {
                    stopPlaybackAudio();
                    setIsPlaying(false);
                    setView({ name: 'expanded', bookId: activeBook.id });
                  } else {
                    setIsPlaying(true);
                  }
                }}>
                  {isPlaying ? <Pause /> : <Play />}
                </button>
                <button onClick={() => updateProgress(activeBook.id, currentSentenceIndex + 1)}><StepForward />下一句</button>
                <button onClick={() => {
                  if (isPlaying) stopPlaybackAudio();
                  setState((prev) => seekProgress(prev, activeBook.id, activeProgress.currentTimeSec + 15));
                  if (isPlaying) setSpeechRunId((value) => value + 1);
                }}>前进15秒<SkipForward size={18} /></button>
              </div>
            </div>
            <p className="privacy">界面保持简洁、低干扰，帮助用户专注阅读与聆听。</p>
          </section>
        </WindowFrame>
      )}

      {view.name === 'expanded' && activeBook && currentSentence && currentChapter && activeProgress && (
        <WindowFrame onSettings={() => goSettings('expanded', activeBook.id)}>
          <section className="expanded-page">
            <div className="pause-card">
              <Pause />
              <h1>已暂停</h1>
              <p>第 {currentChapter.index} 章 · {currentChapter.title}</p>
              <ProgressBar value={activeProgress.progressPercent} />
              <span>{formatTime(activeProgress.currentTimeSec)} / {formatTime(totalDuration)}</span>
            </div>
            <aside className="chapter-list">
              <h2>章节导航</h2>
              {activeChapters.map((chapter) => (
                <button key={chapter.id} className={chapter.id === currentChapter.id ? 'active' : ''} onClick={() => {
                  updateProgress(activeBook.id, chapter.startSentenceIndex, true);
                  setView({ name: 'player', bookId: activeBook.id });
                }}>第 {chapter.index} 章 · {chapter.title}</button>
              ))}
            </aside>
            <div className="action-stack">
              <ActionRow icon={<BookmarkIcon />} title="在当前位置添加书签" text="将为本次阅读创建书签记录，方便稍后继续" action="添加书签" onClick={() => addBookmark(activeBook.id)} />
              <div className="control-row"><Clock /><div><h3>定时停止播放</h3><p>到达设定时间后自动暂停</p></div><Segment values={['15 分钟', '30 分钟', '60 分钟', '本段结束后']} /></div>
              <div className="control-row"><ListMusic /><div><h3>切换朗读引擎</h3><p>后续句子使用新的朗读效果</p></div><select aria-label="切换朗读引擎" value={activeProgress.ttsEngine} onChange={(event) => setState((prev) => updateBookEngine(prev, activeBook.id, event.target.value as TtsEngine))}><option value="edge">系统内置语音</option><option value="edge-online">Edge TTS 在线语音</option><option value="minimax">MiniMax</option><option value="other">其他引擎</option></select></div>
              <ActionRow danger icon={<Library />} title="返回书架" text="返回我的书架，管理所有书籍" action="返回书架" onClick={goHome} />
            </div>
          </section>
        </WindowFrame>
      )}

      {view.name === 'bookmarks' && activeBook && (
        <WindowFrame onSettings={() => goSettings('bookmarks', activeBook.id)} showBack onBack={() => setView(view.source === 'player' ? { name: 'player', bookId: activeBook.id } : { name: 'expanded', bookId: activeBook.id })}>
          <section className="bookmarks-page">
            <h1>书签</h1>
            {state.bookmarks.filter((bookmark) => bookmark.bookId === activeBook.id).length === 0 ? (
              <div className="empty-bookmarks"><BookmarkIcon size={48} /><h2>还没有书签，播放时可以随时添加。</h2><p>在播放页面点击书签图标即可添加书签。</p></div>
            ) : (
              <div className="bookmark-list">
                {state.bookmarks.filter((bookmark) => bookmark.bookId === activeBook.id).map((bookmark) => (
                  <article key={bookmark.id} className="bookmark-card">
                    <BookmarkIcon className="teal" />
                    <button onClick={() => {
                      const sentence = activeSentences.find((item) => item.id === bookmark.sentenceId);
                      if (sentence) updateProgress(activeBook.id, sentence.index, true);
                      setView({ name: 'player', bookId: activeBook.id });
                    }}>
                      <h2>{bookmark.chapterTitle} · 第 {bookmark.sentenceIndex} 句</h2>
                      <p>{bookmark.snippet}</p>
                    </button>
                    <time>{new Date(bookmark.createdAt).toLocaleString('zh-CN', { hour12: false })}</time>
                    <button className="icon-button danger" aria-label="删除书签" onClick={() => deleteBookmark(bookmark.id)}><Trash2 /></button>
                  </article>
                ))}
              </div>
            )}
          </section>
        </WindowFrame>
      )}

      {view.name === 'settings' && (
        <WindowFrame showBack onBack={() => setView(returnFromSettings(view))} title="设置">
          <section className="settings-page">
            <SettingsSection index={1} title="TTS 引擎管理">
              <label>当前引擎 <strong>{engineLabel[state.settings.defaultTtsEngine]}（推荐） 当前</strong></label>
              <label>切换引擎 <select aria-label="切换引擎" value={state.settings.defaultTtsEngine} onChange={(event) => setState((prev) => ({ ...prev, settings: { ...prev.settings, defaultTtsEngine: event.target.value as TtsEngine } }))}><option value="edge">系统内置语音</option><option value="edge-online">Edge TTS 在线语音</option><option value="minimax">MiniMax</option><option value="other">其他引擎</option></select></label>
              <label>朗读声音 <select aria-label="朗读声音" value={state.settings.preferredVoiceURI} onChange={(event) => setState((prev) => ({ ...prev, settings: { ...prev.settings, preferredVoiceURI: event.target.value } }))}><option value="">自动选择推荐声音</option>{voices.map((voice) => <option key={voice.voiceURI} value={voice.voiceURI}>{voiceLabel(voice, chooseVoice(voices, state.books[0]?.language ?? 'zh', ''))}</option>)}</select></label>
              <label>Edge 声音 <select aria-label="Edge 声音" value={state.settings.edgeVoice} onChange={(event) => setState((prev) => ({ ...prev, settings: { ...prev.settings, edgeVoice: event.target.value } }))}>{edgeVoices.map((voice) => <option key={voice.value} value={voice.value}>{voice.label}</option>)}</select></label>
              {requiresApiKey(state.settings.defaultTtsEngine) && (
                <div className="api-box">
                  <label>API Key <input value={state.settings.apiKey} onChange={(event) => setState((prev) => ({ ...prev, settings: { ...prev.settings, apiKey: event.target.value, hasStoredApiKey: Boolean(event.target.value) } }))} placeholder="请输入 API Key" /></label>
                  <label><input type="radio" checked={state.settings.apiKeyStorageMode === 'session'} onChange={() => setState((prev) => ({ ...prev, settings: { ...prev.settings, apiKeyStorageMode: 'session' } }))} />仅本次使用</label>
                  <label><input type="radio" checked={state.settings.apiKeyStorageMode === 'local'} onChange={() => setState((prev) => ({ ...prev, settings: { ...prev.settings, apiKeyStorageMode: 'local' } }))} />保存在本机</label>
                </div>
              )}
            </SettingsSection>
            <SettingsSection index={2} title="播放设置">
              <label>默认播放速度 <select aria-label="默认播放速度" value={state.settings.defaultSpeed} onChange={(event) => setState((prev) => ({ ...prev, settings: { ...prev.settings, defaultSpeed: Number(event.target.value) as Speed } }))}>{speeds.map((speed) => <option key={speed} value={speed}>{speed}x</option>)}</select></label>
              <label className="switch-line">低刺激模式 <input type="checkbox" checked={state.settings.lowStimMode} onChange={(event) => setState((prev) => ({ ...prev, settings: { ...prev.settings, lowStimMode: event.target.checked } }))} /></label>
            </SettingsSection>
            <SettingsSection index={3} title="数据管理">
              <label>删除单本书 <select aria-label="删除单本书" onChange={(event) => event.target.value && deleteBook(event.target.value)} defaultValue=""><option value="">选择书籍</option>{state.books.map((book) => <option key={book.id} value={book.id}>{book.title}</option>)}</select></label>
              <button className="danger-button" onClick={() => setConfirmClear(true)}>清除全部数据</button>
            </SettingsSection>
            <SettingsSection index={4} title="关于">
              <p>ReadingOutLoud</p>
              <p>版本 1.0.0</p>
              <p>专注于提供纯净、专注的文本朗读体验。</p>
            </SettingsSection>
          </section>
        </WindowFrame>
      )}

      {view.name === 'error' && (
        <WindowFrame onSettings={() => goSettings('error', view.bookId)}>
          <section className="error-page">
            {Object.entries(errorContent).filter(([kind]) => kind === view.kind || view.kind === 'parse-failed').slice(0, view.kind === 'parse-failed' ? 5 : 1).map(([kind, content], index) => (
              <article className={`error-card ${content.tone}`} key={kind}>
                <span className="error-number">{index + 1}</span>
                <ErrorIcon icon={content.icon} />
                <h2>{content.title}</h2>
                <p>{content.body}</p>
                {(kind === 'tts-failed' || kind === 'autoplay') && latestTtsError && (
                  <TtsDiagnosticCard entry={latestTtsError} onCopy={copyTtsLogs} />
                )}
                <button className="primary-button" onClick={() => recoverFromError(kind as ErrorKind, view, fileInputRef, setView, setIsPlaying)}>
                  {primaryErrorAction(kind as ErrorKind)}
                </button>
                {kind === 'txt-encoding' && <select aria-label="编码"><option>UTF-8</option><option>GBK</option><option>GB2312</option><option>Shift-JIS</option></select>}
                {kind === 'tts-failed' && <button className="secondary-button" onClick={() => goSettings('error', view.bookId)}>切换到其他 TTS 引擎</button>}
              </article>
            ))}
          </section>
        </WindowFrame>
      )}

      {notice && <button className="toast" onClick={() => setNotice('')}>{notice}</button>}
      {confirmClear && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal">
            <AlertTriangle className="amber-icon" />
            <h2>清除全部数据</h2>
            <p>确定要清除所有书籍、进度和书签吗？此操作不可撤销。</p>
            <div><button className="secondary-button" onClick={() => setConfirmClear(false)}>取消</button><button className="danger-button" onClick={clearAll}>确认清除</button></div>
          </div>
        </div>
      )}
    </main>
  );
}

function WindowFrame({ children, onSettings, showBack, onBack, title }: { children: React.ReactNode; onSettings?: () => void; showBack?: boolean; onBack?: () => void; title?: string }) {
  return (
    <div className="window-frame">
      <header className="window-top">
        <span className="dots"><i /><i /><i /></span>
        {showBack && <button className="text-button" onClick={onBack}><ArrowLeft />返回</button>}
        <span className="brand"><BookOpen />{title ?? 'ReadingOutLoud'}</span>
        {onSettings && <button className="settings-button" onClick={onSettings}><SettingsIcon />设置</button>}
      </header>
      {children}
    </div>
  );
}

function BookCover({ book, large = false }: { book: Book; large?: boolean }) {
  return <div className={`book-cover ${book.coverTone} ${large ? 'large' : ''}`}><BookOpen /><span>{book.title.slice(0, 12)}</span><small>{book.format}</small></div>;
}

function ProgressBar({ value }: { value: number }) {
  return <div className="progress"><span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>;
}

function TtsDiagnosticCard({ entry, onCopy }: { entry: TtsLogEntry; onCopy: () => void }) {
  return (
    <div className="diagnostic-card">
      <strong>最近一次 TTS 诊断</strong>
      <dl>
        <div><dt>日志</dt><dd>{entry.id}</dd></div>
        <div><dt>阶段</dt><dd>{entry.step}</dd></div>
        <div><dt>引擎</dt><dd>{engineLabel[entry.engine]}</dd></div>
        <div><dt>原因</dt><dd>{entry.message}</dd></div>
        {entry.status && <div><dt>HTTP</dt><dd>{entry.status}</dd></div>}
        {entry.errorName && <div><dt>错误名</dt><dd>{entry.errorName}</dd></div>}
        {entry.errorMessage && <div><dt>错误信息</dt><dd>{entry.errorMessage}</dd></div>}
        {entry.voice && <div><dt>声音</dt><dd>{entry.voice}</dd></div>}
        {entry.textLength !== undefined && <div><dt>文本长度</dt><dd>{entry.textLength} 字</dd></div>}
        {entry.durationMs !== undefined && <div><dt>耗时</dt><dd>{entry.durationMs} ms</dd></div>}
        {entry.blobSize !== undefined && <div><dt>音频大小</dt><dd>{entry.blobSize} bytes</dd></div>}
      </dl>
      {entry.textSample && <p className="diagnostic-sample">{entry.textSample}</p>}
      <button className="secondary-button" onClick={onCopy}>复制诊断日志</button>
    </div>
  );
}

function TtsPanel({ settings, voices, language, onEngine, onApiKey, onVoice, onEdgeVoice }: { settings: LibraryState['settings']; voices: SpeechSynthesisVoice[]; language: Book['language']; onEngine: (engine: TtsEngine) => void; onApiKey: (key: string) => void; onVoice: (voiceURI: string) => void; onEdgeVoice: (voice: string) => void }) {
  const suggestedVoice = chooseVoice(voices, language, settings.preferredVoiceURI);
  return (
    <div className="tts-panel">
      <button className={settings.defaultTtsEngine === 'edge' ? 'selected' : ''} onClick={() => onEngine('edge')}><CheckCircle2 />系统内置语音（默认）<span>免费、免配置</span></button>
      <label className="voice-select">朗读声音 <select aria-label="朗读声音" value={settings.preferredVoiceURI} onChange={(event) => onVoice(event.target.value)}><option value="">自动选择推荐声音{suggestedVoice ? `：${suggestedVoice.name}` : ''}</option>{voices.map((voice) => <option key={voice.voiceURI} value={voice.voiceURI}>{voiceLabel(voice, suggestedVoice)}</option>)}</select></label>
      <button className={settings.defaultTtsEngine === 'edge-online' ? 'selected' : ''} onClick={() => onEngine('edge-online')}><CheckCircle2 />Edge TTS 在线语音<span>更自然，需联网</span></button>
      {settings.defaultTtsEngine === 'edge-online' && <label className="voice-select">Edge 声音 <select aria-label="Edge 声音" value={settings.edgeVoice} onChange={(event) => onEdgeVoice(event.target.value)}>{edgeVoices.map((voice) => <option key={voice.value} value={voice.value}>{voice.label}</option>)}</select></label>}
      <button className={settings.defaultTtsEngine === 'minimax' ? 'selected' : ''} onClick={() => onEngine('minimax')}><span className="radio" />MiniMax<span>高音质大模型语音</span></button>
      {requiresApiKey(settings.defaultTtsEngine) && <input placeholder="请输入 MiniMax API Key" value={settings.apiKey} onChange={(event) => onApiKey(event.target.value)} />}
      <button className="secondary-button" onClick={() => onEngine(settings.defaultTtsEngine)}>试听 10 秒</button>
    </div>
  );
}

function SpeedPicker({ value, onChange }: { value: Speed; onChange: (speed: Speed) => void }) {
  return <div className="speed-picker">{speeds.map((speed) => <button className={speed === value ? 'active' : ''} key={speed} onClick={() => onChange(speed)}>{speed}x</button>)}</div>;
}

function ActionRow({ icon, title, text, action, onClick, danger }: { icon: React.ReactNode; title: string; text: string; action: string; onClick: () => void; danger?: boolean }) {
  return <div className="control-row">{icon}<div><h3>{title}</h3><p>{text}</p></div><button className={danger ? 'danger-button' : 'secondary-button'} onClick={onClick}>{action}</button></div>;
}

function Segment({ values }: { values: string[] }) {
  const [active, setActive] = useState(values[1]);
  return <div className="segment">{values.map((value) => <button className={value === active ? 'active' : ''} onClick={() => setActive(value === active ? '' : value)} key={value}>{value}</button>)}</div>;
}

function SettingsSection({ index, title, children }: { index: number; title: string; children: React.ReactNode }) {
  return <section className="settings-section"><h2><span>{index}</span>{title}</h2><div>{children}</div></section>;
}

function ErrorIcon({ icon }: { icon: 'file' | 'wave' | 'cloud' | 'play' }) {
  if (icon === 'cloud') return <CloudOff size={64} />;
  if (icon === 'play') return <SkipBack size={64} />;
  if (icon === 'wave') return <Gauge size={64} />;
  return <FileText size={64} />;
}

function sortBooks(progress: LibraryState['progress']) {
  return (a: Book, b: Book) => {
    const aTime = progress[a.id]?.updatedAt ?? a.createdAt;
    const bTime = progress[b.id]?.updatedAt ?? b.createdAt;
    return bTime.localeCompare(aTime);
  };
}

function readTextFile(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

function buildNarration(sentences: LibraryState['sentences'], startIndex: number, endIndex: number, maxChars = 4200) {
  const selected: LibraryState['sentences'] = [];
  let estimatedChars = 0;
  for (const sentence of sentences.slice(startIndex, endIndex + 1)) {
    const normalized = normalizeSpeechText(sentence.text);
    if (selected.length && estimatedChars + normalized.length > maxChars) break;
    selected.push(sentence);
    estimatedChars += normalized.length + 2;
  }
  let cursor = 0;
  const offsets: Array<{ index: number; start: number; end: number }> = [];
  const parts = selected.map((sentence, localIndex) => {
      const text = normalizeSpeechText(sentence.text);
      const index = startIndex + localIndex;
      const start = cursor;
      const end = start + text.length;
      offsets.push({ index, start, end });
      cursor = end + speechJoiner(text, localIndex).length;
      return text;
    });
  const text = parts.reduce((draft, part, localIndex) => `${draft}${part}${speechJoiner(part, localIndex)}`, '').trim();
  return { text, offsets, endIndex: offsets[offsets.length - 1]?.index ?? startIndex };
}

function normalizeSpeechText(text: string) {
  return text
    .replace(/\s+/g, ' ')
    .replace(/([“‘「『])\s+/g, '$1')
    .replace(/\s+([”’」』])/g, '$1')
    .replace(/\s*([，、。！？；：,.!?;:])\s*/g, '$1')
    .replace(/([。！？!?]){2,}/g, '$1')
    .trim();
}

function speechJoiner(text: string, localIndex: number) {
  if (!text) return '';
  const isParagraphBreak = (localIndex + 1) % 4 === 0;
  if (/[。！？!?；;]$/.test(text)) return isParagraphBreak ? '\n\n' : '';
  if (/[，、,:：]$/.test(text)) return '';
  return isParagraphBreak ? '。\n\n' : '。';
}

function findNarrationSentenceIndex(offsets: Array<{ index: number; start: number; end: number }>, charIndex: number) {
  const found = offsets.find((offset) => charIndex >= offset.start && charIndex <= offset.end);
  if (found) return found.index;
  const previous = [...offsets].reverse().find((offset) => charIndex >= offset.start);
  return previous?.index ?? offsets[0]?.index ?? 0;
}

function sortVoices(voices: SpeechSynthesisVoice[]) {
  return [...voices].sort((a, b) => voiceScore(b) - voiceScore(a) || voiceLabel(a).localeCompare(voiceLabel(b)));
}

function chooseVoice(voices: SpeechSynthesisVoice[], language: Book['language'], preferredVoiceURI: string) {
  const preferred = voices.find((voice) => voice.voiceURI === preferredVoiceURI);
  if (preferred) return preferred;
  const prefix = language === 'en' ? 'en' : 'zh';
  const matching = voices.filter((voice) => voice.lang.toLowerCase().startsWith(prefix));
  return sortVoices(matching.length ? matching : voices)[0];
}

function voiceScore(voice: SpeechSynthesisVoice) {
  const name = `${voice.name} ${voice.voiceURI}`.toLowerCase();
  let score = 0;
  if (voice.localService) score += 2;
  if (name.includes('natural')) score += 14;
  if (name.includes('neural')) score += 13;
  if (name.includes('premium')) score += 11;
  if (name.includes('enhanced')) score += 10;
  if (name.includes('online')) score += 8;
  if (name.includes('microsoft')) score += 7;
  if (name.includes('apple')) score += 7;
  if (name.includes('siri')) score += 6;
  if (name.includes('xiaoxiao') || name.includes('xiaoyi') || name.includes('yunxi') || name.includes('yunyang')) score += 8;
  if (name.includes('tingting') || name.includes('mei-jia') || name.includes('sin-ji')) score += 5;
  if (name.includes('compact')) score -= 8;
  if (name.includes('eloquence')) score -= 8;
  return score;
}

function voiceQuality(voice: SpeechSynthesisVoice) {
  const score = voiceScore(voice);
  if (score >= 18) return '高质量';
  if (score >= 12) return '较自然';
  if (score >= 6) return '普通';
  return '不推荐';
}

function voiceLabel(voice: SpeechSynthesisVoice, suggestedVoice?: SpeechSynthesisVoice) {
  const service = voice.localService ? '本机' : '在线';
  const recommended = suggestedVoice?.voiceURI === voice.voiceURI ? '推荐 · ' : '';
  return `${recommended}${voiceQuality(voice)} · ${voice.name} · ${voice.lang} · ${service}`;
}

function naturalRate(speed: Speed, language: Book['language']) {
  const zhScale = language === 'en' ? 1 : 0.94;
  if (speed <= 0.75) return 0.78 * zhScale;
  if (speed === 1) return 0.9 * zhScale;
  if (speed === 1.25) return 1.04 * zhScale;
  if (speed === 1.5) return 1.18 * zhScale;
  return 1.34 * zhScale;
}

function edgeRate(speed: Speed) {
  if (speed <= 0.75) return '-14%';
  if (speed === 1) return '-6%';
  if (speed === 1.25) return '+8%';
  if (speed === 1.5) return '+18%';
  return '+32%';
}

function edgePlaybackErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (isAutoplayError(error)) return '浏览器阻止自动播放，请点击开始播放重试。';
  if (/413|too long|过长/i.test(message)) return 'Edge TTS 文本片段过长，请重试。';
  if (/timeout|timed out|HTTP 500|Edge TTS failed|超时/i.test(message)) return 'Edge TTS 在线生成超时或网络波动，请重试。';
  return 'Edge TTS 播放失败，请重试或切换系统内置语音。';
}

function isAutoplayError(error: unknown) {
  const isDomException = typeof DOMException !== 'undefined' && error instanceof DOMException;
  const name = isDomException || error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  return name === 'NotAllowedError' || /notallowed|play\(\) failed|user.*interact|autoplay/i.test(message);
}

function errorDetails(error: unknown) {
  if (error instanceof Error) return { errorName: error.name, errorMessage: error.message };
  return { errorMessage: String(error) };
}

function mediaErrorDetails(audio: HTMLAudioElement) {
  return {
    errorName: 'MediaError',
    errorMessage: mediaErrorMessage(audio.error?.code),
    mediaErrorCode: audio.error?.code,
    mediaNetworkState: audio.networkState,
    mediaReadyState: audio.readyState,
  };
}

function mediaErrorMessage(code?: number) {
  return {
    1: 'MEDIA_ERR_ABORTED',
    2: 'MEDIA_ERR_NETWORK',
    3: 'MEDIA_ERR_DECODE',
    4: 'MEDIA_ERR_SRC_NOT_SUPPORTED',
  }[code ?? 0] ?? 'UNKNOWN_MEDIA_ERROR';
}

function makeTtsLogId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function readTtsLogEntries(): TtsLogEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(ttsLogStorageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, maxTtsLogEntries) : [];
  } catch {
    return [];
  }
}

function writeTtsLogEntries(entries: TtsLogEntry[]) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(ttsLogStorageKey, JSON.stringify(entries.slice(0, maxTtsLogEntries)));
}

function clearTtsLogEntries() {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(ttsLogStorageKey);
}

function requiresApiKey(engine: TtsEngine) {
  return engine === 'minimax' || engine === 'other';
}

function cancelSpeech() {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function formatRecent(date?: string) {
  if (!date) return '尚未开始';
  return new Date(date).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

function languageLabel(language: Book['language']) {
  return { zh: '中文', en: 'English', mixed: '混合文本', unknown: '未识别' }[language];
}

function saveBookProgress(state: LibraryState, bookId: string, time: number, sentenceId: string, chapterId: string): LibraryState {
  const sentences = state.sentences.filter((sentence) => sentence.bookId === bookId);
  const total = sentences.reduce((sum, sentence) => sum + sentence.durationSec, 0);
  const previous = state.progress[bookId];
  const progressPercent = total ? Math.min(100, Math.round((time / total) * 100)) : 0;
  return {
    ...state,
    books: state.books.map((book) => book.id === bookId ? { ...book, lastPlayedAt: new Date().toISOString(), updatedAt: new Date().toISOString() } : book),
    progress: {
      ...state.progress,
      [bookId]: {
        bookId,
        chapterId,
        sentenceId,
        currentTimeSec: Math.max(0, Math.min(total, time)),
        totalDurationSec: total,
        progressPercent,
        speed: previous?.speed ?? state.settings.defaultSpeed,
        ttsEngine: previous?.ttsEngine ?? state.settings.defaultTtsEngine,
        updatedAt: new Date().toISOString(),
      },
    },
  };
}

function seekProgress(state: LibraryState, bookId: string, targetTime: number): LibraryState {
  const sentences = state.sentences.filter((sentence) => sentence.bookId === bookId);
  const total = sentences.reduce((sum, sentence) => sum + sentence.durationSec, 0);
  const safeTime = Math.max(0, Math.min(total, targetTime));
  const target = [...sentences].reverse().find((sentence) => sentence.startTimeSec <= safeTime) ?? sentences[0];
  return target ? saveBookProgress(state, bookId, safeTime, target.id, target.chapterId) : state;
}

function advancePlayback(state: LibraryState, bookId: string, seconds: number): LibraryState {
  const progress = state.progress[bookId];
  if (!progress) return state;
  return seekProgress(state, bookId, progress.currentTimeSec + seconds * progress.speed);
}

function updateBookSpeed(state: LibraryState, bookId: string, speed: Speed): LibraryState {
  const progress = state.progress[bookId];
  if (!progress) return state;
  return { ...state, progress: { ...state.progress, [bookId]: { ...progress, speed, updatedAt: new Date().toISOString() } } };
}

function updateBookEngine(state: LibraryState, bookId: string, ttsEngine: TtsEngine): LibraryState {
  const progress = state.progress[bookId];
  if (!progress) return state;
  return { ...state, progress: { ...state.progress, [bookId]: { ...progress, ttsEngine, updatedAt: new Date().toISOString() } } };
}

function recoverFromError(kind: ErrorKind, view: Extract<View, { name: 'error' }>, fileInputRef: React.RefObject<HTMLInputElement>, setView: (view: View) => void, setIsPlaying: (value: boolean) => void) {
  if (kind === 'tts-failed') {
    setView(view.bookId ? { name: 'ready', bookId: view.bookId } : { name: 'home' });
    return;
  }
  if (kind === 'network' || kind === 'autoplay') {
    if (view.bookId) {
      setIsPlaying(true);
      setView({ name: 'player', bookId: view.bookId });
    }
    return;
  }
  fileInputRef.current?.click();
}

function returnFromSettings(view: Extract<View, { name: 'settings' }>): View {
  if (!view.bookId || view.previous === 'home') return { name: 'home' };
  if (view.previous === 'ready') return { name: 'ready', bookId: view.bookId };
  if (view.previous === 'player') return { name: 'player', bookId: view.bookId };
  if (view.previous === 'expanded') return { name: 'expanded', bookId: view.bookId };
  if (view.previous === 'bookmarks') return { name: 'bookmarks', bookId: view.bookId, source: 'player' };
  return { name: 'home' };
}

function primaryErrorAction(kind: ErrorKind) {
  return {
    'unsupported-format': '重新上传',
    'file-too-large': '重新上传',
    'scanned-pdf': '重新上传',
    'txt-encoding': '切换编码',
    'tts-failed': '重试',
    network: '重试连接',
    autoplay: '开始播放',
    'parse-failed': '重新上传',
  }[kind];
}
