// The worker receives only a browser File/Blob. No server, paths or credentials.
import {ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output} from 'mediabunny';
import {proxyDimensions} from './proxySize';

self.onmessage = async ({data}:MessageEvent<{file:Blob;size:number}>)=>{
  const input=new Input({source:new BlobSource(data.file),formats:ALL_FORMATS});
  try {
    const video=await input.getPrimaryVideoTrack();
    if(!video) throw Error('No video');
    const dims=proxyDimensions(await video.getDisplayWidth(),await video.getDisplayHeight(),data.size);
    if(!dims){self.postMessage({state:'original'});return}
    const duration=await input.getDurationFromMetadata()??await input.computeDuration();
    const bitrate=data.size===360?650000:data.size===540?1200000:2200000;
    if(!(duration>0 && duration<=600) || duration*(bitrate+320000)/8>96*1024**2)
      throw Error('Preview budget exceeded');
    const audio=await input.getPrimaryAudioTrack();
    // AAC packets are remuxed: never silently drop or re-encode a soundtrack.
    if(audio && await audio.getCodec()!=='aac') throw Error('Unsupported audio');
    const target=new BufferTarget();
    const output=new Output({format:new Mp4OutputFormat(),target});
    const job=await Conversion.init({input,output,tracks:'primary',
      video:{...dims,fit:'fill',codec:'avc',bitrate,keyFrameInterval:1}});
    if(!job.isValid || !job.utilizedTracks.includes(video) || (audio&&!job.utilizedTracks.includes(audio)))
      throw Error('Missing track');
    let last=0;
    job.onProgress=fraction=>{
      const pct=Math.floor(fraction*100);
      if(pct>=last+5){last=pct;self.postMessage({state:'building',pct})}
    };
    await job.execute();
    if(!target.buffer?.byteLength || target.buffer.byteLength>96*1024**2) throw Error('Preview too large');
    self.postMessage({state:'ready',file:new Blob([target.buffer],{type:'video/mp4'}),duration});
  } catch { self.postMessage({state:'fallback'}) }
  finally {input.dispose()}
};
