import { LibraryState, Settings } from './types';

export const speeds = [0.75, 1, 1.25, 1.5, 2] as const;

export const defaultSettings: Settings = {
  defaultTtsEngine: 'edge',
  defaultSpeed: 0.75,
  preferredVoiceURI: '',
  edgeVoice: 'zh-CN-XiaoxiaoNeural',
  lowStimMode: true,
  apiKeyStorageMode: 'session',
  hasStoredApiKey: false,
  apiKey: '',
};

export const sampleText = [
  '当我六岁那年，我在一本关于原始森林的书里，看到了一个精彩的画。',
  '书里说，蟒蛇把猎物整个吞下去，不嚼不咽，然后它就动弹不得。',
  '我仔细地想了想原始森林里的冒险故事。',
  '我也用彩色铅笔画出了我的第一幅画。',
  '我的画作一号，它是这样的。',
  '我把我的杰作拿给大人们看，问他们怕不怕。',
  '他们回答我说，为什么帽子会可怕呢。',
  '于是我又画了蟒蛇肚子里的样子，好让大人们能看懂。',
  '大人们总是需要解释，这让孩子们很累。',
  '后来我学会了把重要的东西轻轻放在心里。',
  '真正的旅行，不是为了抵达某个终点，而是为了在路上遇见另一个更好的自己。',
  '每一次出发，都是对未知的拥抱，也是对生活的重新确认。',
];

export const makeInitialState = (): LibraryState => ({
  books: [],
  chapters: [],
  sentences: [],
  progress: {},
  bookmarks: [],
  settings: defaultSettings,
});

export const storageKey = 'readingoutloud-state-v1';

export function loadState(): LibraryState {
  if (typeof localStorage === 'undefined') return makeInitialState();
  const raw = localStorage.getItem(storageKey);
  if (!raw) return makeInitialState();
  try {
    const parsed = JSON.parse(raw) as LibraryState;
    return {
      ...makeInitialState(),
      ...parsed,
      settings: { ...defaultSettings, ...parsed.settings },
    };
  } catch {
    return makeInitialState();
  }
}

export function saveState(state: LibraryState) {
  localStorage.setItem(storageKey, JSON.stringify(state));
}

export function clearState() {
  localStorage.removeItem(storageKey);
}
