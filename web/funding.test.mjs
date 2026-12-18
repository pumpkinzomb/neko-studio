import {expect,it} from 'vitest';
import {fundingPlan,resolveModelCall} from './config-store.mjs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('./test/',import.meta.url));
for(const role of ['llm','image','video']){
  it(role+' refuses credits before reading any credentials',async()=>{
    for(const source of [undefined,'credits','studio','auto']){
      await expect(resolveModelCall('/not-a-workspace',role,source,{})).rejects.toMatchObject({statusCode:409});
    }
  });
  it(role+' resolves its own BYOK connection without returning credentials in the estimate',async()=>{
    const env={VIMAX_API_KEY:'legacy',VIMAX_LLM_API_KEY:'text',VIMAX_IMAGE_API_KEY:'image',VIMAX_VIDEO_API_KEY:'video'};
    const {endpoint,funding}=await resolveModelCall(root,role,'byok',env);
    expect(endpoint.apiKey).toBe(role==='llm'?'text':role);
    expect(funding).toEqual({role,source:'byok',billedBy:'provider',studioCredits:0,estimatedProviderCost:null});
    if(role!=='llm')expect((await resolveModelCall(root,role,'byok',{VIMAX_API_KEY:'legacy'})).endpoint.apiKey).toBe('');
  });
}
it('does not accept arbitrary roles',()=>expect(()=>fundingPlan('other','byok')).toThrow());
