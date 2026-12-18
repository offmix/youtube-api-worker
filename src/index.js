import {
  search, suggestions, videoInfo, streams, comments, channel, playlist,
} from './innertube.js';

// 自作YouTube API (Cloudflare Workers / 完全オリジナル実装・依存ライブラリなし)

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'content-type, x-api-key',
};

function json(data, status = 200, cacheSeconds = 0) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...CORS,
      'cache-control': cacheSeconds
        ? `public, max-age=${cacheSeconds}`
        : 'no-store',
    },
  });
}

function videoIdFrom(input) {
  if (!input) return null;
  const s = decodeURIComponent(input).trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    return u.searchParams.get('v')
      || u.pathname.split('/').filter(Boolean).pop()
      || null;
  } catch {
    return s;
  }
}

const ROUTES = [
  'GET /',
  'GET /api/search?q=キーワード&type=all|video|channel|playlist|movie',
  'GET /api/suggestions?q=キーワード',
  'GET /api/video/:id',
  'GET /api/video/:id/comments?sort=top|new&continuation=トークン',
  'GET /api/video/:id/streams?client=IOS|ANDROID_VR|WEB',
  'GET /api/stream/:id?type=video|audio (360p proxy)',
  'GET /api/channel/:id',
  'GET /api/channel/:id/videos',
  'GET /api/playlist/:id',
];


const WATCH_HTML = `<!DOCTYPE html>
<html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>YT Workers</title>
<style>body{margin:0;background:#0f0f0f;color:#fff;font-family:Arial,"Noto Sans JP",sans-serif}header{padding:20px}input{width:min(640px,80vw);padding:12px;background:#222;border:1px solid #444;color:#fff}button{padding:12px 20px;background:#f03;color:#fff;border:0;cursor:pointer}#status{padding:0 20px;color:#aaa}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;padding:20px}.card{background:#1a1a1a;padding:10px;cursor:pointer}.card img{width:100%;aspect-ratio:16/9;object-fit:cover}video{width:100%;max-height:70vh;background:#000}</style></head>
<body><header><h1>YT Workers</h1><input id="q" placeholder="検索ワード or YouTube URL"><button id="go">検索</button></header>
<div id="status">待機中</div><div id="player"></div><div class="grid" id="results"></div>
<script>
const $=id=>document.getElementById(id);
const esc=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function getJson(path){const r=await fetch(path);if(!r.ok)throw new Error(r.status);return r.json()}
async function search(q){
 $('status').textContent='検索中…';
 try{
  const data=await getJson('/api/search?q='+encodeURIComponent(q)+'&type=video');
  const list=(data.results||[]).filter(v=>v.id);
  $('status').textContent=list.length+'件';
  $('results').innerHTML=list.map(v=>'<div class="card" data-id="'+v.id+'"><img src="'+esc(v.thumbnails?.[0]?.url||'')+'"><h3>'+esc(v.title)+'</h3><p>'+esc(v.channel?.name||v.author||'')+'</p></div>').join('');
  document.querySelectorAll('.card').forEach(c=>c.onclick=()=>play(c.dataset.id));
 }catch(e){$('status').textContent='検索失敗: '+e.message}
}
function play(id){
 $('player').innerHTML='<video id="v" controls autoplay playsinline src="/api/stream/'+id+'?type=video"></video><audio id="a" autoplay src="/api/stream/'+id+'?type=audio"></audio>';
 const v=$('v'),a=$('a');
 v.onplay=()=>a.play();v.onpause=()=>a.pause();v.onseeked=()=>a.currentTime=v.currentTime;
 v.onerror=()=>{$('status').textContent='再生失敗 (code '+(v.error?.code||'?')+')'};
 $('status').textContent='再生中';
}
$('go').onclick=()=>{
 const q=$('q').value.trim();
 const m=q.match(/(?:v=|youtu\.be\/|shorts\/)([A-Za-z0-9_-]{11})/);
 if(m)play(m[1]);else search(q||'人気');
};
search('人気');
</script></body></html>`;

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const seg = path.split('/').filter(Boolean);

  if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (request.method !== 'GET') return json({ error: 'GET only' }, 405);
  if (path === '/') return json({ name: 'youtube-api-worker', routes: ROUTES });
  if (path === '/watch') return new Response(WATCH_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } });

  if (env.API_KEY) {
    const given = request.headers.get('x-api-key') || url.searchParams.get('key');
    if (given !== env.API_KEY) return json({ error: 'invalid api key' }, 401);
  }

  if (path === '/api/search') {
    const q = url.searchParams.get('q');
    if (!q) return json({ error: 'q is required' }, 400);
    return json(await search(env, q, url.searchParams.get('type') || 'all'), 200, 300);
  }

  if (path === '/api/suggestions') {
    const q = url.searchParams.get('q');
    if (!q) return json({ error: 'q is required' }, 400);
    return json(await suggestions(env, q), 200, 60);
  }

  if (seg[0] === 'api' && seg[1] === 'video' && seg[2]) {
    const id = videoIdFrom(seg[2]);
    if (seg[3] === 'comments') {
      const sort = url.searchParams.get('sort') === 'new' ? 'new' : 'top';
      return json(
        await comments(env, id, sort, url.searchParams.get('continuation')),
        200, 120,
      );
    }
    if (seg[3] === 'streams') {
      return json(await streams(env, id, url.searchParams.get('client')), 200, 60);
    }
    return json(await videoInfo(env, id), 200, 300);
  }

  if (seg[0] === 'api' && seg[1] === 'stream' && seg[2]) {
    const id = videoIdFrom(seg[2]);
    const data = await streams(env, id, null);
    const type = url.searchParams.get('type') || 'video';
    const target = type === 'audio'
      ? (data.audio?.url || null)
      : (data.combined_360p?.url || data.video_360p?.url || null);
    if (!target) return json({ error: 'stream not found', attempts: data.attempts }, 404);
    const headers = {};
    const range = request.headers.get('range');
    if (range) headers.range = range;
    const upstream = await fetch(target, { headers });
    const out = new Headers(upstream.headers);
    out.set('access-control-allow-origin', '*');
    out.set('accept-ranges', 'bytes');
    const cr = upstream.headers.get('content-range');
    const cl = upstream.headers.get('content-length');
    if (cr) {
      const m = cr.match(/bytes (\d+)-(\d+)\//);
      if (m) out.set('content-length', String(Number(m[2]) - Number(m[1]) + 1));
    } else if (cl) {
      out.set('content-length', cl);
    }
    out.delete('content-encoding');
    return new Response(upstream.body, { status: upstream.status, headers: out });
  }

  if (seg[0] === 'api' && seg[1] === 'channel' && seg[2]) {
    return json(await channel(env, seg[2], seg[3] === 'videos' ? 'videos' : null), 200, 300);
  }

  if (seg[0] === 'api' && seg[1] === 'playlist' && seg[2]) {
    return json(await playlist(env, seg[2]), 200, 300);
  }

  return json({ error: 'not found', routes: ROUTES }, 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      const cache = caches.default;
      const cacheKey = new Request(request.url, { method: 'GET' });
      if (request.method === 'GET' && !env.API_KEY && !request.url.includes('/api/stream/')) {
        const hit = await cache.match(cacheKey);
        if (hit) return hit;
      }
      const res = await handle(request, env);
      if (request.method === 'GET' && res.ok && !env.API_KEY && !request.url.includes('/api/stream/')) {
        ctx.waitUntil(cache.put(cacheKey, res.clone()));
      }
      return res;
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
};
