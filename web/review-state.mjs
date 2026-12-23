// One outstanding decision per scene and review role. Never use the display limit here.
export function track(open,item,print){
  if(item.plan||item.phase==='draft')open.clear();
  for(const f of item.findings??[]){
    const key=JSON.stringify([f.id,f.role??'direction']);
    if(f.verdict==='revise')open.set(key,{finding:f,print});
    else if(f.verdict==='pass'&&open.has(key)){
      const old=open.get(key).print;
      if(retested(old,print,item.evidence))open.delete(key);
    }
  }
  return open.size;
}

export function retested(old,next,evidence){
  if(!old||!next||old.hash===next.hash||old.edit===next.edit)return false;
  if(old.timelineRevision==null)return true;
  return !!evidence&&next.timelineRevision>old.timelineRevision&&
    ['fps','resolution','quality'].every(k=>old.output?.[k]===next.output?.[k]);
}

export function unresolved(book){
  const open=new Map();
  let print;
  for(const item of book?.log??[]){
    if(item.version!==book.version)continue;
    if(item.print)print=item.print;
    track(open,item,print);
  }
  return open;
}

export function reviewPhase(book,print,findings,evidence){
  if(findings.some(f=>f.verdict==='revise'))return 'revise';
  if(!findings.length||findings.some(f=>f.verdict!=='pass'))return 'screening';
  return track(unresolved(book),{findings,evidence},print)?'screening':'verified';
}

// Reopen old false positives without rewriting immutable review logs.
export function effectivePhase(book){
  if(['verified','complete'].includes(book?.phase)&&unresolved(book).size)return 'screening';
  return book?.phase;
}
