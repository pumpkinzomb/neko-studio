import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {PdChatComposer,recheckedLines,viewedBasis,type PdChat} from './PdChat';
import {LocaleProvider} from './LocaleContext';

it('states what the independent viewer really had, from the record',()=>{
 const coverage={from_ms:0,to_ms:6000,total_ms:9000,frames:12,sound:'level_only'};
 expect(viewedBasis({basis:'sampled_media',coverage},false)).toBe('Saw only 12 frames of the render, 0.0–6.0 s of 9.0 s · sound measured, not heard');
 expect(viewedBasis({basis:'sampled_media',coverage:{...coverage,uncovered_ms:[[6000,9000]],unshown_ms:[[2100,3700]]}},true)).toContain('프레임에서 멀거나 범위 밖인 구간 6.0–9.0초 · 못 본 변화 2.1–3.7초');
 expect(viewedBasis({basis:'blind_caption_timing',degraded:'no_render_of_this_cut'},true)).toBe('화면·소리 검수 아님 · 자막과 컷 시각만 봄 (현재 편집본의 전체 렌더가 없음)');
 expect(viewedBasis({basis:'blind_caption_timing'},false)).toContain('Not a review of picture or sound');
});
it('names where it measured again, why, and what stayed unchecked, without calling measured time seen',()=>{
 const focus={windows:[{start_ms:1000,end_ms:7000,why:['local_change','sound_rise'],frames_ms:[2500]},{start_ms:90_000,end_ms:96_000,why:['long_gap'],frames_ms:[]}],
  skipped:[{start_ms:200_000,end_ms:206_000,stopped:'time'}],leads_left:3};
 const ko=recheckedLines(focus,true)!;
 expect(ko.title).toBe('자동으로 다시 측정한 곳 2곳, 12.0초');
 expect(ko.lines).toEqual(['1.0–7.0초 · 작은 영역 변화, 소리 커짐 · 본 프레임 2.5초','90.0–96.0초 · 긴 공백 · 측정만 하고 프레임은 보지 않음','200.0–206.0초 · 시간이 모자라 확인하지 못함','확인하지 않은 단서 3개']);
 expect(ko.title+ko.lines).not.toMatch(/표정|감정/);
 expect(recheckedLines(undefined,false)).toBeNull();
 expect(viewedBasis({basis:'sampled_media',coverage:{from_ms:0,to_ms:600_000,total_ms:600_000,frames:12,sound:'no_audio',not_compared_ms:[[0,1000],[7000,600_000]],focus}},true)).toContain('594.0초는 짧은 변화를 확인하지 않음');
});
it('says so while project frames may leave for the AI provider',()=>{
 const show=(frames:boolean)=>renderToStaticMarkup(<LocaleProvider initial="en"><PdChatComposer chat={{projectId:'p1',messages:[],busy:false,frames,setFrames(){},error:''} as unknown as PdChat}/></LocaleProvider>);
 const count=(html:string,part:string)=>html.split(part).length-1;
 expect([show(false),show(true)].map(h=>[count(h,'checked=""'),count(h,'pd-frames-note')])).toEqual([[0,0],[1,1]]);
});
