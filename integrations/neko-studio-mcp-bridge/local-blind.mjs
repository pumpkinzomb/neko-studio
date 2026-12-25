// What an editor who works blind may use of the tools that run on this Mac. Every local tool is named here with
// what it does then; one that is not named is refused. Studio has the same list for its own (web/blind-mode.mjs).
import path from 'node:path';

const LEAVE=' Pass blind_source=false to leave blind mode; the bridge keeps it on for this project until then.';
const OPEN=()=>'';
export const LOCAL_BLIND={
 // Files and original footage. A finished film in the project folder is refused by blindFile.
 local_project_media:OPEN,
 local_source_scan:OPEN,
 // Listening to a cut: Studio only hands over the caller's own.
 local_captions:OPEN,
 local_screening:args=>['speech','dialogue'].includes(args.mode)?'':'A render could show another cut, so it stays closed while you work blind.',
 local_reference_match:()=>'This reads a finished edit of the footage, so it stays closed while you work blind.',
};
/** Why this local call cannot run while its caller works blind, or ''. */
export function localBlindIssue(name,args={}){
 const why=Object.hasOwn(LOCAL_BLIND,name)?LOCAL_BLIND[name](args):name+' has not been declared safe for working blind, so it stays closed.';
 return why&&why+LEAVE;
}
/** A linked file that is somebody's finished film: whatever lies in the Exports folder of the project. */
export const finishedFilm=(root,file)=>!!root&&path.relative(root,file).split(path.sep).slice(0,-1).some(part=>part.toLowerCase()==='exports');
