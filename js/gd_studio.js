/*
 * @name GD Studio 多平台解析
 * @description 原平台 ID 直连与国内备用源并发竞速，首个有效播放链接立即返回
 * @version 1.4.0
 * @author LS•OpenAI
 * @homepage https://music-api.gdstudio.xyz/
 *
 * API 来源：GD音乐台(music.gdstudio.xyz)
 * 仅供学习研究，非商业使用；使用 API 请注明出处。
 */
'use strict';

const lxApi = globalThis.lx;
if (!lxApi || !lxApi.EVENT_NAMES || typeof lxApi.on !== 'function' ||
    typeof lxApi.send !== 'function' || typeof lxApi.request !== 'function') {
  throw new Error('GD Studio：当前环境缺少洛雪自定义源 API。');
}

const API_BASE = 'https://music-api.gdstudio.xyz/api.php';
const DEBUG = false;
const REQUEST_TIMEOUT = 5500;
const SEARCH_COUNT = 6;
const MATCH_THRESHOLD = 0.60;

const NATIVE_SOURCE_MAP = {
  wy: 'netease',
  tx: 'tencent',
  kw: 'kuwo',
};

// 仅使用国内可用/可测试的平台，不再请求 Tidal、Apple Music、YouTube Music 等海外平台。
// Bilibili 与 Netease 是 GD Studio 文档列出的可用源；实际可用性仍以 API 返回为准。
const DOMESTIC_FALLBACK_SOURCES = ['netease', 'bilibili'];

const QUALITY_MAP = {
  '128k': '128',
  '192k': '192',
  '320k': '320',
  'flac': '740',
  'flac24bit': '999',
};

function now() { return Date.now(); }
function log() {
  if (DEBUG && typeof console !== 'undefined' && console.log) {
    const args = Array.prototype.slice.call(arguments);
    args.unshift('[GD Studio 1.4.0]');
    console.log.apply(console, args);
  }
}

function makeUrl(params) {
  const query = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== '')
    .map((key) => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key])))
    .join('&');
  return API_BASE + '?' + query;
}

function httpGet(url, label) {
  const started = now();
  return new Promise((resolve, reject) => {
    try {
      lxApi.request(url, {
        method: 'GET',
        timeout: REQUEST_TIMEOUT,
        headers: { 'User-Agent': 'Mozilla/5.0' },
      }, (err, resp, body) => {
        const elapsed = now() - started;
        if (err) {
          log((label || 'HTTP') + ' 失败 ' + elapsed + 'ms:', err.message || err);
          reject(err);
          return;
        }
        let data = body;
        if (data === undefined || data === null) data = resp && resp.body;
        if (typeof data === 'string') {
          try { data = JSON.parse(data); }
          catch (_) {
            reject(new Error('GD Studio 返回非 JSON：' + data.slice(0, 120)));
            return;
          }
        }
        log((label || 'HTTP') + ' 完成 ' + elapsed + 'ms' +
          ' status=' + ((resp && resp.statusCode) || 'unknown'));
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
  if (Array.isArray(value)) {
    return value.map((item) => typeof item === 'string' ? item : (item && item.name) || '')
      .filter(Boolean).join(' ');
  }
  if (value && typeof value === 'object') return String(value.name || '');
  return String(value).trim();
}

function normalizeText(value) {
  return String(value || '').toLowerCase()
    .replace(/\(.*?\)|\[.*?\]|（.*?）|【.*?】/g, ' ')
    .replace(/[^\w\u00C0-\u024F\u4E00-\u9FFF]+/g, ' ')
    .trim().replace(/\s+/g, ' ');
}

function artistText(value) {
  if (Array.isArray(value)) {
    return value.map((item) => typeof item === 'string' ? item : (item && item.name) || '')
      .filter(Boolean).join(' ');
  }
  if (value && typeof value === 'object') return String(value.name || '');
  return String(value || '');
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
  const foundArtist = normalizeText(artistText(item && (item.artist || item.singer || item.artists)));
  if (!wantedTitle || !foundTitle) return 0;

  let score = 0;
  if (wantedTitle === foundTitle) score = 0.80;
  else if (foundTitle.indexOf(wantedTitle) >= 0 || wantedTitle.indexOf(foundTitle) >= 0) score = 0.58;
  else {
    const words = wantedTitle.split(' ').filter(Boolean);
    const hits = words.filter((word) => foundTitle.indexOf(word) >= 0).length;
    score = words.length ? 0.50 * hits / words.length : 0;
  }
  if (wantedArtist && foundArtist) {
    if (wantedArtist === foundArtist) score += 0.20;
    else if (foundArtist.indexOf(wantedArtist) >= 0 || wantedArtist.indexOf(foundArtist) >= 0) score += 0.12;
  }
  return Math.min(score, 1);
}

function requestUrl(source, id, br, label) {
  return httpGet(makeUrl({ types: 'url', source: source, id: id, br: br }), label || ('取流 ' + source))
    .then((data) => {
      if (!data || typeof data.url !== 'string' || !/^https?:\/\//i.test(data.url)) {
        throw new Error(source + ' 未返回有效播放链接');
      }
      log('取流成功 source=' + source + ' br=' +
        (data.br !== undefined && data.br !== null ? data.br : br));
      // 保持 1.2.0 可用的字符串返回形式，不改成 { data: { url } }。
      return data.url;
    });
}

function searchAndFetch(source, title, artist, br) {
  const started = now();
  const keyword = (title + ' ' + artist).trim();
  const url = makeUrl({
    types: 'search', source: source, name: keyword,
    count: SEARCH_COUNT, pages: 1,
  });
  log('备用搜索启动 source=' + source + ' keyword=' + keyword);
  return httpGet(url, '搜索 ' + source).then((data) => {
    const results = getResults(data);
    let best = null;
    let bestScore = 0;
    results.forEach((item) => {
      const score = scoreTrack(item, title, artist);
      if (score > bestScore) {
        best = item;
        bestScore = score;
      }
    });
    const candidateId = best && (best.id !== undefined ? best.id :
      best.track_id !== undefined ? best.track_id : best.rid);
    if (!best || bestScore < MATCH_THRESHOLD || candidateId === undefined || candidateId === null) {
      throw new Error(source + ' 无可靠匹配，score=' + bestScore.toFixed(2));
    }
    log('匹配 source=' + source + ' score=' + bestScore.toFixed(2) +
      ' name=' + (best.name || best.title || 'unknown'));
    return requestUrl(source, candidateId, br, '备用取流 ' + source);
  }).then((playUrl) => {
    log('备用链路成功 source=' + source + ' total=' + (now() - started) + 'ms');
    return playUrl;
  });
}

// 第一个成功的请求立即获胜；单个请求失败不会提前终止整个竞速。
function firstSuccess(tasks) {
  return new Promise((resolve, reject) => {
    let pending = tasks.length;
    const errors = [];
    if (!pending) {
      reject(new Error('没有可用的取流请求'));
      return;
    }
    tasks.forEach((task, index) => {
      Promise.resolve().then(task).then((value) => {
        if (pending > 0) {
          pending = 0;
          resolve(value);
        }
      }).catch((error) => {
        errors[index] = error && (error.message || String(error));
        pending -= 1;
        if (pending === 0) {
          reject(new Error('所有并发取流路径均失败：' + errors.filter(Boolean).join('；')));
        }
      });
    });
  });
}

function getMusicUrl(sourceKey, musicInfo, quality) {
  const started = now();
  const nativeSource = NATIVE_SOURCE_MAP[sourceKey];
  const id = getTrackId(musicInfo);
  const br = QUALITY_MAP[quality] || '320';
  const title = getTitle(musicInfo);
  const artist = getArtist(musicInfo);

  log('请求 source=' + sourceKey + ' id=' + id + ' quality=' + quality +
    ' br=' + br + ' title=' + title);

  if (!nativeSource) return Promise.reject(new Error('未配置平台映射：' + sourceKey));

  const tasks = [];
  if (id !== null) {
    tasks.push(() => requestUrl(nativeSource, id, br, '原平台直连 ' + nativeSource));
  }

  if (title) {
    DOMESTIC_FALLBACK_SOURCES.forEach((fallbackSource) => {
      if (fallbackSource !== nativeSource) {
        tasks.push(() => searchAndFetch(fallbackSource, title, artist, br));
      }
    });
  }

  return firstSuccess(tasks).then((playUrl) => {
    log('最终成功 total=' + (now() - started) + 'ms');
    return playUrl;
  }).catch((error) => {
    log('最终失败 total=' + (now() - started) + 'ms:', error.message || error);
    throw error;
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
  return getMusicUrl(source, musicInfo, quality);
});

lxApi.send(lxApi.EVENT_NAMES.inited, {
  sources: {
    wy: { name: 'GD Studio 低延迟取流', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '192k', '320k', 'flac', 'flac24bit'] },
    tx: { name: 'GD Studio 低延迟取流', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '192k', '320k', 'flac', 'flac24bit'] },
    kw: { name: 'GD Studio 低延迟取流', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '192k', '320k', 'flac', 'flac24bit'] },
  },
});

log('初始化完成 v1.4.0；原平台直连 + 网易云/B站并发备用；首个有效 URL 返回；无海外平台串行回退。');
