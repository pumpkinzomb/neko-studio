import {it,expect} from 'vitest';
import {readiness} from './preflight.mjs';
const env={NEKO_DOMAIN:'studio.example.org',VIMAX_YOUTUBE_CLIENT_ID:'test-id',
  VIMAX_YOUTUBE_CLIENT_SECRET:'test-client-secret',VIMAX_YOUTUBE_REDIRECT_URI:'https://studio.example.org/api/publishing/youtube/callback',
  VIMAX_TIKTOK_CLIENT_KEY:'test-key',VIMAX_TIKTOK_CLIENT_SECRET:'test-client-secret',
  VIMAX_TIKTOK_REDIRECT_URI:'https://studio.example.org/api/publishing/tiktok/callback',
  NEKO_META_APP_ID:'123',NEKO_META_CONFIG_ID:'456',NEKO_META_APP_SECRET:'test-client-secret',
  NEKO_INSTAGRAM_REDIRECT_URI:'https://studio.example.org/api/publishing/instagram/callback'};
it('checks each configuration without printing credentials or supplied URLs',()=>{
  const result=readiness(env);
  expect(Object.values(result).map(x=>x.status)).toEqual(['configured','configured','configured']);
  for(const value of Object.values(env))expect(JSON.stringify(result)).not.toContain(value);
});
it('distinguishes incomplete, malformed and foreign callbacks',()=>{
  const data=readiness({...env,VIMAX_YOUTUBE_CLIENT_SECRET:'',VIMAX_TIKTOK_REDIRECT_URI:'http://example.org',
    NEKO_INSTAGRAM_REDIRECT_URI:'https://other.example.org/api/publishing/instagram/callback'});
  expect(data.youtube.missing).toEqual(['VIMAX_YOUTUBE_CLIENT_SECRET']);
  expect(data.tiktok.status).toBe('httpsRedirectRequired');
  expect(data.instagram.status).toBe('originMismatch');
});

it('checks the optional sandbox separately without enabling production',()=>{
  const cfg={NEKO_DOMAIN:'studio.example.org',NEKO_TIKTOK_SANDBOX_KEY:'test-key',
    NEKO_TIKTOK_SANDBOX_SECRET:'test-secret',NEKO_TIKTOK_SANDBOX_REDIRECT_URI:env.VIMAX_TIKTOK_REDIRECT_URI};
  expect(readiness(cfg,true)['tiktok-sandbox'].missing).toEqual(['NEKO_TIKTOK_SANDBOX_ACCOUNT']);
  const checks=readiness({...cfg,NEKO_TIKTOK_SANDBOX_ACCOUNT:'alice'},true);
  expect(checks['tiktok-sandbox']).toMatchObject({status:'configured',callbackPath:'/api/publishing/tiktok/callback'});
  expect(checks.tiktok.status).toBe('missing');
  expect(JSON.stringify(checks)).not.toContain('test-secret');
});
