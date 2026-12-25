// Why a local tool stopped, in words an agent can act on. Everything said here is written in this file:
// output of ffmpeg, Python or uv can hold a private path, so it is only recognised, never passed on.
export class LocalError extends Error{
 constructor(category,detail){super(detail);this.category=category;this.detail=detail}
}
export const invalid=detail=>new LocalError('invalid_argument',detail);

const INSTALL={uv:'uv is not installed or not found (brew install uv)',ffmpeg:'FFmpeg is not installed or not found (brew install ffmpeg)',ffprobe:'ffprobe, part of FFmpeg, is not installed or not found (brew install ffmpeg)',swift:'swift is not installed (xcode-select --install)'};
const PACKAGES={faster_whisper:'faster-whisper',ctranslate2:'faster-whisper',numpy:'numpy'};
const missing=name=>new LocalError('missing_dependency',INSTALL[name]??'The Python package '+name+' is not cached for offline use. Once online: uv run --no-project --python 3.12 --with '+name+' python -c pass');
/** Messages our own Python tools print, each with what it means here. */
const KNOWN=[
 [/Selected original does not match|file_changed/,'file_changed','The file is not the registered original any more: it was changed or replaced. Link it again with local_project_media.'],
 [/Frame outside interval|Invalid times(?:_ms)?/,'invalid_argument','times_ms must lie inside start_ms .. start_ms + duration_ms and before the end of the file.'],
 [/Invalid step|Too many steps/,'invalid_argument','step_ms must be 100 to 10000 and give at most 600 moments: raise step_ms or shorten duration_ms.'],
 [/Speech needs a window/,'invalid_argument','speech=true reads up to 60000 ms per call. Shorten duration_ms.'],
 [/Invalid frames/,'invalid_argument','frames must be 0 to 12.'],
 [/Invalid start|Invalid interval|past the end/i,'invalid_argument','start_ms is at or past the end of the file.'],
 [/Invalid duration(?:_ms)?/,'invalid_argument','duration_ms is too long for this mode or speech option.'],
 [/Invalid clip range|Invalid source timing/,'invalid_argument','The clip range does not fit the file.'],
 [/Invalid language|language code/i,'invalid_argument','language must be auto or a Whisper language code such as ko, en or ja.'],
 [/Choose an installed Whisper model/,'missing_dependency','NEKO_SPEECH_MODEL names a model this tool does not know. Use small, medium, large-v3 or turbo.'],
 [/Pass an absolute path/,'invalid_argument','path must be an absolute path on this Mac.'],
 [/Invalid project or action|Choose link, copy or move/,'invalid_argument','action must be bind, init, link, copy or move, with a valid project_id.'],
 [/Link a project folder first|Project folder unavailable/,'not_found','No project folder is linked on this Mac, or it was moved. Use action bind first.'],
 [/Select a project directory/,'invalid_argument','Choose a folder for the project, not a disk.'],
 [/Unlink the old project folder first/,'invalid_argument','This project already has another folder on this Mac. Its link has to be removed first.'],
 [/Expected regular file|Unsafe project subfolder/,'invalid_argument','path must be an ordinary file, not a link or a folder.'],
 [/Unsupported media/,'invalid_argument','This file type is not supported. Use video, sound, a still picture, SRT or WebVTT.'],
 [/Link requires a file inside this project/,'invalid_argument','link needs a file that is already inside the project folder. Use copy or move for others.'],
 [/EEXIST|already exists/,'invalid_argument','A file of that name is already in the project folder. Nothing was overwritten.'],
 [/Incomplete source audio|Audio not decoded/,'decode_error','No complete sound could be decoded in that window; the audio track may end earlier.'],
 [/Frame not decoded|Picture not decoded|No media|Could not read this media|decode_error|Invalid data found|moov atom not found/,'decode_error','The picture or sound could not be decoded in that window. Try another window; if every window fails, the file itself is damaged or in an unsupported format.'],
];
function recognise(text){
 const module=/No module named ['"]([\w.]+)['"]/.exec(text)?.[1].split('.')[0];
 if(module)return missing(PACKAGES[module]??module.replace(/[^\w-]/g,''));
 const program=/(?:No such file or directory|not found)[^\n]*['"\s](uv|ffmpeg|ffprobe|swift)['"]?/i.exec(text)?.[1];
 if(program)return missing(program.toLowerCase());
 if(/LocalEntryNotFoundError|cached snapshot|outgoing traffic has been disabled|local_files_only/i.test(text))return new LocalError('missing_dependency','The speech model is not cached on this Mac. Run once while online: uv run --no-project --python 3.12 --with faster-whisper python -c "from faster_whisper import WhisperModel; WhisperModel(\'small\')"');
 if(/network was disabled|network connectivity is disabled|was not found in the cache|not found in the package registry|No interpreter found/i.test(text)){
  const name=/Because ([a-z][a-z0-9-]*) was not found|(?:package|requirement)[^\n]{0,20}?`?\b(faster-whisper|numpy)\b/i.exec(text);
  return /No interpreter found/i.test(text)?new LocalError('missing_dependency','Python 3.12 is not available offline (uv python install 3.12).'):missing(name?.[1]??name?.[2]??'faster-whisper');
 }
 if(/TimeoutExpired/.test(text))return new LocalError('timeout','Decoding took too long. Try a shorter duration_ms, or again when this Mac is less busy; finished parts are kept.');
 for(const [match,category,detail] of KNOWN)if(match.test(text))return new LocalError(category,detail);
 return null;
}
/** Our own checks throw plain sentences; system messages name files and are only matched. */
const KNOWN_HERE=error=>{
 for(const [match,category,detail] of KNOWN)if(match.test(String(error?.message??'').split('\n')[0]))return new LocalError(category,detail);
 return null;
};
const text=v=>v===undefined?'':v.toString('utf8').slice(-20_000);
/** Any failure as {category, detail}. An unknown one says so instead of guessing. */
export function explain(error){
 if(error instanceof LocalError)return error;
 if(error?.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')return new LocalError('output_too_large','The result was larger than this tool passes on. Ask for fewer frames or a shorter duration_ms.');
 if(error?.code==='ENOENT'&&String(error.syscall).startsWith('spawn')){
  const name=String(error.path??'').split('/').pop();
  return Object.hasOwn(INSTALL,name)?missing(name):new LocalError('missing_dependency','A program this tool needs is not installed.');
 }
 if(/User cancell?ed|\(-128\)/.test(text(error?.stderr)+(error?.message??'')))return new LocalError('cancelled','The file dialog was closed without a selection.');
 let said='';
 try{said=String(JSON.parse(text(error?.stdout)).error??'')}catch{/* not our own message */}
 const found=recognise(said)??recognise(text(error?.stderr))??KNOWN_HERE(error);
 if(found)return found;
 if(error?.killed||error?.signal==='SIGTERM')return new LocalError('timeout','The local tool did not finish in time. Try a shorter duration_ms, or again when this Mac is less busy.');
 if(error?.code==='ENOENT'||error?.code==='EACCES')return new LocalError('not_found','The file is not there or cannot be opened any more. Link it again with local_project_media.');
 return new LocalError('unknown','The local tool stopped for a reason it does not recognise. Nothing was changed.');
}
