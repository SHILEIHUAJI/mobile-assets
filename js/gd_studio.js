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

// 洛雪移动版自定义源运行环境：使用 globalThis.lx，不依赖 Node.js、axios 或浏览器 API。
const lxApi = globalThis.lx;
if (!lxApi || !lxApi.EVENT_NAMES || typeof lxApi.on !== 'function' || typeof lxApi.send !== 'function' || typeof lxApi.request !== 'function') {
  throw new Error('GD Studio：当前环境缺少洛雪自定义源 API（lx）。');
}

const API_BASE = 'https://music-api.gdstudio.xyz/api.php';
const DEBUG = false; // 调试期间开启；确认稳定后可改为 false

// 洛雪原生 source -> GD Studio source。仅接入洛雪现有平台键。
const SOURCE_MAP = {
  wy: 'netease',
  tx: 'tencent',
  kw: 'kuwo',
};

// 洛雪允许的音质 -> GD Studio br 参数
const QUALITY_MAP = {
  '128k': '128',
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
  const pairs = [];
  Object.keys(params).forEach((key) => {
    const value = params[key];
    if (value !== undefined && value !== null && value !== '') {
      pairs.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value)));
    }
  });
  return API_BASE + '?' + pairs.join('&');
}

// 洛雪 lx.request 是 callback API：callback(err, resp, body)。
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
          try {
            data = JSON.parse(data);
          } catch (parseError) {
            reject(new Error('GD Studio 返回非 JSON 内容：' + data.slice(0, 200)));
            return;
          }
        }
        log('响应', data);
        resolve(data);
      });
    } catch (error) {
      reject(error);
    }
  });
}

function getTrackId(musicInfo) {
  if (!musicInfo || typeof musicInfo !== 'object') return null;
  // 洛雪不同平台的曲目对象字段可能不同，按常见 ID 字段依次尝试。
  const fields = ['songmid', 'musicId', 'trackId', 'id', 'mid', 'rid'];
  for (let i = 0; i < fields.length; i += 1) {
    const value = musicInfo[fields[i]];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function getMusicUrl(musicInfo, quality, lxSource) {
  const id = getTrackId(musicInfo);
  if (id === null) return Promise.reject(new Error('GD Studio：歌曲信息中未找到曲目 ID。'));
  const gdSource = SOURCE_MAP[lxSource];
  if (!gdSource) return Promise.reject(new Error('GD Studio：不支持的洛雪平台：' + lxSource));
  const br = QUALITY_MAP[quality] || '320';
  const url = makeUrl({ types: 'url', source: gdSource, id, br });
  log('平台映射', lxSource, '->', gdSource, '曲目 ID：', id, '音质：', br);
  return httpGet(url).then((data) => {
    if (!data || typeof data.url !== 'string' || !/^https?:\/\//i.test(data.url)) {
      throw new Error('GD Studio：未返回有效播放链接。');
    }
    log('播放链接已解析，音质：', data.br || br);
    return data.url;
  });
}

// 注册洛雪请求事件。每个处理分支都返回 Promise。
lxApi.on(lxApi.EVENT_NAMES.request, ({ source, action, info }) => {
  if (!SOURCE_MAP[source]) return Promise.reject(new Error('GD Studio 未配置此洛雪平台：' + source));
  if (action !== 'musicUrl') return Promise.reject(new Error('GD Studio 不支持此操作：' + action));
  const musicInfo = info && info.musicInfo;
  const quality = info && info.type;
  return getMusicUrl(musicInfo, quality, source).catch((error) => {
    log('解析失败', error);
    return Promise.reject(error);
  });
});

// 必须发送 inited，洛雪才会认为脚本初始化完成。
lxApi.send(lxApi.EVENT_NAMES.inited, {
  sources: {
    wy: {
      name: 'GD Studio 网易云',
      type: 'music',
      actions: ['musicUrl'],
      qualitys: ['128k', '320k', 'flac', 'flac24bit'],
    },
    tx: {
      name: 'GD Studio QQ 音乐',
      type: 'music',
      actions: ['musicUrl'],
      qualitys: ['128k', '320k', 'flac', 'flac24bit'],
    },
    kw: {
      name: 'GD Studio 酷我',
      type: 'music',
      actions: ['musicUrl'],
      qualitys: ['128k', '320k', 'flac', 'flac24bit'],
    },
  },
});

log('初始化完成');
