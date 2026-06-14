import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parseUpload, validateFile } from './parser';

describe('book parser', () => {
  it('validates supported formats and file size', () => {
    expect(validateFile({ name: 'book.epub', size: 1024 })).toEqual({ ok: true, format: 'EPUB' });
    expect(validateFile({ name: 'book.pdf', size: 1024 })).toEqual({ ok: true, format: 'PDF' });
    expect(validateFile({ name: 'book.txt', size: 1024 })).toEqual({ ok: true, format: 'TXT' });
    expect(validateFile({ name: 'book.docx', size: 1024 })).toEqual({ ok: false, kind: 'unsupported-format' });
    expect(validateFile({ name: 'book.txt', size: 51 * 1024 * 1024 })).toEqual({ ok: false, kind: 'file-too-large' });
  });

  it('parses real TXT content into sentences', async () => {
    const parsed = await parseUpload({
      name: '真实文本.txt',
      size: 1200,
      format: 'TXT',
      text: '第一句是真实上传的文本。第二句会继续朗读。第三句用于确认句子切分。',
    });

    expect(parsed.book.title).toBe('真实文本');
    expect(parsed.book.format).toBe('TXT');
    expect(parsed.sentences.map((sentence) => sentence.text)).toContain('第一句是真实上传的文本。');
    expect(parsed.chapters.length).toBeGreaterThan(0);
  });

  it('keeps full books and splits very long sentence-like text', async () => {
    const manySentences = Array.from({ length: 90 }, (_, index) => `第${index + 1}句会被保留下来。`).join('');
    const longText = '没有明显断句的长段落'.repeat(40);
    const parsedMany = await parseUpload({ name: '九十句.txt', size: 4096, format: 'TXT', text: manySentences });
    const parsedLong = await parseUpload({ name: '长段落.txt', size: 4096, format: 'TXT', text: longText });

    expect(parsedMany.sentences.length).toBe(90);
    expect(parsedLong.sentences.length).toBeGreaterThan(1);
    expect(Math.max(...parsedLong.sentences.map((sentence) => sentence.text.length))).toBeLessThanOrEqual(180);
  });

  it('extracts metadata and spine text from a minimal EPUB', async () => {
    const zip = new JSZip();
    zip.file('META-INF/container.xml', `<?xml version="1.0"?>
      <container>
        <rootfiles>
          <rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`);
    zip.file('OPS/content.opf', `<?xml version="1.0"?>
      <package>
        <metadata>
          <dc:title xmlns:dc="http://purl.org/dc/elements/1.1/">瓦尔登湖</dc:title>
          <dc:creator xmlns:dc="http://purl.org/dc/elements/1.1/">Henry David Thoreau</dc:creator>
        </metadata>
        <manifest>
          <item id="chapter-1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="chapter-1"/>
        </spine>
      </package>`);
    zip.file('OPS/chapter1.xhtml', `<html><body><h1>第一章</h1><p>湖边的清晨安静而明亮。风从树间穿过。</p></body></html>`);
    const data = await zip.generateAsync({ type: 'arraybuffer' });
    const parsed = await parseUpload({ name: 'walden.epub', size: data.byteLength, format: 'EPUB', data });

    expect(parsed.book.title).toBe('瓦尔登湖');
    expect(parsed.book.author).toBe('Henry David Thoreau');
    expect(parsed.sentences.some((sentence) => sentence.text.includes('湖边的清晨'))).toBe(true);
  });
});
