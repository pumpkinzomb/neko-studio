export const frameRates=[24,25,30,50,60] as const;
export const resolutions=[720,1080,1440,2160] as const;
export const qualities=['compact','standard','high'] as const;
export type OutputSettings={
  fps:typeof frameRates[number];resolution:typeof resolutions[number];quality:typeof qualities[number];
};
export const defaultOutput:OutputSettings={fps:30,resolution:1080,quality:'standard'};
export function sourceProfile(shortEdge?:number):OutputSettings{
 if(!shortEdge||!Number.isFinite(shortEdge)||shortEdge<0)return defaultOutput;
 const resolution=resolutions.filter(n=>n<=shortEdge).at(-1)??resolutions[0];
 return {...defaultOutput,resolution};
}
export function parseOutput(json:string|null,shortEdge?:number):OutputSettings{
  try{
    const p=JSON.parse(json||'null');
    if(p&&frameRates.includes(p.fps)&&resolutions.includes(p.resolution)&&qualities.includes(p.quality))
      return {fps:p.fps,resolution:p.resolution,quality:p.quality};
  }catch{/* Ignore damaged browser preferences. */}
  return sourceProfile(shortEdge);
}
