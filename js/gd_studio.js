/*
 * @name GD Studio
 * @description 国内与国际双 API 节点并发竞速，首个有效播放链接立即返回
 * @version 1.5.0
 * @author LS•OpenAI
 * @homepage https://music-api.gdstudio.xyz/
 *
 * API 来源：GD音乐台
 * 仅供学习研究，非商业使用；使用 API 请注明出处。
 */
'use strict';

const lxApi = globalThis.lx;

if (!lxApi || !lxApi.EVENT_NAMES ||
    typeof lxApi.on !== 'function' ||
    typeof lxApi.send !== 'function' ||
    typeof lxApi.request !== 'function') {
  throw new Error('GD Studio：当前环境缺少洛雪自定义源 API。');
}

// ============================================================
// 1. API 双节点配置
// ============================================================

const API_NODES = [
  {
    name: '国内节点',
    base: 'https://music.gdstudio.org/api.php',
  },
  {
    name: '国际节点',
    base: 'https://music-api.gdstudio.xyz/api.php',
  },
];

const REQUEST_TIMEOUT = 5500;
const DEBUG = true;
const SEARCH_COUNT = 6;
const MATCH_THRESHOLD = 0.60;

// ============================================================
// 2. 音乐平台映射
// ============================================================

const NATIVE_SOURCE_MAP = {
  wy: 'netease',
  tx: 'tencent',
  kw: 'kuwo',
};

const DOMESTIC_FALLBACK_SOURCES = [
  'netease',
  'bilibili',
];

const QUALITY_MAP = {
  '128k': '128',
  '192k': '192',
  '320k': '320',
  'flac': '740',
  'flac24bit': '999',
};

// ============================================================
// 3. 基础工具
// ============================================================

function now() {
  return Date.now();
}

function log() {
  if (DEBUG && typeof console !== 'undefined' && console.log) {
    const args = Array.prototype.slice.call(arguments);
    args.unshift('[GD Studio 1.5.0-test]');
    console.log.apply(console, args);
  }
}

function makeUrl(params, apiBase) {
  const query = Object.keys(params)
    .filter((key) =>
      params[key] !== undefined &&
      params[key] !== null &&
      params[key] !== ''
    )
    .map((key) =>
      encodeURIComponent(key) + '=' +
      encodeURIComponent(String(params[key]))
    )
    .join('&');

  return apiBase + '?' + query;
}

// ============================================================
// 4. HTTP 请求
// ============================================================

function httpGet(url, label) {
  const started = now();

  return new Promise((resolve, reject) => {
    try {
      lxApi.request(url, {
        method: 'GET',
        timeout: REQUEST_TIMEOUT,
        headers: {
          'User-Agent': 'Mozilla/5.0',
        },
      }, (err, resp, body) => {

        const elapsed = now() - started;

        if (err) {
          log(
            (label || 'HTTP') +
            ' 失败 ' + elapsed + 'ms:',
            err.message || err
          );
          reject(err);
          return;
        }

        let data = body;

        if (data === undefined || data === null) {
          data = resp && resp.body;
        }

        const status =
          (resp && resp.statusCode) || 'unknown';

        const headers =
          (resp && resp.headers) || {};

        const contentType =
          headers['content-type'] ||
          headers['Content-Type'] ||
          'unknown';

        const finalUrl =
          (resp && (resp.url || resp.responseUrl)) || url;

        log(
          (label || 'HTTP') +
          ' 响应 ' + elapsed + 'ms' +
          ' status=' + status +
          ' content-type=' + contentType +
          ' url=' + finalUrl
        );

        if (typeof data === 'string') {
          const text = data
            .replace(/^\uFEFF/, '')
            .trim();

          if (Number(status) < 200 ||
              Number(status) >= 300) {
            reject(new Error(
              'GD Studio HTTP ' + status +
              ' content-type=' + contentType +
              ' body=' + text.slice(0, 180)
            ));
            return;
          }

          try {
            data = JSON.parse(text);
          } catch (_) {
            const htmlLike =
              /^<(?:!doctype\s+html|html|head|body)\b/i.test(text);

            reject(new Error(
              'GD Studio 返回非 JSON' +
              (htmlLike ? '（疑似网页/网关拦截）' : '') +
              ' HTTP ' + status +
              ' content-type=' + contentType +
              ' body=' + text.slice(0, 180)
            ));
            return;
          }
        }

        if (Number(status) < 200 ||
            Number(status) >= 300) {
          reject(new Error(
            'GD Studio HTTP ' + status +
            ' content-type=' + contentType
          ));
          return;
        }

        resolve(data);
      });
    } catch (error) {
      reject(error);
    }
  });
}

// ============================================================
// 5. 音乐信息解析
// ============================================================

function getTrackId(info) {
  if (!info || typeof info !== 'object') return null;

  const fields = [
    'songmid',
    'musicId',
    'trackId',
    'id',
    'mid',
    'rid',
  ];

  for (let i = 0; i < fields.length; i += 1) {
    const value = info[fields[i]];

    if (value !== undefined &&
        value !== null &&
        value !== '') {
      return value;
    }
  }

  return null;
}

function getTitle(info) {
  if (!info) return '';

  return String(
    info.name ||
    info.title ||
    info.musicName ||
    info.songName ||
    ''
  ).trim();
}

function getArtist(info) {
  if (!info) return '';

  const value =
    info.artist ||
    info.singer ||
    info.artists ||
    info.author ||
    '';

  if (Array.isArray(value)) {
    return value.map((item) =>
      typeof item === 'string'
        ? item
        : (item && item.name) || ''
    ).filter(Boolean).join(' ');
  }

  if (value && typeof value === 'object') {
    return String(value.name || '');
  }

  return String(value).trim();
}

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]|（.*?）|【.*?】/g, ' ')
    .replace(/[^\w\u00C0-\u024F\u4E00-\u9FFF]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function artistText(value) {
  if (Array.isArray(value)) {
    return value.map((item) =>
      typeof item === 'string'
        ? item
        : (item && item.name) || ''
    ).filter(Boolean).join(' ');
  }

  if (value && typeof value === 'object') {
    return String(value.name || '');
  }

  return String(value || '');
}

function getResults(data) {
  if (Array.isArray(data)) return data;

  if (data && Array.isArray(data.data)) {
    return data.data;
  }

  if (data && Array.isArray(data.result)) {
    return data.result;
  }

  if (data && Array.isArray(data.list)) {
    return data.list;
  }

  return [];
}

// ============================================================
// 6. 歌曲匹配
// ============================================================

function scoreTrack(item, title, artist) {
  const wantedTitle = normalizeText(title);

  const foundTitle = normalizeText(
    item && (item.name || item.title)
  );

  const wantedArtist = normalizeText(artist);

  const foundArtist = normalizeText(
    artistText(
      item && (
        item.artist ||
        item.singer ||
        item.artists
      )
    )
  );

  if (!wantedTitle || !foundTitle) return 0;

  let score = 0;

  if (wantedTitle === foundTitle) {
    score = 0.80;
  } else if (
    foundTitle.indexOf(wantedTitle) >= 0 ||
    wantedTitle.indexOf(foundTitle) >= 0
  ) {
    score = 0.58;
  } else {
    const words = wantedTitle.split(' ').filter(Boolean);

    const hits = words.filter((word) =>
      foundTitle.indexOf(word) >= 0
    ).length;

    score = words.length
      ? 0.50 * hits / words.length
      : 0;
  }

  if (wantedArtist && foundArtist) {
    if (wantedArtist === foundArtist) {
      score += 0.20;
    } else if (
      foundArtist.indexOf(wantedArtist) >= 0 ||
      wantedArtist.indexOf(foundArtist) >= 0
    ) {
      score += 0.12;
    }
  }

  return Math.min(score, 1);
}

// ============================================================
// 7. 首个成功请求竞速
// ============================================================

function firstSuccess(tasks) {
  return new Promise((resolve, reject) => {
    if (!tasks.length) {
      reject(new Error('没有可用的请求路径'));
      return;
    }

    let pending = tasks.length;
    let settled = false;

    const errors = [];

    tasks.forEach((task, index) => {
      Promise.resolve()
        .then(task)
        .then((value) => {

          if (settled) return;

          if (typeof value !== 'string' ||
              !/^https?:\/\//i.test(value)) {
            throw new Error('返回值不是有效播放 URL');
          }

          settled = true;
          resolve(value);

        })
        .catch((error) => {

          errors[index] =
            error && (error.message || String(error));

          pending--;

          if (!settled && pending === 0) {
            settled = true;

            reject(new Error(
              '所有并发路径均失败：' +
              errors.filter(Boolean).join('；')
            ));
          }
        });
    });
  });
}

// ============================================================
// 8. 指定节点直接取流
// ============================================================

function requestUrl(source, id, br, node) {
  return httpGet(
    makeUrl({
      types: 'url',
      source: source,
      id: id,
      br: br,
    }, node.base),
    node.name + ' 取流 ' + source
  ).then((data) => {

    if (!data ||
        typeof data.url !== 'string' ||
        !/^https?:\/\//i.test(data.url)) {
      throw new Error(
        node.name +
        ' ' + source +
        ' 未返回有效播放链接'
      );
    }

    log(
      node.name +
      ' 取流成功 source=' + source +
      ' br=' +
      (data.br !== undefined ? data.br : br)
    );

    return data.url;
  });
}

// ============================================================
// 9. 指定节点搜索并取流
// ============================================================

function searchAndFetch(source, title, artist, br, node) {
  const started = now();

  const keyword = (title + ' ' + artist).trim();

  const url = makeUrl({
    types: 'search',
    source: source,
    name: keyword,
    count: SEARCH_COUNT,
    pages: 1,
  }, node.base);

  log(
    node.name +
    ' 搜索启动 source=' + source +
    ' keyword=' + keyword
  );

  return httpGet(url, node.name + ' 搜索 ' + source)
    .then((data) => {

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

      const candidateId = best &&
        (
          best.id !== undefined
            ? best.id
            : best.track_id !== undefined
              ? best.track_id
              : best.rid
        );

      if (!best ||
          bestScore < MATCH_THRESHOLD ||
          candidateId === undefined ||
          candidateId === null) {
        throw new Error(
          node.name +
          ' ' + source +
          ' 无可靠匹配 score=' +
          bestScore.toFixed(2)
        );
      }

      log(
        node.name +
        ' 匹配 source=' + source +
        ' score=' + bestScore.toFixed(2) +
        ' name=' + (best.name || best.title || 'unknown')
      );

      return requestUrl(
        source,
        candidateId,
        br,
        node
      );
    })
    .then((playUrl) => {

      log(
        node.name +
        ' 搜索取流成功 total=' +
        (now() - started) + 'ms'
      );

      return playUrl;
    });
}

// ============================================================
// 10. 单节点内部竞速
// ============================================================

function runNode(node, nativeSource, id, title, artist, br) {
  const tasks = [];

  if (id !== null) {
    tasks.push(() =>
      requestUrl(nativeSource, id, br, node)
    );
  }

  if (title) {
    DOMESTIC_FALLBACK_SOURCES.forEach((fallbackSource) => {

      if (fallbackSource !== nativeSource) {
        tasks.push(() =>
          searchAndFetch(
            fallbackSource,
            title,
            artist,
            br,
            node
          )
        );
      }
    });
  }

  return firstSuccess(tasks);
}

// ============================================================
// 11. 国内与国际双节点并发竞速
// ============================================================

function getMusicUrl(sourceKey, musicInfo, quality) {
  const started = now();

  const nativeSource = NATIVE_SOURCE_MAP[sourceKey];

  const id = getTrackId(musicInfo);

  const br = QUALITY_MAP[quality] || '320';

  const title = getTitle(musicInfo);

  const artist = getArtist(musicInfo);

  log(
    '请求 source=' + sourceKey +
    ' id=' + id +
    ' quality=' + quality +
    ' br=' + br +
    ' title=' + title
  );

  if (!nativeSource) {
    return Promise.reject(
      new Error('未配置平台映射：' + sourceKey)
    );
  }

  const tasks = API_NODES.map((node) => {

    return () => {
      const nodeStarted = now();

      log(node.name + ' 开始竞速');

      return runNode(
        node,
        nativeSource,
        id,
        title,
        artist,
        br
      ).then((playUrl) => {

        log(
          node.name +
          ' 获胜，耗时=' +
          (now() - nodeStarted) + 'ms'
        );

        return playUrl;
      });
    };
  });

  return firstSuccess(tasks)
    .then((playUrl) => {

      log(
        '双节点竞速成功，总耗时=' +
        (now() - started) + 'ms'
      );

      return playUrl;
    })
    .catch((error) => {

      log(
        '双节点全部失败，总耗时=' +
        (now() - started) + 'ms：' +
        (error.message || error)
      );

      throw error;
    });
}

// ============================================================
// 12. 洛雪自定义源事件注册
// ============================================================

lxApi.on(lxApi.EVENT_NAMES.request, ({ source, action, info }) => {

  if (!Object.prototype.hasOwnProperty.call(
    NATIVE_SOURCE_MAP,
    source
  )) {
    return Promise.reject(
      new Error('GD Studio 不支持洛雪平台：' + source)
    );
  }

  if (action !== 'musicUrl') {
    return Promise.reject(
      new Error('GD Studio 不支持此操作：' + action)
    );
  }

  const musicInfo = info && info.musicInfo;

  const quality = info && info.type;

  return getMusicUrl(
    source,
    musicInfo,
    quality
  );
});

// ============================================================
// 13. 初始化
// ============================================================

lxApi.send(lxApi.EVENT_NAMES.inited, {
  sources: {
    wy: {
      name: 'GD Studio 双节点竞速',
      type: 'music',
      actions: ['musicUrl'],
      qualitys: [
        '128k',
        '192k',
        '320k',
        'flac',
        'flac24bit',
      ],
    },

    tx: {
      name: 'GD Studio 双节点竞速',
      type: 'music',
      actions: ['musicUrl'],
      qualitys: [
        '128k',
        '192k',
        '320k',
        'flac',
        'flac24bit',
      ],
    },

    kw: {
      name: 'GD Studio 双节点竞速',
      type: 'music',
      actions: ['musicUrl'],
      qualitys: [
        '128k',
        '192k',
        '320k',
        'flac',
        'flac24bit',
      ],
    },
  },
});

log('初始化完成 v1.5.0-test；国内/国际 API 双节点并发竞速');
