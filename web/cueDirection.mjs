import {correctedCue,MAX_CUES} from './timeline.mjs';
import {cueCheckIssue} from './caption-state.mjs';
// Resolve recipes to ordinary editable Studio fields. No renderer-specific metadata.
const recipe=(ko,en,face,size,ink,look='dialogue',placement='lower',extra={})=>({
  ko,en,direction:{look,placement},typography:{face,size,ink,leading:119,outline:2,edge:'#101017',
    shadow:true,shadowY:5,shadowBlur:8,shadowOpacity:78,plate:false,intro:'off',exit:false,...extra}
});
export const recipes={
  dialogue:recipe('담백한 대화','Dialogue','gowundodum',38,'#fffdf8'),
  question:recipe('화면 밖 질문','Off-camera','gowundodum',37,'#ffdc79'),
  aside:recipe('작은 속말','Quiet aside','gowunbatang',33,'#e5e5ea','aside','picture',{outline:1}),
  beat:recipe('가운데 한마디','Center beat','dohyeon',54,'#ffffff','emphasis','middle',{outline:3}),
  note:recipe('정보 라벨','Info label','bold',36,'#ffffff','dialogue','lower',{plate:true,shadow:false,outline:0}),
  reading:recipe('화면 글 읽기','Reading aloud','gowundodum',34,'#cfe3f5'),
  lyric:recipe('리듬 · 가사','Lyric','bold',39,'#83efae','dialogue','lower',{outline:3})
};
// A caption nobody styled has the size of the recipe for its look. social_frame.py LOOKS draws the same.
export const lookSize={dialogue:recipes.dialogue.typography.size,emphasis:recipes.beat.typography.size,aside:recipes.aside.typography.size};
/** Per 1000 of the frame width. */
export const cueSize=q=>q.point?.size??q.typography?.size??lookSize[q.direction?.look]??lookSize.dialogue;
export function recipeOf(q){
  return Object.keys(recipes).find(k=>{
    const r=recipes[k];
    return !q.point&&q.direction?.look===r.direction.look&&q.direction?.placement===r.direction.placement&&
      Object.entries(r.typography).every(([a,b])=>q.typography?.[a]===b);
  })??'';
}
export function styleCue(q,k){
  if(q.styleLocked)throw Error('Caption style is locked');
  if(!Object.hasOwn(recipes,k))throw Error('Unknown caption treatment');
  const {point,comicRole,...rest}=q;
  const r=recipes[k];
  return {...rest,direction:{...r.direction},typography:{...q.typography,...r.typography}};
}

/**
 * One note when an edit brings captions and an enlarged picture together: a clip zoomed in further, or lines that are
 * new in a zoomed one. A line with a point of its own was placed by somebody; one that is only reworded or retimed was
 * there before. Where the face is nobody here knows, so nothing is moved.
 */
export function zoomedCaptions(before,after){
  const was=new Map((before?.clips??[]).map(c=>[c.id,c])),zoom=c=>c.fit?1:c?.zoom??1,found=[];
  for(const c of after.clips){
    if(zoom(c)<=1)continue;
    const old=was.get(c.id),closer=!old||zoom(c)>zoom(old);
    c.cues.forEach((q,cue_index)=>{if(!q.point&&(closer||!old.cues.some(p=>p.text===q.text||p.startMs===q.startMs)))found.push({clip_id:c.id,cue_index})});
  }
  return found.length?[{code:'captions_in_zoom',say:'These captions run over an enlarged picture, where chat or text burned into the footage is larger too. Worth a look on the real frame; beside the face, at its height (point), is often free.',
    count:found.length,captions:found.slice(0,8)}]:[];
}
export function directBatch(d,lines){
  if(d.tracks?.some(t=>t.locked&&(t.role==='main'||t.role==='captions'||t.id===1)))throw Error('Locked caption or main track');
  const clips=new Map(d.clips.map(c=>[c.id,c])), changed=new Map(), touched=new Set();
  for(const [i,line] of lines.entries()){
    const {clip_id:id,cue_index:j,profile,start_ms,end_ms,text,placement,point,style,spans,check}=line;
    const error=why=>{throw Error('lines['+i+']: '+why)};
    const c=clips.get(id);
    if(!c)error('unknown clip');
    const cues=changed.get(id)??c.cues.slice();
    const create=j===undefined;
    if(create&&(start_ms===undefined||end_ms===undefined||!text))error('add requires text, start_ms and end_ms');
    if(!create&&(!c.cues[j]||touched.has(c.cues[j])))error('missing or repeated cue');
    let q=create?{}:c.cues[j];
    if(q.styleLocked)error('locked cue');
    if(!create&&Object.keys(line).length===2)error('missing caption change');
    if(!create)touched.add(q);
    if(profile)q=styleCue(q,profile);
    q={...q,text:text??q.text,startMs:start_ms??q.startMs,endMs:end_ms??q.endMs};
    if(!q.text.trim())error('text is empty');
    if(q.endMs<=q.startMs||q.endMs>c.durationMs)error('end_ms must be after start_ms and within the clip ('+c.durationMs+' ms, clip-relative)');
    if(placement&&point)error('use point or placement, not both');
    if(placement){delete q.point;q.direction={look:q.direction?.look??'dialogue',placement}}
    if(point)q.point={...point};
    if(style||spans||(!create&&q.text!==c.cues[j].text)){
      const t={...q.typography,...style};
      if(t.marks?.text!==q.text)delete t.marks;
      if(t.keyword&&!q.text.includes(t.keyword))delete t.keyword;
      if(style?.size&&q.point)q.point={...q.point,size:style.size};
      if(spans){
        delete t.keyword;delete t.marks;
        // Export normalizes whitespace before laying out runs. Never lose emphasis silently.
        if(spans.length&&q.text!==q.text.trim().split(/\r?\n/).map(s=>s.trim().replace(/\s+/g,' ')).join('\n'))
          error('normalize spaces before applying spans');
        const length=Array.from(q.text).length;
        let last=0;
        for(const r of spans){
          if(r.from<last||r.to<=r.from||r.to>length||(!r.ink&&!r.scale))error('invalid or overlapping Unicode span');
          last=r.to;
        }
        if(spans.length)t.marks={text:q.text,runs:spans};
      }
      q.typography=t;
    }
    if(!create)q=correctedCue(c.cues[j],q);
    if(!create&&(placement||point)&&check===undefined&&q.check?.reasons.includes('covers_text')){
      const reasons=q.check.reasons.filter(r=>r!=='covers_text');
      if(reasons.length)q={...q,check:{...q.check,reasons}};else delete q.check;
    }
    if(check===null){q={...q};delete q.check}
    else if(check){
      const issue=cueCheckIssue(check);
      if(issue)error(issue);
      q={...q,check:{...check,reasons:[...check.reasons]}};
    }
    if(create)cues.push(q);else cues[j]=q;
    changed.set(id,cues);
  }
  return {...d,clips:d.clips.map(c=>{
    const cues=changed.get(c.id);
    if(!cues)return c;
    cues.sort((a,b)=>a.startMs-b.startMs);
    if(cues.length>MAX_CUES)throw Error('More than '+MAX_CUES+' captions in '+c.id);
    const hit=cues.findIndex((q,i)=>i&&q.startMs<cues[i-1].endMs);
    if(hit>0)throw Error('Captions overlap in '+c.id+': "'+cues[hit-1].text.slice(0,30)+'" ends at '+cues[hit-1].endMs+' ms, "'+cues[hit].text.slice(0,30)+'" starts at '+cues[hit].startMs+' ms');
    return {...c,cues};
  })};
}
