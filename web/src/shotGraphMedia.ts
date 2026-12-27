import type {Artifact} from './types';

import {arrangement,type Clip} from './manualModel';

type MediaUse = {id:string;path:string};

/** A trusted result path can belong to only one current production shot. */
export function shotResultOwners(shots:ReadonlySet<string>, files:Artifact[], manifestOutputs:Iterable<[string,string]>, versions:readonly unknown[] = []) {
  const paths=new Set(files.filter(file=>file.size>0&&(file.kind==='image'||file.kind==='video')).map(file=>file.path));
  const owners=new Map<string,string>(), conflicts=new Set<string>();
  function add(path:string, shot:string){
    if(!paths.has(path)||!shots.has(shot))return;
    if(owners.has(path)&&owners.get(path)!==shot)conflicts.add(path);
    owners.set(path,shot);
  }
  for(const [path,shot] of manifestOutputs)add(path,shot);
  for(const row of versions){
    if(!row||typeof row!=='object')continue;
    const {file,shot,status,kind}=row as Record<string,unknown>;
    if(status==='ready'&&(kind==='frame'||kind==='video')&&typeof file==='string'&&typeof shot==='string')add(file,shot);
  }
  for(const path of conflicts)owners.delete(path);
  return owners;
}

export function clipShotId(clip:MediaUse, owners:ReadonlyMap<string,string>) {
  return owners.get(clip.path);
}

export function verifiedCutShot(clip:MediaUse|undefined, savedPath:string, owners:ReadonlyMap<string,string>) {
  return clip?.path===savedPath ? clipShotId(clip,owners) : undefined;
}

// An ID collision or shared footage can be inspected as a candidate. Neither proves ownership.
export function cutOccurrences(clips:Clip[],shotId?:string,media?:ShotMedia,owners:ReadonlyMap<string,string>=new Map()){
  const paths=new Set([media?.first?.path,media?.last?.path,media?.clip?.path].filter(Boolean));
  const recording=shotId?clips.find(c=>c.id===shotId)?.path:undefined;
  const {starts}=arrangement(clips);
  return clips.flatMap((clip,i)=>{
    const owner=clipShotId(clip,owners);
    const direct=!!shotId&&owner===shotId;
    return direct||(!owner&&(clip.id===shotId||paths.has(clip.path)||(recording&&clip.path===recording)))?[{clip,i,direct,at:starts[i]}]:[];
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
