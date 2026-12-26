import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ShapePicture,arrowPoints} from './LayerShape';
import {layerName,outputItems} from './tracks';
import {trimBounds} from './trimModel';
import {trackView} from './independentTracks';
import type {Draft} from './manualModel';

// tests/test_shape_layer.py has the same numbers for the renderer.
it('draws the arrow with its tip at the point, as the renderer does',()=>{
 expect(arrowPoints(5).map(p=>p.map(n=>+n.toFixed(2)))).toEqual([[0,0],[-19,-10],[-19,-2.5],[-50,-2.5],[-50,2.5],[-19,2.5],[-19,10]]);
 const arrow=renderToStaticMarkup(<ShapePicture shape={{kind:'arrow',color:'#ffd448',angle:-45,weight:5}}/>);
 expect(arrow).toContain('rotate(-45)');expect(arrow).toContain('points="0,0 ');
 const ring=renderToStaticMarkup(<ShapePicture shape={{kind:'ring',color:'#ff0000',weight:10,fill:20}}/>);
 expect(ring).toContain('r="34"');expect(ring).toContain('r="42" fill="none" stroke="#ff0000" stroke-width="10"');
 const dim=renderToStaticMarkup(<ShapePicture shape={{kind:'box',color:'#000000',weight:0,fill:55}}/>);
 expect(dim).toContain('opacity:0.55');expect(dim).not.toContain('border');
});
it('is a layer of its own kind with a name, and has no source to run out of',()=>{
 const shape={kind:'arrow' as const,color:'#ffd448'},v={lane:4,path:'',at:5000,duration:1000,sourceMs:0,x:50,y:50,size:40,opacity:100,shape};
 const d=trackView({version:1,heading:'',clips:[{id:'c',name:'c',path:'local/x.mp4',startMs:0,durationMs:20_000,fit:false,focusX:.5,cues:[]}],
  tracks:[{id:4,name:'V',type:'visual',role:'overlay'}],overlays:[v]} as Draft);
 expect(outputItems(d)[0].kind).toBe('shape');
 expect([layerName(v,true),layerName(v,false)]).toEqual(['화살표','Arrow']);
 expect(trimBounds(d,{index:0,track:4,edge:'in',slot:0} as Parameters<typeof trimBounds>[1])?.min).toBe(0);
});
