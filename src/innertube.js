// 完全オリジナルのInnerTubeクライアント。
// ライブラリには一切依存せず、YouTubeの内部API (youtubei/v1) を
// fetchで直接叩いて、renderer JSONを自前でパースする。

const API_BASE = 'https://www.youtube.com/youtubei/v1';

const CLIENTS = {
  WEB: {
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    context: (hl, gl) => ({
      clientName: 'WEB',
      clientVersion: '2.20261201.00.00',
      hl, gl,
    }),
  },
  // iOSクライアントは復号不要の直接ストリームURLを返すことが多い
  IOS: {
    ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    context: (hl, gl) => ({
      clientName: 'IOS',
      clientVersion: '20.10.4',
      deviceMake: 'Apple',
      deviceModel: 'iPhone16,2',
      osName: 'iPhone',
      osVersion: '18.3.2.22D82',
      hl, gl,
    }),
  },
  ANDROID_VR: {
    ua: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; Quest 3) gzip',
    context: (hl, gl) => ({
      clientName: 'ANDROID_VR',
      clientVersion: '1.65.10',
      deviceMake: 'Oculus',
      deviceModel: 'Quest 3',
      androidSdkVersion: 32,
      osName: 'Android',
      osVersion: '12L',
      hl, gl,
    }),
  },
  // Yossy主経路。visitorData必須、直接URL+HLS、POトークン不要
  VISIONOS: {
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    clientNameId: '101',
    context: (hl, gl) => ({
      clientName: 'VISIONOS', clientVersion: '1.02', clientScreen: 'WATCH',
      deviceMake: 'Apple', deviceModel: 'RealityDevice17,1',
      osName: 'visionOS', osVersion: '26.5.23O471', hl, gl,
    }),
  },
  // Yossy最終予備。H.264+AACのみ
  IOS_PRODUCER: {
    ua: 'com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    clientNameId: '92',
    context: (hl, gl) => ({
      clientName: 'IOS_PRODUCER', clientVersion: '0.147.945',
      deviceMake: 'Apple', deviceModel: 'iPhone16,2',
      osName: 'iPhone', osVersion: '18.3.2.22D82', hl, gl,
    }),
  },
  TVHTML5: {
    ua: 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebkit/538.1 (KHTML, like Gecko) SamsungBrowser/1.1 TV Safari/538.1',
    context: (hl, gl) => ({ clientName: 'TVHTML5', clientVersion: '7.20240724.13.00', hl, gl }),
  },
  // 埋め込みプレイヤー。年齢制限動画や他クライアントが壁に当たった時の
  // フォールバック用 (Yossy方式)。thirdParty.embedUrl が要る。
  TVHTML5_SIMPLY_EMBEDDED_PLAYER: {
    ua: 'Mozilla/5.0 (PlayStation; PlayStation 4/12.02) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.4 Safari/605.1.15',
    clientNameId: '85',
    embed: true,
    context: (hl, gl) => ({
      clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
      clientVersion: '2.0',
      clientScreen: 'EMBED',
      platform: 'TV',
      hl, gl,
    }),
  },
  MWEB: {
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    context: (hl, gl) => ({ clientName: 'MWEB', clientVersion: '2.20240726.01.00', hl, gl }),
  },
  ANDROID: {
    ua: 'com.google.android.youtube/19.29.37 (Linux; U; Android 14) gzip',
    context: (hl, gl) => ({ clientName: 'ANDROID', clientVersion: '19.29.37', androidSdkVersion: 34, osName: 'Android', osVersion: '14', hl, gl }),
  },
};


// セッションプール (Yossy方式を自前実装):
// visitorData+Cookieをペアで最大4個持ち、ラウンドロビンで使い回す。
// 期限はスロットごとにずらして一斉失効を避ける。
// LOGIN_REQUIRED/ボット壁に当たったセッションだけを個別に無効化し、
// 他のセッションは生かしたまま次のスロットで再試行できるようにする。
const SESSION_POOL_SIZE = 4;
const SESSION_TTL = 6 * 3600000;
const sessionPool = Array.from({ length: SESSION_POOL_SIZE }, (_, i) => ({
  index: i,
  session: null,      // { visitorData, cookie, ts, expiresAt }
  fetchedAt: 0,
  inFlight: null,
  // スロットごとに45分ずつ期限をずらす
  ttl: SESSION_TTL - i * 45 * 60000,
}));
let sessionCursor = 0;

async function fetchSession(slot) {
  try {
    const res = await fetch('https://www.youtube.com/', {
      headers: {
        'user-agent': CLIENTS.WEB.ua,
        'accept-language': 'ja-JP,ja;q=0.9',
        cookie: 'CONSENT=YES+cb; SOCS=CAI',
      },
    });
    const html = await res.text();
    const m = html.match(/"visitorData":"([^"]+)"/);
    const setCookie = res.headers.get('set-cookie') || '';
    const cookies = setCookie.split(/,(?=[^;]+?=)/).map((c) => c.split(';')[0].trim()).filter(Boolean);
    const now = Date.now();
    slot.session = {
      ts: now,
      // visitorDataが取れなければ短命にして、別スロットへ回す
      expiresAt: now + (m ? slot.ttl : 60000),
      visitorData: m ? m[1] : null,
      cookie: cookies.join('; '),
      slot: slot.index,
    };
  } catch {
    const now = Date.now();
    slot.session = { ts: now, expiresAt: now + 60000, visitorData: null, cookie: '', slot: slot.index };
  }
  return slot.session;
}

async function getSession() {
  const slot = sessionPool[sessionCursor++ % SESSION_POOL_SIZE];
  if (slot.session && Date.now() < slot.session.expiresAt) return slot.session;
  if (slot.inFlight) return slot.inFlight;
  // 同じスロットのホームページ取得は30秒に1回まで (無駄打ち防止)。
  // 無効化されたスロットは fetchedAt がリセットされるので即再取得できる。
  if (Date.now() - slot.fetchedAt < 30000) {
    return slot.session || { visitorData: null, cookie: '', slot: slot.index };
  }
  slot.fetchedAt = Date.now();
  slot.inFlight = fetchSession(slot);
  try { return await slot.inFlight; } finally { slot.inFlight = null; }
}

// 指定セッションのスロットだけ無効化する (他スロットは残す)
function invalidateSession(session) {
  if (!session || session.slot == null) return;
  const slot = sessionPool[session.slot];
  if (slot && slot.session === session) {
    slot.session = null;
    slot.fetchedAt = 0; // 次回このスロットに回ったら即取り直す
  }
}
// 再試行ラウンド用: 無効化済みスロットの取得ガードを外す。
// 生きているセッションは消さない (プール全体を捨てない)。
function refreshSession() {
  for (const slot of sessionPool) if (!slot.session) slot.fetchedAt = 0;
}

export async function innertube(endpoint, body, { client = 'WEB', env = {} } = {}) {
  const c = CLIENTS[client] || CLIENTS.WEB;
  const clientCtx = c.context(env.YT_LANG || 'ja', env.YT_LOCATION || 'JP');
  const session = endpoint === 'player' ? await getSession() : null;
  if (session?.visitorData) clientCtx.visitorData = session.visitorData;
  const payload = {
    context: {
      client: clientCtx,
      ...(c.embed ? { thirdParty: { embedUrl: 'https://www.youtube.com/' } } : {}),
    },
    racyCheckOk: true,
    contentCheckOk: true,
    ...body,
  };
  if (env.PO_TOKEN && endpoint === 'player') {
    payload.serviceIntegrityDimensions = { poToken: env.PO_TOKEN };
  }
  const res = await fetch(`${API_BASE}/${endpoint}?prettyPrint=false`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': c.ua,
      origin: 'https://www.youtube.com',
      referer: 'https://www.youtube.com/',
      ...(c.clientNameId ? { 'x-youtube-client-name': c.clientNameId } : {}),
      ...(c.clientNameId ? { 'x-youtube-client-version': clientCtx.clientVersion } : {}),
      ...(session?.visitorData ? { 'x-goog-visitor-id': session.visitorData } : {}),
      ...(session?.cookie ? { cookie: session.cookie } : {}),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`InnerTube ${endpoint} HTTP ${res.status}`);
  const data = await res.json();
  // ボット壁 (LOGIN_REQUIRED / "Sign in to confirm...") に当たったら
  // そのリクエストで使ったセッションだけを無効化する
  if (endpoint === 'player' && session) {
    const st = data.playabilityStatus;
    if (st?.status === 'LOGIN_REQUIRED' || /sign in to confirm/i.test(st?.reason || '')) {
      invalidateSession(session);
    }
  }
  return data;
}

// ---------- 小物パーサ ----------

export function textOf(v) {
  if (v == null) return null;
  if (typeof v === 'string') return v;
  if (typeof v.simpleText === 'string') return v.simpleText;
  if (typeof v.content === 'string') return v.content;
  if (Array.isArray(v.runs)) return v.runs.map((r) => r.text || '').join('') || null;
  return null;
}

function fixUrl(u) {
  if (!u) return null;
  return u.startsWith('//') ? 'https:' + u : u;
}

export function thumbsOf(v) {
  const list = v?.thumbnails || v?.image?.sources || v?.sources || (Array.isArray(v) ? v : []);
  return list
    .filter((t) => t?.url)
    .map((t) => ({ url: fixUrl(t.url), width: t.width || null, height: t.height || null }));
}

// オブジェクトツリーから指定キーの値を全部集める
export function findAll(node, key, out = []) {
  if (Array.isArray(node)) {
    for (const x of node) findAll(x, key, out);
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === key) out.push(v);
      else findAll(v, key, out);
    }
  }
  return out;
}

function firstBrowseId(node) {
  return findAll(node, 'browseEndpoint')[0]?.browseId || null;
}

function durationToSeconds(s) {
  if (!s || !/^[\d:]+$/.test(s)) return null;
  return s.split(':').reduce((a, p) => a * 60 + Number(p), 0);
}

// ---------- アイテム (動画/チャンネル/プレイリスト) ----------

function parseVideoRenderer(r) {
  const owner = r.ownerText || r.longBylineText || r.shortBylineText;
  const overlays = r.thumbnailOverlays || [];
  const isLive = overlays.some(
    (o) => o.thumbnailOverlayTimeStatusRenderer?.style === 'LIVE',
  ) || (r.badges || []).some((b) => /LIVE|ライブ/.test(b.metadataBadgeRenderer?.label || ''));
  const duration = textOf(r.lengthText);
  return {
    type: 'video',
    id: r.videoId,
    title: textOf(r.title),
    description: textOf(r.descriptionSnippet) ||
      textOf(r.detailedMetadataSnippets?.[0]?.snippetText) || null,
    thumbnails: thumbsOf(r.thumbnail),
    author: owner ? { id: firstBrowseId(owner), name: textOf(owner) } : null,
    duration,
    duration_seconds: durationToSeconds(duration),
    view_count: textOf(r.viewCountText) || textOf(r.shortViewCountText),
    published: textOf(r.publishedTimeText),
    is_live: isLive,
  };
}

function parseChannelRenderer(r) {
  return {
    type: 'channel',
    id: r.channelId,
    title: textOf(r.title),
    description: textOf(r.descriptionSnippet),
    thumbnails: thumbsOf(r.thumbnail),
    // 新形式では subscriberCountText に @ハンドル、videoCountText に登録者数が入る
    handle: [textOf(r.subscriberCountText), textOf(r.videoCountText)]
      .find((t) => t?.startsWith('@')) || null,
    subscriber_count: [textOf(r.subscriberCountText), textOf(r.videoCountText)]
      .find((t) => /登録者|subscribers/.test(t || '')) || null,
    video_count: [textOf(r.subscriberCountText), textOf(r.videoCountText)]
      .find((t) => /本の動画|videos/.test(t || '')) || null,
  };
}

function parsePlaylistRenderer(r) {
  return {
    type: 'playlist',
    id: r.playlistId,
    title: textOf(r.title),
    thumbnails: thumbsOf(r.thumbnails?.[0] || r.thumbnail),
    author: r.longBylineText
      ? { id: firstBrowseId(r.longBylineText), name: textOf(r.longBylineText) }
      : null,
    video_count: textOf(r.videoCountText) || r.videoCount || null,
  };
}

// 新形式 lockupViewModel (関連動画・チャンネル動画・プレイリスト項目)
function parseLockup(r) {
  const kind = (r.contentType || '').replace('LOCKUP_CONTENT_TYPE_', '').toLowerCase();
  const meta = r.metadata?.lockupMetadataViewModel || {};
  const rows = meta.metadata?.contentMetadataViewModel?.metadataRows || [];
  const parts = rows.flatMap((row) =>
    (row.metadataParts || [])
      .map((p) => p.accessibilityLabel || textOf(p.text)).filter(Boolean));
  const badges = findAll(r.contentImage, 'thumbnailBadgeViewModel')
    .map((b) => b.text).filter(Boolean);
  const duration = badges.find((b) => /^[\d:]+$/.test(b)) || null;
  return {
    type: kind === 'short' ? 'shorts' : kind || 'video',
    id: r.contentId,
    title: textOf(meta.title),
    thumbnails: thumbsOf(
      r.contentImage?.thumbnailViewModel
      || r.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel,
    ),
    author: parts[0]
      ? { id: firstBrowseId(meta.image), name: parts[0] }
      : null,
    duration,
    duration_seconds: durationToSeconds(duration),
    view_count: parts.find((p) => /回視聴|views|視聴中|watching/.test(p)) || null,
    published: parts.find((p) => /前|ago|配信|Streamed/.test(p)) || null,
    is_live: badges.some((b) => /LIVE|ライブ/.test(b)),
  };
}

const ITEM_PARSERS = {
  videoRenderer: parseVideoRenderer,
  compactVideoRenderer: parseVideoRenderer,
  gridVideoRenderer: parseVideoRenderer,
  playlistVideoRenderer: parseVideoRenderer,
  channelRenderer: parseChannelRenderer,
  playlistRenderer: parsePlaylistRenderer,
  lockupViewModel: parseLockup,
};

// ツリーを歩いてアイテムを集める。マッチしたノードの中は再帰しない
// (メニュー等の中の別動画を拾わないため)。idで重複除去。
export function collectItems(node, out = [], seen = new Set()) {
  if (Array.isArray(node)) {
    for (const x of node) collectItems(x, out, seen);
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      const parse = ITEM_PARSERS[k];
      if (parse && v && typeof v === 'object') {
        try {
          const item = parse(v);
          if (item?.id && !seen.has(item.type + ':' + item.id)) {
            seen.add(item.type + ':' + item.id);
            out.push(item);
          }
        } catch { /* 壊れたrendererは飛ばす */ }
      } else {
        collectItems(v, out, seen);
      }
    }
  }
  return out;
}

// ---------- 検索 ----------

const SEARCH_PARAMS = {
  video: 'EgIQAQ==',
  channel: 'EgIQAg==',
  playlist: 'EgIQAw==',
  movie: 'EgIQBA==',
};

export async function search(env, query, type = 'all') {
  const body = { query };
  if (SEARCH_PARAMS[type]) body.params = SEARCH_PARAMS[type];
  const data = await innertube('search', body, { env });
  return {
    query,
    estimated_results: data.estimatedResults ? Number(data.estimatedResults) : null,
    results: collectItems(data.contents),
  };
}

export async function suggestions(env, query) {
  const hl = env.YT_LANG || 'ja';
  const url = 'https://suggestqueries-clients6.youtube.com/complete/search'
    + `?client=youtube&ds=yt&hl=${hl}&q=${encodeURIComponent(query)}`;
  const text = await (await fetch(url)).text();
  // window.google.ac.h(["q",[["候補",0,[...]],...]]) 形式
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  const parsed = JSON.parse(text.slice(start, end + 1));
  return { query, suggestions: (parsed[1] || []).map((s) => s[0]) };
}

// ---------- 動画情報 / ストリーム ----------

function parseFormat(f) {
  const mime = f.mimeType || '';
  const muxed = !f.audioQuality && mime.startsWith('video/') && /mp4a|opus/.test(mime);
  return {
    itag: f.itag,
    mime_type: mime,
    quality_label: f.qualityLabel || null,
    width: f.width || null,
    height: f.height || null,
    fps: f.fps || null,
    bitrate: f.bitrate || null,
    audio_quality: f.audioQuality || null,
    content_length: f.contentLength ? Number(f.contentLength) : null,
    has_video: mime.startsWith('video/'),
    has_audio: mime.startsWith('audio/') || muxed,
    // signatureCipher形式は復号が要るためURLなし (null)
    url: f.url || null,
  };
}

export function parsePlayer(data) {
  const d = data.videoDetails || {};
  const micro = data.microformat?.playerMicroformatRenderer || {};
  const sd = data.streamingData || {};
  return {
    id: d.videoId || null,
    title: d.title || null,
    description: d.shortDescription || null,
    duration_seconds: d.lengthSeconds ? Number(d.lengthSeconds) : null,
    view_count: d.viewCount ? Number(d.viewCount) : null,
    is_live: !!d.isLive,
    is_upcoming: !!d.isUpcoming,
    publish_date: micro.publishDate || null,
    upload_date: micro.uploadDate || null,
    category: micro.category || null,
    tags: d.keywords || [],
    thumbnails: thumbsOf(d.thumbnail),
    channel: { id: d.channelId || null, name: d.author || null },
    playability: data.playabilityStatus?.status || null,
    playability_reason: data.playabilityStatus?.reason || null,
    streams: {
      hls_manifest_url: sd.hlsManifestUrl || null,
      dash_manifest_url: sd.dashManifestUrl || null,
      formats: (sd.formats || []).map(parseFormat),
      adaptive_formats: (sd.adaptiveFormats || []).map(parseFormat),
    },
    captions: (data.captions?.playerCaptionsTracklistRenderer?.captionTracks || [])
      .map((t) => ({
        language_code: t.languageCode,
        name: textOf(t.name),
        kind: t.kind || null,
        url: t.baseUrl || null,
      })),
  };
}

export async function videoInfo(env, id) {
  const [player, next] = await Promise.allSettled([
    innertube('player', { videoId: id }, { client: 'IOS', env }),
    innertube('next', { videoId: id }, { env }),
  ]);
  if (player.status === 'rejected' && next.status === 'rejected') throw player.reason;
  const info = player.status === 'fulfilled' ? parsePlayer(player.value) : { id };
  info.related = next.status === 'fulfilled' ? collectItems(next.value.contents) : [];
  return info;
}

// 直接URLが取れるクライアントから順に試す。
// Workers上ではIOSだけが成功するケースが多く、ANDROIDは毎回HTTP 400になるため
// IOSを先頭にしてANDROIDは順番から外す (クライアント定義自体は残す)。
// LOGIN_REQUIREDはWorkersの出口IP次第で変わるため、失敗したら最大3周まで試す。
const streamCache = new Map();
const STREAM_CACHE_TTL = 7200000; // 2時間 (URLのexpireが近い結果は streamUrlsFresh で弾く)
function edgeCache() {
  try { return typeof caches !== 'undefined' ? caches.default : null; } catch { return null; }
}
function streamCacheKey(id) {
  return new Request('https://streams-cache.internal/v1/' + encodeURIComponent(id));
}
// URLのexpire (epoch秒) が近い結果は使わない
function streamUrlsFresh(r) {
  const urls = [r.audio?.url, r.video_360p?.url, r.combined_360p?.url].filter(Boolean);
  if (!urls.length) return !!r.hls_manifest_url;
  return urls.every((u) => {
    const m = u.match(/[?&]expire=(\d+)/);
    return !m || Number(m[1]) * 1000 > Date.now() + 600000;
  });
}
async function readEdgeStreamCache(id) {
  const cache = edgeCache();
  if (!cache) return null;
  try {
    const hit = await cache.match(streamCacheKey(id));
    if (!hit) return null;
    const data = await hit.json();
    if (!data || Date.now() - (data._cached_at || 0) > STREAM_CACHE_TTL) return null;
    if (!streamUrlsFresh(data)) return null;
    return data;
  } catch { return null; }
}
async function writeEdgeStreamCache(id, data) {
  const cache = edgeCache();
  if (!cache) return;
  try {
    await cache.put(streamCacheKey(id), new Response(
      JSON.stringify({ ...data, _cached_at: Date.now() }),
      { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=7200' } },
    ));
  } catch { /* キャッシュ失敗は無視 */ }
}
function pickStreams(formats, adaptive) {
  const combined360 = formats.find((f) => f.itag === 18 && f.url) ||
    formats.find((f) => f.height === 360 && f.has_audio && f.url) || null;
  const video360 = adaptive
    .filter((f) => f.url && f.has_video && f.height && f.height <= 360)
    .sort((a, b) => {
      // avc1/mp4を最優先 (vp9/webmはブラウザ・プロキシ相性で落ちやすい)
      const am = /avc1/.test(a.mime_type || '') ? 1 : 0;
      const bm = /avc1/.test(b.mime_type || '') ? 1 : 0;
      return (bm - am) || (b.height - a.height) || ((b.bitrate || 0) - (a.bitrate || 0));
    })[0] || null;
  const audios = adaptive.filter((f) => f.url && f.has_audio && !f.has_video);
  const audio = audios
    .sort((a, b) => {
      const am = /mp4a|aac/.test(a.mime_type || '') || (a.mime_type || '').startsWith('audio/mp4') ? 1 : 0;
      const bm = /mp4a|aac/.test(b.mime_type || '') || (b.mime_type || '').startsWith('audio/mp4') ? 1 : 0;
      return (bm - am) || ((b.bitrate || 0) - (a.bitrate || 0));
    })[0] || null;
  return { combined360, video360, audio };
}
export function invalidateStreamCache(id) {
  streamCache.delete(id);
  const cache = edgeCache();
  if (cache) cache.delete(streamCacheKey(id)).catch(() => {});
}
export async function streams(env, id, preferred, force = false, quick = false) {
  if (force) invalidateStreamCache(id);
  const cached = streamCache.get(id);
  if (cached && Date.now() - cached.ts < STREAM_CACHE_TTL && streamUrlsFresh(cached.data)) {
    return cached.data;
  }
  const edge = await readEdgeStreamCache(id);
  if (edge) {
    streamCache.set(id, { ts: edge._cached_at || Date.now(), data: edge });
    return edge;
  }
  // ネガティブキャッシュは廃止: 出口IP抽選はリクエストごとに変わるため、
  // 失敗を60秒固定するとブラウザ側リトライの「別の出口に当たるチャンス」を潰す
  const attempts = [];
  let fallback = null;
  const tryClient = async (client) => {
    try {
      const data = await innertube('player', { videoId: id }, { client, env });
      const info = parsePlayer(data);
      const all = [...info.streams.formats, ...info.streams.adaptive_formats];
      const playable = all.filter((f) => f.url).length;
      attempts.push({ client, playability: info.playability, playable_formats: playable });
      if (!playable && !info.streams.hls_manifest_url) return null;
      // 発行クライアントを各フォーマットに刻む (プロキシでUAを合わせる/候補を残すため)
      const formats = info.streams.formats.map((f) => ({ ...f, client }));
      const adaptive = info.streams.adaptive_formats.map((f) => ({ ...f, client }));
      const { combined360, video360, audio } = pickStreams(formats, adaptive);
      return {
        video_id: id, client, attempts,
        combined_360p: combined360, video_360p: video360, audio,
        ...info.streams, formats, adaptive_formats: adaptive, is_live: info.is_live,
      };
    } catch (e) {
      attempts.push({ client, error: String(e.message || e) });
      return null;
    }
  };
  const complete = (r) => r && (r.combined_360p || (r.video_360p && r.audio) || r.hls_manifest_url);
  const finish = async (r) => {
    // 成功 (complete) のみキャッシュする。失敗・不完全は残さない
    if (complete(r)) {
          streamCache.set(id, { ts: Date.now(), data: r });
      await writeEdgeStreamCache(id, r);
    }
    return r;
  };
  // IOSとANDROID_VRを並列に試し、結果は常に統合してから選ぶ。
  // IOS単独だと音声がwebm/opus (itag251) になりブラウザで再生失敗しやすいため、
  // ANDROID_VR側のmp4/aac音声 (itag140) を統合後に優先採用する。
  // 片方が失敗しても、もう片方だけで続行する。
  const primary = preferred && CLIENTS[preferred] && !['VISIONOS', 'ANDROID_VR'].includes(preferred)
    ? [preferred]
    : ['VISIONOS', 'ANDROID_VR'];
  const pool = [];
  const isMp4Audio = (f) => !!f && (/mp4a|aac/.test(f.mime_type || '') ||
    (f.mime_type || '').startsWith('audio/mp4'));
  // itagで重複排除して統合する。同じitagはURLのある方を優先し、
  // 両方URLありなら先に来た方 (IOS優先) を残す。
  const mergePool = () => {
    const dedupe = (lists) => {
      // 同じitagでも発行クライアントが違えばURLのIP束縛が違う別候補として残す
      const byKey = new Map();
      for (const f of lists.flat()) {
        const key = f.itag + ':' + (f.client || '');
        const prev = byKey.get(key);
        if (!prev || (!prev.url && f.url)) byKey.set(key, f);
      }
      return [...byKey.values()];
    };
    const formats = dedupe(pool.map((r) => r.formats));
    const adaptive = dedupe(pool.map((r) => r.adaptive_formats));
    const { combined360, video360, audio } = pickStreams(formats, adaptive);
    // プロキシ用候補: 選出順に並べた代替URL一覧 (403時に次候補へ進める)
    const videoCandidates = adaptive
      .filter((f) => f.url && f.has_video && f.height && f.height <= 360)
      .sort((a, b) => ((/avc1/.test(b.mime_type || '') ? 1 : 0) - (/avc1/.test(a.mime_type || '') ? 1 : 0))
        || (b.height - a.height) || ((b.bitrate || 0) - (a.bitrate || 0)));
    const audioCandidates = adaptive
      .filter((f) => f.url && f.has_audio && !f.has_video)
      .sort((a, b) => ((/mp4a|aac/.test(b.mime_type || '') ? 1 : 0) - (/mp4a|aac/.test(a.mime_type || '') ? 1 : 0))
        || ((b.bitrate || 0) - (a.bitrate || 0)));
    return {
      ...pool[0], client: pool.map((r) => r.client).join('+'), attempts,
      combined_360p: combined360, video_360p: video360, audio,
      video_candidates: videoCandidates, audio_candidates: audioCandidates,
      formats, adaptive_formats: adaptive,
      hls_manifest_url: pool.find((r) => r.hls_manifest_url)?.hls_manifest_url || null,
      dash_manifest_url: pool.find((r) => r.dash_manifest_url)?.dash_manifest_url || null,
      is_live: pool.some((r) => r.is_live),
    };
  };
  // HLS、またはmp4/aac音声まで揃ったら確定 (音声取得はaudio単体を使うため、
  // combinedがあってもwebm音声だけでは確定しない)。
  // webm音声しかない場合はフォールバックでmp4音声を探してから決める。
  const settled = (r) => complete(r) && (r.hls_manifest_url || isMp4Audio(r.audio));
  // LOGIN_REQUIREDは出口IP/セッション次第で変わるため、セッションを
  // 作り直して最大3周まで並列2クライアントを再試行する
  // (サブリクエスト: 2x3周 + セッション取得最大6回 + フォールバック5回 = 最大17回)
  for (let round = 0; round < (quick ? 1 : 3); round++) {
    const before = attempts.length;
    const results = (await Promise.all(primary.map(tryClient))).filter(Boolean);
    pool.push(...results);
    if (pool.length) {
      fallback = mergePool();
      if (settled(fallback)) return finish(fallback);
    }
    const loginRequired = attempts.slice(before)
      .some((a) => a.playability === 'LOGIN_REQUIRED');
    if (!loginRequired || round === 2) break;
    refreshSession();
    await new Promise((r) => setTimeout(r, 500 * (round + 1)));
  }
  // フォールバックは順次1周だけ (サブリクエスト上限対策)。結果も統合に加える。
  for (const client of quick ? [] : ['IOS', 'IOS_PRODUCER', 'TVHTML5_SIMPLY_EMBEDDED_PLAYER', 'TVHTML5', 'MWEB', 'WEB']) {
    if (primary.includes(client)) continue;
    const r = await tryClient(client);
    if (!r) continue;
    pool.push(r);
    fallback = mergePool();
    if (settled(fallback)) return finish(fallback);
  }
  if (fallback) {
    return fallback;
  }
  const failure = {
    video_id: id, client: null, attempts,
    combined_360p: null, video_360p: null, audio: null,
    hls_manifest_url: null, dash_manifest_url: null,
    formats: [], adaptive_formats: [], is_live: false,
  };
  return failure;
}

// ---------- コメント ----------

function commentToken(nextData, sort) {
  for (const panel of nextData.engagementPanels || []) {
    const r = panel.engagementPanelSectionListRenderer;
    if (r?.panelIdentifier !== 'engagement-panel-comments-section') continue;
    const items = r.header?.engagementPanelTitleHeaderRenderer
      ?.menu?.sortFilterSubMenuRenderer?.subMenuItems || [];
    // 0: 人気順 / 1: 新しい順 (言語に依存しない位置で選ぶ)
    const item = items[sort === 'new' ? 1 : 0] || items[0];
    return item?.serviceEndpoint?.continuationCommand?.token || null;
  }
  return null;
}

export function parseComments(data) {
  const entities = new Map();
  for (const m of data.frameworkUpdates?.entityBatchUpdate?.mutations || []) {
    const p = m.payload?.commentEntityPayload;
    if (p?.properties?.commentId) entities.set(p.properties.commentId, p);
  }
  const comments = [];
  for (const thread of findAll(data, 'commentThreadRenderer')) {
    const vm = thread.commentViewModel?.commentViewModel || {};
    const e = entities.get(vm.commentId);
    if (!e) continue;
    comments.push({
      id: vm.commentId,
      text: e.properties?.content?.content || null,
      author: {
        id: e.author?.channelId || null,
        name: e.author?.displayName || null,
        thumbnails: e.author?.avatarThumbnailUrl
          ? [{ url: e.author.avatarThumbnailUrl }]
          : [],
        is_verified: !!e.author?.isVerified,
        is_creator: !!e.author?.isCreator,
      },
      published: e.properties?.publishedTime || null,
      like_count: e.toolbar?.likeCountNotliked || null,
      reply_count: e.toolbar?.replyCount || null,
      is_pinned: !!vm.pinnedText,
      is_hearted: !!e.toolbar?.heartActiveTooltip && !!vm.isHearted,
    });
  }
  // 次ページ用トークン (末尾のcontinuationItemRenderer)
  const tokens = findAll(data, 'continuationCommand')
    .map((c) => c.token).filter(Boolean);
  return { comments, next_token: tokens[tokens.length - 1] || null };
}

export async function comments(env, id, sort = 'top', continuation = null) {
  let token = continuation;
  if (!token) {
    const next = await innertube('next', { videoId: id }, { env });
    token = commentToken(next, sort);
    if (!token) return { video_id: id, comments: [], next_token: null };
  }
  const data = await innertube('next', { continuation: token }, { env });
  return { video_id: id, ...parseComments(data) };
}

// ---------- チャンネル / プレイリスト ----------

export async function channel(env, id, tab = null) {
  const body = { browseId: id };
  if (tab === 'videos') body.params = 'EgZ2aWRlb3PyBgQKAjoA'; // 動画タブ
  const data = await innertube('browse', body, { env });
  const meta = data.metadata?.channelMetadataRenderer || {};
  const result = {
    id: meta.externalId || id,
    title: meta.title || null,
    description: meta.description || null,
    vanity_url: meta.vanityChannelUrl || null,
    rss_url: meta.rssUrl || null,
    avatar: thumbsOf(meta.avatar),
    keywords: (meta.keywords || '').split(/\s+/).filter(Boolean),
    videos: collectItems(data.contents),
  };
  return result;
}

export async function playlist(env, id) {
  const browseId = id.startsWith('VL') ? id : 'VL' + id;
  const data = await innertube('browse', { browseId }, { env });
  const meta = data.metadata?.playlistMetadataRenderer || {};
  return {
    id: id.replace(/^VL/, ''),
    title: meta.title || null,
    description: meta.description || null,
    items: collectItems(data.contents),
  };
}
