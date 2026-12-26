// Only compare device content IDs. Upload paths and project-scoped media IDs are not cross-project identities.
const key = name => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export async function compareHistory(projects, db, candidate) {
  const title = key(candidate.title || '');
  const matches = [], unreadable = [];
  for (const p of projects) {
    const name = key(p.name || '');
    const titleMatch = title && name && (name === title || (title.length >= 2 && name.includes(title)));
    let spans = [];
    if (candidate.contentId && p.revision) {
      try {
        const cut = await db.read(p.id);
        if (cut.revision !== p.revision || !Array.isArray(cut.data?.clips)) { unreadable.push(p.id); }
        else spans = cut.data.clips.filter(c => c.path === candidate.contentId)
          .map(c => [c.startMs, Math.round(c.startMs + c.durationMs * (c.rate ?? 1))]);
      } catch { unreadable.push(p.id); }
    }
    if (titleMatch || spans.length) matches.push({id:p.id, title_match:!!titleMatch,
      ...(spans.length ? {same_source_clips:spans.length, source_ranges_ms:spans.slice(0,8)} : {})});
  }
  return {matches, unreadable, scope:'Visible project titles and current main-track cuts only. A shared source may have a different edit. No match does not prove novelty.'};
}

// Only a creator request about prior projects or choosing a fresh work can bring in titles.
// Never inspect chat history or footage to decide whether to do this.
export function needsHistory(text) {
  if (/블라인드|blind|기억.*(?:끄|없이)|이력.*(?:제외|없이)|(?:ignore|without) (?:history|memory)/iu.test(text)) return false;
  return /(?:작업|프로젝트)\s*(?:목록|리스트|이력)|(?:이전|예전|이미|전에).{0,12}(?:만든|편집한|작업한)\s*(?:영상|작품|프로젝트)|(?:새로운|새|다른|다음)\s*(?:영상|작품|게임|공포게임|프로젝트).{0,20}(?:추천|골라|고르|선정|뭘|뭐|할까|만들|만드|시작|생성)|(?:list|show|check).{0,12}(?:past|previous|my) (?:projects|videos)|(?:recommend|suggest|pick|choose|create|start).{0,18}(?:new|next|different) (?:video|game|project)/iu.test(text);
}
