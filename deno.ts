// Deno Deploy entry: same original InnerTube API, different infra/IP.
import { search, suggestions, videoInfo, streams, comments, channel, playlist } from './src/innertube.js';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'content-type, x-api-key',
};
const env = {
  YT_LANG: Deno.env.get('YT_LANG') || 'ja',
  YT_LOCATION: Deno.env.get('YT_LOCATION') || 'JP',
  PO_TOKEN: Deno.env.get('PO_TOKEN') || undefined,
  API_KEY: Deno.env.get('API_KEY') || undefined,
};
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS },
  });
}
function videoIdFrom(input: string) {
  const s = decodeURIComponent(input).trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    return u.searchParams.get('v') || u.pathname.split('/').filter(Boolean).pop() || s;
  } catch { return s; }
}

Deno.serve(async (request: Request) => {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const seg = path.split('/').filter(Boolean);
  if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (request.method !== 'GET') return json({ error: 'GET only' }, 405);
  if (path === '/') return json({ name: 'youtube-api-deno' });
  if (env.API_KEY) {
    const given = request.headers.get('x-api-key') || url.searchParams.get('key');
    if (given !== env.API_KEY) return json({ error: 'invalid api key' }, 401);
  }
  try {
    if (path === '/api/search') {
      const q = url.searchParams.get('q');
      if (!q) return json({ error: 'q is required' }, 400);
      return json(await search(env, q, url.searchParams.get('type') || 'all'));
    }
    if (path === '/api/suggestions') {
      const q = url.searchParams.get('q');
      if (!q) return json({ error: 'q is required' }, 400);
      return json(await suggestions(env, q));
    }
    if (seg[0] === 'api' && seg[1] === 'stream' && seg[2]) {
      const id = videoIdFrom(seg[2]);
      const data = await streams(env, id, null);
      const type = url.searchParams.get('type') || 'video';
      const target = type === 'audio' ? data.audio?.url : (data.combined_360p?.url || data.video_360p?.url);
      if (!target) return json({ error: 'stream not found', attempts: data.attempts }, 404);
      const headers: Record<string, string> = {};
      const range = request.headers.get('range');
      if (range) headers.range = range;
      const upstream = await fetch(target, { headers });
      const out = new Headers(upstream.headers);
      out.set('access-control-allow-origin', '*');
      out.set('accept-ranges', 'bytes');
      const cr = upstream.headers.get('content-range');
      if (cr) {
        const m = cr.match(/bytes (\d+)-(\d+)\//);
        if (m) out.set('content-length', String(Number(m[2]) - Number(m[1]) + 1));
      }
      out.delete('content-encoding');
      return new Response(upstream.body, { status: upstream.status, headers: out });
    }
    if (seg[0] === 'api' && seg[1] === 'video' && seg[2]) {
      const id = videoIdFrom(seg[2]);
      if (seg[3] === 'comments') {
        const sort = url.searchParams.get('sort') === 'new' ? 'new' : 'top';
        return json(await comments(env, id, sort, url.searchParams.get('continuation')));
      }
      if (seg[3] === 'streams') return json(await streams(env, id, url.searchParams.get('client')));
      return json(await videoInfo(env, id));
    }
    if (seg[0] === 'api' && seg[1] === 'channel' && seg[2]) {
      return json(await channel(env, seg[2], seg[3] === 'videos' ? 'videos' : null));
    }
    if (seg[0] === 'api' && seg[1] === 'playlist' && seg[2]) {
      return json(await playlist(env, seg[2]));
    }
    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 502);
  }
});
