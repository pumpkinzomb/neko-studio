import {it,expect} from 'vitest';
import {defaultSizes,readSizes} from './trackSize';
import {wavePath} from './musicMap';
it('clamps track heights separately and restores defaults for invalid layouts',()=>{
 expect(readSizes('{"v2":0,"audio":600,"text":88,"v1":"44"}')).toEqual({...defaultSizes,v2:32,audio:260,text:88});
 expect(readSizes('broken')).toEqual(defaultSizes);
});
it('lifts quiet dialogue visually without changing samples or adding noise to silence',()=>{
 const samples=new Float32Array([-.04,.04,0,0]);
 const original=samples.slice();
 expect(wavePath(samples,0,.02,2,true)).toBe('M0 24.9V39.1M1 32.0V32.0');
 expect(samples).toEqual(original);
});
