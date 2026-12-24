import type {Artifact} from './types';

import {arrangement,type Clip} from './manualModel';

// A long recording can feed unrelated shots. Shared path is not proof of shot identity.
export function cutOccurrences(clips:Clip[],shotId?:string,media?:ShotMedia){
  const paths=new Set([media?.first?.path,media?.last?.path,media?.clip?.path].filter(Boolean));
  const recording=shotId?clips.find(c=>c.id===shotId)?.path:undefined;
  const {starts}=arrangement(clips);
  return clips.flatMap((clip,i)=>{
    const direct=clip.id===shotId||paths.has(clip.path);
    return direct||(recording&&clip.path===recording)?[{clip,i,direct,at:starts[i]}]:[];
  });
}

export type ShotMedia = {first?: Artifact; last?: Artifact; clip?: Artifact};

const FRAME = /^(first|last)_frame\.(png|jpe?g|webp)$/i;
const CLIP = /^video\.(mp4|webm|mov|m4v)$/i;

/**
 * Media per shot directory (`…/shots/3`, no trailing slash), keyed by the exact
 * parent directory, so `shots/1` never picks up `shots/10/…` or nested files.
 */
export function shotMediaIndex(files: Artifact[]): Map<string, ShotMedia> {
  const index = new Map<string, ShotMedia>();
  for (const file of files) {
    if (!(file.size > 0)) continue;
    const slash = file.path.lastIndexOf('/');
    if (slash < 0 || file.path.slice(slash + 1) !== file.name) continue;
    const dir = file.path.slice(0, slash);
    const frame = file.kind === 'image' ? file.name.match(FRAME)?.[1]?.toLowerCase() as 'first' | 'last' | undefined : undefined;
    const clip = file.kind === 'video' && CLIP.test(file.name);
    if (!frame && !clip) continue;
    const media = index.get(dir) || {};
    // Prefer the canonical .png frame and video.mp4 when several formats exist.
    if (frame && (!media[frame] || /\.png$/i.test(file.name))) media[frame] = file;
    if (clip && (!media.clip || /\.mp4$/i.test(file.name))) media.clip = file;
    index.set(dir, media);
  }
  return index;
}

/** A small still for a graph node; videos only via their server poster, never by loading the clip. */
export function shotThumbnail(media: ShotMedia | undefined): Artifact | undefined {
  if (!media) return undefined;
  return media.first || media.last || (media.clip?.previewUrl ? media.clip : undefined);
}
