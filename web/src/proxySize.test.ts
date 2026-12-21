import {expect,it} from 'vitest';
import {playbackSize,proxyDimensions,ProxyCache} from './proxySize';

it('uses source playback unless a valid proxy was explicitly selected',()=>{
  for(const v of [null,'','1080','360x','0'])expect(playbackSize(v)).toBe(0);
  expect(playbackSize('540')).toBe(540);
});
it('never enlarges small sources and keeps even dimensions',()=>{
  expect(proxyDimensions(3840,2160,360)).toEqual({width:640,height:360});
  expect(proxyDimensions(1080,1920,540)).toEqual({width:540,height:960});
  expect(proxyDimensions(640,360,720)).toBeNull();
  expect(proxyDimensions(1920,1920,720)).toEqual({width:720,height:720});
  expect(proxyDimensions(3000,1000,540)).toEqual({width:960,height:320});
  expect(()=>proxyDimensions(0,100,360)).toThrow();
});
it('bounds reuse by bytes and evicts only older previews',()=>{
  const cache=new ProxyCache(6);
  const file=new Blob(['abc']);
  cache.put('A',file);cache.put('B',file);
  expect(cache.get('A')).toBe(file);
  cache.put('C',file);
  expect(cache.get('B')).toBeUndefined();
  cache.remove('A');
  expect(cache.get('A')).toBeUndefined();
  expect(cache.get('C')).toBe(file);
});
