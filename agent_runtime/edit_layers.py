"""Render shot-relative graphics and short generated audio accents."""
from pathlib import Path
import re
from .frame_engine import caption_pen, layer_filter, motion_curves

class _LinkedAudio(dict):
    # Only the local video probe can supply a trusted input index.
    def __init__(self, video, index, start, end, fps):
        super().__init__(video, kind='audio')
        self.index, self.span = index, (start/fps, end/fps)


def compose(graph, inputs, plan, layers, project, work, fps):
    if not isinstance(layers, list) or len(layers)>52 or sum(not isinstance(v,_LinkedAudio) for v in layers)>40:
        raise ValueError('Invalid layers')
    v,a='v','a'
    previous_audio = 0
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
        if isinstance(item,_LinkedAudio): start,end=item.span
        if end<=start: continue
        kind=item.get('kind')
        if kind in ('image','badge'):
            from PIL import Image,ImageOps
            center={'top':.26,'center':.47,'bottom':.61}.get(item.get('position'))
            if center is None: raise ValueError('Invalid layer position')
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
                pen=caption_pen(image)
                pen.rounded_rectangle((0,0,image.width-1,image.height-1),radius=pad,fill='#ffdb70')
                pen.text((pad-l,pad-t),label,font=font,fill='#17191d')
                image.save(temp)
            else:
                source=_source(project,item.get('path'),r'png|jpe?g|webp')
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
            rate=_rate(item)
            from .cut_render import atempo
            from .native_schedule import has_piece_builder
            native_audio = has_piece_builder()
            gain=item.get('gain',100)
            offset=item.get('sourceMs')
            if type(gain)!=int or not 0<=gain<=100 or type(offset)!=int or not 0<=offset<=86400000:
                raise ValueError('Invalid audio settings')
            if isinstance(item,_LinkedAudio):
                idx=item.index
            else:
                idx=inputs.count('-i')
                inputs.extend(['-ss',str(offset/1000),'-t',str((end-start)*rate),'-protocol_whitelist','file',
                               '-format_whitelist','mov,matroska,webm,matroska_webm,mp3,wav,aac,ogg,flac','-i',str(source)])
            native = layer_filter(3, i, idx, previous_audio, round(start*1000), fps,
                                  level=gain, duration=end-start, rate=rate) if rate == 1 or native_audio else None
            tempo = '' if native else atempo(rate)
            graph+=native or (f';[{idx}:a:0]asetpts=PTS-STARTPTS,aresample=48000,{tempo}atrim=duration={end-start:.6f},volume={gain/100},'
                    f'adelay={round(start*1000)}:all=1[fx{i}];[{a}][fx{i}]amix=inputs=2:duration=first:normalize=0,'
                    f'alimiter=limit=0.97:level=0:latency=1[mix{i}]')
            a=f'mix{i}'
            previous_audio=i+1
        elif kind in ('bell','pop'):
            freq=1318 if kind=='bell' else 480
            length=min(.35 if kind=='bell' else .105,end-start)
            native = layer_filter(4 if kind=='bell' else 5, i, 0, previous_audio,
                                  round(start*1000), fps, duration=end-start)
            graph+=native or f';sine=frequency={freq}:sample_rate=48000:duration={length:.6f},afade=t=out:st=0:d={length:.6f},adelay={round(start*1000)}:all=1[fx{i}];[{a}][fx{i}]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.97:level=0:latency=1[mix{i}]'
            a=f'mix{i}'
            previous_audio=i+1
        else: raise ValueError('Unknown layer')
    return graph,f'[{v}]',f'[{a}]'


def _source(project,path,formats):
    if isinstance(project,dict):
        if not isinstance(path,str) or path not in project or not re.fullmatch(
                r'local/[a-f0-9]{64}\.(?:'+formats+r')',path,re.I):
            raise ValueError("Select matching local media")
        return project[path]
    if not isinstance(path,str) or not re.fullmatch(r'uploads/[^/\\]+\.(?:'+formats+r')',path,re.I):
        raise ValueError("Expected uploaded project file")
    file=project/path
    if file.resolve()!=file or not file.is_file() or file.stat().st_nlink!=1:
        raise ValueError("Invalid insert file")
    return file


def _rate(v):
    rate = v.get('rate',1)
    from .cut_render import MIN_RATE,MAX_RATE
    if type(rate) not in (int,float) or not MIN_RATE<=rate<=MAX_RATE:
        raise ValueError('Invalid layer rate')
    return rate


def _keys(v):
    keys = v.get('keyframes', [])
    if not isinstance(keys, list) or len(keys) > 32:
        raise ValueError('Invalid keyframe count')
    last = -86400001
    for key in keys:
        if (not isinstance(key, dict) or type(key.get('ms')) is not int
                or ('curve' in key and (not isinstance(key['curve'],list) or len(key['curve'])!=2
                    or any(type(n) is not int or not 0<=n<=100 for n in key['curve'])))
                or key.get('ease','linear') not in ('linear','in','out','smooth')
                or not last < key['ms'] <= 86400000
                or any(type(key.get(k)) is not int or not 0 <= key[k] <= 100
                       for k in ('x','y','size','opacity')) or key['size'] < 10):
            raise ValueError('Invalid layer keyframe')
        last = key['ms']
    return keys


def _curve(keys, prop, clock):
    # Sum clamped ramps; flat before the first and after the last point.
    parts = [str(keys[0][prop])]
    for a,b in zip(keys, keys[1:]):
        change = b[prop]-a[prop]
        if change:
            u = f"clip((({clock})-({a['ms']}))/{b['ms']-a['ms']},0,1)"
            ramp = {'in': f'({u}*{u})', 'out': f'({u}*(2-{u}))',
                    'smooth': f'({u}*{u}*(3-2*{u}))'}.get(a.get('ease'),u)
            if 'curve' in a:
                p,q = a['curve']
                ramp = f"({u}*({3*p/100}+{u}*({(3*q-6*p)/100}+{u}*{1+3*(p-q)/100})))"
            parts.append(f"{change}*{ramp}")
    return '('+'+'.join(parts)+')'


def _mask_factor(v):
    if 'mask' not in v:
        return '1'
    mask = v['mask']
    if (v.get('kind') not in ('video','picture') or not isinstance(mask,dict)
            or mask.get('shape') not in ('circle','rect','diamond','ellipse')
            or any(type(mask.get(k,50)) is not int or not 0<=mask.get(k,50)<=100 for k in ('cx','cy'))
            or type(mask.get('rotation',0)) is not int or abs(mask.get('rotation',0))>180
            or type(mask.get('size')) is not int or not 5 <= mask['size'] <= 100
            or type(mask.get('feather')) is not int or not 0 <= mask['feather'] <= 100):
        raise ValueError('Invalid visual mask')
    radius = mask['size']/100
    feather = radius*mask['feather']/100
    def fade(distance):
        if not feather:
            return f'lte({distance},{radius})'
        return f'clip(({radius}-({distance}))/{feather},0,1)'
    import math
    x = f"(2*X+1-{mask.get('cx',50)/50}*W)"
    y = f"(2*Y+1-{mask.get('cy',50)/50}*H)"
    if mask['shape']=='circle':
        return fade(f'hypot({x},{y})/min(W,H)')
    angle = math.radians(mask.get('rotation',0))
    co,si = round(math.cos(angle),9),round(math.sin(angle),9)
    u,vv = f'abs({co}*{x}/W+({si})*{y}/H)', f'abs({co}*{y}/H-({si})*{x}/W)'
    if mask['shape']=='ellipse':
        return fade(f'hypot({u},{vv})')
    if mask['shape']=='diamond':
        return fade(f'({u}+{vv})')
    return fade(u)+'*'+fade(vv)


def _picture_look(v, plan):
    """(crop filter, frame thickness in px or 0). web/timeline.mjs pictureLookIssue has the same rules."""
    crop, frame = v.get('crop'), v.get('frame')
    if crop is None and frame is None:
        return '', 0
    if v.get('kind') not in ('video','picture'):
        raise ValueError('Invalid picture look')
    cut = ''
    if crop is not None:
        if not isinstance(crop,dict) or any(type(crop.get(k)) is not int for k in 'xywh'):
            raise ValueError('Invalid crop')
        x,y,w,h = (crop[k] for k in 'xywh')
        if x<0 or y<0 or w<5 or h<5 or x+w>100 or y+h>100:
            raise ValueError('Invalid crop')
        cut = f"crop=w='min(iw,max(2,iw*{w}/100))':h='min(ih,max(2,ih*{h}/100))':x=iw*{x}/100:y=ih*{y}/100,"
    if frame is None:
        return cut, 0
    if (not isinstance(frame,dict) or type(frame.get('width')) is not int or not 1<=frame['width']<=12
            or not isinstance(frame.get('color'),str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',frame['color'])):
        raise ValueError('Invalid frame')
    return cut, max(1,round(plan.width*frame['width']/1000))


def _frame_box(v, thick):
    # Part of the picture: drawn before mask and opacity, and also over transparent pixels.
    return f"drawbox=x=0:y=0:w=iw:h=ih:color=0x{v['frame']['color'][1:]}@1:t={thick}:replace=1,"


EDGE = '#101017'


def _shape(v):
    """The checked shape of a 'shape' layer. web/timeline.mjs shapeIssue has the same rules and says what the numbers mean."""
    s = v.get('shape')
    if (not isinstance(s,dict) or s.get('kind') not in ('arrow','ring','box')
            or not isinstance(s.get('color'),str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',s['color'])
            or type(s.get('angle',45)) is not int or abs(s.get('angle',45))>180
            or type(s.get('weight',4)) is not int or not (s['kind']=='arrow')<=s.get('weight',4)<=12
            or type(s.get('fill',0)) is not int or not 0<=s.get('fill',0)<=100):
        raise ValueError('Invalid shape')
    return s


def _draw_shape(plan, v):
    """A full-frame transparent picture of the shape. web/src/LayerShape.tsx draws the same figure in the editor."""
    import math
    from PIL import Image,ImageColor,ImageDraw
    s = _shape(v)
    W,H = plan.width,plan.height
    img = Image.new('RGBA',(W,H))
    x,y = W*v['x']/100,H*v['y']/100
    across = min(W,H)*v['size']/100
    weight = s.get('weight',4)
    ink = ImageColor.getrgb(s['color'])
    inside = (*ink,round(255*s.get('fill',0)/100))
    # In hundredths of the ring's width: the line and the dark edge around it.
    line,edge = weight,weight*.3
    if s['kind']=='box':
        pen = ImageDraw.Draw(img)
        w,h = W*v['size']/200,H*v['size']/200
        at = 0
        for wide,colour in ((edge,EDGE),(line,s['color']),(edge,EDGE),(0,inside)):
            inset = round(at*across/100)
            box = (round(x-w)+inset,round(y-h)+inset,round(x+w)-1-inset,round(y+h)-1-inset)
            if box[2]>=box[0] and box[3]>=box[1]:
                pen.rectangle(box,fill=colour)
            at += wide
        return img
    # Drawn four times as large and scaled down, for smooth edges.
    zoom,pad = 4,math.ceil(across*edge/100)+2
    left,top = math.floor(x-across/2)-pad,math.floor(y-across/2)-pad
    side = math.ceil(across)+2*pad+1
    tile = Image.new('RGBA',(side*zoom,side*zoom))
    pen = ImageDraw.Draw(tile)
    unit = across*zoom/100
    cx,cy = (x-left)*zoom,(y-top)*zoom
    if s['kind']=='ring':
        radius = 50
        for wide,colour in ((edge,EDGE),(line,s['color']),(edge,EDGE),(0,inside)):
            r = radius*unit
            pen.ellipse((cx-r,cy-r,cx+r,cy+r),fill=colour)
            radius -= wide
    else:
        turn = math.radians(s.get('angle',45))
        points = [(cx+(a*math.cos(turn)-b*math.sin(turn))*unit,cy+(a*math.sin(turn)+b*math.cos(turn))*unit)
                  for a,b in _arrow(weight)]
        pen.line(points+points[:2],fill=EDGE,width=max(1,round(2*edge*unit)),joint='curve')
        pen.polygon(points,fill=s['color'])
    img.paste(tile.resize((side,side),Image.Resampling.LANCZOS),(left,top))
    return img


def _arrow(weight):
    """Outline of an arrow that points right, tip at 0,0 and 50 long."""
    head,half,shaft = 3*weight+4,1.6*weight+2,weight/2
    return [(0,0),(-head,-half),(-head,-shaft),(-50,-shaft),(-50,shaft),(-head,shaft),(-head,half)]


def _animated_layer(i, idx, v, label, plan, start, end, fps):
    keys = _keys(v) or [dict(v,ms=0)]
    mask = _mask_factor(v)
    # The layer's own time, not its n: FFmpeg's scale counts frames from 1 (geq from 0).
    local = 't*1000'
    main = f'(t*{fps}-{start})*1000/{fps}'
    curves = motion_curves(keys,start,fps) if v.get('keyframes') else None
    if curves:
        x,y,size,opacity,box = curves
    else:
        x,y = (_curve(keys,k,main) for k in ('x','y'))
        size = _curve(keys,'size',local)
        opacity = _curve(keys,'opacity',f'N*1000/{fps}')
        box = _curve(keys,'size',main)
    title = v['kind'] in ('title','shape')   # a full-frame plate with its point in the middle
    base = max(k['size'] for k in keys) if title else 100
    width,height = (f'max(2,2*round({d}*{size}/{2*base}))' for d in (plan.width,plan.height))
    if title:
        ox,oy = f'W*{x}/100-w/2',f'H*{y}/100-h/2'
    else:
        ox = f'(W-W*{box}/100)*{x}/100+(W*{box}/100-w)/2'
        oy = f'(H-H*{box}/100)*{y}/100+(H*{box}/100-h)/2'
    chain = (f';[{idx}:v:0]settb=AVTB,setpts=(PTS-STARTPTS)/{_rate(v)},fps={fps},format=yuva420p,'
             f'tpad=stop_mode=clone:stop={end-start},trim=end_frame={end-start},')
    cut,thick = _picture_look(v, plan)
    chain += cut
    if thick:
        # At the largest size first, so the border has its own pixels; drawbox cannot follow a changing one.
        most = max(k['size'] for k in keys)
        w,h = (max(2,round(d*most/200)*2) for d in (plan.width,plan.height))
        chain += f"scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2,"
        if len({k['size'] for k in keys})==1:
            chain += 'format=yuva420p,'+_frame_box(v, thick)
        else:
            edge = f"lt(min(min(X,W-1-X),min(Y,H-1-Y)),{thick*most}/{_curve(keys,'size',f'N*1000/{fps}')})"
            ink = [int(v['frame']['color'][n:n+2],16) for n in (1,3,5)]
            chain += 'format=rgba,geq='+':'.join(f"{c}='if({edge},{n},{f}(X,Y))'" for c,n,f in
                                                zip('rgba',(*ink,255),('r','g','b','alpha')))+',format=yuva420p,'
    if mask!='1' or len({k['opacity'] for k in keys})>1:
        chain += (f"split[rgba{i}][mask{i}];[mask{i}]alphaextract,"
                  f"geq=lum='lum(X,Y)*{opacity}/100*{mask}'[alpha{i}];[rgba{i}][alpha{i}]alphamerge,")
    else:
        chain += f"colorchannelmixer=aa={keys[0]['opacity']/100},"
    return (chain+f"scale=w='{width}':h='{height}':eval=frame:force_original_aspect_ratio=decrease:"
            f"force_divisible_by=2,format=yuva420p,setsar=1,setpts=PTS+{start}/{fps}/TB[ins{i}];"
            f"{label}[ins{i}]overlay=x='{ox}':y='{oy}':repeatlast=1:"
            f"enable='gte(n,{start})*lt(n,{end})'[stack{i}]")


def video_stack(inputs, plan, layers, project, fps, probe):
    """Place scene inserts with optional linked sound below graphics and subtitles, above the primary cut."""
    if not isinstance(layers, list) or len(layers)>52 or not all(isinstance(v,dict) for v in layers):
        raise ValueError("Invalid layer list")
    inserts=[v for v in layers if v.get('kind') in ('video','picture','title','shape')]
    others=[v for v in layers if v.get('kind') not in ('video','picture','title','shape')]
    if len(inserts)>40 or sum(v.get('kind') in ('video','audio') for v in layers)>12:
        raise ValueError("Too many video inserts")
    used={}
    for layer in layers:
        if 'mask' in layer: _mask_factor(layer)
        _picture_look(layer, plan)
    for v in inserts:
        _keys(v)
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
    previous_video = 0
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
        if v['kind']=='shape':
            if v.get('keyframes'):
                v=dict(v,x=50,y=50,size=max(k['size'] for k in v['keyframes']))
            temp=Path(inputs[inputs.index('-i')+1]).parent/f'shape-layer-{i}.png'
            _draw_shape(plan,v).save(temp)
            inputs.extend(['-i',str(temp)])
            w,h=plan.width,plan.height
        elif v['kind']=='title':
            from PIL import Image
            from .cut_render import _font
            from .portrait_layout import balanced_lines
            text=v.get('label')
            if not isinstance(text,str) or not text.strip() or len(text)>100: raise ValueError('Invalid text')
            from .social_frame import draw_styled,style_options,styled_font,inline_runs,draw_runs,text_width
            # The layer's own size is the text size.
            style=style_options({k:s for k,s in v['typography'].items() if k!='size'} if isinstance(v.get('typography'),dict) else v.get('typography'))
            if v.get('keyframes'):
                v=dict(v,x=50,y=50,size=max(k['size'] for k in v['keyframes']))
            font=styled_font(_font,round(plan.width*v['size']/1000),style)
            lines=balanced_lines(text,lambda s: text_width(font,style,s),plan.width*.66)
            img=Image.new('RGBA',(plan.width,plan.height))
            pen=caption_pen(img)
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
                if type(v.get('sourceAudio',False)) is not bool:
                    raise ValueError('Invalid source audio flag')
                if v.get('sourceAudio') and meta.get('audio'):
                    gain=v.get('gain',100)
                    if type(gain)!=int or not 0<=gain<=100:
                        raise ValueError('Invalid linked audio gain')
                    if gain:
                        others.append(_LinkedAudio(v,idx,start,end,fps))
                if meta['still'] or (meta['duration'] and offset>=meta['duration']):
                    raise ValueError("Invalid insert start")
                inputs.extend(['-ss',str(offset),'-t',str((end-start+1)*_rate(v)/fps),'-protocol_whitelist','file',
                               '-format_whitelist','mov,matroska,webm,matroska_webm','-i',str(file)])
            if 'z' in v:
                ox=f"(W-{w})*{v['x']}/100+({w}-w)/2"
                oy=f"(H-{h})*{v['y']}/100+({h}-h)/2"
        if v.get('keyframes') or 'mask' in v:
            graph+=_animated_layer(i,idx,v,label,plan,start,end,fps)
            label=f'[stack{i}]'
            previous_video=i+1
            continue
        rate = _rate(v)
        cut,thick = _picture_look(v, plan)
        native = None if cut or thick else layer_filter(int('z' in v and v['kind'] not in ('title','shape')), i, idx, previous_video,
                              start, fps, stop=end, width=w, height=h, x=v['x'], y=v['y'],
                              level=v['opacity'], rate=rate)
        previous_video=i+1
        graph+=native or (f";[{idx}:v:0]settb=AVTB,setpts=(PTS-STARTPTS)/{_rate(v)},fps={fps},{cut}scale={w}:{h}:force_original_aspect_ratio=decrease:"
                f"force_divisible_by=2,setsar=1,format=yuva420p,{_frame_box(v,thick) if thick else ''}colorchannelmixer=aa={v['opacity']/100},"
                f"setpts=PTS+{start}/{fps}/TB[ins{i}];{label}[ins{i}]overlay="
                f"x={ox}:y={oy}:repeatlast=1:"
                f"enable='gte(n,{start})*lt(n,{end})'[stack{i}]")
        label=f'[stack{i}]'
    return graph,label,others
