import {PublishError, providerFetch, readProviderJson} from './shared.mjs';

export const ANALYTICS_SCOPE = 'https://www.googleapis.com/auth/yt-analytics.readonly';
const invalid = () => new PublishError(502, 'invalidReport', 'Unexpected YouTube report.');
const date = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);

export async function readRetention(fetchImpl, token, {videoId, startDate, endDate}) {
  if (!token.analytics) throw new PublishError(403, 'analyticsConsent', 'Connect with Analytics access first.');
  if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId) || !date(startDate) ||
      !date(endDate) || startDate > endDate || Date.parse(endDate)-Date.parse(startDate)>365*86400000)
    throw new PublishError(400, 'request', 'Choose one video and up to 366 days.');

  const get = youtubeReader(fetchImpl, token);
  const metadata = await get('https://www.googleapis.com/youtube/v3/videos', {
    part:'snippet,contentDetails', id:videoId, fields:'items(id,snippet(channelId),contentDetails(duration))',
  });
  const video = metadata?.items?.[0];
  if (!token.accountId || video?.id !== videoId || video.snippet?.channelId !== token.accountId)
    throw new PublishError(404, 'videoNotFound', 'Video not found on this channel.');
  const report = await get('https://youtubeanalytics.googleapis.com/v2/reports', {
    ids:'channel==MINE', startDate, endDate, filters:'video=='+videoId,
    dimensions:'elapsedVideoTimeRatio', metrics:'audienceWatchRatio',
  });
  if (!Array.isArray(report?.columnHeaders)) throw invalid();
  const columns = report.columnHeaders.map(h=>h?.name);
  const x = columns.indexOf('elapsedVideoTimeRatio'), y = columns.indexOf('audienceWatchRatio');
  const rows = report.rows === undefined ? [] : report.rows;
  if (x<0 || y<0 || !Array.isArray(rows) || rows.length>100) throw invalid();
  const seen = new Set();
  const segments = rows.map(row=>{
    if (!Array.isArray(row)) throw invalid();
    const ratio = row[x], watch = row[y], bin = Math.round(ratio*100);
    if (!Number.isFinite(ratio) || bin<1 || bin>100 || Math.abs(bin/100-ratio)>1e-7 ||
        seen.has(bin) || !Number.isFinite(watch) || watch<0) throw invalid();
    seen.add(bin);
    return {bin, audienceWatchRatio:watch};
  }).sort((a,b)=>a.bin-b.bin);
  return {videoId, startDate, endDate, duration:video.contentDetails?.duration,
    status:segments.length?'available':'noData', segments};
}

// Join only to an immutable export receipt, never to the current draft by title or duration.
export function matchCuts(report, receipt, edit) {
  if (!receipt?.videoId || report.videoId !== receipt.videoId || !receipt.projectId ||
      receipt.projectId !== edit.projectId || !receipt.exportHash || receipt.exportHash !== edit.exportHash ||
      receipt.revision == null || receipt.revision !== edit.revision ||
      !Number.isSafeInteger(edit.durationMs) || edit.durationMs <= 0 || !Array.isArray(edit.cuts) ||
      !edit.cuts.every(c=>c?.id && Number.isSafeInteger(c.startMs) && Number.isSafeInteger(c.endMs) &&
        c.startMs>=0 && c.startMs<c.endMs && c.endMs<=edit.durationMs)) return null;
  const duration = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(report.duration);
  if (!duration || Math.abs(edit.durationMs-1000*(3600*(duration[1]||0)+60*(duration[2]||0)+Number(duration[3]||0)))>=1000) return null;
  return report.segments.map(({bin,audienceWatchRatio})=>{
    const startMs = (bin-1)*edit.durationMs/100, endMs = bin*edit.durationMs/100;
    return {startMs,endMs,audienceWatchRatio,cutIds:edit.cuts
      .filter(c=>c.startMs<endMs && c.endMs>startMs).map(c=>c.id)};
  });
}

function youtubeReader(fetchImpl, token) {
  return get;
  async function get(endpoint, params) {
    const url = endpoint + '?' + new URLSearchParams(params);
    const res = await providerFetch(fetchImpl, url, {
      headers: {Authorization: 'Bearer ' + token.accessToken},
    }, 20000, 'analyticsUnavailable');
    if (!res.ok) {
      await res.body?.cancel();
      throw new PublishError([401,403,429].includes(res.status) ? res.status : 502,
        'analyticsUnavailable', 'YouTube could not return this report.');
    }
    return readProviderJson(res);
  }
}

// Only resolve the authenticated channel's own uploads. Never take a playlist from a client.
export async function recentVideos(fetchImpl, token) {
  const get = youtubeReader(fetchImpl, token);
  const api = 'https://www.googleapis.com/youtube/v3/';
  const data = await get(api+'channels', {
    part:'contentDetails', mine:'true', fields:'items(id,contentDetails/relatedPlaylists/uploads)',
  });
  const channel = data?.items?.find(item=>item?.id===token.accountId);
  const playlistId = channel?.contentDetails?.relatedPlaylists?.uploads;
  if (!token.accountId || !playlistId) throw new PublishError(409,'connectionChanged','Check your channel.');
  const playlist = await get(api+'playlistItems',{
    part:'contentDetails',playlistId,maxResults:'10',fields:'items(contentDetails/videoId)',
  });
  if (!Array.isArray(playlist?.items)) throw invalid();
  const ids = [...new Set(playlist.items.map(item=>item?.contentDetails?.videoId)
    .filter(id=>typeof id==='string' && /^[\w-]{11}$/.test(id)))];
  if (!ids.length) return {videos:[]};
  const details = await get(api+'videos',{
    part:'snippet,statistics',id:ids.join(','),
    fields:'items(id,snippet(channelId,title),statistics(viewCount,likeCount,commentCount))',
  });
  if (!Array.isArray(details?.items)) throw invalid();
  const count = n=>typeof n==='string' && /^\d+$/.test(n) ? n : null;
  return {videos:ids.flatMap(id=>{
    const item = details.items.find(v=>v?.id===id && v.snippet?.channelId===token.accountId);
    if (!item || typeof item.snippet.title!=='string') return [];
    const stats = item.statistics;
    return [{id,title:item.snippet.title,views:count(stats?.viewCount),
      likes:count(stats?.likeCount),comments:count(stats?.commentCount)}];
  })};
}
