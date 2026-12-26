import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {LayerPicture,cropStyle,dragCrop} from './LayerCrop';

it('scales the source so that only the crop fills the box',()=>{
 expect(cropStyle({x:25,y:10,w:50,h:40})).toMatchObject({width:'200%',height:'250%',left:'-50%',top:'-25%'});
 expect(cropStyle()).toMatchObject({width:'100%',height:'100%',left:'0%',top:'0%'});
});
it('takes the shape of the crop, and draws the frame over it',()=>{
 const html=renderToStaticMarkup(<LayerPicture ratio={16/9} crop={{x:25,y:0,w:50,h:100}} frame={{width:4,color:'#ffdb70'}}><img alt=""/></LayerPicture>);
 expect(html).toContain('--media-ratio:'+16/9*.5);
 expect(html).toContain('inset 0 0 0 max(1px,calc(var(--frame-width)*0.004)) #ffdb70');
});
it('drags the crop and its corners inside the picture',()=>{
 const c={x:20,y:20,w:50,h:50};
 expect(dragCrop(c,90,-90)).toEqual({x:50,y:0,w:50,h:50});
 expect(dragCrop(c,90,10,[1,1])).toEqual({x:20,y:20,w:80,h:60});
 expect(dragCrop(c,-90,90,[0,0])).toEqual({x:0,y:65,w:70,h:5});
});
