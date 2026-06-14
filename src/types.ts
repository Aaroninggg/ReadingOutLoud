export type BookFormat = 'EPUB' | 'PDF' | 'TXT';
export type Language = 'zh' | 'en' | 'mixed' | 'unknown';
export type TtsEngine = 'edge' | 'edge-online' | 'minimax' | 'other';
export type Speed = 0.75 | 1 | 1.25 | 1.5 | 2;

export interface Book {
  id: string;
  title: string;
  author: string;
  format: BookFormat;
  fileName: string;
  fileSize: number;
  coverTone: string;
  language: Language;
  wordCount: number;
  estimatedDurationSec: number;
  createdAt: string;
  updatedAt: string;
  lastPlayedAt?: string;
}

export interface Chapter {
  id: string;
  bookId: string;
  index: number;
  title: string;
  startSentenceIndex: number;
  endSentenceIndex: number;
}

export interface Sentence {
  id: string;
  bookId: string;
  chapterId: string;
  index: number;
  text: string;
  startTimeSec: number;
  durationSec: number;
}

export interface Progress {
  bookId: string;
  chapterId: string;
  sentenceId: string;
  currentTimeSec: number;
  totalDurationSec: number;
  progressPercent: number;
  speed: Speed;
  ttsEngine: TtsEngine;
  updatedAt: string;
}

export interface Bookmark {
  id: string;
  bookId: string;
  chapterId: string;
  sentenceId: string;
  chapterTitle: string;
  sentenceIndex: number;
  snippet: string;
  createdAt: string;
}

export interface Settings {
  defaultTtsEngine: TtsEngine;
  defaultSpeed: Speed;
  preferredVoiceURI: string;
  edgeVoice: string;
  lowStimMode: boolean;
  apiKeyStorageMode: 'session' | 'local';
  hasStoredApiKey: boolean;
  apiKey: string;
}

export interface LibraryState {
  books: Book[];
  chapters: Chapter[];
  sentences: Sentence[];
  progress: Record<string, Progress>;
  bookmarks: Bookmark[];
  settings: Settings;
}

export type ErrorKind =
  | 'unsupported-format'
  | 'file-too-large'
  | 'scanned-pdf'
  | 'txt-encoding'
  | 'tts-failed'
  | 'network'
  | 'autoplay'
  | 'parse-failed';

export type View =
  | { name: 'home' }
  | { name: 'uploading'; file: UploadFileInfo; source: 'empty' | 'shelf' | 'error' }
  | { name: 'ready'; bookId: string }
  | { name: 'player'; bookId: string }
  | { name: 'expanded'; bookId: string }
  | { name: 'bookmarks'; bookId: string; source: 'player' | 'expanded' }
  | { name: 'settings'; previous: ViewName; bookId?: string }
  | { name: 'error'; kind: ErrorKind; source: 'empty' | 'shelf' | 'ready' | 'player'; bookId?: string };

export type ViewName = View['name'];

export interface UploadFileInfo {
  name: string;
  size: number;
  format: BookFormat;
  text?: string;
  data?: ArrayBuffer;
}
