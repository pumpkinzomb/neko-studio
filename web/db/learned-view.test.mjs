// What the creator can look at: the points Studio has noted, and what they are told while the AI PD works.
import {expect,it} from 'vitest';
import {clip,draft,studioTest as db} from '../test/memory-studio.mjs';
import {createProjectTools} from '../project-tools.mjs';
import {alsoOpen,learnedView} from '../experience.mjs';

const zoom=(revision,id='c1',value=1.4)=>({operation:'zoom',clip_id:id,zoom:value,revision});
const longer=d=>{for(const c of d.clips)for(const q of c.cues)q.endMs+=900;return d};
const bare=draft(clip('c1',0),clip('c2',1,{cues:[]}),clip('c3',2,{cues:[]}));
const flat=l=>JSON.stringify(l);

it('compares what is open in a cut with how the last video ended, in numbers of both',()=>{
 const last=[{what:'clips_without_captions',n:4,of:12},{what:'not_watched',n:1}];
 expect(alsoOpen(last,[{what:'clips_without_captions',n:2,of:3},{what:'captions_unsure',n:1}])).toEqual(['자막 없는 클립 (지금 2, 그때 4)','clips without captions (2 here, 4 then)']);
 expect(alsoOpen(last,[{what:'captions_unsure',n:1}])).toBe(null);expect(alsoOpen(last,[])).toBe(null);expect(alsoOpen(undefined,[{what:'notes_open',n:1}])).toBe(null);
});
it('puts what has no reaction last, and the newest first while the weights say nothing',()=>{
 const at=d=>'2026-12-'+d+'T00:00:00Z',row=(id,sources,more={})=>({id,project_id:'p1',rule:id,state:'formed',stance:'use',evidence:{subject:'captions.on_screen:+'},sources,...more});
 const hand=(p,d)=>({key:'hand:'+p+':r2:captions.on_screen:+',kind:'edited',project:p,at:at(d),for:1,genre:'streamer',tone:'tension',seen:'cut'});
 const items=[row('none',[{key:'finding:p1',kind:'finding',project:'p1',at:at('09')}]),row('twice',[hand('p1','01'),hand('p2','02')]),row('new',[hand('p3','20')],{evidence:{subject:'framing.zoom:+'}})];
 const view=learnedView(items,{kind:{genre:'streamer',tone:'tension'},project:'p1',now:Date.parse('2026-12-25')});
 expect([view.weighed.map(r=>r.id),view.noticed.map(r=>r.id)]).toEqual([['twice','new'],['none']]);
 expect(view.noticed[0].counts).toEqual(['눈에 띄었고, 아직 반응 없음','noticed, no reaction yet']);
 expect(view.weighed[0].reactions.map(r=>r.at)).toEqual(['2026-12-02','2026-12-01']);
 expect(view.weighed[0].kinds).toEqual([['스트리머 긴장','Streamer, tense']]);
 const quiet=learnedView(items,{engine:{health:{state:'flat'}},project:'p1',now:Date.parse('2026-12-25')});
 expect(quiet.flat).toBe(true);expect(quiet.weighed.map(r=>r.id)).toEqual(['new','twice']);
 expect(flat(view)).not.toMatch(/weight|strength|0\.\d/);
});
db('shows the creator a point with the reactions behind it, gives the next agent no count of them, and keeps a paused project out of the others',async({as,settle,byHand,stores,m,known})=>{
 await known('p1:own','captions.on_screen:+');
 await stores.edits('timeline').save('p1',0,bare);
 const a=as('Claude Code');
 await a('skills_resolve',{intent:'스트리머 공포 게임 하이라이트'});await a('timeline_edit',zoom(1));await byHand('p1',longer);await settle('p1');
 await stores.edits('timeline').save('p2',0,draft());
 const {experience}=await as('Codex','p2')('skills_resolve',{intent:'스트리머 공포 게임 새 영상'}),view=await m.learned('p2');
 const seen=view.weighed.find(p=>p.line[1]==='captions stay on screen longer');
 expect(JSON.stringify(experience)).not.toMatch(/seen_so_far|none against|captions stay on screen/);expect(seen.counts).toEqual(['영상 1편','1 video']);
 expect(seen).toMatchObject({shared:true,quoted:false,reactions:[{project:'p1',act:['직접 고침','you changed'],thing:['자막을 화면에 더 오래','captions stay on screen longer']}]});
 expect(view.total).toBe(view.weighed.length+view.noticed.length);
 expect(flat(view)).not.toMatch(/시끄럽|채팅창|Claude/);
 // Paused: agents get nothing, the creator can still look at the project's own points, other projects cannot.
 await m.change('p1',{type:'settings',revision:(await m.read('p1')).revision,channel:'',paused:true});
 expect((await m.learned('p1')).weighed.length).toBeGreaterThan(0);expect((await m.learned('p2')).total).toBe(0);expect(await m.lastOpen('p2')).toBe(null);
});
db('notes on an alternative what the last video ended with too, and never tells a blind reader',async({as,settle,stores,home,m})=>{
 await stores.edits('timeline').save('p1',0,bare);await as('Claude Code')('timeline_edit',zoom(1));await settle('p1');
 await stores.edits('timeline').save('p2',0,bare);
 const b=as('Codex','p2'),edit_plan={revision:1,steps:[{id:'a',operation:'zoom',clip_id:'c1',zoom:1.5}]};
 const kept=await b('edit_review',{action:'cut_save',review_revision:0,label:'A'});
 expect((await b('edit_review',{action:'variant_save',review_revision:kept.review_revision,label:'가까이',edit_plan})).status).toBe('saved');
 const all=await b('edit_compare');
 expect(all.variants[0].also_open).toEqual(['자막 없는 클립 (지금 2, 그때 2) · 읽기에 짧은 자막 (지금 1, 그때 1)','clips without captions (2 here, 2 then), captions too short to read (1 here, 1 then)']);
 expect((await b('edit_compare',{cuts:['current',kept.id]})).also_open).toEqual(all.variants[0].also_open);
 expect(flat(await b('edit_compare',{blind_source:true}))).not.toContain('also_open');
 // A complete cut says nothing, and a store that fails costs only this line.
 await stores.edits('timeline').save('p3',0,longer(longer(draft())));
 const c=as('Codex','p3'),k=await c('edit_review',{action:'cut_save',review_revision:0,label:'B'});
 expect(await c('edit_compare',{cuts:['current',k.id]})).not.toHaveProperty('also_open');
 const broken={...stores,edits:stores.edits,pdMemory:()=>({...m,lastOpen:async()=>{throw Error('down')}})};
 expect((await createProjectTools({home,stores:broken,readProjects:async()=>({sessions:[{sessionId:'p2',projectName:'x'}]})}).call('edit_compare',{project_id:'p2'},{source:'studio',author:'Studio'})).status).toBe('ok');
});
