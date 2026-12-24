// Shared across the media bin, timeline and server render validators.
// Only known workflow outputs, never arbitrary workspace files.
const workflow=/^(?:idea2video|script2video|novel2video|experimental|production\/vimax)\/(?:scene_\d+\/)*(?:character_portraits\/[^/]+\/[^/]+|reference_assets\/(?:background|prop)\/[^/]+|shots\/\d+\/(?:(?:first|last)_frame(?:_candidates\/candidate_\d+)?|preview|video))\.(?:png|webp|jpe?g|gif|mp4|webm|mov|m4v)$/i;
export function generatedAsset(path){
 return typeof path==='string'&&path.length<=512&&!/[\\:\x00-\x1f]/.test(path)&&
  !path.split('/').some(part=>part.startsWith('.'))&&workflow.test(path);
}
