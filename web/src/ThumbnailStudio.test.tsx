import {moveLayer,type Layer} from './thumbnailLayers';
import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {coverCrop,ThumbnailStudio} from './ThumbnailStudio';

it('fits landscape, portrait and wide sources without distortion',()=>{
 expect(coverCrop(1920,1080,.5)).toEqual([0,0,1280,720]);
 const [x,y,w,h]=coverCrop(720,1280,.5);
 expect(x).toBe(0);
 expect(w).toBe(1280);
 expect(w/h).toBeCloseTo(9/16);
 expect(y*2+h).toBeCloseTo(720);
 expect(coverCrop(2560,720,1)).toEqual([-1280,0,2560,720]);
});
it('reorders without losing hidden text or mutating the original',()=>{
 const layers:Layer[]=['background','subject','title'].map(id=>({id,kind:'text',text:id,hidden:id==='title',x:50,y:50,size:75,opacity:100}));
 expect(moveLayer(layers,'title',-1).map(l=>l.id)).toEqual(['background','title','subject']);
 expect(moveLayer(layers,'title',-1)[1].hidden).toBe(true);
 expect(layers[2].id).toBe('title');
});
it('offers local capture but no download before a frame exists',()=>{
 const html=renderToStaticMarkup(<ThumbnailStudio projectId="one"/>);
 expect(html).toContain('1280 × 720');
 expect(html).not.toContain('Save JPG');
 // Layer controls come first; nothing is selected, so no properties and no outline are drawn.
 expect(html.indexOf('Layers')).toBeLessThan(html.indexOf('Concept'));
 expect(html).not.toContain('Selected layer');
 expect(html).not.toContain('thumb-pick');
});
