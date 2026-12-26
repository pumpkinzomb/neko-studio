/**
 * Runs the real ManualEditor, PdChat and timeline on a made-up project, with every request answered in this page.
 * No server, account or stored project is reachable from here; capture.mjs photographs the result.
 */
import {createRoot} from 'react-dom/client';
import {BufferTarget, CanvasSource, Output, WebMOutputFormat} from 'mediabunny';
import {ManualEditor} from '../src/ManualEditor';
import {PdChatContext, usePdChat} from '../src/PdChat';
import {LocaleProvider} from '../src/LocaleContext';
import {applyTheme} from '../src/theme';
import {applyLocale} from '../src/i18n';
import type {Artifact} from '../src/types';
import '../src/styles.css';
import {CUTS, draft, messages, PLAYHEAD, PROJECT, REVISION, title, videoMessages, videoPath, type Lang, type Shot} from './example';

const query = new URLSearchParams(location.search);
const lang = (query.get('lang') === 'en' ? 'en' : 'ko') as Lang, theme = query.get('theme') === 'dark' ? 'dark' : 'light', video = Number(query.get('video'));
/** Longer than its clip, as footage usually is. */
const FOOTAGE_MS = 6000;

/** Made for this page with an image generator: no real cat, place or person, and nobody's footage. */
const STILLS: Record<Shot, string> = {
  hide: new URL('./footage/hide.webp', import.meta.url).href,
  peek: new URL('./footage/peek.webp', import.meta.url).href,
  paw: new URL('./footage/paw.webp', import.meta.url).href,
  out: new URL('./footage/out.webp', import.meta.url).href,
};

/** A silent WebM of one still, so the editor's own player and thumbnail decoder have a file to open. */
async function film(shot: Shot) {
  const still = new Image();
  still.src = STILLS[shot];
  await still.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 1920;
  canvas.height = 1080;
  // Fills the frame and keeps the still's own proportions, whatever size it was saved in.
  const fill = Math.max(canvas.width / still.naturalWidth, canvas.height / still.naturalHeight);
  const width = still.naturalWidth * fill, height = still.naturalHeight * fill;
  canvas.getContext('2d')!.drawImage(still, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  const output = new Output({format: new WebMOutputFormat(), target: new BufferTarget()});
  const source = new CanvasSource(canvas, {codec: 'vp9', bitrate: 24_000_000, keyFrameInterval: 1});
  output.addVideoTrack(source, {frameRate: 1});
  await output.start();
  // Nothing moves, so a frame a second is enough for the player and the thumbnails to seek to.
  for (let i = 0; i < Math.ceil(FOOTAGE_MS / 1000); i++) await source.add(i, 1);
  await output.finalize();
  return new Blob([(output.target as BufferTarget).buffer!], {type: 'video/webm'});
}

/** capture.mjs keeps finished footage in memory, so only the first page has to encode it. */
async function footage(shot: Shot) {
  const url = '/example-film/' + shot;
  const kept = await fetch(url);
  if (kept.ok && kept.headers.get('content-type') === 'video/webm') return new Blob([await kept.arrayBuffer()], {type: 'video/webm'});
  const file = await film(shot);
  await fetch(url, {method: 'PUT', body: file});
  return file;
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {status, headers: {'Content-Type': 'application/json'}});
const timeline = draft(lang);

function Example({files}: {files: Artifact[]}) {
  const chat = usePdChat(PROJECT);
  return <PdChatContext.Provider value={chat}>
    <ManualEditor id={PROJECT} title={title(lang)} files={files} active startAt={0} onPosition={() => {}} refresh={() => {}}/>
  </PdChatContext.Provider>;
}

async function start() {
  // Read by capture.mjs, which only has the built page.
  document.documentElement.dataset.playhead = String(PLAYHEAD);
  applyTheme(theme);
  applyLocale(lang);
  const files: Artifact[] = await Promise.all(CUTS.map(async ({shot}, i) => {
    const file = await footage(shot);
    return {path: videoPath(shot), name: timeline.clips[i].name + '.webm', kind: 'video' as const, size: file.size, updatedAt: '2026-01-01T12:00:00.000Z', url: URL.createObjectURL(file)};
  }));
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!url.pathname.startsWith('/api/')) return real(input, init);
    if (url.pathname === '/api/studio-timeline') return json({revision: REVISION, data: timeline});
    if (url.pathname === '/api/pd-chat') return json({messages: video ? videoMessages(lang, video) : messages(lang), revision: REVISION});
    if (url.pathname === '/api/artifacts') return json({artifacts: files, ratioLocked: false});
    if (url.pathname === '/api/knowledge') return json({files: []});
    return json({}, 404);
  };
  // The footage is silent. The editor's decode step gets silence, and audioAnalysis.ts here returns the example peaks.
  window.OfflineAudioContext = class {
    async decodeAudioData(file: ArrayBuffer) {
      // The length of the silence says which clip it belongs to.
      const silence = new Float32Array(1 + files.findIndex(f => f.size === file.byteLength));
      return {duration: FOOTAGE_MS / 1000, sampleRate: 48000, numberOfChannels: 1, getChannelData: () => silence};
    }
  } as unknown as typeof OfflineAudioContext;
  localStorage.setItem('neko.manual.v1.' + PROJECT, JSON.stringify(timeline));
  localStorage.setItem('neko.compare.base.' + PROJECT, JSON.stringify({revision: REVISION, data: timeline}));
  createRoot(document.getElementById('root')!).render(<LocaleProvider initial={lang}><Example files={files}/></LocaleProvider>);
}
void start();
