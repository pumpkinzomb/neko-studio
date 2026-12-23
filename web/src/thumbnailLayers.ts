export type Layer={
 id:string;kind:'image'|'text';x:number;y:number;opacity:number;size:number;
 rotation?:number;hidden?:boolean;cover?:boolean;mediaId?:string;text?:string;color?:string;stroke?:number;
};
export type Art=HTMLCanvasElement|HTMLImageElement;
export function coverCrop(width:number,height:number,focus:number){
 const scale=Math.max(1280/width,720/height);
 const w=width*scale,h=height*scale;
 return [(1280-w)*focus,(720-h)*focus,w,h] as const;
}
export function moveLayer(layers:Layer[],id:string,delta:number){
 const index=layers.findIndex(l=>l.id===id);
 if(index<0||index+delta<0||index+delta>=layers.length)return layers;
 const next=layers.slice();next.splice(index+delta,0,...next.splice(index,1));return next;
}
export function paint(ctx:CanvasRenderingContext2D,layers:Layer[],art:Map<string,Art>){
 ctx.fillStyle='#13161b';ctx.fillRect(0,0,1280,720);
 for(const l of layers){
  if(l.hidden)continue;
  ctx.save();ctx.globalAlpha=l.opacity/100;ctx.translate(l.x*12.8,l.y*7.2);ctx.rotate((l.rotation||0)*Math.PI/180);
  const image=art.get(l.id);
  if(l.kind==='image'&&image){
   const w=(l.cover?coverCrop(image.width,image.height,.5)[2]:1280)*l.size/100;
   const h=w*image.height/image.width;
   ctx.drawImage(image,-w/2,-h/2,w,h);
  }else if(l.kind==='text'){
   const lines=(l.text||'').split('\n');
   ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='900 '+l.size+'px system-ui,sans-serif';
   ctx.fillStyle=l.color||'#ffdf61';ctx.strokeStyle='#101014';ctx.lineJoin='round';ctx.lineWidth=l.stroke??10;
   lines.forEach((line,i)=>{
    const y=(i-(lines.length-1)/2)*l.size*1.15;
    if(l.stroke!==0)ctx.strokeText(line,0,y,1210);
    ctx.fillText(line,0,y,1210);
   });
  }
  ctx.restore();
 }
}
export async function loadImage(url:string){
 const img=new Image();img.crossOrigin='anonymous';img.src=url;await img.decode();return img;
}
export function still(source:Art|HTMLVideoElement,max=1920){
 const w=source instanceof HTMLVideoElement?source.videoWidth:source.width;
 const h=source instanceof HTMLVideoElement?source.videoHeight:source.height;
 if(!w||!h)throw Error('image');
 const scale=Math.min(1,max/Math.max(w,h));
 const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale));
 const ctx=c.getContext('2d')!;ctx.drawImage(source,0,0,c.width,c.height);ctx.getImageData(0,0,1,1);
 return c;
}
