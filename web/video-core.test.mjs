import {afterAll,afterEach,expect,it,vi} from 'vitest';
import {readdir,writeFile} from 'node:fs/promises';
import {canDecode,cut,dropFilms,endpoint,film,imagesIn,lateFilm,scripted,studio} from './test/core-fixture.mjs';
import {createPdChat} from './pd-chat.mjs';
import {compareIntent} from './edit-review.mjs';
import {coverageOf,covered,createMediaInspector} from './media-evidence.mjs';
import {strategy,composeSkills} from './production-director.mjs';
import {genreIds} from './genre-skills.mjs';

vi.setConfig({testTimeout:60_000}); // real decoding
afterAll(dropFilms);
const open=[];
const setup=async options=>{const s=await studio(options);open.push(s);return s};
afterEach(async()=>{for(const s of open.splice(0))await s.done()});
const chatFor=(s,model)=>createPdChat({home:s.home,stores:s.stores,services:s.services,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl,timeoutMs:20_000});
const media=async(s,name,project='p1')=>(await s.call('media_list',{project_id:project})).media.find(f=>f.name===name)?.id;
const secrets=/Secret|heading|title p1|cut-|uploads|hidden|"c1"/;

// ---------------------------------------------------------------- evidence

it.skipIf(!canDecode)('binds real frames and sound of a wordless upload on one clock, with no timeline, then revisits a window from cache',async()=>{
 const s=await setup({timeline:false});
 film(s.at('p1','uploads','ad.mp4'),['red','blue','green'],3);
 const media_id=await media(s,'ad.mp4');
 const wide=await s.call('media_evidence',{media_id,frames:3});
 expect(wide,wide.reason).toMatchObject({status:'ok',kind:'video',sound:'signal',speech:{status:'not_requested'},cached:false});
 expect(wide.images).toHaveLength(3);
 expect(wide.picture_changes.map(c=>Math.round(c.at/1000))).toEqual([2,4]);
 expect(wide.moments.some(m=>m.speech)).toBe(false);
 expect(JSON.stringify(wide)).not.toContain('ad.mp4');
 const spot=wide.revisit.find(r=>r.reason==='picture_change');
 const again={media_id,start_ms:spot.start_ms,duration_ms:spot.end_ms-spot.start_ms,step_ms:100,frames:0};
 expect((await s.call('media_evidence',again)).cached).toBe(false);
 expect((await s.call('media_evidence',again)).cached).toBe(true);
 // A replaced file never answers with the old signals.
 film(s.at('p1','uploads','ad.mp4'),['white','black'],undefined);
 expect(await s.call('media_evidence',{media_id,frames:0})).toMatchObject({cached:false,sound:'no_audio',speech:{status:'no_audio'}});
 // Another project can neither see the file nor its cache.
 expect((await s.call('media_evidence',{project_id:'p2',media_id})).status).toBe('not_found');
 expect(await readdir(s.at('p2'))).not.toContain('.evidence-cache');
 expect((await s.call('media_evidence',{media_id},{projects:['p2']})).status).toBe('not_found');
});
it('refuses a path outside the project and reports a decoder that is busy or missing',async()=>{
 const s=await setup();
 await writeFile(s.at('p1','uploads','a.mp4'),'x');
 let release;
 const inspect=createMediaInspector({python:()=>({command:'none',args:[]}),env:{},execute:()=>new Promise(r=>{release=r})});
 expect((await inspect(s.home,'p1','../p2/uploads/a.mp4',{})).status).not.toBe('ok');
 const first=inspect(s.home,'p1','uploads/a.mp4',{});
 await expect.poll(()=>!!release).toBe(true);
 expect((await inspect(s.home,'p1','uploads/a.mp4',{})).status).toBe('busy');
 release({error:'bad window'});
 expect(await first).toEqual({status:'invalid',reason:'bad window'});
 const none=await setup({services:{inspectMedia:undefined}});
 expect((await none.call('media_evidence',{media_id:'m_'+'a'.repeat(24)})).status).toBe('unavailable');
});
it.skipIf(!canDecode)('puts real project frames in front of the chat model and says when it cannot',async()=>{
 const s=await setup({timeline:false});
 film(s.at('p1','uploads','shot.mp4'),['red','blue'],undefined);
 const media_id=await media(s,'shot.mp4');
 const look={collaboration_intent:'review',reply:'',actions:[{tool:'media_evidence',arguments:{media_id,frames:2}}]};
 const model=scripted(look,{collaboration_intent:'review',reply:'빨강에서 파랑으로 바뀌어요.',actions:[]});
 await chatFor(s,model).runTurn('p1','이 생성 컷 어때?',{frames:true});
 const seen=imagesIn(model.requests[1]);
 expect(seen).toHaveLength(2);
 expect(seen[0].image_url.url).toMatch(/^data:image\/jpeg;base64,\/9j/);
 expect(JSON.stringify(model.requests[1].messages.at(-1).content[0])).not.toContain('/9j');
 const blind=scripted(look,()=>new Response('',{status:415}),{collaboration_intent:'review',reply:'확인 못 했어요.',actions:[]});
 await chatFor(s,blind).runTurn('p1','이 생성 컷 어때?',{frames:true});
 expect(imagesIn(blind.requests[2])).toHaveLength(0);
 expect(JSON.stringify(blind.requests[2].messages.at(-1))).toContain('Metadata only');
});

// ---------------------------------------------------------------- independent viewing

const consult={collaboration_intent:'review',reply:'',actions:[{tool:'consult',arguments:{roles:['editor'],blind_viewer:true}}]};
const hidden={read:async()=>({book:{log:[],plan:{title:'T',goal:'hidden goal',scenes:[{id:'s1',seconds:6,intent:'hidden joke'}]}}}),recall:async()=>[{id:'l',role:'cut',rule:'hidden lesson'}]};
it.skipIf(!canDecode)('shows a separate viewer the real render only, and keeps what no sample showed out of the record',async()=>{
 const draft=cut('Secret heading',4000,2000),s=await setup({timeline:draft,memory:hidden});
 await s.exported('cut-final.mp4',['red','blue','green'],3,draft);
 const model=scripted(consult,body=>{
  const at=Number(/Frame at (\d+) ms/.exec(JSON.stringify(body))[1]);
  return {reply:'색이 바뀌고 소리가 늦게 들어온다',observations:[{id:'o1',start_ms:at,end_ms:at+200,kind:'expectation',text:'something starts'},
   {id:'o2',start_ms:90_000,end_ms:91_000,kind:'payoff',text:'invented ending'}]};
 },{collaboration_intent:'review',reply:'끝',actions:[]});
 const turn=await chatFor(s,model).runTurn('p1','비밀 기획 의도대로 보이는지 봐줘',{frames:true});
 const viewer=model.requests[1],text=JSON.stringify(viewer.messages.map(m=>Array.isArray(m.content)?m.content.filter(x=>x.type==='text'):m));
 expect(imagesIn(viewer).length).toBeGreaterThan(5);
 expect(text).not.toMatch(secrets);
 expect(text).not.toContain('비밀');
 const [review]=turn.messages[1].meta.reviews;
 expect(review).toMatchObject({basis:'sampled_media',unsupported:1,coverage:{from_ms:0,to_ms:6000,total_ms:6000,sound:'level_only',uncovered_ms:[]}});
 const [saved]=s.stores.edits('review').read('p1').data.viewers;
 expect(saved).toMatchObject({basis:'sampled_media',isolation:'separate_context',coverage:{cut:'linked'},observations:[{id:'o1'}]});
 expect(JSON.stringify(model.requests[2])).toContain('hidden joke');
});
it.skipIf(!canDecode)('demotes the review clearly when there is no render of this cut or the model takes no images',async()=>{
 const draft=cut('Secret heading',4000,2000),s=await setup({timeline:draft});
 await s.exported('cut-old.mp4',['red','blue','green'],3,cut('Secret heading',3000,3000));
 const captions={reply:'자막뿐',observations:[{id:'o1',start_ms:0,end_ms:400,kind:'understood',text:'a cut'}]},end={collaboration_intent:'review',reply:'끝',actions:[]};
 const first=scripted(consult,captions,end);
 expect((await chatFor(s,first).runTurn('p1','봐줘',{frames:true})).messages[1].meta.reviews[0]).toMatchObject({basis:'blind_caption_timing',degraded:'no_render_of_this_cut'});
 expect(imagesIn(first.requests[1])).toHaveLength(0);
 await s.exported('cut-new.mp4',['red','blue','green'],3,draft);
 const second=scripted(consult,()=>new Response('',{status:400}),captions,end);
 const [review]=(await chatFor(s,second).runTurn('p1','봐줘',{frames:true})).messages[1].meta.reviews;
 expect(review).toMatchObject({basis:'blind_caption_timing',degraded:'model_takes_no_images'});
 expect(review.coverage).toBeUndefined();
 expect(s.stores.edits('review').read('p1').data.viewers.map(v=>v.basis)).toEqual(['caption_timing','caption_timing']);
});
it.skipIf(!canDecode)('sends no project picture to the provider unless the creator allowed it for that message',async()=>{
 const draft=cut('Secret heading',4000,2000),s=await setup({timeline:draft});
 await s.exported('cut-new.mp4',['red','blue','green'],3,draft);
 const media_id=(await s.call('media_list',{area:'exports'})).media[0].id,end={collaboration_intent:'review',reply:'끝',actions:[]};
 const look=scripted({collaboration_intent:'review',reply:'',actions:[{tool:'media_evidence',arguments:{media_id,frames:2}}]},end);
 await chatFor(s,look).runTurn('p1','봐줘');
 expect(JSON.stringify(look.requests)).not.toMatch(/data:image|\/9j/);
 expect(JSON.stringify(look.requests[1].messages.at(-1))).toContain('withheld');
 const view=scripted(consult,{reply:'자막뿐'},end);
 expect((await chatFor(s,view).runTurn('p1','봐줘')).messages[1].meta.reviews[0]).toMatchObject({basis:'blind_caption_timing',degraded:'frames_not_shared'});
 expect(JSON.stringify(view.requests)).not.toContain('data:image');
});
it.skipIf(!canDecode)('lets an outside agent review the render, bound to the packets it was given',async()=>{
 const draft=cut('Secret heading',4000,2000),s=await setup({timeline:draft,memory:hidden});
 await s.exported('cut-a.mp4',['red','blue','green'],3,draft);
 const packet=await s.call('viewer_packet',{name:'cut-a.mp4',duration_ms:3000},{scopes:['read']});
 expect(packet,packet.reason).toMatchObject({status:'ok',basis:'sampled_media',total_ms:6000,uncovered_ms:[[3000,6000]]});
 expect(JSON.stringify({...packet,images:[]})).not.toMatch(secrets);
 const record={action:'viewer_record',review_revision:0,revision:1,basis:'sampled_media',packets:[packet.packet_id]};
 const note=(start_ms,end_ms)=>[{id:'o1',start_ms,end_ms,kind:'understood',text:'x'}];
 expect((await s.call('edit_review',{...record,observations:note(5000,5500)})).reason).toContain('no sample showed');
 expect((await s.call('edit_review',{...record,packets:['k-'+'0'.repeat(12)],observations:note(0,500)})).reason).toContain('Unknown packet');
 expect((await s.call('edit_review',{...record,basis:'watched',observations:note(0,500)})).status).toBe('invalid');
 const saved=await s.call('edit_review',{...record,observations:note(0,500)});
 expect(saved).toMatchObject({status:'saved',basis:'sampled_media',coverage:{uncovered_ms:[[3000,6000]]}});
 // Half the film was never shown, so a full match is not on offer.
 const compared=await s.call('edit_review',{action:'intent_compare',review_revision:1,viewer_id:saved.id,comparisons:[{scene:'s1',result:'matched',observation_ids:['o1']}]});
 expect(compared.comparison).toBe('unverified');
 // A packet of another cut cannot speak for this one, and other projects do not know it.
 await s.exported('cut-b.mp4',['red','blue','green'],3,cut('Other',1000,5000));
 const other=await s.call('viewer_packet',{name:'cut-b.mp4'});
 expect((await s.call('edit_review',{...record,review_revision:2,packets:[other.packet_id],observations:note(0,500)})).reason).toContain('another version');
 expect((await s.call('viewer_packet',{name:'cut-a.mp4',project_id:'p2'})).status).toBe('not_found');
});
it.skipIf(!canDecode)('samples a long wordless film to its end, then looks closer where something was missed, within the same frame budget',async()=>{
 const draft=cut('Secret heading',400_000),s=await setup({timeline:draft});
 await s.exported('cut-long.mp4',lateFilm(),undefined,draft);
 const wide=await s.call('viewer_packet',{name:'cut-long.mp4'},{scopes:['read']});
 expect(wide,wide.reason).toMatchObject({status:'ok',start_ms:0,end_ms:400_000,next_start_ms:null,coverage:{picture_basis:'keyframes'}});
 expect(wide.images).toHaveLength(12);
 expect(wide.images.some(f=>f.at_ms>=380_000&&f.at_ms<381_500)).toBe(true);
 expect(JSON.stringify({...wide,images:[]})).not.toMatch(/Secret|cut-|planned_ms|"reason"|"leads"/);
 // The flash falls between keyframes. A close look finds it without one more frame, and says where it looked and where not.
 expect(wide.images.some(f=>f.at_ms>=329_900&&f.at_ms<330_200)).toBe(true);
 const {focus}=wide.coverage,again=focus.windows.reduce((n,w)=>n+w.end_ms-w.start_ms,0);
 expect(focus.windows.length).toBeLessThanOrEqual(24);
 expect(focus.windows.find(w=>w.start_ms<=330_000&&w.end_ms>330_000)).toMatchObject({why:expect.any(Array),frames_ms:expect.any(Array)});
 expect(wide.not_compared_ms.reduce((n,[a,b])=>n+b-a,0)).toBe(400_000-again);
 const near=await s.call('viewer_packet',{name:'cut-long.mp4',start_ms:320_000,duration_ms:80_000});
 expect(near).toMatchObject({coverage:{picture_basis:'all_pictures',unshown_ms:[],compared_ms:[[320_000,400_000]]},uncovered_ms:[[0,320_000]],not_compared_ms:[[0,320_000]]});
 expect(near.coverage.focus).toBeUndefined();
 expect(near.images).toHaveLength(12);
 expect(near.images.some(f=>f.at_ms>=329_900&&f.at_ms<330_200)).toBe(true);
 const record={action:'viewer_record',review_revision:0,revision:1,basis:'sampled_media'},note=(start_ms,end_ms)=>[{id:'o1',start_ms,end_ms,kind:'emotion',text:'a flash'}];
 const between=wide.images.map(f=>f.at_ms).find((t,i,all)=>all[i+1]-t>8000)+3000;
 expect((await s.call('edit_review',{...record,packets:[wide.packet_id],observations:note(between,between+1000)})).reason).toContain('no sample showed');
 expect(await s.call('edit_review',{...record,packets:[wide.packet_id,near.packet_id],observations:note(330_000,330_200)})).toMatchObject({status:'saved',coverage:{windows:[[0,400_000],[320_000,400_000]]}});
});
it.skipIf(!canDecode)('gives the chat viewer one call and twelve frames however long the film is, and a closer look only when asked',async()=>{
 const draft=cut('Secret heading',400_000),s=await setup({timeline:draft});
 await s.exported('cut-long.mp4',lateFilm(),undefined,draft);
 const end={collaboration_intent:'review',reply:'끝',actions:[]},seen={reply:'회색 화면이 이어진다'};
 const model=scripted(consult,seen,end);
 const [review]=(await chatFor(s,model).runTurn('p1','봐줘',{frames:true})).messages[1].meta.reviews;
 expect(model.requests).toHaveLength(3);
 expect(imagesIn(model.requests[1])).toHaveLength(12);
 expect(review.coverage).toMatchObject({from_ms:0,to_ms:400_000,basis:'keyframes',frames:12,uncovered_ms:expect.any(Array),longest_gap_ms:expect.any(Number),not_compared_ms:expect.any(Array),focus:{windows:expect.any(Array),skipped:[]}});
 const closer=scripted({...consult,actions:[{tool:'consult',arguments:{roles:['editor'],blind_viewer:true,start_ms:320_000,duration_ms:40_000}}]},seen,end);
 const [again]=(await chatFor(s,closer).runTurn('p1','뒤쪽을 자세히',{frames:true})).messages[1].meta.reviews;
 expect(again.coverage).toMatchObject({from_ms:320_000,to_ms:360_000,basis:'all_pictures',frames:12,uncovered_ms:[[0,320_000],[360_000,400_000]]});
 expect(imagesIn(closer.requests[1])).toHaveLength(12);
});
it('adds up what several packets showed and never counts a window as looked at',()=>{
 const packet=(start_ms,end_ms,frames_ms,events=[],basis='all_pictures')=>({total_ms:600_000,start_ms,end_ms,frames_ms,events,basis,sound:'signal'});
 const wide=packet(0,600_000,[100_000,500_000],[[200_000,200_900,202_500],[400_000,400_900,402_500]],'keyframes');
 expect(coverageOf([wide])).toMatchObject({uncovered_ms:[[0,70_000],[130_000,470_000],[530_000,600_000]],longest_gap_ms:400_000,events:{found:2,shown:0},unshown_ms:[[200_000,202_500],[400_000,402_500]]});
 // The closer look knows better than the survey what happened there.
 const near=packet(390_000,410_000,[400_300],[[400_200,400_260,401_800],[405_000,405_060,406_600]]);
 expect(coverageOf([wide,near])).toMatchObject({events:{found:3,shown:1},unshown_ms:[[200_000,202_500],[405_000,406_600]]});
 expect(covered({start_ms:102_000,end_ms:103_000},[wide])).toBe(false);
 expect(covered({start_ms:100_500,end_ms:103_000},[wide])).toBe(true);
});
it('never upgrades samples to a match without proven, complete coverage',()=>{
 const intent={scenes:[{scene:'s1'}]},rows=[{scene:'s1',result:'matched',observation_ids:['o1']}],observations=[{id:'o1'}];
 const verdict=viewer=>compareIntent(intent,{observations,...viewer},rows).comparison.status;
 expect(verdict({basis:'sampled_media'})).toBe('unverified');
 expect(verdict({basis:'sampled_media',coverage:{uncovered_ms:[],cut:'unverified'}})).toBe('unverified');
 expect(verdict({basis:'sampled_media',coverage:{uncovered_ms:[],unshown_ms:[[1,2]],cut:'linked'}})).toBe('unverified');
 expect(verdict({basis:'sampled_media',coverage:{uncovered_ms:[],unshown_ms:[],not_compared_ms:[[0,9000]],cut:'linked'}})).toBe('unverified');
 expect(verdict({basis:'sampled_media',coverage:{uncovered_ms:[],unshown_ms:[],not_compared_ms:[],cut:'linked'}})).toBe('matched');
});

// ---------------------------------------------------------------- design

const device='local/'+'a'.repeat(64)+'.mp4';
const idea={starting_point:'idea',purpose:'30s perfume film',beats:[
 {id:'door',state:'planned',situation:'A woman stops at a half-open door.',feeling:{to:'dread',basis:'intended',shown_by:['body','silence']},picture:{light:'one cold strip from the gap'}},
 {id:'gift',state:'planned',situation:'The room holds only an unwrapped bottle.',feeling:{from:'dread',to:'relief',basis:'intended',shown_by:['light']},needs:['door']}],
 threads:[{id:'gap',kind:'foreshadowing',plant:['door'],payoff:['gift'],first_reading:'someone broke in',later_reading:'someone left a gift'}]};
it('designs situations, feelings and clues from an idea alone, without footage or a timeline',async()=>{
 const s=await setup({timeline:false});
 expect(await s.call('design_read')).toMatchObject({status:'ok',revision:0,design:null});
 expect(await s.call('design_read',{draft:idea},{scopes:['read']})).toMatchObject({status:'ok',notes:[],summary:{planned:2,observed:0,without_words:true}});
 expect(await s.call('design_save',{revision:0,design:idea})).toMatchObject({status:'saved',revision:1});
 expect(await s.call('design_save',{revision:0,design:idea})).toMatchObject({status:'conflict',revision:1});
 expect((await s.call('design_read')).design).toEqual(idea);
 expect((await s.call('design_read',{project_id:'p2'})).revision).toBe(0);
 expect((await s.call('timeline_read')).revision).toBe(0);
 expect((await s.call('design_save',{revision:1,design:idea},{scopes:['read']})).status).toBe('forbidden');
});
it('keeps observation, inference and intention apart in mixed work',async()=>{
 const s=await setup({timeline:{version:1,heading:'x',clips:[{id:'c1',path:device,startMs:0,durationMs:2000,fit:true,focusX:.5,cues:[]}]}});
 const seen={id:'real',state:'observed',situation:'He looks at the empty chair.',source:{source_id:device,start_ms:0,end_ms:900,evidence:'frame'},feeling:{to:'grief',basis:'inferred',shown_by:['face'],other_reading:'tired'}};
 const mixed={starting_point:'mixed',beats:[seen,idea.beats[0]],inferences:[{id:'i1',claim:'He expected someone.',from:['real'],confidence:'low'}]};
 const check=async change=>s.call('design_read',{draft:{...mixed,...change}});
 expect(await check({})).toMatchObject({status:'ok',notes:[],summary:{observed:1,planned:1,inferences:1}});
 const codes=async change=>(await check(change)).notes.map(n=>n.code);
 expect(await codes({beats:[{...seen,source:{...seen.source,evidence:'asr'},feeling:{...seen.feeling,basis:'visible'}}]})).toEqual(['not_seen']);
 expect(await codes({beats:[{...seen,feeling:{to:'joy',basis:'inferred',shown_by:['words']}}]})).toEqual(['told_only']);
 expect(await codes({inferences:[{id:'i1',claim:'x',from:['door'],confidence:'high'}]})).toEqual(['intention','untested']);
 expect(await codes({threads:[{id:'t',kind:'mystery',plant:['door']}]})).toEqual(['unpaid']);
 expect(await codes({threads:[{id:'t',kind:'echo',plant:['door'],payoff:['real']}]})).toEqual(['answer_first']);
 for(const [change,reason] of [
  [{beats:[{...idea.beats[0],source:seen.source}]},'no evidence yet'],
  [{beats:[{...idea.beats[0],feeling:{to:'fear',basis:'visible',shown_by:['face']}}]},'intended, not seen'],
  [{beats:[{...seen,source:undefined}]},'names its source'],
  [{beats:[{...seen,source:{...seen.source,source_id:'local/'+'b'.repeat(64)+'.mp4'}}]},'unknown source'],
  [{inferences:[{id:'i1',claim:'x',from:['nowhere'],confidence:'low'}]},'rests on beats'],
 ])expect((await check(change)).reason).toContain(reason);
});
it('lets the chat keep an agreed concept in an empty project and never while only discussing',async()=>{
 const save={tool:'design_save',arguments:{revision:0,design:idea}};
 for(const [intent,revision] of [['discuss',0],['direct',1]]){
  const s=await setup({timeline:false});
  const model=scripted({collaboration_intent:intent,reply:'',actions:[save]},{collaboration_intent:intent,reply:'ok',actions:[]});
  await chatFor(s,model).runTurn('p1','대사 없는 향수 광고를 처음부터 만들자');
  expect(s.stores.edits('design').read('p1').revision).toBe(revision);
  const context=model.requests[0].messages[1].content;
  expect(context).toContain('"starting_point":"idea"');
  expect(context).not.toContain('Survey the entire source');
 }
});

// ---------------------------------------------------------------- optional genres

const ids=(intent,start,modes)=>{const plan=strategy(intent,modes,'',[],start);return composeSkills({},{intent,starting_point:start},plan).map(k=>k.id)};
it('recognises many kinds of video as a suggestion and never needs one',()=>{
 for(const [text,mode] of [['대사 없는 향수 광고','wordless'],['단편영화 초안','film'],['환경 다큐','documentary'],['코딩 강의 영상','education'],['제주 브이로그','vlog'],
  ['뮤직비디오','montage'],['애니메이션 오프닝','animation'],['예능 하이라이트','entertainment']])expect(strategy(text).modes,text).toContain(mode);
 expect(strategy('애니멀 보호 캠페인').modes).toEqual([]);
 expect(strategy('뭔가 새로운 형식').modes).toEqual([]);
 expect(genreIds).toContain('wordless');
});
it('drops footage steps from work without footage and concept steps from a small fix',()=>{
 for(const start of ['idea','script','images','generated']){
  const picked=ids('다큐 하이라이트 영상 편집 기획',start);
  expect(picked,start).toContain('planning');
  expect(picked,start).not.toContain('analysis');
 }
 expect(ids('다큐 편집','partial_edit')).not.toEqual(expect.arrayContaining(['planning']));
 expect(ids('다큐 편집','mixed')).toContain('analysis');
 expect(ids('대사 없는 광고')).not.toContain('dialogue');
 expect(strategy('x',undefined,'',[],'partial_edit').method).toContain('named part');
});
it('lets an agent compose genre skills by id and a creator switch one off or guide it',async()=>{
 const rules={'genre-commercial':{enabled:false},'genre-film':{guidance:'long takes'}};
 const s=await setup();
 s.stores.skills=()=>({read:async()=>({project:{revision:1,rules}})});
 const r=await s.call('skills_resolve',{intent:'광고 단편영화',starting_point:'script'});
 expect(r.strategy).toMatchObject({modes:['film'],starting_point:'script',beats:[{id:'film',project:'long takes'}]});
 const own=await s.call('skills_resolve',{intent:'광고',ids:['genre-vlog','genre-wordless','sound']});
 expect(own.skills.map(k=>k.id)).toEqual(['genre-vlog','genre-wordless','sound']);
 expect(own.strategy.modes).toEqual(['vlog','wordless']);
 expect((await s.call('skills_resolve',{intent:'광고',production_modes:[]})).strategy.modes).toEqual([]);
});
it('gives the chat the same free choice, without other project state in the reply',async()=>{
 const s=await setup();
 const model=scripted({collaboration_intent:'discuss',reply:'',actions:[{tool:'skills_resolve',arguments:{intent:'silent tension',production_modes:['wordless','film']}}]},{collaboration_intent:'discuss',reply:'ok',actions:[],used_skills:['camera']});
 const turn=await chatFor(s,model).runTurn('p1','예능 말고 조용한 걸로');
 const reply=model.requests[1].messages.at(-1).content;
 expect(reply).toContain('"modes":["wordless","film"]');
 expect(reply).not.toContain('review_revision');
 expect(turn.messages[1].meta.skillTrace.reported).toEqual(['camera']);
});
