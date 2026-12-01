/*
 * @name GD Studio 多平台解析
 * @description 使用 GD Studio API 解析网易云、QQ 音乐、酷我曲目播放链接
 * @version 1.2.0
 * @author LS•OpenAI
 * @homepage https://music-api.gdstudio.xyz/
 *
 * API 来源：GD音乐台(music.gdstudio.xyz)
 * 使用限制以 GD Studio API 文档为准：学习研究、非商业使用；注明出处。
 */
'use strict';

// 使用洛雪注入的 lx，避免在脚本全局作用域重复声明 lx。
const lxApi = globalThis.lx;
if (!lxApi || !lxApi.EVENT_NAMES || typeof lxApi.on !== 'function' ||
    typeof lxApi.send !== 'function' || typeof lxApi.request !== 'function') {
  throw new Error('GD Studio：当前环境缺少洛雪自定义源 API。');
}

const API_BASE = 'https://music-api.gdstudio.xyz/api.php';
const DEBUG = true;
const ENABLE_FOREIGN_FALLBACK = true;
const SEARCH_COUNT = 8;

// 洛雪原生平台 -> GD Studio 平台。
const NATIVE_SOURCE_MAP = {
  wy: 'netease',
  tx: 'tencent',
  kw: 'kuwo',
};

// 优先尝试文档中注明相对稳定的 JOOX、B 站；其余平台属于实验性尝试。
// API 可用平台会动态变化，失败时会自动跳过。
const FOREIGN_SOURCES = ['joox', 'bilibili', 'tidal', 'apple', 'ytmusic'];

const QUALITY_MAP = {
  '128k': '128',
  '192k': '192',
  '320k': '320',
  'flac': '740',
  'flac24bit': '999',
};

function log(...args) {
  if (DEBUG && typeof console !== 'undefined' && console.log) {
    console.log('[GD Studio]', ...args);
  }
}

function makeUrl(params) {
  const query = Object.keys(params).filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== '')
    .map((key) => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key])))
    .join('&');
  return API_BASE + '?' + query;
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    log('GET', url);
    try {
      lxApi.request(url, {
        method: 'GET',
        timeout: 15000,
        headers: { 'User-Agent': 'Mozilla/5.0' },
      }, (err, resp, body) => {
        if (err) {
          log('HTTP 错误', err);
          reject(err);
          return;
        }
        let data = body;
        if (data === undefined || data === null) data = resp && resp.body;
        if (typeof data === 'string') {
          try { data = JSON.parse(data); }
          catch (_) {
            reject(new Error('GD Studio 返回非 JSON：' + data.slice(0, 160)));
            return;
          }
        }
        resolve(data);
      });
    } catch (error) {
      reject(error);
    }
  });
}

function getTrackId(info) {
  if (!info || typeof info !== 'object') return null;
  const fields = ['songmid', 'musicId', 'trackId', 'id', 'mid', 'rid'];
  for (let i = 0; i < fields.length; i += 1) {
    const value = info[fields[i]];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function getTitle(info) {
  if (!info) return '';
  return String(info.name || info.title || info.musicName || info.songName || '').trim();
}

function getArtist(info) {
  if (!info) return '';
  const value = info.artist || info.singer || info.artists || info.author || '';
  if (Array.isArray(value)) return value.map((item) => typeof item === 'string' ? item : (item.name || '')).filter(Boolean).join(' ');
  if (value && typeof value === 'object') return String(value.name || '');
  return String(value).trim();
}

function normalizeText(value) {
  return String(value || '').toLowerCase().replace(/\(.*?\)|\[.*?\]|（.*?）|【.*?】/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

function getResults(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.data)) return data.data;
  if (data && Array.isArray(data.result)) return data.result;
  if (data && Array.isArray(data.list)) return data.list;
  return [];
}

function scoreTrack(item, title, artist) {
  const wantedTitle = normalizeText(title);
  const foundTitle = normalizeText(item && (item.name || item.title));
  const wantedArtist = normalizeText(artist);
  const foundArtist = normalizeText(item && (item.artist || item.singer || item.artists));
  if (!wantedTitle || !foundTitle) return 0;
  let score = 0;
  if (wantedTitle === foundTitle) score += 0.8;
  else if (foundTitle.indexOf(wantedTitle) >= 0 || wantedTitle.indexOf(foundTitle) >= 0) score += 0.55;
  else {
    const words = wantedTitle.split(' ').filter(Boolean);
    const hits = words.filter((word) => foundTitle.indexOf(word) >= 0).length;
    score += words.length ? 0.5 * hits / words.length : 0;
  }
  if (wantedArtist && foundArtist) {
    if (wantedArtist === foundArtist || foundArtist.indexOf(wantedArtist) >= 0 || wantedArtist.indexOf(foundArtist) >= 0) score += 0.2;
  }
  return score;
}

function requestUrl(source, id, br) {
  return httpGet(makeUrl({ types: 'url', source, id, br })).then((data) => {
    if (!data || typeof data.url !== 'string' || !/^https?:\/\//i.test(data.url)) {
      throw new Error('平台 ' + source + ' 未返回有效播放链接');
    }
    log('取流成功 source=' + source + ' br=' + (data.br || br));
    return data.url;
  });
}

function tryForeignSources(title, artist, br, index) {
  if (!title || index >= FOREIGN_SOURCES.length) {
    return Promise.reject(new Error('海外平台均未匹配成功'));
  }
  const source = FOREIGN_SOURCES[index];
  const keyword = (title + ' ' + artist).trim();
  const searchUrl = makeUrl({ types: 'search', source, name: keyword, count: SEARCH_COUNT, pages: 1 });
  log('跨平台搜索 source=' + source + ' keyword=' + keyword);
  return httpGet(searchUrl).then((data) => {
    const results = getResults(data);
    if (!results.length) throw new Error(source + ' 搜索无结果');
    let best = null;
    let bestScore = 0;
    results.forEach((item) => {
      const score = scoreTrack(item, title, artist);
      if (score > bestScore) { best = item; bestScore = score; }
    });
    if (!best || bestScore < 0.55 || best.id === undefined || best.id === null) {
      throw new Error(source + ' 匹配度不足，score=' + bestScore.toFixed(2));
    }
    log('候选匹配 source=' + source + ' title=' + (best.name || best.title) + ' score=' + bestScore.toFixed(2) + ' id=' + best.id);
    return requestUrl(source, best.id, br);
  }).catch((error) => {
    log('跳过海外平台 ' + source + ':', error.message || error);
    return tryForeignSources(title, artist, br, index + 1);
  });
}

function getMusicUrl(sourceKey, musicInfo, quality) {
  const gdSource = NATIVE_SOURCE_MAP[sourceKey];
  const id = getTrackId(musicInfo);
  const br = QUALITY_MAP[quality] || '320';
  let primary = Promise.reject(new Error('没有可用的原平台曲目 ID'));
  if (gdSource && id !== null) {
    primary = requestUrl(gdSource, id, br);
  }
  return primary.catch((error) => {
    log('原平台取流失败 source=' + gdSource + ' id=' + id + ':', error.message || error);
    if (!ENABLE_FOREIGN_FALLBACK) throw error;
    const title = getTitle(musicInfo);
    const artist = getArtist(musicInfo);
    if (!title) throw new Error('缺少歌曲名称，无法进行跨平台搜索');
    return tryForeignSources(title, artist, br, 0);
  });
}

lxApi.on(lxApi.EVENT_NAMES.request, ({ source, action, info }) => {
  if (!Object.prototype.hasOwnProperty.call(NATIVE_SOURCE_MAP, source)) {
    return Promise.reject(new Error('GD Studio 不支持洛雪平台：' + source));
  }
  if (action !== 'musicUrl') {
    return Promise.reject(new Error('GD Studio 不支持此操作：' + action));
  }
  const musicInfo = info && info.musicInfo;
  const quality = info && info.type;
  return getMusicUrl(source, musicInfo, quality).catch((error) => {
    log('最终解析失败：', error.message || error);
    throw error;
  });
});

lxApi.send(lxApi.EVENT_NAMES.inited, {
  sources: {
    wy: { name: 'GD Studio 多平台解析', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '192k', '320k', 'flac', 'flac24bit'] },
    tx: { name: 'GD Studio 多平台解析', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '192k', '320k', 'flac', 'flac24bit'] },
    kw: { name: 'GD Studio 多平台解析', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '192k', '320k', 'flac', 'flac24bit'] },
  },
});

log('初始化完成；海外平台失败时启用标题/歌手搜索匹配。');
