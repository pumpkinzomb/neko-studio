"""Render shot-relative graphics and short generated audio accents."""
from pathlib import Path
import re

def compose(graph, inputs, plan, layers, project, work, fps):
    if not isinstance(layers, list) or len(layers)>40:
        raise ValueError('Invalid layers')
    v,a='v','a'
    for i,item in enumerate(layers):
        if not isinstance(item,dict) or any(type(item.get(k)) is not int for k in ('shot','at','duration')):
            raise ValueError('Invalid layer timing')
        j=item['shot']
        if not 0<=j<len(plan.shots): raise ValueError('Unknown shot')
        shot=plan.shots[j]
        at,d=item['at'],item['duration']
        global_audio=item.get('timeline') is True and item.get('kind')=='audio' and j==0
        frames=plan.total_frames if global_audio else shot.frames
        if not (0<=at<frames*1000/fps+1000/fps and 0<d<=(3600000 if global_audio else 300000)): raise ValueError('Invalid times')
        start=shot.start_frame/fps+at/1000
        end=min(start+d/1000,(shot.start_frame+frames)/fps)
        if end<=start: continue
        kind=item.get('kind')
        if kind in ('image','badge'):
            from PIL import Image,ImageDraw,ImageOps
            center={'top':.26,'center':.47,'bottom':.61}[item['position']]
            temp=work/f'graphic{i}.png'
            if kind=='badge':
                from .cut_render import _font
                label=item.get('label')
                if not isinstance(label,str) or not label.strip() or len(label)>12 or '\n' in label:
                    raise ValueError('Invalid badge')
                font=_font(round(plan.width*.044))
                l,t,r,b=font.getbbox(label)
                pad=round(plan.width*.021)
                image=Image.new('RGBA',(r-l+pad*2,b-t+pad*2))
                pen=ImageDraw.Draw(image)
                pen.rounded_rectangle((0,0,image.width-1,image.height-1),radius=pad,fill='#ffdb70')
                pen.text((pad-l,pad-t),label,font=font,fill='#17191d')
                image.save(temp)
            else:
                path=item.get('path')
                if not isinstance(path,str) or not re.fullmatch(r'uploads/[^/\\]+\.(?:png|jpe?g|webp)',path,re.I):
                    raise ValueError('Expected project image')
                source=project/path
                if source.resolve()!=source or not source.is_file() or source.stat().st_nlink!=1: raise ValueError('Unsupported image path')
                with Image.open(source,formats=('PNG','JPEG','WEBP')) as im:
                    if im.width*im.height>24000000: raise ValueError('Oversized graphic')
                    width=round(plan.width*.27)
                    ImageOps.contain(ImageOps.exif_transpose(im).convert('RGBA'),(width,width)).save(temp)
            idx=inputs.count('-i')
            inputs.extend(['-i',str(temp)])
            graph+=f";[{v}][{idx}:v]overlay=x=(W-w)/2:y=H*{center}-h/2:enable='gte(t,{start:.6f})*lt(t,{end:.6f})'[layer{i}]"
            v=f'layer{i}'
        elif kind=='audio':
            source=_source(project,item.get('path'),r'mp4|mov|m4v|webm|mp3|wav|aac|m4a|ogg|flac')
            gain=item.get('gain',100)
            offset=item.get('sourceMs')
            if type(gain)!=int or not 0<=gain<=100 or type(offset)!=int or not 0<=offset<=86400000:
                raise ValueError('Invalid audio settings')
            idx=inputs.count('-i')
            inputs.extend(['-ss',str(offset/1000),'-t',str(end-start),'-protocol_whitelist','file',
                           '-format_whitelist','mov,matroska,webm,matroska_webm,mp3,wav,aac,ogg,flac','-i',str(source)])
            graph+=(f';[{idx}:a:0]asetpts=PTS-STARTPTS,aresample=48000,volume={gain/100},'
                    f'adelay={round(start*1000)}:all=1[fx{i}];[{a}][fx{i}]amix=inputs=2:duration=first:normalize=0,'
                    f'alimiter=limit=0.97:level=0:latency=1[mix{i}]')
            a=f'mix{i}'
        elif kind in ('bell','pop'):
            freq=1318 if kind=='bell' else 480
            length=min(.35 if kind=='bell' else .105,end-start)
            graph+=f';sine=frequency={freq}:sample_rate=48000:duration={length:.6f},afade=t=out:st=0:d={length:.6f},adelay={round(start*1000)}:all=1[fx{i}];[{a}][fx{i}]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.97:level=0:latency=1[mix{i}]'
            a=f'mix{i}'
        else: raise ValueError('Unknown layer')
    return graph,f'[{v}]',f'[{a}]'


def _source(project,path,formats):
    if not isinstance(path,str) or not re.fullmatch(r'uploads/[^/\\]+\.(?:'+formats+r')',path,re.I):
        raise ValueError("Expected uploaded project file")
    file=project/path
    if file.resolve()!=file or not file.is_file() or file.stat().st_nlink!=1:
        raise ValueError("Invalid insert file")
    return file


def video_stack(inputs, plan, layers, project, fps, probe):
    """Place muted scene inserts below graphics and subtitles, above the primary cut."""
    if not isinstance(layers, list) or len(layers)>52 or not all(isinstance(v,dict) for v in layers):
        raise ValueError("Invalid layer list")
    inserts=[v for v in layers if v.get('kind') in ('video','picture','title')]
    others=[v for v in layers if v.get('kind') not in ('video','picture','title')]
    if len(inserts)>40 or sum(v.get('kind') in ('video','audio') for v in layers)>12:
        raise ValueError("Too many video inserts")
    used={}
    for v in inserts:
        for key in ('shot','lane','sourceMs','at','duration','x','y','size','opacity'):
            if type(v.get(key)) is not int:
                raise ValueError("Invalid insert property")
        shot,lane=v['shot'],v['lane']
        if not 0<=shot<len(plan.shots) or lane<2 or type(v.get('z',0)) is not int:
            raise ValueError("Invalid video lane")
        timeline=v.get('timeline') is True
        if timeline and shot!=0: raise ValueError('Timeline insert must use project origin')
        limit=3600000 if timeline else 300000
        spans=used.setdefault((shot,lane),[])
        if any(v['at']<b and v['at']+v['duration']>a for a,b in spans):
            raise ValueError("Overlapping clips on a track")
        spans.append((v['at'],v['at']+v['duration']))
        if not (0<=v['sourceMs']<=86400000 and 0<=v['at']<limit and 0<v['duration']<=limit
                and 10<=v['size']<=100 and all(0<=v[k]<=100 for k in ('x','y','opacity'))):
            raise ValueError("Invalid insert bounds")

    graph=''
    label='[maincut]'
    for i,v in enumerate(sorted(inserts,key=lambda x:(x.get('z',x['lane']),x['shot']))):
        clip=plan.shots[v['shot']]
        frames=plan.total_frames if v.get('timeline') is True else clip.frames
        if v['at']+v['duration']>frames*1000/fps+1000/fps:
            raise ValueError("Insert exceeds scene")
        start=clip.start_frame+int(v['at']*fps/1000+.5)
        end=min(clip.start_frame+frames,clip.start_frame+int((v['at']+v['duration'])*fps/1000+.5))
        if end<=start:
            continue
        idx=inputs.count('-i')
        w,h=(max(2,round(n*v['size']/200)*2) for n in (plan.width,plan.height))
        ox,oy=f"(W-w)*{v['x']}/100",f"(H-h)*{v['y']}/100"
        if v['kind']=='title':
            from PIL import Image,ImageDraw
            from .cut_render import _font
            from .portrait_layout import balanced_lines
            text=v.get('label')
            if not isinstance(text,str) or not text.strip() or len(text)>100: raise ValueError('Invalid text')
            from .social_frame import draw_styled,style_options,styled_font,inline_runs,draw_runs
            style=style_options(v.get('typography'))
            font=styled_font(_font,round(plan.width*v['size']/1000),style)
            lines=balanced_lines(text,font.getlength,plan.width*.66)
            img=Image.new('RGBA',(plan.width,plan.height))
            pen=ImageDraw.Draw(img)
            offset_text=0
            for j,line in enumerate(lines):
                y=plan.height*v['y']/100+(j-(len(lines)-1)/2)*font.size*style.get('leading',123)/100
                offset_text=text.find(line,offset_text)
                runs=inline_runs(text,line,offset_text,style,font)
                offset_text+=len(line)
                if runs:draw_runs(pen,runs,plan.width*v['x']/100,y,plan.width,'white',style)
                else:draw_styled(pen,(plan.width*v['x']/100,y),line,font,'white',plan.width,style,'mm')
            temp=Path(inputs[inputs.index('-i')+1]).parent/f'caption-layer-{i}.png'
            img.save(temp)
            inputs.extend(['-i',str(temp)])
            w,h=plan.width,plan.height
        else:
            still=v['kind']=='picture'
            file=_source(project,v.get('path'),r'png|webp|jpe?g|gif' if still else r'mp4|mov|m4v|webm')
            offset=v['sourceMs']/1000
            if still:
                from PIL import Image
                with Image.open(file,formats=('PNG','JPEG','WEBP','GIF')) as pic:
                    if pic.width*pic.height>24000000: raise ValueError('Oversized graphic')
                inputs.extend(['-protocol_whitelist','file','-i',str(file)])
            else:
                meta=probe(str(file))
                if meta['still'] or (meta['duration'] and offset>=meta['duration']):
                    raise ValueError("Invalid insert start")
                inputs.extend(['-ss',str(offset),'-t',str((end-start+1)/fps),'-protocol_whitelist','file',
                               '-format_whitelist','mov,matroska,webm,matroska_webm','-i',str(file)])
            if 'z' in v:
                ox=f"(W-{w})*{v['x']}/100+({w}-w)/2"
                oy=f"(H-{h})*{v['y']}/100+({h}-h)/2"
        graph+=(f";[{idx}:v:0]setpts=PTS-STARTPTS,fps={fps},scale={w}:{h}:force_original_aspect_ratio=decrease:"
                f"force_divisible_by=2,setsar=1,format=yuva420p,colorchannelmixer=aa={v['opacity']/100},"
                f"setpts=PTS+{start}/{fps}/TB[ins{i}];{label}[ins{i}]overlay="
                f"x={ox}:y={oy}:repeatlast=1:"
                f"enable='gte(n,{start})*lt(n,{end})'[stack{i}]")
        label=f'[stack{i}]'
    return graph,label,others
