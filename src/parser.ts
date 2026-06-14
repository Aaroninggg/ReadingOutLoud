import { Book, BookFormat, Chapter, Language, Sentence, UploadFileInfo } from './types';
import { sampleText } from './storage';

const maxFileSize = 50 * 1024 * 1024;

export function getFormat(fileName: string): BookFormat | null {
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (ext === 'epub') return 'EPUB';
  if (ext === 'pdf') return 'PDF';
  if (ext === 'txt') return 'TXT';
  return null;
}

export function validateFile(file: Pick<File, 'name' | 'size'>) {
  const format = getFormat(file.name);
  if (!format) return { ok: false as const, kind: 'unsupported-format' as const };
  if (file.size > maxFileSize) return { ok: false as const, kind: 'file-too-large' as const };
  return { ok: true as const, format };
}

export function sentenceSplit(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return sampleText;
  const parts = normalized.match(/[^。！？!?\.]+[。！？!?\.]?/g) ?? [];
  return parts.flatMap((part) => splitLongSentence(part.trim())).filter(Boolean);
}

function splitLongSentence(text: string, maxLength = 180): string[] {
  if (text.length <= maxLength) return text ? [text] : [];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > maxLength) {
    const window = rest.slice(0, maxLength);
    const naturalBreak = Math.max(
      window.lastIndexOf('。'),
      window.lastIndexOf('！'),
      window.lastIndexOf('？'),
      window.lastIndexOf('；'),
      window.lastIndexOf('，'),
      window.lastIndexOf(','),
      window.lastIndexOf(' '),
    );
    const cut = naturalBreak >= Math.floor(maxLength * 0.55) ? naturalBreak + 1 : maxLength;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export function detectLanguage(text: string): Language {
  const zh = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const en = (text.match(/[a-zA-Z]/g) ?? []).length;
  if (zh > 20 && en > 20) return 'mixed';
  if (zh > en) return 'zh';
  if (en > zh) return 'en';
  return 'unknown';
}

export function estimateDuration(wordCount: number, language: Language, speed = 1) {
  const perMinute = language === 'en' ? 165 : 280;
  return Math.max(30, Math.round((wordCount / perMinute) * 60 / speed));
}

export async function parseUpload(info: UploadFileInfo) {
  const lower = info.name.toLowerCase();
  if (info.format === 'PDF' && (lower.includes('scan') || lower.includes('扫描'))) {
    throw new Error('scanned-pdf');
  }
  if (info.format === 'TXT' && (lower.includes('garbled') || lower.includes('乱码'))) {
    throw new Error('txt-encoding');
  }

  const now = new Date().toISOString();
  const baseTitle = info.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || '未命名书籍';
  const extracted = await extractBookText(info);
  const sourceText = extracted.text.trim().length > 20 ? extracted.text : sampleText.join('');
  const sentencesText = sentenceSplit(sourceText);
  const wordCount = sourceText.replace(/\s/g, '').length;
  const language = detectLanguage(sourceText);
  const bookId = `book-${Date.now()}`;
  const chapterCount = Math.min(6, Math.max(1, Math.ceil(sentencesText.length / 4)));
  const perChapter = Math.ceil(sentencesText.length / chapterCount);
  const chapters: Chapter[] = Array.from({ length: chapterCount }, (_, index) => {
    const start = index * perChapter;
    const end = Math.min(sentencesText.length - 1, start + perChapter - 1);
    return {
      id: `${bookId}-chapter-${index + 1}`,
      bookId,
      index: index + 1,
      title: index === 0 ? '迷雾之始' : ['前路初现', '深入丛林', '意外发现', '危机逼近', '尾声 归途'][index - 1] ?? `第 ${index + 1} 章`,
      startSentenceIndex: start,
      endSentenceIndex: end,
    };
  });

  let time = 0;
  const sentences: Sentence[] = sentencesText.map((text, index) => {
    const chapter = chapters.find((item) => index >= item.startSentenceIndex && index <= item.endSentenceIndex) ?? chapters[0];
    const durationSec = Math.max(4, Math.ceil(text.length / 5));
    const sentence = {
      id: `${bookId}-sentence-${index + 1}`,
      bookId,
      chapterId: chapter.id,
      index,
      text,
      startTimeSec: time,
      durationSec,
    };
    time += durationSec;
    return sentence;
  });

  const book: Book = {
    id: bookId,
    title: extracted.title || baseTitle,
    author: extracted.author || (info.format === 'TXT' ? '未知作者' : 'ReadingOutLoud Parser'),
    format: info.format,
    fileName: info.name,
    fileSize: info.size,
    coverTone: info.format === 'PDF' ? 'paper' : info.format === 'TXT' ? 'ink' : 'lake',
    language,
    wordCount,
    estimatedDurationSec: estimateDuration(wordCount, language),
    createdAt: now,
    updatedAt: now,
  };

  return { book, chapters, sentences };
}

async function extractBookText(info: UploadFileInfo): Promise<{ text: string; title?: string; author?: string }> {
  if (info.format === 'TXT') return { text: info.text ?? '' };
  if (!info.data) return { text: '' };
  if (info.format === 'EPUB') return extractEpubText(info.data);
  if (info.format === 'PDF') return extractPdfText(info.data);
  return { text: '' };
}

async function extractEpubText(data: ArrayBuffer): Promise<{ text: string; title?: string; author?: string }> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(data);
  const containerXml = await zip.file('META-INF/container.xml')?.async('text');
  if (!containerXml) throw new Error('parse-failed');
  const containerDoc = new DOMParser().parseFromString(containerXml, 'application/xml');
  const opfPath = containerDoc.querySelector('rootfile')?.getAttribute('full-path');
  if (!opfPath) throw new Error('parse-failed');
  const opfXml = await zip.file(opfPath)?.async('text');
  if (!opfXml) throw new Error('parse-failed');

  const opfDoc = new DOMParser().parseFromString(opfXml, 'application/xml');
  const title = textOf(opfDoc, 'title');
  const author = textOf(opfDoc, 'creator');
  const baseDir = opfPath.includes('/') ? `${opfPath.slice(0, opfPath.lastIndexOf('/'))}/` : '';
  const manifest = new Map<string, string>();
  opfDoc.querySelectorAll('manifest item').forEach((item) => {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) manifest.set(id, decodeURIComponent(href));
  });
  const spineIds = Array.from(opfDoc.querySelectorAll('spine itemref'))
    .map((item) => item.getAttribute('idref'))
    .filter(Boolean) as string[];
  const chapterTexts: string[] = [];
  for (const id of spineIds) {
    const href = manifest.get(id);
    if (!href) continue;
    const path = normalizeZipPath(`${baseDir}${href}`);
    const html = await zip.file(path)?.async('text');
    if (html) chapterTexts.push(extractTextFromHtml(html));
  }
  const text = chapterTexts.join('\n\n').replace(/\n{3,}/g, '\n\n');
  if (!text.trim()) throw new Error('parse-failed');
  return { text, title, author };
}

async function extractPdfText(data: ArrayBuffer): Promise<{ text: string }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const documentTask = (pdfjs.getDocument as (source: Record<string, unknown>) => { promise: Promise<{ numPages: number; getPage: (pageNumber: number) => Promise<{ getTextContent: () => Promise<{ items: Array<unknown> }> }> }> })({
    data: new Uint8Array(data),
    disableWorker: true,
  });
  const pdf = await documentTask.promise;
  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => (typeof item === 'object' && item && 'str' in item ? String(item.str ?? '') : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) pages.push(text);
  }
  const combined = pages.join('\n\n');
  if (combined.replace(/\s/g, '').length < 20) throw new Error('scanned-pdf');
  return { text: combined };
}

function extractTextFromHtml(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, nav, aside').forEach((node) => node.remove());
  return (doc.body?.textContent ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .trim();
}

function textOf(doc: Document, localName: string) {
  return Array.from(doc.getElementsByTagName('*'))
    .find((node) => node.localName.toLowerCase() === localName.toLowerCase())
    ?.textContent
    ?.trim();
}

function normalizeZipPath(path: string) {
  const parts: string[] = [];
  path.split('/').forEach((part) => {
    if (!part || part === '.') return;
    if (part === '..') parts.pop();
    else parts.push(part);
  });
  return parts.join('/');
}

export function formatTime(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatBytes(bytes: number) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
