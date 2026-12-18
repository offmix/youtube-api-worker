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
<style>
*{box-sizing:border-box}
body{margin:0;background:#0f0f0f;color:#f1f1f1;font-family:Roboto,Arial,"Noto Sans JP",sans-serif}
a{color:inherit}
header{position:sticky;top:0;z-index:10;display:flex;align-items:center;gap:16px;height:56px;padding:0 16px;background:#0f0f0f}
.logo{display:flex;align-items:center;gap:6px;flex:none;cursor:pointer;font-size:19px;font-weight:700;letter-spacing:-.5px;white-space:nowrap}
.logo .mark{display:grid;place-items:center;width:30px;height:21px;border-radius:6px;background:#f03;color:#fff;font-size:11px}
.logo .sub{color:#aaa;font-weight:500;font-size:14px;letter-spacing:0}
.searchbox{flex:1;display:flex;justify-content:center;min-width:0}
.searchinner{display:flex;width:100%;max-width:640px}
.searchinner input{flex:1;min-width:0;height:40px;padding:0 16px;background:#121212;border:1px solid #303030;border-right:0;border-radius:40px 0 0 40px;color:#f1f1f1;font-size:16px;outline:none}
.searchinner input:focus{border-color:#1c62b9}
.searchinner button{flex:none;width:64px;height:40px;border:1px solid #303030;border-radius:0 40px 40px 0;background:#222;color:#f1f1f1;cursor:pointer;font-size:17px}
.searchinner button:hover{background:#3d3d3d}
.avatar{flex:none;width:34px;height:34px;border-radius:50%;background:#7b1fa2;display:grid;place-items:center;font-size:15px}
.chips{display:flex;gap:10px;padding:12px 24px 4px;overflow-x:auto;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:none;padding:7px 13px;border:0;border-radius:9px;background:#272727;color:#f1f1f1;font-size:14px;font-weight:500;cursor:pointer}
.chip:hover{background:#3d3d3d}
.chip.active{background:#f1f1f1;color:#0f0f0f}
#status{padding:10px 24px 0;color:#aaa;font-size:14px;min-height:30px}
#status.error{color:#ff8a80}
#playerWrap{display:none;max-width:1280px;margin:8px auto 0;padding:0 24px}
#playerWrap.open{display:block}
#playerWrap video{width:100%;aspect-ratio:16/9;background:#000;border-radius:12px}
#nowTitle{margin:14px 0 6px;font-size:20px;font-weight:700;line-height:1.35}
#nowChannel{color:#aaa;font-size:14px;padding-bottom:6px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));column-gap:16px;row-gap:42px;padding:20px 24px 48px}
.card{cursor:pointer;min-width:0}
.thumb{position:relative;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#272727}
.thumb img{width:100%;height:100%;object-fit:cover;display:block}
.badge{position:absolute;right:6px;bottom:6px;padding:2px 5px;border-radius:5px;background:rgba(0,0,0,.8);color:#fff;font-size:12px;font-weight:500}
.badge.live{background:#c00;font-weight:700}
.meta{display:flex;gap:12px;padding-top:12px}
.chanicon{flex:none;width:36px;height:36px;border-radius:50%;background:#37474f;display:grid;place-items:center;font-size:15px;font-weight:700}
.metatext{min-width:0}
.title{margin:0;font-size:16px;font-weight:500;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.channel,.submeta{margin-top:4px;color:#aaa;font-size:14px;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media(max-width:640px){
 .logo .sub,.avatar{display:none}
 .grid{grid-template-columns:1fr;padding:16px 12px 40px}
 #playerWrap{padding:0 12px}
 .chips{padding:10px 12px 2px}
 #status{padding:8px 12px 0}
}
</style></head>
<body>
<header>
 <div class="logo" id="logo" title="ホーム"><span class="mark">&#9654;</span><span>YT</span><span class="sub">Workers</span></div>
 <div class="searchbox"><div class="searchinner">
  <input id="q" type="search" placeholder="検索" autocomplete="off">
  <button id="go" title="検索" aria-label="検索">&#128269;</button>
 </div></div>
 <div class="avatar">Y</div>
</header>
<nav class="chips" id="chips"></nav>
<div id="status">検索中…</div>
<section id="playerWrap">
 <div id="player"></div>
 <h1 id="nowTitle"></h1>
 <div id="nowChannel"></div>
</section>
<main class="grid" id="results"></main>
<script>
var $=function(id){return document.getElementById(id)};
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function setStatus(text,isError){
 var el=$('status');el.textContent=text||'';
 el.className=isError?'error':'';
}
window.addEventListener('error',function(e){
 setStatus('エラー: '+(e.message||'スクリプトエラー'),true);
});
async function getJson(path){
 var r;
 try{r=await fetch(path)}
 catch(e){throw new Error('通信に失敗しました: '+(e&&e.message?e.message:e))}
 var text=await r.text();
 var data=null;
 try{data=JSON.parse(text)}catch(e){}
 if(!r.ok){
  var detail=data&&(data.error||data.message)?(data.error||data.message):text.slice(0,160);
  throw new Error('HTTP '+r.status+(detail?': '+detail:''));
 }
 if(!data)throw new Error('応答を読み取れませんでした');
 return data;
}
function authorName(v){
 if(v.channel&&v.channel.name)return v.channel.name;
 if(v.author&&v.author.name)return v.author.name;
 return typeof v.author==='string'?v.author:'';
}
function thumbUrl(v){
 var list=v.thumbnails||[];
 if(!list.length)return '';
 var best=list[0];
 for(var i=1;i<list.length;i++){
  if((list[i].width||0)>=(best.width||0))best=list[i];
 }
 return best.url||'';
}
var videosById={};
var searchSeq=0;
async function search(q){
 var seq=++searchSeq;
 setStatus('検索中…',false);
 try{
  var data=await getJson('/api/search?q='+encodeURIComponent(q)+'&type=video');
  if(seq!==searchSeq)return;
  var list=(data.results||[]).filter(function(v){return v&&v.id});
  videosById={};
  list.forEach(function(v){videosById[v.id]=v});
  if(!list.length){
   $('results').innerHTML='';
   setStatus('「'+q+'」の検索結果はありませんでした',false);
   return;
  }
  setStatus(list.length+'件の動画',false);
  $('results').innerHTML=list.map(function(v){
   var name=authorName(v);
   var sub=[v.view_count,v.published].filter(Boolean).join(' ・ ');
   var badge=v.is_live?'<span class="badge live">ライブ</span>':(v.duration?'<span class="badge">'+esc(v.duration)+'</span>':'');
   return '<article class="card" data-id="'+esc(v.id)+'">'
    +'<div class="thumb"><img loading="lazy" src="'+esc(thumbUrl(v))+'" alt="">'+badge+'</div>'
    +'<div class="meta"><div class="chanicon">'+esc((name||'?').slice(0,1))+'</div>'
    +'<div class="metatext"><h3 class="title">'+esc(v.title||'')+'</h3>'
    +'<div class="channel">'+esc(name)+'</div>'
    +(sub?'<div class="submeta">'+esc(sub)+'</div>':'')
    +'</div></div></article>';
  }).join('');
  Array.prototype.forEach.call(document.querySelectorAll('.card'),function(c){
   c.onclick=function(){play(c.getAttribute('data-id'))};
  });
 }catch(e){
  if(seq!==searchSeq)return;
  $('results').innerHTML='';
  setStatus('検索失敗: '+(e&&e.message?e.message:e),true);
 }
}
function play(id){
 var v=videosById[id]||{};
 $('playerWrap').className='open';
 $('nowTitle').textContent=v.title||'';
 $('nowChannel').textContent=authorName(v);
 $('player').innerHTML='<video id="v" controls autoplay playsinline src="/api/stream/'+encodeURIComponent(id)+'?type=video"></video>'
  +'<audio id="a" autoplay src="/api/stream/'+encodeURIComponent(id)+'?type=audio"></audio>';
 var video=$('v'),audio=$('a');
 video.onplay=function(){audio.play().catch(function(){})};
 video.onpause=function(){audio.pause()};
 video.onseeked=function(){audio.currentTime=video.currentTime};
 video.onratechange=function(){audio.playbackRate=video.playbackRate};
 video.onvolumechange=function(){audio.volume=video.muted?0:video.volume};
 video.ontimeupdate=function(){
  if(Math.abs(audio.currentTime-video.currentTime)>0.6&&!audio.paused){
   audio.currentTime=video.currentTime;
  }
 };
 video.onerror=function(){
  setStatus('再生失敗 (code '+((video.error&&video.error.code)||'?')+')。ストリームを取得できない可能性があります',true);
 };
 audio.onerror=function(){
  setStatus('音声の取得に失敗しました',true);
 };
 setStatus('再生中',false);
 window.scrollTo({top:0,behavior:'smooth'});
}
function submitSearch(){
 var q=$('q').value.trim();
 var m=q.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/);
 if(m){play(m[1]);return}
 if(/^[A-Za-z0-9_-]{11}$/.test(q)){play(q);return}
 markChip(q||'人気');
 search(q||'人気');
}
var chipWords=['人気','音楽','ゲーム','ニュース','スポーツ','アニメ','料理','旅行'];
function markChip(word){
 Array.prototype.forEach.call(document.querySelectorAll('.chip'),function(c){
  c.className='chip'+(c.getAttribute('data-q')===word?' active':'');
 });
}
$('chips').innerHTML=chipWords.map(function(w){
 return '<button class="chip" data-q="'+esc(w)+'">'+esc(w)+'</button>';
}).join('');
Array.prototype.forEach.call(document.querySelectorAll('.chip'),function(c){
 c.onclick=function(){
  var w=c.getAttribute('data-q');
  $('q').value=w==='人気'?'':w;
  markChip(w);
  search(w);
 };
});
$('go').onclick=submitSearch;
$('q').addEventListener('keydown',function(e){
 if(e.key==='Enter')submitSearch();
});
$('logo').onclick=function(){
 $('q').value='';
 $('playerWrap').className='';
 $('player').innerHTML='';
 markChip('人気');
 search('人気');
};
markChip('人気');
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
