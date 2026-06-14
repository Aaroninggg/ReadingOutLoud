import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App';

function txtFile(name = '小王子.txt') {
  return new File(
    ['第一句。第二句。第三句。第四句。第五句。第六句。第七句。第八句。第九句。第十句。'],
    name,
    { type: 'text/plain' },
  );
}

function longTxtFile() {
  const text = Array.from({ length: 40 }, (_, index) => `第${index + 1}句，这是一段用于测试在线语音分片的较长中文内容。`).join('');
  return new File([text], '长篇测试.txt', { type: 'text/plain' });
}

async function uploadBook(user = userEvent.setup(), file = txtFile()) {
  render(<App />);
  const input = screen.getByLabelText('选择文件');
  await user.upload(input, file);
  expect(await screen.findByText(/正在上传并解析文件/)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('heading', { name: '解析完成，准备播放' })).toBeInTheDocument(), { timeout: 2500 });
  return user;
}

describe('ReadingOutLoud app', () => {
  it('starts at the empty home state', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'ReadingOutLoud' })).toBeInTheDocument();
    expect(screen.getByText('上传一本书，我会把它读给你听。')).toBeInTheDocument();
    expect(screen.getByText(/EPUB · PDF（文本型）· TXT/)).toBeInTheDocument();
  });

  it('validates unsupported uploads and shows a recoverable error', async () => {
    const user = userEvent.setup();
    render(<App />);
    fireEvent.change(screen.getByLabelText('选择文件'), { target: { files: [new File(['x'], 'demo.docx')] } });
    expect(await screen.findByRole('heading', { name: '文件格式不支持' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新上传' })).toBeInTheDocument();
  });

  it('uploads a text book, starts playback, and updates sentence focus', async () => {
    const user = await uploadBook();
    await user.click(screen.getByRole('button', { name: /开始朗读/ }));
    expect(await screen.findByRole('heading', { name: '迷雾之始' })).toBeInTheDocument();
    expect(screen.getByText('第一句。')).toHaveClass('current');
    await user.click(screen.getByRole('button', { name: /下一句/ }));
    expect(screen.getByText('第二句。')).toHaveClass('current');
  });

  it('continues a book from the bookshelf', async () => {
    const user = await uploadBook();
    await user.click(screen.getByRole('button', { name: /返回/ }));
    expect(screen.getByRole('heading', { name: '我的书架' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '继续播放《小王子》' }));
    expect(await screen.findByRole('heading', { name: '迷雾之始' })).toBeInTheDocument();
    expect(screen.getByText('第一句。')).toHaveClass('current');
  });

  it('keeps playback controls pinned while the reader text scrolls', async () => {
    const user = await uploadBook();
    await user.click(screen.getByRole('button', { name: /开始朗读/ }));
    expect(await screen.findByRole('heading', { name: '迷雾之始' })).toBeInTheDocument();

    const page = document.querySelector('.player-page') as HTMLElement | null;
    const reader = document.querySelector('.reader-text') as HTMLElement | null;
    const controls = document.querySelector('.player-bar') as HTMLElement | null;

    expect(reader).toBeInTheDocument();
    expect(controls).toBeInTheDocument();
    expect(page).toContainElement(reader);
    expect(page).toContainElement(controls);
  });

  it('adds, opens, and deletes a bookmark from expanded controls', async () => {
    const user = await uploadBook();
    await user.click(screen.getByRole('button', { name: /开始朗读/ }));
    await user.click(await screen.findByRole('button', { name: /后退15秒/ }));
    await user.click(screen.getByRole('button', { name: '暂停并展开更多' }));
    expect(await screen.findByRole('heading', { name: '已暂停' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '添加书签' }));
    expect(await screen.findByRole('heading', { name: '书签' })).toBeInTheDocument();
    expect(screen.getByText(/第 1 句/)).toBeInTheDocument();
    await user.click(screen.getByLabelText('删除书签'));
    expect(screen.getByText('还没有书签，播放时可以随时添加。')).toBeInTheDocument();
  });

  it('shows API key controls only for non Edge engines in settings', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /设置/ }));
    expect(screen.getByRole('heading', { name: /TTS 引擎管理/ })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('请输入 API Key')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/切换引擎/), 'minimax');
    expect(screen.getByPlaceholderText('请输入 API Key')).toBeInTheDocument();
  });

  it('offers Edge TTS online voices without requiring an API key', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /设置/ }));
    await user.selectOptions(screen.getByLabelText('切换引擎'), 'edge-online');
    expect(screen.getByLabelText('切换引擎')).toHaveValue('edge-online');
    expect(screen.getByLabelText('Edge 声音')).toHaveValue('zh-CN-XiaoxiaoNeural');
    expect(screen.getByRole('option', { name: /推荐 · 高质量 · 晓晓 Xiaoxiao/ })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('请输入 API Key')).not.toBeInTheDocument();
  });

  it('sends reading text to Edge TTS online and plays the returned audio', async () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:edge-tts') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });

    const fetchMock = vi.fn(async () => new Response(new Blob(['mp3'], { type: 'audio/mpeg' }), { status: 200 }));
    const playMock = vi.fn(async () => undefined);
    const pauseMock = vi.fn();

    class MockAudio {
      currentTime = 0;
      duration = 10;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      ontimeupdate: (() => void) | null = null;
      src: string;

      constructor(src: string) {
        this.src = src;
      }

      pause = pauseMock;
      play = playMock;
    }

    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('Audio', MockAudio);

    const user = await uploadBook();
    await user.click(screen.getByRole('button', { name: /Edge TTS 在线语音/ }));
    expect(screen.getByLabelText('Edge 声音')).toHaveValue('zh-CN-XiaoxiaoNeural');
    await user.click(screen.getByRole('button', { name: /开始朗读/ }));
    expect(await screen.findByRole('heading', { name: '迷雾之始' })).toBeInTheDocument();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, request] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(request.body));
    expect(url).toBe('/api/edge-tts');
    expect(request.method).toBe('POST');
    expect(request.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(body.text).toContain('第一句。');
    expect(body.voice).toBe('zh-CN-XiaoxiaoNeural');
    expect(body.lang).toBe('zh-CN');
    expect(body.rate).toBe('-14%');
    await waitFor(() => expect(playMock).toHaveBeenCalledTimes(1));

    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeObjectURL });
  });

  it('keeps Edge TTS online requests in short chunks for long books', async () => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:edge-tts-long') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    const fetchMock = vi.fn(async () => new Response(new Blob(['mp3'], { type: 'audio/mpeg' }), { status: 200 }));

    class MockAudio {
      currentTime = 0;
      duration = 10;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      ontimeupdate: (() => void) | null = null;
      src: string;

      constructor(src: string) {
        this.src = src;
      }

      pause = vi.fn();
      play = vi.fn(async () => undefined);
    }

    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('Audio', MockAudio);

    const user = await uploadBook(userEvent.setup(), longTxtFile());
    await user.click(screen.getByRole('button', { name: /Edge TTS 在线语音/ }));
    await user.click(screen.getByRole('button', { name: /开始朗读/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, request] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(request.body));
    expect(body.text.length).toBeLessThanOrEqual(180);
    expect(body.text).toContain('第1句');
  });

  it('shows diagnostic details when Edge TTS online fails', async () => {
    const fetchMock = vi.fn(async () => new Response('Edge TTS failed (edge-server-test): timeout', {
      status: 500,
      headers: { 'X-ReadOutLoud-TTS-Request-Id': 'edge-server-test' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const user = await uploadBook();
    await user.click(screen.getByRole('button', { name: /Edge TTS 在线语音/ }));
    await user.click(screen.getByRole('button', { name: /开始朗读/ }));

    expect(await screen.findByRole('heading', { name: 'TTS 失败' })).toBeInTheDocument();
    expect(screen.getByText('最近一次 TTS 诊断')).toBeInTheDocument();
    expect(screen.getByText('edge-failed')).toBeInTheDocument();
    expect(screen.getAllByText(/Edge TTS 在线生成超时或网络波动/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Edge TTS HTTP 500/)).toBeInTheDocument();
  });

  it('clears all local data after confirmation', async () => {
    const user = await uploadBook();
    await user.click(screen.getByRole('button', { name: /返回/ }));
    expect(screen.getByRole('heading', { name: '我的书架' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /设置/ }));
    await user.click(screen.getByRole('button', { name: '清除全部数据' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '确认清除' }));
    expect(screen.getByText('上传一本书，我会把它读给你听。')).toBeInTheDocument();
  });

  it('does not leak timers when rendering under fake timers', () => {
    vi.useFakeTimers();
    const { unmount } = render(<App />);
    unmount();
    vi.useRealTimers();
  });
});
