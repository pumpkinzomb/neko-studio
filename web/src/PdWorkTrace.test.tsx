import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {traceLines,WorkTrace,type Trace} from './PdWorkTrace';
import {PdChatComposer,PdChatStream,viewedBasis,type PdChat} from './PdChat';
import {LocaleProvider} from './LocaleContext';

const trace:Trace={render:'none',stopped:'no_progress',looked:[{kind:'public_image',ref:'https://commons.wikimedia.org/?curid=1',title:'Cafe',basis:'seen',license:'CC0'},{kind:'public_image',ref:'javascript:alert(1)',title:'Odd',basis:'listing'},
 {kind:'knowledge',ref:'brief.pdf',title:'brief.pdf',basis:'read'},{kind:'project_media',ref:'m',basis:'listing'}],notes:{open:1,resolved:2,recheck:1},
 findings:[{id:'f-1',state:'resolved',issue:'첫 컷이 길다',revision:3,basis:'timeline_static'}]};
it('says what was seen, only listed, still open and never verified',()=>{
 expect(traceLines(trace,true)).toEqual({did:['공개 이미지 1장 봄','1장은 목록만 확인','자료 1개 읽음','영상 1개는 화면을 못 봄'],notes:['남음 1','바뀐 뒤 확인 안 함 1','해결 2'],
  open:['현재 편집본 렌더 없음 · 화면·소리·재생 미확인','더 나아지지 않아 멈춤']});
 const html=renderToStaticMarkup(<WorkTrace trace={trace} ko/>);
 expect(html).toContain('href="https://commons.wikimedia.org/?curid=1"');
 expect(html).not.toContain('javascript:');
 expect(html).toContain('해결 · v3 · 첫 컷이 길다 (편집 데이터 기준)');
 expect(renderToStaticMarkup(<WorkTrace trace={{rounds:2,calls:2}} ko/>)).toBe('');
 expect(viewedBasis({basis:'timeline_static',degraded:'no_render_of_this_cut'},true)).toBe('화면·소리 검수 아님 · 편집 데이터만 읽음 (현재 편집본의 전체 렌더가 없음)');
});
it('names each specialist and the independent viewer in both languages',()=>{
 const reviews=['writer','editor','art_director','designer','sound','researcher','viewer'].map(role=>({role,revision:1,reply:'ok'}));
 const chat={messages:[{id:1,role:'assistant',author:'AI PD',text:'ok',createdAt:'',meta:{kind:'consult',reviewRevision:1,reviews}}],revision:1,reviewing:[]} as unknown as PdChat;
 const show=(initial:'ko'|'en')=>renderToStaticMarkup(<LocaleProvider initial={initial}><PdChatStream chat={chat}/></LocaleProvider>);
 expect(show('ko')).toContain('v1 작가 · v1 영상 편집자 · v1 아트 디렉터 · v1 그래픽 디자이너 · v1 사운드 디렉터 · v1 리서처 · v1 독립 검수자');
 expect(show('en')).toContain('v1 Writer · v1 Video editor · v1 Art director · v1 Graphic designer · v1 Sound director · v1 Researcher · v1 Independent reviewer');
});
it('marks a review of an earlier cut, and offers to stop only while a request runs',()=>{
 const show=(revision:number)=>renderToStaticMarkup(<LocaleProvider initial="ko"><PdChatStream chat={{messages:[{id:1,role:'assistant',author:'AI PD',text:'끝',createdAt:'',meta:{kind:'consult',reviewRevision:3,
  reviews:[{role:'editor',revision:2,reply:'a'},{role:'editor',revision:3,reply:'b'}]}}],revision,reviewing:[]} as unknown as PdChat}/></LocaleProvider>);
 expect(show(3)).toContain('v2 영상 편집자 · v3 영상 편집자');
 expect(show(3)).not.toContain('이전 버전 검수');
 expect(show(4)).toContain('이전 버전 검수');
 const composer=(pendingText:string)=>renderToStaticMarkup(<LocaleProvider initial="ko"><PdChatComposer chat={{projectId:'p1',messages:[],busy:!!pendingText,pendingText,frames:false,setFrames(){},error:'',stop(){}} as unknown as PdChat}/></LocaleProvider>);
 expect(composer('')).not.toContain('send-button stop');
 expect(composer('hi')).toContain('send-button stop');
});
