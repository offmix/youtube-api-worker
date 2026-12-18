import {
  search, suggestions, videoInfo, streams, invalidateStreamCache, comments, channel, playlist,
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
html{scrollbar-color:#4d4d4d #0f0f0f}
body{margin:0;background:#0f0f0f;color:#f1f1f1;font-family:Roboto,Arial,"Noto Sans JP",sans-serif;font-size:14px}
button{font-family:inherit;color:inherit;background:none;border:0;cursor:pointer}
img{display:block}
svg{display:block}
.icon{width:24px;height:24px;flex:none}
.icon-btn{display:grid;place-items:center;width:40px;height:40px;border-radius:50%;flex:none;position:relative}
.icon-btn:hover{background:#272727}
.icon-btn:active{background:#3d3d3d}

/* ===== top bar ===== */
#topbar{position:fixed;top:0;left:0;right:0;z-index:60;display:flex;align-items:center;height:56px;padding:0 16px;background:#0f0f0f}
.tb-start{display:flex;align-items:center;flex:none}
.logo{display:flex;align-items:center;gap:5px;padding:18px 14px 18px 16px;cursor:pointer;user-select:none}
.logo .logo-badge{width:32px;height:22px;border-radius:6px;background:#ff0033;display:grid;place-items:center}
.logo .logo-badge svg{width:14px;height:14px;fill:#fff;margin-left:2px}
.logo .word{font-size:19px;font-weight:700;letter-spacing:-1.2px;line-height:1;white-space:nowrap}
.logo .word .thin{font-weight:500;letter-spacing:-.6px}
.logo sup{font-size:10px;color:#aaa;margin:-8px 0 0 2px;letter-spacing:0}
.tb-center{flex:1;display:flex;align-items:center;justify-content:center;min-width:0;margin:0 24px}
.tb-center .searchwrap{max-width:640px}
.searchwrap{position:relative;flex:1;min-width:0}
.searchbox{display:flex;align-items:center}
.searchfield{flex:1;display:flex;align-items:center;height:40px;margin-left:32px;padding:0 4px 0 16px;background:#121212;border:1px solid #303030;border-right:0;border-radius:40px 0 0 40px}
.searchfield:focus-within{border-color:#1c62b9;margin-left:0;padding-left:48px;position:relative}
.searchfield .lead{display:none;position:absolute;left:16px;width:20px;height:20px}
.searchfield:focus-within .lead{display:block}
.searchfield input{flex:1;min-width:0;height:100%;background:none;border:0;outline:none;color:#f1f1f1;font-size:16px;font-family:inherit}
.searchfield input::placeholder{color:#888}
.searchbtn{flex:none;width:64px;height:40px;display:grid;place-items:center;background:#222;border:1px solid #303030;border-radius:0 40px 40px 0}
.searchbtn:hover{background:#3d3d3d}
.searchbtn .icon{width:22px;height:22px}
.micbtn{flex:none;width:40px;height:40px;margin-left:12px;border-radius:50%;background:#181818;display:grid;place-items:center}
.micbtn:hover{background:#272727}
#suggest{position:absolute;top:44px;left:32px;right:64px;background:#212121;border-radius:12px;padding:12px 0;box-shadow:0 4px 24px rgba(0,0,0,.5);z-index:70}
#suggest[hidden]{display:none}
.sug-item{display:flex;align-items:center;gap:16px;width:100%;padding:6px 16px;font-size:16px;font-weight:500;text-align:left}
.sug-item:hover{background:#3d3d3d}
.sug-item .icon{width:20px;height:20px}

/* ===== layout / guide ===== */
.layout{display:flex;padding-top:56px;align-items:flex-start}
#guide{position:sticky;top:56px;flex:none;width:240px;height:calc(100vh - 56px);overflow-y:auto;overflow-x:hidden;padding:12px;scrollbar-width:thin;scrollbar-color:transparent transparent}
#guide:hover{scrollbar-color:#4d4d4d transparent}
.g-item{display:flex;align-items:center;gap:24px;width:100%;height:40px;padding:0 12px;border-radius:10px;font-size:14px;text-align:left;white-space:nowrap}
.g-item:hover{background:#272727}
.g-item.active{background:#272727;font-weight:500}
.g-item .g-label{overflow:hidden;text-overflow:ellipsis}
.g-divider{margin:12px 0;border-top:1px solid rgba(255,255,255,.1)}
.g-title{display:flex;align-items:center;gap:6px;padding:6px 12px;font-size:16px;font-weight:500}
.g-title .icon{width:18px;height:18px}
.g-empty{padding:4px 12px;color:#aaa;font-size:13px;line-height:1.5}
body.mini #guide,body.watching #guide{width:72px;padding:4px}
body.mini .g-item,body.watching .g-item{flex-direction:column;justify-content:center;gap:6px;height:64px;padding:16px 0 14px;border-radius:10px;font-size:10px}
body.mini .mini-hide,body.watching .mini-hide{display:none}
.content{flex:1;min-width:0}

/* ===== chips / status ===== */
.chips{position:sticky;top:56px;z-index:40;display:flex;gap:12px;padding:12px 24px;background:#0f0f0f;overflow-x:auto;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:none;height:32px;padding:0 12px;border-radius:8px;background:rgba(255,255,255,.1);color:#f1f1f1;font-size:14px;font-weight:500}
.chip:hover{background:rgba(255,255,255,.2)}
.chip.active{background:#f1f1f1;color:#0f0f0f}
#status{padding:2px 24px 0;color:#aaa;font-size:14px;min-height:22px}
#status:empty{min-height:0;padding-top:0}
#status.error{color:#ff8a80}

/* ===== home grid ===== */
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));column-gap:16px;row-gap:40px;padding:16px 24px 56px}
.card{cursor:pointer;min-width:0}
.thumb{position:relative;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#272727}
.thumb img{width:100%;height:100%;object-fit:cover}
.card:hover .thumb{border-radius:0}
.badge{position:absolute;right:8px;bottom:8px;padding:3px 5px;border-radius:4px;background:rgba(0,0,0,.8);color:#fff;font-size:12px;font-weight:500;line-height:1}
.badge.live{background:#c00;text-transform:uppercase}
.meta{display:flex;gap:12px;padding-top:12px}
.chanicon{flex:none;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;font-size:15px;font-weight:500;color:#fff}
.metatext{flex:1;min-width:0}
.title{margin:0;font-size:16px;font-weight:500;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.channel,.submeta{margin-top:3px;color:#aaa;font-size:14px;line-height:1.45;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.channel:hover{color:#f1f1f1}
.card-dots{flex:none;width:32px;height:32px;border-radius:50%;display:grid;place-items:center;opacity:0}
.card:hover .card-dots{opacity:1}
.card-dots:hover{background:#272727}
.card-dots .icon{width:20px;height:20px}
.skel .thumb{background:#1f1f1f}
.skel .line{height:14px;border-radius:4px;background:#1f1f1f;margin-top:12px}
.skel .line.short{width:55%}
.empty{padding:72px 24px;text-align:center;color:#aaa}
.empty h2{color:#f1f1f1;font-size:20px;font-weight:500;margin:0 0 8px}
#cardMenu{position:fixed;z-index:90;width:220px;background:#282828;border-radius:12px;padding:8px 0;box-shadow:0 4px 24px rgba(0,0,0,.55)}
#cardMenu[hidden]{display:none}
#cardMenu .pop-item{display:flex;align-items:center;gap:16px;width:100%;padding:9px 16px;font-size:14px;text-align:left}
#cardMenu .pop-item:hover{background:#3d3d3d}
#cardMenu .icon{width:20px;height:20px}

/* ===== watch ===== */
#watchView[hidden]{display:none}
.watch-layout{display:flex;gap:24px;max-width:1754px;margin:0 auto;padding:24px}
.primary{flex:1;min-width:0}
.secondary{flex:none;width:402px;min-width:300px}
.playerbox{position:relative;aspect-ratio:16/9;background:#000;border-radius:12px;overflow:hidden}
.playerbox video{width:100%;height:100%;display:block}
#nowTitle{margin:14px 0 0;font-size:20px;font-weight:700;line-height:1.4}
.channel-row{display:flex;align-items:center;gap:8px;margin-top:12px;flex-wrap:wrap}
.owner{display:flex;align-items:center;gap:12px;margin-right:auto;min-width:0}
.owner .chanicon{width:40px;height:40px}
.owner-name{font-size:16px;font-weight:500;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.seg{display:flex;align-items:center;height:36px;border-radius:18px;background:#272727;overflow:hidden}
.seg button{display:flex;align-items:center;gap:7px;height:100%;padding:0 14px;font-size:14px;font-weight:500}
.seg button:hover{background:#3d3d3d}
.seg .icon{width:20px;height:20px}
.seg button.on{color:#3ea6ff}
.pill{display:flex;align-items:center;gap:7px;height:36px;padding:0 14px;border-radius:18px;background:#272727;font-size:14px;font-weight:500}
.pill:hover{background:#3d3d3d}
.pill .icon{width:20px;height:20px}
.pill.on{color:#3ea6ff}
.descbox{margin-top:16px;padding:12px;border-radius:12px;background:#272727;font-size:14px;line-height:1.55;cursor:pointer}
.descbox:hover{background:#3d3d3d}
.desc-meta{font-weight:500}
.desc-text{white-space:pre-wrap;word-break:break-word}
.desc-text.clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.desc-more{font-weight:500}
.comments{margin-top:28px}
.comments h3{margin:0 0 20px;font-size:16px;font-weight:700}
.comment{display:flex;gap:16px;margin-bottom:22px}
.comment .chanicon{width:40px;height:40px}
.c-head{font-size:13px;line-height:1.4}
.c-head .c-name{font-weight:500}
.c-head .c-time{color:#aaa;margin-left:6px}
.c-text{margin-top:3px;font-size:14px;line-height:1.5;white-space:pre-wrap;word-break:break-word}
.rel-title{margin:2px 0 14px;font-size:16px;font-weight:500}
.rel-card{display:flex;gap:8px;margin-bottom:12px;cursor:pointer;min-width:0}
.rel-thumb{position:relative;flex:none;width:168px;aspect-ratio:16/9;border-radius:8px;overflow:hidden;background:#272727}
.rel-thumb img{width:100%;height:100%;object-fit:cover}
.rel-thumb .badge{right:4px;bottom:4px;font-size:11px}
.rel-meta{flex:1;min-width:0;padding-top:1px}
.rel-name{margin:0;font-size:14px;font-weight:500;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.rel-sub{margin-top:4px;color:#aaa;font-size:12px;line-height:1.45;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

#toast{position:fixed;left:24px;bottom:24px;z-index:100;max-width:min(480px,90vw);padding:13px 16px;border-radius:8px;background:#f1f1f1;color:#0f0f0f;font-size:14px;box-shadow:0 4px 24px rgba(0,0,0,.5);opacity:0;pointer-events:none;transition:opacity .18s}
#toast.show{opacity:1}

@media(max-width:1150px){
 .watch-layout{flex-direction:column}
 .secondary{width:100%}
}
@media(max-width:900px){
 .tb-center{margin:0 8px}
}
@media(max-width:700px){
 #guide{display:none}
 .logo{padding-left:4px}
 .micbtn{display:none}
 .searchfield{margin-left:0}
 #suggest{left:0;right:64px}
 .grid{grid-template-columns:1fr;padding:12px 12px 44px;row-gap:32px}
 .chips{padding:10px 12px}
 #status{padding-left:12px;padding-right:12px}
 .watch-layout{padding:12px}
 .rel-thumb{width:150px}
}
</style></head>
<body>
<header id="topbar">
 <div class="tb-start">
  <button class="icon-btn" id="menuBtn" title="メニュー" aria-label="メニュー"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/></svg></button>
  <div class="logo" id="logo" title="YT Workers ホーム">
   <span class="logo-badge"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3" fill="currentColor" stroke="none"/></svg></span>
   <span class="word">YT <span class="thin">Workers</span></span><sup>JP</sup>
  </div>
 </div>
 <div class="tb-center">
  <div class="searchwrap">
   <div class="searchbox">
    <div class="searchfield">
     <svg class="lead" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
     <input id="q" type="search" placeholder="検索" autocomplete="off" aria-label="検索">
    </div>
    <button class="searchbtn" id="go" title="検索" aria-label="検索"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg></button>
   </div>
   <div id="suggest" hidden></div>
  </div>
  <button class="micbtn" id="micBtn" title="音声で検索" aria-label="音声で検索"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg></button>
 </div>
</header>

<div class="layout">
 <aside id="guide">
  <nav id="guideMain"></nav>
  <div class="g-divider mini-hide"></div>
  <div class="mini-hide">
   <div class="g-title">あなた<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg></div>
   <nav id="guideYou"></nav>
  </div>
 </aside>

 <main class="content">
  <div id="homeView">
   <nav class="chips" id="chips"></nav>
   <div id="status">検索中…</div>
   <div class="grid" id="results"></div>
   <div class="empty" id="emptyState" hidden><h2 id="emptyTitle"></h2><div id="emptyText"></div></div>
  </div>

  <section id="watchView" hidden>
   <div class="watch-layout">
    <div class="primary">
     <div class="playerbox" id="player"></div>
     <h1 id="nowTitle"></h1>
     <div class="channel-row">
      <div class="owner">
       <div class="chanicon" id="ownerIcon">?</div>
       <div>
        <div class="owner-name" id="ownerName"></div>
       </div>
      </div>
      <div class="actions">
       <div class="seg">
        <button id="likeBtn" title="高く評価"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg><span>高く評価</span></button>
       </div>
       <button class="pill" id="shareBtn"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" x2="12" y1="2" y2="15"/></svg>共有</button>
       <button class="pill" id="laterBtn"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>後で見る</button>
      </div>
     </div>
     <div class="descbox" id="descBox" title="概要欄">
      <div class="desc-meta" id="descMeta"></div>
      <div class="desc-text clamp" id="descText"></div>
      <span class="desc-more" id="descMore">...もっと見る</span>
     </div>
     <div class="comments">
      <h3 id="commentTitle">コメント</h3>
      <div id="commentList"></div>
     </div>
    </div>
    <aside class="secondary">
     <h2 class="rel-title">関連動画</h2>
     <div id="related"></div>
    </aside>
   </div>
  </section>
 </main>
</div>

<div id="cardMenu" hidden></div>
<div id="toast"></div>

<script>
var $=function(id){return document.getElementById(id)};
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
var ICON={
 home:'<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>',
 history:'<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>',
 clock:'<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
 thumb:'<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>',
 dots:'<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/></svg>',
 search:'<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
 share:'<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" x2="12" y1="2" y2="15"/></svg>'
};
var PALETTE=['#7b1fa2','#3949ab','#00897b','#c62828','#ef6c00','#2e7d32','#5d4037','#455a64','#ad1457','#1565c0'];
function colorFor(name){
 var h=0,s=String(name||'?');
 for(var i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;
 return PALETTE[h%PALETTE.length];
}
function setStatus(text,isError){
 var el=$('status');el.textContent=text||'';
 el.className=isError?'error':'';
}
var toastTimer=null;
function toast(text){
 var el=$('toast');el.textContent=text;el.className='show';
 clearTimeout(toastTimer);
 toastTimer=setTimeout(function(){el.className=''},3200);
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
 if(!v)return '';
 if(v.channel&&v.channel.name)return v.channel.name;
 if(v.author&&v.author.name)return v.author.name;
 return typeof v.author==='string'?v.author:'';
}
function thumbUrl(v){
 var list=v.thumbnails||[];
 if(!list.length)return 'https://i.ytimg.com/vi/'+encodeURIComponent(v.id)+'/hqdefault.jpg';
 var best=list[0];
 for(var i=1;i<list.length;i++){
  if((list[i].width||0)>=(best.width||0))best=list[i];
 }
 return best.url||'';
}
function viewsText(v){
 if(v.view_count==null||v.view_count==='')return '';
 if(typeof v.view_count==='number')return v.view_count.toLocaleString('ja-JP')+' 回視聴';
 return String(v.view_count);
}
function metaLine(v){
 return [viewsText(v),v.published].filter(Boolean).join(' ・ ');
}
function badgeHtml(v){
 if(v.is_live)return '<span class="badge live">ライブ</span>';
 return v.duration?'<span class="badge">'+esc(v.duration)+'</span>':'';
}
function chanIconHtml(name,cls){
 return '<div class="chanicon '+(cls||'')+'" style="background:'+colorFor(name)+'">'+esc((name||'?').slice(0,1))+'</div>';
}

var videosById={};
var currentList=[];
var historyList=[];
var likedIds={};
var laterIds={};
var currentVideo=null;
var searchSeq=0;
var playSeq=0;

function cardHtml(v){
 var name=authorName(v);
 var sub=metaLine(v);
 return '<article class="card" data-id="'+esc(v.id)+'">'
  +'<div class="thumb"><img loading="lazy" src="'+esc(thumbUrl(v))+'" alt="">'+badgeHtml(v)+'</div>'
  +'<div class="meta">'+chanIconHtml(name)
  +'<div class="metatext"><h3 class="title">'+esc(v.title||'')+'</h3>'
  +'<div class="channel">'+esc(name)+'</div>'
  +(sub?'<div class="submeta">'+esc(sub)+'</div>':'')
  +'</div>'
  +'<button class="card-dots" data-menu="'+esc(v.id)+'" title="その他の操作" aria-label="その他の操作">'+ICON.dots+'</button>'
  +'</div></article>';
}
function bindCards(root){
 Array.prototype.forEach.call(root.querySelectorAll('.card'),function(c){
  c.onclick=function(){play(c.getAttribute('data-id'))};
 });
 Array.prototype.forEach.call(root.querySelectorAll('[data-menu]'),function(b){
  b.onclick=function(e){
   e.stopPropagation();
   openCardMenu(b.getAttribute('data-menu'),b);
  };
 });
}
function showEmpty(title,text){
 $('results').innerHTML='';
 $('emptyTitle').textContent=title;
 $('emptyText').textContent=text||'';
 $('emptyState').hidden=false;
}
function renderGrid(list,emptyTitle,emptyText){
 $('emptyState').hidden=true;
 if(!list.length){showEmpty(emptyTitle||'動画がありません',emptyText||'');return}
 $('results').innerHTML=list.map(cardHtml).join('');
 bindCards($('results'));
}
function skeletons(){
 var one='<div class="skel"><div class="thumb"></div><div class="line"></div><div class="line short"></div></div>';
 $('emptyState').hidden=true;
 $('results').innerHTML=one+one+one+one+one+one+one+one;
}
async function search(q){
 var seq=++searchSeq;
 showHome();
 setStatus('検索中…',false);
 skeletons();
 try{
  var data=await getJson('/api/search?q='+encodeURIComponent(q)+'&type=video');
  if(seq!==searchSeq)return;
  var list=(data.results||[]).filter(function(v){return v&&v.id});
  currentList=list;
  list.forEach(function(v){videosById[v.id]=v});
  if(!list.length){
   setStatus('',false);
   showEmpty('検索結果がありません','「'+q+'」に一致する動画は見つかりませんでした。別のキーワードをお試しください。');
   return;
  }
  setStatus('',false);
  renderGrid(list);
 }catch(e){
  if(seq!==searchSeq)return;
  setStatus('検索失敗: '+(e&&e.message?e.message:e),true);
  showEmpty('検索できませんでした','しばらくしてからもう一度お試しください。');
 }
}

/* ===== guide ===== */
var NAV_MAIN=[
 {key:'home',label:'ホーム',icon:'home'}
];
var NAV_YOU=[
 {key:'history',label:'履歴',icon:'history'},
 {key:'later',label:'後で見る',icon:'clock'},
 {key:'liked',label:'高く評価した動画',icon:'thumb'}
];
function navHtml(items){
 return items.map(function(it){
  return '<button class="g-item" data-nav="'+it.key+'">'+ICON[it.icon]+'<span class="g-label">'+esc(it.label)+'</span></button>';
 }).join('');
}
$('guideMain').innerHTML=navHtml(NAV_MAIN);
$('guideYou').innerHTML=navHtml(NAV_YOU);
function setActiveNav(key){
 Array.prototype.forEach.call(document.querySelectorAll('[data-nav]'),function(b){
  b.className='g-item'+(b.getAttribute('data-nav')===key?' active':'');
 });
}
function listFromIds(map){
 return Object.keys(map).map(function(id){return videosById[id]}).filter(Boolean);
}
function goNav(key){
 setActiveNav(key);
 hideSuggest();hideCardMenu();
 if(key==='home'){
  $('q').value='';markChip('すべて');search('人気');return;
 }
 showHome();
 setStatus('',false);
 markChip('');
 if(key==='history'){
  renderGrid(historyList,'視聴履歴はありません','再生した動画がここに表示されます。');
  return;
 }
 if(key==='later'){
  renderGrid(listFromIds(laterIds),'後で見る動画はありません','動画のメニューから「後で見るに保存」できます。');
  return;
 }
 if(key==='liked'){
  renderGrid(listFromIds(likedIds),'高く評価した動画はありません','動画ページで高く評価した動画がここに表示されます。');
  return;
 }
}
Array.prototype.forEach.call(document.querySelectorAll('[data-nav]'),function(b){
 b.onclick=function(){goNav(b.getAttribute('data-nav'))};
});
$('menuBtn').onclick=function(){
 document.body.classList.toggle('mini');
};

/* ===== chips ===== */
var chipWords=['すべて','音楽','ゲーム','ニュース','スポーツ','アニメ','料理','旅行','ライブ','ポッドキャスト'];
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
  $('q').value=w==='すべて'?'':w;
  markChip(w);
  setActiveNav('home');
  search(w==='すべて'?'人気':w);
 };
});

/* ===== watch ===== */
function showHome(){
 document.body.classList.remove('watching');
 $('watchView').hidden=true;
 $('homeView').hidden=false;
}
function relCardHtml(v){
 var name=authorName(v);
 var sub=metaLine(v);
 return '<article class="rel-card" data-id="'+esc(v.id)+'">'
  +'<div class="rel-thumb"><img loading="lazy" src="'+esc(thumbUrl(v))+'" alt="">'+badgeHtml(v)+'</div>'
  +'<div class="rel-meta"><h3 class="rel-name">'+esc(v.title||'')+'</h3>'
  +'<div class="rel-sub">'+esc(name)+'</div>'
  +(sub?'<div class="rel-sub">'+esc(sub)+'</div>':'')
  +'</div></article>';
}
function renderRelated(list){
 var rel=list.filter(function(v){return !currentVideo||v.id!==currentVideo.id}).slice(0,20);
 $('related').innerHTML=rel.length?rel.map(relCardHtml).join(''):'<div class="g-empty">関連動画はありません。</div>';
 Array.prototype.forEach.call($('related').querySelectorAll('.rel-card'),function(c){
  c.onclick=function(){play(c.getAttribute('data-id'))};
 });
}
function updateWatchButtons(){
 var id=currentVideo?currentVideo.id:'';
 $('likeBtn').className=likedIds[id]?'on':'';
 $('laterBtn').className='pill'+(laterIds[id]?' on':'');
}
function fillWatchMeta(v){
 $('nowTitle').textContent=v.title||'';
 var name=authorName(v);
 $('ownerName').textContent=name;
 $('ownerIcon').textContent=(name||'?').slice(0,1);
 $('ownerIcon').style.background=colorFor(name);
 var meta=metaLine(v);
 $('descMeta').textContent=meta||'';
 var desc=v.description||'';
 $('descText').textContent=desc;
 $('descText').className='desc-text clamp';
 $('descMore').textContent=desc?'...もっと見る':'';
 $('descBox').style.display=(meta||desc)?'':'none';
 updateWatchButtons();
}
async function loadComments(id,seq){
 $('commentTitle').textContent='コメント';
 $('commentList').innerHTML='<div class="g-empty">コメントを読み込み中…</div>';
 try{
  var data=await getJson('/api/video/'+encodeURIComponent(id)+'/comments');
  if(seq!==playSeq)return;
  var list=data.comments||[];
  $('commentTitle').textContent=list.length?('コメント '+list.length+' 件'):'コメント';
  if(!list.length){
   $('commentList').innerHTML='<div class="g-empty">コメントはありません。</div>';
   return;
  }
  $('commentList').innerHTML=list.slice(0,30).map(function(c){
   var name=(c.author&&c.author.name)||'';
   return '<div class="comment">'+chanIconHtml(name)
    +'<div><div class="c-head"><span class="c-name">'+esc(name)+'</span>'
    +(c.published?'<span class="c-time">'+esc(c.published)+'</span>':'')+'</div>'
    +'<div class="c-text">'+esc(c.text||'')+'</div>'
    +'</div></div>';
  }).join('');
 }catch(e){
  if(seq!==playSeq)return;
  $('commentList').innerHTML='<div class="g-empty">コメントを取得できませんでした。</div>';
 }
}
async function enrichWatch(id,seq){
 try{
  var info=await getJson('/api/video/'+encodeURIComponent(id));
  if(seq!==playSeq||!currentVideo||currentVideo.id!==id)return;
  var merged={};
  Object.keys(currentVideo).forEach(function(k){merged[k]=currentVideo[k]});
  if(info.title)merged.title=info.title;
  if(info.description)merged.description=info.description;
  if(info.channel&&info.channel.name)merged.channel=info.channel;
  if(info.view_count!=null)merged.view_count=info.view_count;
  if(info.publish_date&&!merged.published)merged.published=info.publish_date;
  currentVideo=merged;
  videosById[id]=merged;
  fillWatchMeta(merged);
  if(info.related&&info.related.length){
   var rel=info.related.filter(function(v){return v&&v.id});
   rel.forEach(function(v){if(!videosById[v.id])videosById[v.id]=v});
   renderRelated(rel);
  }
 }catch(e){}
}
function play(id){
 var seq=++playSeq;
 var v=videosById[id]||{id:id,title:'',author:null};
 currentVideo=v;
 historyList=[v].concat(historyList.filter(function(x){return x.id!==id}));
 document.body.classList.add('watching');
 $('homeView').hidden=true;
 $('watchView').hidden=false;
 fillWatchMeta(v);
 renderRelated(currentList);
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
 var retryState={video:{count:0,busy:false,started:false},audio:{count:0,busy:false,started:false}};
 function markStarted(kind){
  var st=retryState[kind];
  if(!st.started){st.started=true;st.count=0;setStatus('')}
 }
 video.onplaying=function(){markStarted('video')};
 audio.onplaying=function(){markStarted('audio')};
 function scheduleRetry(kind){
  if(seq!==playSeq)return;
  var el=kind==='audio'?audio:video;
  var other=kind==='audio'?video:audio;
  var st=retryState[kind];
  if(st.busy)return;
  // 再生が始まっていてデータもあるのに出たエラーは、まず様子見。
  // 再生中の要素を巻き込んでリロードしない (一度行けたのに消える対策)。
  if(st.started&&el.readyState>=3&&el.currentTime>0&&!el.paused)return;
  var code=(el.error&&el.error.code)||'?';
  if(st.count>=8){
   setStatus('再生失敗 (code '+code+')。少し待って押し直すと通ることがあります',true);
   toast('再生失敗 (code '+code+')。少し待って押し直すと通ることがあります');
   return;
  }
  st.busy=true;
  st.count++;
  var delay=[500,800,1200,1800,2500,3500,4500,6000][st.count-1]||6000;
  var pos=(kind==='video'?video.currentTime:other.currentTime)||0;
  setStatus('再試行中… ('+st.count+'/8)');
  setTimeout(function(){
   st.busy=false;
   if(seq!==playSeq)return;
   // 失敗した要素だけ差し替える。再生できている相方は触らない。
   el.src='/api/stream/'+encodeURIComponent(id)+'?type='+kind+'&retry='+st.count;
   el.load();
   if(pos>0){
    el.onloadedmetadata=function(){try{el.currentTime=pos}catch(e){}};
   }
   el.play().catch(function(){});
  },delay);
 }
 video.onerror=function(){scheduleRetry('video')};
 audio.onerror=function(){scheduleRetry('audio')};
 window.scrollTo({top:0,behavior:'smooth'});
 enrichWatch(id,seq);
 loadComments(id,seq);
}
$('descBox').onclick=function(){
 var t=$('descText');
 var clamped=t.className.indexOf('clamp')>=0;
 t.className='desc-text'+(clamped?'':' clamp');
 $('descMore').textContent=clamped?'一部を表示':'...もっと見る';
};
$('likeBtn').onclick=function(){
 if(!currentVideo)return;
 var id=currentVideo.id;
 if(likedIds[id]){delete likedIds[id]}else{likedIds[id]=1;toast('高く評価した動画に追加しました')}
 updateWatchButtons();
};
$('laterBtn').onclick=function(){
 if(!currentVideo)return;
 var id=currentVideo.id;
 if(laterIds[id]){delete laterIds[id];toast('後で見るから削除しました')}
 else{laterIds[id]=1;toast('後で見るに保存しました')}
 updateWatchButtons();
};
$('shareBtn').onclick=function(){
 if(!currentVideo)return;
 var url=location.origin+location.pathname+'?v='+currentVideo.id;
 if(navigator.clipboard&&navigator.clipboard.writeText){
  navigator.clipboard.writeText(url).then(function(){toast('リンクをコピーしました')},function(){toast(url)});
 }else{
  toast(url);
 }
};

/* ===== card menu / popovers ===== */
function hideCardMenu(){$('cardMenu').hidden=true}
function openCardMenu(id,anchor){
 var menu=$('cardMenu');
 menu.innerHTML='<button class="pop-item" data-act="later">'+ICON.clock+(laterIds[id]?'後で見るから削除':'後で見るに保存')+'</button>'
  +'<button class="pop-item" data-act="share">'+ICON.share+'共有</button>';
 menu.hidden=false;
 var r=anchor.getBoundingClientRect();
 menu.style.top=Math.min(r.bottom+4,window.innerHeight-120)+'px';
 menu.style.left=Math.max(8,Math.min(r.right-220,window.innerWidth-228))+'px';
 Array.prototype.forEach.call(menu.querySelectorAll('[data-act]'),function(b){
  b.onclick=function(){
   hideCardMenu();
   if(b.getAttribute('data-act')==='later'){
    if(laterIds[id]){delete laterIds[id];toast('後で見るから削除しました')}
    else{laterIds[id]=1;toast('後で見るに保存しました')}
   }else{
    var url=location.origin+location.pathname+'?v='+id;
    if(navigator.clipboard&&navigator.clipboard.writeText){
     navigator.clipboard.writeText(url).then(function(){toast('リンクをコピーしました')},function(){toast(url)});
    }else{toast(url)}
   }
  };
 });
}
document.addEventListener('click',function(e){
 if(!$('cardMenu').contains(e.target))hideCardMenu();
 if(!$('suggest').contains(e.target)&&e.target!==$('q'))hideSuggest();
});

/* ===== search / suggest / mic ===== */
function submitSearch(){
 hideSuggest();
 var q=$('q').value.trim();
 var m=q.match(/(?:v=|youtu\\.be\\/|shorts\\/|embed\\/)([A-Za-z0-9_-]{11})/);
 if(m){play(m[1]);return}
 if(/^[A-Za-z0-9_-]{11}$/.test(q)){play(q);return}
 markChip(q||'すべて');
 setActiveNav('home');
 search(q||'人気');
}
function hideSuggest(){$('suggest').hidden=true}
var sugTimer=null;
var sugSeq=0;
$('q').addEventListener('input',function(){
 var q=$('q').value.trim();
 clearTimeout(sugTimer);
 if(!q){hideSuggest();return}
 sugTimer=setTimeout(async function(){
  var seq=++sugSeq;
  try{
   var data=await getJson('/api/suggestions?q='+encodeURIComponent(q));
   if(seq!==sugSeq||$('q').value.trim()!==q)return;
   var list=(data.suggestions||[]).slice(0,10);
   if(!list.length){hideSuggest();return}
   $('suggest').innerHTML=list.map(function(s){
    return '<button class="sug-item" data-sug="'+esc(s)+'">'+ICON.search+'<span>'+esc(s)+'</span></button>';
   }).join('');
   $('suggest').hidden=false;
   Array.prototype.forEach.call($('suggest').querySelectorAll('[data-sug]'),function(b){
    b.onclick=function(){
     $('q').value=b.getAttribute('data-sug');
     submitSearch();
    };
   });
  }catch(e){hideSuggest()}
 },250);
});
$('q').addEventListener('keydown',function(e){
 if(e.key==='Enter')submitSearch();
 if(e.key==='Escape')hideSuggest();
});
$('go').onclick=submitSearch;
$('micBtn').onclick=function(){
 var SR=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!SR){toast('このブラウザでは音声検索を使えません');return}
 var rec=new SR();
 rec.lang='ja-JP';
 rec.onresult=function(e){
  var text=e.results[0][0].transcript;
  $('q').value=text;
  submitSearch();
 };
 rec.onerror=function(){toast('音声を認識できませんでした')};
 toast('お話しください');
 rec.start();
};
$('logo').onclick=function(){
 $('q').value='';
 setActiveNav('home');
 markChip('すべて');
 search('人気');
};

setActiveNav('home');
markChip('すべて');
var startId=new URLSearchParams(location.search).get('v');
search('人気');
if(startId&&/^[A-Za-z0-9_-]{11}$/.test(startId)){
 setTimeout(function(){play(startId)},600);
}
</script></body></html>`;

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const seg = path.split('/').filter(Boolean);

  if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (request.method !== 'GET') return json({ error: 'GET only' }, 405);
  if (path === '/') return json({ name: 'youtube-api-worker', routes: ROUTES });
  if (path === '/watch') return new Response(WATCH_HTML, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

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
      const data = await streams(env, id, url.searchParams.get('client'));
      const ok = data.audio && (data.video_360p || data.combined_360p || data.hls_manifest_url);
      // 失敗を60秒キャッシュするとcolo単位で失敗が固定されるため成功時のみ
      return json(data, 200, ok ? 60 : 0);
    }
    return json(await videoInfo(env, id), 200, 300);
  }

  if (seg[0] === 'api' && seg[1] === 'stream' && seg[2]) {
    const id = videoIdFrom(seg[2]);
    const type = url.searchParams.get('type') || 'video';
    // googlevideo (特にANDROID_VR発行URL) はopen-ended Rangeや無Rangeを403に
    // することがあるため、常に上限付きRangeに変換する (最大8MiBずつ)
    let range = request.headers.get('range');
    const rm = range && range.match(/bytes=(\d+)-(\d*)/);
    if (rm) {
      const start = Number(rm[1]);
      const end = rm[2] ? Number(rm[2]) : start + 8388607;
      range = 'bytes=' + start + '-' + Math.min(end, start + 8388607);
    } else {
      range = 'bytes=0-8388607';
    }
    const UA_BY_CLIENT = {
      VISIONOS: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
      ANDROID_VR: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; Quest 3) gzip',
      IOS: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
      IOS_PRODUCER: 'com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    };
    const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    const candidatesOf = (data) => {
      const list = type === 'audio'
        ? (data.audio_candidates?.length ? data.audio_candidates : [data.audio])
        : (data.video_candidates?.length ? data.video_candidates : [data.video_360p, data.combined_360p]);
      const seen = new Set();
      return list.filter((f) => f?.url && !seen.has(f.url) && seen.add(f.url)).slice(0, 4);
    };
    // 403の主因はURLのIP束縛とWorkers出口IPの不一致 (抽選)。
    // キャッシュ済みURL→候補URL→新規取得 (quick) を繰り返し、抽選を引き直す。
    // min-wlyt-plusの複数経路並列の考え方を、候補URLの逐次フォールバックで実装。
    let upstream = null;
    let lastAttempts = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const data = attempt === 0
        ? await streams(env, id, null)
        : await streams(env, id, null, true, true);
      lastAttempts = data.attempts;
      const candidates = candidatesOf(data);
      if (!candidates.length) continue;
      for (const cand of candidates) {
        const headers = { 'user-agent': UA_BY_CLIENT[cand.client] || DEFAULT_UA, range };
        try {
          upstream = await fetch(cand.url, { headers, signal: AbortSignal.timeout(20000) });
        } catch {
          upstream = null;
          continue;
        }
        if (upstream.status === 200 || upstream.status === 206) break;
        // 403/404等は次候補へ。ボディは捨てる
        try { await upstream.body?.cancel(); } catch {}
        upstream = null;
      }
      if (upstream) break;
    }
    if (!upstream) {
      return json({ error: 'stream not found', attempts: lastAttempts }, 404);
    }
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
      if (request.method === 'GET' && !env.API_KEY && !request.url.includes('/api/stream/') && !request.url.includes('/watch')) {
        const hit = await cache.match(cacheKey);
        if (hit) return hit;
      }
      const res = await handle(request, env);
      if (request.method === 'GET' && res.ok && !(res.headers.get('cache-control') || '').includes('no-store') && !env.API_KEY && !request.url.includes('/api/stream/') && !request.url.includes('/watch')) {
        ctx.waitUntil(cache.put(cacheKey, res.clone()));
      }
      return res;
    } catch (e) {
      return json({ error: String(e?.message || e) }, 502);
    }
  },
};
