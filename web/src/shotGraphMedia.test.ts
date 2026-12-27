import {describe, expect, it} from 'vitest';
import {cutOccurrences, shotMediaIndex, shotResultOwners, shotThumbnail, verifiedCutShot} from './shotGraphMedia';
import type {Artifact} from './types';

function file(path: string, kind: Artifact['kind'], extra: Partial<Artifact> = {}): Artifact {
  const name = path.split('/').pop()!;
  return {path, name, kind, size: 10, updatedAt: '1', url: '/a?p=' + path, ...extra};
}

describe('shot graph media', () => {
  it('finds repeated shot media in edit order without guessing identity from a shared recording',()=>{
    const clip=(id:string,path:string)=>({id,path,name:id,startMs:100,durationMs:2500,fit:true,focusX:.5,cues:[]});
    const path='idea2video/shots/1/video.mp4';
    const clips=[clip('dup',path),clip('plan','uploads/full.mp4'),clip('other','uploads/full.mp4'),clip('tail',path)];
    const media={clip:file(path,'video')};
    expect(cutOccurrences(clips,'plan',media).map(r=>[r.i,r.at,r.direct])).toEqual([
      [0,0,false],[1,2500,false],[2,5000,false],[3,7500,false]]);
    expect(cutOccurrences([...clips].reverse(),undefined,media).map(r=>r.clip.id)).toEqual(['tail','dup']);
    expect(cutOccurrences(clips,'missing')).toEqual([]);
  });
  it('connects both split uses of a ready result, and leaves same-ID or rewired clips unverified',()=>{
    const result='production/videos/result.mp4';
    const other='uploads/unrelated.mp4';
    const artifacts=[file(result,'video'),file(other,'video')];
    const owners=shotResultOwners(new Set(['s1','s2']),artifacts,[],[{file:result,shot:'s1',kind:'video',status:'ready'}]);
    const clip=(id:string,path:string)=>({id,path,name:id,startMs:100,durationMs:2500,fit:true,focusX:.5,cues:[]});
    const unrelated=clip('s1',other),first=clip('original-cut',result),split=clip('split-cut',result);
    expect(cutOccurrences([unrelated,first,split],'s1',undefined,owners).map(row=>[row.clip.id,row.direct])).toEqual([
      ['s1',false],['original-cut',true],['split-cut',true],
    ]);
    expect(verifiedCutShot(first,result,owners)).toBe('s1');
    expect(verifiedCutShot(split,result,owners)).toBe('s1');
    expect(verifiedCutShot({...first,path:other},result,owners)).toBeUndefined();
    expect(verifiedCutShot(unrelated,other,owners)).toBeUndefined();
    const conflict=shotResultOwners(new Set(['s1','s2']),artifacts,[[result,'s2']],[{file:result,shot:'s1',kind:'video',status:'ready'}]);
    expect(verifiedCutShot(first,result,conflict)).toBeUndefined();
  });
  const root = 'idea2video/scene_0/shots/';
  it('matches only files directly inside the exact shot directory', () => {
    const index = shotMediaIndex([
      file(root + '1/first_frame.jpg', 'image'),
      file(root + '10/first_frame.png', 'image'),
      file(root + '1/last_frame.webp', 'image'),
      file(root + '1/video.mp4', 'video'),
      file(root + '1/extra/first_frame.png', 'image'),
      file('other/scene_0/shots/1/video.mp4', 'video'),
      file(root + '1/first_frame_selector_output.json', 'document'),
    ]);
    const one = index.get(root + '1')!;
    expect(one.first?.path).toBe(root + '1/first_frame.jpg');
    expect(one.last?.path).toBe(root + '1/last_frame.webp');
    expect(one.clip?.path).toBe(root + '1/video.mp4');
    expect(index.get(root + '10')?.first?.path).toBe(root + '10/first_frame.png');
    expect(index.get(root + '10')?.clip).toBeUndefined();
    expect(index.get(root + '1/extra')?.first?.path).toBe(root + '1/extra/first_frame.png');
    expect(index.get('idea2video/scene_0/shots')).toBeUndefined();
  });

  it('prefers png frames and mp4 clips and ignores empty or mismatched files', () => {
    const index = shotMediaIndex([
      file(root + '2/first_frame.webp', 'image'),
      file(root + '2/first_frame.png', 'image'),
      file(root + '2/video.webm', 'video'),
      file(root + '2/video.mp4', 'video'),
      file(root + '3/first_frame.png', 'image', {size: 0}),
      file(root + '3/video.png', 'image'),
      file(root + '3/clip.mp4', 'video'),
    ]);
    expect(index.get(root + '2')?.first?.name).toBe('first_frame.png');
    expect(index.get(root + '2')?.clip?.name).toBe('video.mp4');
    expect(index.has(root + '3')).toBe(false);
  });

  it('is empty without media and never thumbnails a clip without a poster', () => {
    expect(shotMediaIndex([]).size).toBe(0);
    expect(shotThumbnail(undefined)).toBeUndefined();
    const clip = file(root + '4/video.mp4', 'video');
    expect(shotThumbnail({clip})).toBeUndefined();
    const poster = {...clip, previewUrl: '/poster'};
    expect(shotThumbnail({clip: poster})).toBe(poster);
    const last = file(root + '4/last_frame.png', 'image');
    expect(shotThumbnail({last, clip: poster})).toBe(last);
  });
});
