// The cut in edit order on Storyboard: every clip, where it is, what of the plan it shows, and a way to it.
import {afterEach,expect,it,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {isValidElement,type ReactElement,type ReactNode} from 'react';
import {sheetBoard} from '../scene-design.mjs';
import {CutBoardView,lasts,neighbour,seekCut,step,type Board,type Segment} from './CutBoard';
import {decodePlan,shotKey,shotMs} from './boardThumbs';
import {IdeaSheet,type Beat,type Sheet} from './IdeaSheet';
import {PlanningBrief} from './PlanningBrief';
import {LocaleProvider} from './LocaleContext';

const A='local/'+'a'.repeat(64)+'.mp4';
const seen=(id:string,situation:string,start_ms:number,end_ms:number,more:Partial<Beat>&{evidence?:string}={}):Beat=>({id,state:'observed',situation,source:{source_id:A,start_ms,end_ms,evidence:more.evidence??'frame'} as Beat['source'],...more});
// The door is seen at the start and again as the ending; a walk nobody planned sits between; the talk was only read.
const beats=[seen('fall','인사를 건넨 직후 문이 저절로 닫힌다',347_420,372_100,{role:'event'}),seen('boast','이 집은 처음이 아니라고 길게 자랑한다',820_110,849_870,{evidence:'asr',role:'talk'}),
 seen('jump','몸을 뒤로 젖힌다',900_000,903_000,{role:'reaction',needs:['fall']}),seen('last','닫힌 문 위로 마지막 소감이 흐른다',364_040,368_010)];
const cut={revision:8,data:{clips:[['open','문 앞 첫 인사',347_420,24_680],['walk','복도를 걷는다',662_900,13_300],['boast','자신만만한 소개',820_110,29_760],['jump','',900_000,3000],['end','다시 그 문',364_040,3970]]
 .map(([id,name,startMs,durationMs])=>({id,name,path:A,startMs,durationMs,cues:[]}))}};
const design={starting_point:'partial_edit',beats,ending:{beat:'last',note:'닫힌 문을 다시 본다'}};
const board=sheetBoard(design,cut) as Board;
const sheet={revision:2,design,link:[],not_in_cut:[],board} as unknown as Sheet&{board:Board};
const page=(ko:boolean,more:Partial<Parameters<typeof CutBoardView>[0]>={})=>renderToStaticMarkup(<CutBoardView sheet={sheet} ko={ko} go={()=>{}} {...more}/>);
const words=(html:string)=>html.replace(/<[^>]+>/g,'|').replace(/\|+/g,'|');
function all(node:ReactNode):ReactElement<any>[]{
 if(Array.isArray(node))return node.flatMap(all);
 if(!isValidElement(node))return [];
 const e=node as ReactElement<any>;
 return [e,...(typeof e.type==='function'?all((e.type as (p:unknown)=>ReactNode)(e.props)):all(e.props.children))];
}
const text=(node:ReactNode):string=>typeof node==='string'||typeof node==='number'?String(node):Array.isArray(node)?node.map(text).join(''):isValidElement(node)?text((node as ReactElement<any>).props.children):'';
afterEach(()=>vi.unstubAllGlobals());

it('shows every clip in edit order with its place in the cut first and the original apart',()=>{
 const html=page(true),w=words(html);
 expect(html.match(/<li data-clip=/g)).toHaveLength(5);expect(html.match(/data-rail=/g)).toHaveLength(5);
 expect(html.indexOf('문 앞 첫 인사')).toBeLessThan(html.indexOf('복도를 걷는다'));expect(html.lastIndexOf('복도를 걷는다')).toBeLessThan(html.lastIndexOf('다시 그 문'));
 // The loud number is where to go in the cut; the length cannot be read as a time; the original says it is the original.
 expect(w).toContain('|1:11|4초|재사용|엔딩|사건|다시 그 문|닫힌 문 위로 마지막 소감이 흐른다| 외 1장면|원본 6:04–6:08|');
 expect(w).toContain('|0:25|13초|미연결|복도를 걷는다|원본 11:03–11:16|');
 expect(html).toContain('aria-label="편집본 1:11로 이동 · 다시 그 문 · 4초 · 재사용 · 엔딩 · 사건 · 원본 6:04–6:08"');
 expect(html).toContain('<strong>편집본 5컷<span> · 1분 15초</span></strong>');
 // Only what the cut has: nothing to filter by when nothing is unlinked or shown twice.
 expect(html).toContain('>미연결 1</button>');expect(html).toContain('>재사용 1</button>');
 // A clip without a name is called by what the plan says there, once.
 expect(html.match(/몸을 뒤로 젖힌다/g)!.length).toBe(html.match(/aria-label="[^"]*몸을 뒤로 젖힌다/g)!.length+1);
 // Ids, revisions and paths are not for reading.
 expect(w).not.toMatch(/\b(open|walk|boast|jump|end|fall|last)\b|local\/|undefined|NaN/);
 // The rail is to scale and one tab stop.
 expect(html).toContain('style="flex-grow:24680"');expect(html.match(/tabindex="0"/g)).toHaveLength(1);expect(html.match(/tabindex="-1"/g)).toHaveLength(4);
});
it('reads the same in English',()=>{
 const w=words(page(false));
 expect(w).toContain('|1:11|4s|Reused|Ending|Event|다시 그 문|');expect(w).toContain('|Source 11:03–11:16|');expect(w).toContain('|1 unlinked|');expect(w).toContain('|First shown at 0:00|');
 expect(w).toContain('5 clips');expect(w).toContain('1m 15s');expect(w).not.toMatch(/[미연결재사용원본편집]{2}/);
 expect([lasts(400,true),lasts(59_600,true),lasts(284_010,true),lasts(120_000,false)]).toEqual(['1초','1분','4분 44초','2m']);
});
it('goes to the exact place of a clip, of an unlinked one, and of footage shown again',()=>{
 const gone:[string,number|undefined][]=[],els=all(<CutBoardView sheet={sheet} ko go={(s:Segment,at?:number)=>gone.push([s.clip_id,at])}/>);
 const press=(name:string)=>els.find(e=>e.type==='button'&&text(e.props.children)===name)!.props.onClick();
 const rows=els.filter(e=>e.props.className==='cb-row');
 rows[1].props.onClick();rows[4].props.onClick();
 press('처음 나온 곳 0:00');press('다시 나오는 곳 1:11');press('원인 화면 0:00');
 els.filter(e=>e.props['data-rail']!==undefined)[4].props.onClick();
 expect(gone).toEqual([['walk',undefined],['end',undefined],['open',0],['end',70_740],['open',0],['end',undefined]]);
 expect(board.segments[4]).toMatchObject({out_ms:70_740,reuse_of:[{clip_id:'open',out_ms:0}]});
 // The editor gets the clip and the place; without an editor the cut opens there.
 const sent:[string,unknown][]=[],win=new EventTarget();
 vi.stubGlobal('window',win);
 win.addEventListener('studio-seek',e=>sent.push(['seek',(e as CustomEvent).detail]));win.addEventListener('neko-open-cut',e=>sent.push(['open',(e as CustomEvent).detail]));
 seekCut('p1','end',70_740,364_040);
 expect(sent).toEqual([['seek',{id:'p1',clip_id:'end',source_ms:364_040,at_ms:70_740}],['open',{id:'p1',at:70.74}]]);
 win.addEventListener('studio-seek',e=>e.preventDefault());sent.length=0;seekCut('p1','walk',24_680);
 expect(sent.map(x=>x[0])).toEqual(['seek']);
});
it('walks the rail and the list with the keyboard',()=>{
 expect([step('ArrowRight',0,41,['ArrowLeft','ArrowRight']),step('ArrowRight',40,41,['ArrowLeft','ArrowRight']),step('ArrowLeft',0,41,['ArrowLeft','ArrowRight']),step('End',3,41,['ArrowLeft','ArrowRight']),
  step('Home',3,41,['ArrowLeft','ArrowRight']),step('ArrowDown',3,41,['ArrowUp','ArrowDown']),step('a',3,41,['ArrowUp','ArrowDown']),step('Enter',3,41,['ArrowUp','ArrowDown'])]).toEqual([1,40,0,40,0,4,-1,-1]);
 const keys:[string,number][]=[],els=all(<CutBoardView sheet={sheet} ko current="end" go={()=>{}} rail={(e,i)=>keys.push([e.key,i])}/>),rail=els.filter(e=>e.props['data-rail']!==undefined);
 rail[4].props.onKeyDown({key:'End'});expect(keys).toEqual([['End',4]]);
 // The clip last gone to holds the tab stop and is marked in both places.
 expect(rail.map(e=>e.props.tabIndex)).toEqual([-1,-1,-1,-1,0]);
 expect(page(true,{current:'end'}).match(/aria-current="true"/g)).toHaveLength(2);
});
it('shows only what was asked for, and keeps the whole cut on the rail',()=>{
 const picked:string[]=[],els=all(<CutBoardView sheet={sheet} ko filter="unlinked" pick={f=>picked.push(f)} go={()=>{}}/>);
 expect(els.filter(e=>e.type==='li').map(e=>e.props['data-clip'])).toEqual(['walk']);
 expect(els.filter(e=>e.props['data-rail']!==undefined).map(e=>e.props['data-dim'])).toEqual([true,undefined,true,true,true]);
 const chips=els.filter(e=>e.type==='button'&&e.props['aria-pressed']!==undefined);
 expect(chips.map(e=>e.props['aria-pressed'])).toEqual([true,false]);chips[0].props.onClick();chips[1].props.onClick();expect(picked).toEqual(['all','reused']);
 expect(page(true,{filter:'reused'}).match(/<li data-clip=/g)).toHaveLength(1);
 // A cut where everything is planned and nothing repeats has nothing to pick.
 const whole=sheetBoard({beats:[beats[0]]},{revision:1,data:{clips:[cut.data.clips[0]]}}) as Board;
 expect(renderToStaticMarkup(<CutBoardView sheet={{...sheet,board:whole}} ko go={()=>{}}/>)).not.toContain('cb-filters');
});
it('names one clip under the rail and steps to the one beside it, only among those asked for',()=>{
 const gone:string[]=[],view=(more:Partial<Parameters<typeof CutBoardView>[0]>)=>all(<CutBoardView sheet={sheet} ko go={s=>gone.push(s.clip_id)} {...more}/>);
 const spot=(more:Parameters<typeof view>[0])=>text(view(more).find(e=>e.props.className==='cb-spot')!);
 // What is pointed at, else what was gone to, else what the list shows.
 expect([spot({}),spot({seen:[1,3]}),spot({seen:[1,3],current:'end'}),spot({seen:[1,3],current:'end',preview:2})]).toEqual(['10:00문 앞 첫 인사','20:25복도를 걷는다','51:11다시 그 문','30:38자신만만한 소개']);
 const steps=(more:Parameters<typeof view>[0])=>view(more).filter(e=>e.props.className==='cb-step');
 const mid=steps({current:'walk'});mid[0].props.onClick();mid[1].props.onClick();expect(gone).toEqual(['open','boast']);
 gone.length=0;const end=steps({current:'end'});end[1].props.onClick();expect(gone).toEqual([]);expect(end[1].props['aria-label']).toBe('다음 컷 없음');
 steps({current:'end',filter:'unlinked'})[0].props.onClick();expect(gone).toEqual(['walk']);
 expect(neighbour(board.segments,'unlinked',1,1)).toBeUndefined();expect(neighbour(board.segments,'reused',0,1)?.clip_id).toBe('end');
});
it('tells clips of one name and one scene apart, and says a long name in full',()=>{
 const long='손전등이 닿지 않는 복도 끝에서 무슨 일이 벌어지는지 끝까지 지켜보는 아주 긴 장면 이름';
 const twin=sheetBoard({beats:[seen('dark','어두운 길에서 기다린다',0,9000)]},{revision:1,data:{clips:[['a','기다림',0],['b','기다림',3000],['c',long,6000]].map(([id,name,startMs])=>({id,name,path:A,startMs,durationMs:3000,cues:[]}))}}) as Board;
 const shown=(current?:string)=>renderToStaticMarkup(<CutBoardView sheet={{...sheet,design:{beats:[seen('dark','어두운 길에서 기다린다',0,9000)]},board:twin}} ko current={current} go={()=>{}}/>);
 const w=words(shown());
 expect(w).toContain('|기다림| 1/2|어두운 길에서 기다린다|');expect(w).toContain('|기다림| 2/2|앞 컷과 같은 장면|');expect(w).toContain('|'+long+'|앞 컷과 같은 장면|');
 expect(shown()).toContain('기다림 (같은 이름 2/2)');expect(shown().match(/ title="손전등이[^"]*"/g)).toHaveLength(1);
 // The row gone to says its scene itself.
 expect(words(shown('b'))).toContain('|기다림| 2/2|어두운 길에서 기다린다|');
});
it('has a picture where one could be made and a plain tile where not',()=>{
 const failed:string[]=[],html=page(true,{thumbs:{open:{state:'ready',src:'data:image/jpeg;base64,AAAA'},walk:{state:'failed'},boast:{state:'waiting'}}});
 expect(html.match(/<img /g)).toHaveLength(1);expect(html).toContain('<img src="data:image/jpeg;base64,AAAA" alt="" loading="lazy" decoding="async"/>');
 expect(html).toContain('data-thumb="failed"');expect(html).toContain('data-thumb="waiting"');expect(html.match(/data-thumb="idle"/g)).toHaveLength(2);
 // Every tile keeps its number, so a list without pictures can still be told apart.
 expect(html.match(/<i aria-hidden="true">\d+<\/i>/g)).toHaveLength(5);
 const els=all(<CutBoardView sheet={sheet} ko go={()=>{}} failed={c=>failed.push(c)} thumbs={{open:{state:'ready',src:'x'}}}/>);
 els.find(e=>e.type==='img')!.props.onError();expect(failed).toEqual(['open']);
});
it('asks for one frame per clip from footage the project may read, once per file',()=>{
 const shot=(clip_id:string,path:string,start_ms:number,end_ms:number)=>({clip_id,path,start_ms,end_ms});
 expect(shotMs(shot('a',A,10_000,20_000))).toBe(10_450);expect(shotMs(shot('a',A,10_000,10_400))).toBe(10_200);
 expect(shotKey('p1',shot('a',A,10_000,20_000))).toBe(JSON.stringify(['p1',A,10_450]));expect(shotKey('p2',shot('a',A,10_000,20_000))).not.toBe(shotKey('p1',shot('a',A,10_000,20_000)));
 const sources=new Map([[A,{url:'blob:a',still:false}],['uploads/b.mp4',{url:'/m/b',still:false}],['uploads/c.png',{url:'/m/c',still:true}]]);
 const plan=decodePlan([shot('late',A,90_000,95_000),shot('b',uploadsB(),0,4000),shot('early',A,1000,5000),shot('still','uploads/c.png',0,3000),shot('gone','uploads/none.mp4',0,3000)],sources);
 expect(plan.map(g=>[g.url,g.shots.map(s=>s.clip_id)])).toEqual([['blob:a',['early','late']],['/m/b',['b']]]);
});
const uploadsB=()=>'uploads/b.mp4';
it('says what was watched, read or never planned, and what kind each scene is only where somebody wrote it',()=>{
 const html=page(true),w=words(html);
 expect(w).toContain('|확인 근거|화면으로 확인 |32초|대본·소리로만 적음 |30초| 화면 확인으로 세지 않아요|기획에 없는 구간 |13초|');
 expect(w).toContain('|사건 29초 · 토크 30초 · 반응 3초|');expect(w).toContain('구분 안 된 장면 1개. 자막이나 소리로 추정하지 않아요.');
 expect(w).toContain('살펴볼 거리예요. 맞춰야 하는 비율은 없어요.');
 // The clip that was only read says so beside its source, and the reaction leads to the picture it answers.
 expect(w).toContain('|원본 13:40–14:10 · 화면 미확인|');expect(w).toContain('|0:38|30초|토크|');expect(w).toContain('|원인 화면 0:00|');
 expect(html).not.toMatch(/disabled|role="alert"|%|필수|부족|초과/);
 // Without a single role the board still shows everything and guesses nothing.
 const bare=sheetBoard({...design,beats:beats.map(({role,needs,...b})=>b)},cut) as Board,plain=words(renderToStaticMarkup(<CutBoardView sheet={{...sheet,board:bare}} ko go={()=>{}}/>));
 expect(plain).toContain('아직 구분한 장면이 없어요.');expect(plain).not.toMatch(/\|(토크|사건|공간|반응)\|/);
 // A reaction whose cause is missing is said, not hidden.
 const lone=sheetBoard({...design,beats:[beats[0],{...beats[2],needs:undefined}]},cut) as Board;
 expect(words(renderToStaticMarkup(<CutBoardView sheet={{...sheet,board:lone}} ko go={()=>{}}/>))).toContain('원인 화면이 적혀 있지 않아요');
});
it('is the Storyboard once there is a cut, while the plan is still changed on Story',()=>{
 const ko=(node:ReactNode)=>renderToStaticMarkup(<LocaleProvider initial="ko">{node}</LocaleProvider>);
 const story=ko(<PlanningBrief sheet={sheet} projectId="p1" tab="story"/>),boardTab=ko(<PlanningBrief sheet={sheet} projectId="p1" tab="storyboard"/>);
 expect(boardTab).toContain('class="cut-board"');expect(boardTab).not.toMatch(/sheet-more|sheet-actions|textarea/);expect(boardTab.match(/<li data-clip=/g)).toHaveLength(5);
 expect(story).toContain('class="idea-sheet"');expect(story).toContain('sheet-more');expect(story).not.toContain('cut-board');
 // On Story a reaction names its kind and leads to its cause.
 expect(story).toContain('<span class="sheet-role">반응</span>');expect(story).toContain('<button type="button" class="sheet-cause">원인 화면 0:00</button>');
 // Before there is a cut the planned order is what Storyboard has.
 const before=ko(<PlanningBrief sheet={{...sheet,board:undefined}} projectId="p1" tab="storyboard"/>);
 expect(before).toContain('sheet-sequence');expect(before).not.toContain('cut-board');
 expect(ko(<IdeaSheet id="p1" sheet={{...sheet,board:undefined}}/>)).not.toContain('sheet-cause');
});
