// The pictures of the Storyboard's clips: what a picture belongs to, how long a file is held, and what a withdrawn request leaves behind.
import {expect,it} from 'vitest';
import {deviceSources,shotKey,shotMs,sourceBook,thumbsOf,type Device,type Shot,type Source,type Thumb} from './boardThumbs';

const A='local/'+'a'.repeat(64)+'.mp4',B='local/'+'b'.repeat(64)+'.mp4',C='local/'+'c'.repeat(64)+'.mp4';
const shot=(clip_id:string,path:string,start_ms:number,end_ms:number):Shot=>({clip_id,path,start_ms,end_ms});
const key=(stamps:Record<string,string>={})=>(s:Shot)=>shotKey('me\np1',s,stamps[s.path]);
/** A device whose answers are held back until the test lets them go. */
function fake(files:Record<string,Source|undefined>,registered:string[]=[]){
 const calls:string[]=[],gates=new Map<string,()=>void>();
 const hold=(name:string)=>new Promise<void>(ok=>gates.set(name,ok));
 const via:Device={
  registered:async()=>{calls.push('registered');await hold('registered');return registered},
  streams:async(_,ids,__,found)=>{calls.push('streams:'+ids.length);for(const id of ids)if(files[id])found(id,{url:'http://127.0.0.1:9/'+id.slice(6,10),still:false})},
  open:async(_,path)=>{calls.push('open:'+path.slice(6,7));await hold(path);return files[path]},
 };
 const let_=async(name:string)=>{for(let i=0;i<20&&!gates.has(name);i++)await Promise.resolve();gates.get(name)!();gates.delete(name);for(let i=0;i<20;i++)await Promise.resolve()};
 return {via,calls,let:let_};
}
const blob=(n:string):Source=>({url:'blob:'+n,still:false,owned:true});

it('gives a clip only a picture of what it shows now',()=>{
 const before=[shot('c1',A,10_000,20_000),shot('c2',B,0,4000)],k=key();
 const made:Record<string,Thumb>={[k(before[0])]:{src:'frame-of-A-at-10s',state:'ready'},[k(before[1])]:{state:'failed'}};
 expect(thumbsOf(before,made,k)).toEqual({c1:{src:'frame-of-A-at-10s',state:'ready'},c2:{state:'failed'}});
 // The same clip ids after a trim, and after other footage was put in: the old picture and the old failure are nobody's.
 expect(thumbsOf([shot('c1',A,14_000,20_000),shot('c2',B,0,4000)],made,k)).toEqual({c2:{state:'failed'}});
 expect(thumbsOf([shot('c1',B,10_000,20_000),shot('c2',A,0,4000)],made,k)).toEqual({});
 // Moved back, it has its picture again without anything being made twice.
 expect(thumbsOf([shot('c9',A,10_000,20_000)],made,k)).toEqual({c9:{src:'frame-of-A-at-10s',state:'ready'}});
 // A file on the server keeps its name when it is replaced; its time of writing tells the two apart.
 const up=shot('c3','uploads/a.mp4',0,4000),old=key({'uploads/a.mp4':'2026-01-01'}),now=key({'uploads/a.mp4':'2026-02-01'});
 expect(thumbsOf([up],{[old(up)]:{src:'old',state:'ready'}},now)).toEqual({});expect(old(up)).not.toBe(now(up));
 // Nothing is shared between accounts or projects.
 expect(shotKey('me\np1',before[0])).not.toBe(shotKey('you\np1',before[0]));expect(shotKey('me\np1',before[0])).not.toBe(shotKey('me\np2',before[0]));
 expect(shotMs(before[0])).toBe(10_450);
});
it('holds a device file only while its board is there, and gives every address back',()=>{
 const gone:string[]=[],book=sourceBook(url=>gone.push(url));
 book.put(A,blob('a1'));book.put(B,{url:'http://127.0.0.1:9/stream',still:false});book.put(C,null);
 expect([book.has(A),book.has(C),book.get(C),book.size]).toEqual([true,true,undefined,3]);
 // A newer address for the same file lets go of the older one; the same one again lets go of nothing.
 book.put(A,blob('a1'));expect(gone).toEqual([]);book.put(A,blob('a2'));expect(gone).toEqual(['blob:a1']);
 // What could not be read is looked for again after forget(); what could is kept.
 book.forget();expect([book.has(A),book.has(B),book.has(C)]).toEqual([true,true,false]);
 // Closing gives back what was made here, and only that: the renderer's address is not ours to revoke.
 book.close();expect(gone).toEqual(['blob:a1','blob:a2']);expect(book.size).toBe(0);
 // Nothing is taken in after that.
 book.put(A,blob('late'));expect(gone.at(-1)).toBe('blob:late');expect(book.has(A)).toBe(false);
});
it('opens a file once however often it is asked for, and returns one that arrives too late',async()=>{
 const gone:string[]=[],book=sourceBook(url=>gone.push(url));
 let made=0,release!:(s:Source)=>void;
 const make=()=>{made++;return new Promise<Source|undefined>(ok=>{release=ok})};
 const first=book.open(A,make),second=book.open(A,make);
 release(blob('a'));
 expect([await first,await second,made]).toEqual([blob('a'),blob('a'),1]);expect(book.get(A)).toEqual(blob('a'));
 // A file that fails to open is not written down as unreadable by the book itself.
 expect(await book.open(B,async()=>{throw Error('gone')})).toBeUndefined();expect(book.has(B)).toBe(false);
 // The board closed while a large file was still being checked: its address is returned at once.
 const late=book.open(C,make);book.close();release(blob('c'));
 expect(await late).toBeUndefined();expect(gone).toEqual(['blob:a','blob:c']);
});
it('writes nothing about files it had not found when the request is withdrawn',async()=>{
 const gone:string[]=[],book=sourceBook(url=>gone.push(url)),d=fake({[A]:blob('a'),[B]:blob('b')});
 // Scrolling on withdraws the request while the list of registered files is still on its way.
 const one=new AbortController(),early=deviceSources(book,'p1',[A,B,C],one.signal,d.via);
 one.abort();await d.let('registered');
 expect(await early).toBe(false);expect([book.has(A),book.has(B),book.has(C),book.size]).toEqual([false,false,false,0]);
 // Withdrawn while the first file is being opened: that file is kept for the next request, the others are left unsaid.
 const two=new AbortController(),mid=deviceSources(book,'p1',[A,B,C],two.signal,d.via);
 await d.let('registered');two.abort();await d.let(A);
 expect(await mid).toBe(false);expect([book.get(A),book.has(B),book.has(C)]).toEqual([blob('a'),false,false]);
 // The next request finds the rest, does not open A again, and only now says what is not there.
 d.calls.length=0;
 const three=deviceSources(book,'p1',[B,C],new AbortController().signal,d.via);
 await d.let('registered');await d.let(B);await d.let(C);
 expect(await three).toBe(true);expect(d.calls).toEqual(['registered','open:b','open:c']);
 expect([book.get(B),book.has(C),book.get(C)]).toEqual([blob('b'),true,undefined]);
 book.close();expect(gone.sort()).toEqual(['blob:a','blob:b']);
});
it('takes a file the renderer serves for this project before opening anything, and keeps boards apart',async()=>{
 const mine=sourceBook(()=>{}),other=sourceBook(()=>{}),d=fake({[A]:blob('a'),[B]:blob('b')},[A]);
 const done=deviceSources(mine,'p1',[A,B],new AbortController().signal,d.via);
 await d.let('registered');await d.let(B);
 expect(await done).toBe(true);
 // A is registered for the project, so it is streamed and never opened by handle; B is not, and is.
 expect(d.calls).toEqual(['registered','streams:1','open:b']);expect(mine.get(A)).toEqual({url:'http://127.0.0.1:9/aaaa',still:false});expect(mine.get(B)).toEqual(blob('b'));
 // Another account's or project's board has its own book and knows none of it.
 expect([other.has(A),other.has(B)]).toEqual([false,false]);
 expect(await deviceSources(mine,'p1',[],new AbortController().signal,d.via)).toBe(true);
});
