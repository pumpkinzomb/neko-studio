// Evidence, never prerequisites. No mutation path depends on these labels.
import {effectivePhase} from './review-state.mjs';
import {thumbnail} from './thumbnail.mjs';
import {captionFacts,openChecks} from './caption-state.mjs';
import {readSavedProduction} from './production-projects.mjs';
import {readSessionArtifacts} from './server-lib.mjs';

export function productionProgress({book,edit,cover,files,linked,plan}){
  const revision=edit?.revision, clips=edit?.data?.clips??[], print=book?.print;
  const verified=['verified','complete'].includes(effectivePhase(book));
  const upload=files?.some(f=>f.path.startsWith('uploads/')&&f.size>0&&['audio','video','image'].includes(f.kind));
  const exported=files?.some(f=>f.path.startsWith('exports/')&&f.size>0&&f.kind==='video');
  const facts=captionFacts(clips),checks=openChecks(clips).length;
  const scenes=book?.plan?.scenes?.length||plan?.production?.scenes?.length||0;
  return {
    flexible:true,
    plan:scenes?'present':plan===undefined?'unknown':'none',scenes,
    sources:linked?.length||upload?'registered':linked&&files?'none':'unknown',
    cut:revision==null?'unknown':clips.length?'present':'none',revision,clips:clips.length,
    captions:!clips.length||!facts.cues?'none':checks?'recheck':'present',captionCount:facts.cues,captionChecks:checks,
    screening:!print?'none':print.timelineRevision!==revision?'recheck':
      book.phase==='revise'?'revise':verified?'verified':'pending',
    export:exported?'present':files?'none':'unknown',
    thumbnail:!cover?'unknown':!cover.layers?.length?'none':
      cover.timeline_revision!=null&&cover.timeline_revision!==revision?'recheck':'present'
  };
}
export async function readProgress(home,id,stores,memory,edit){
  const optional=fn=>Promise.resolve().then(fn).catch(()=>undefined);
  const [review,timeline,cover,files,linked,plan]=await Promise.all([
    memory??optional(()=>stores.pdMemory().read(id)),edit??optional(()=>stores.edits('timeline').read(id)),
    optional(()=>thumbnail(home,id)),optional(async()=> (await readSessionArtifacts(home,id)).artifacts),
    optional(()=>stores.sources.list(id)),optional(()=>readSavedProduction(home,id))
  ]);
  return productionProgress({book:review?.paused?undefined:review?.book,edit:timeline,cover,files,linked,plan});
}
