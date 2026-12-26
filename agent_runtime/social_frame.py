"""Platform-aware portrait titles and editorial captions. No platform UI baked in."""
from PIL import Image
from functools import lru_cache
from pathlib import Path

# Unmodified Google Fonts, shipped together with each family's OFL.txt.
STUDIO_FONTS = {
    "gowunbatang": "GowunBatang-Bold",
    "gowundodum": "GowunDodum-Regular",
    "dohyeon": "DoHyeon-Regular",
    "blackhansans": "BlackHanSans-Regular",
    "jua": "Jua-Regular",
    "gaegu": "Gaegu-Bold"
}
FONT_DIR = Path(__file__).resolve().parents[1] / 'web' / 'public' / 'fonts'


@lru_cache(maxsize=64)
def studio_font(face, size):
    from PIL import ImageFont
    return ImageFont.truetype(str(FONT_DIR / face / (STUDIO_FONTS[face] + '.ttf')), size)


@lru_cache(maxsize=8192)
def missing_syllable(face, char):
    # The two Gowun families cover the entire modern Hangul syllable block.
    if face in ('gowundodum', 'gowunbatang') or not '가' <= char <= '힣':
        return False
    f = studio_font(face, 48)
    return bytes(f.getmask(char)) == bytes(f.getmask('\U0010ffff'))


def fallback_runs(value, font, face, ink=None):
    from itertools import groupby
    for missing, chars in groupby(value, lambda c: missing_syllable(face, c)):
        yield ''.join(chars), studio_font('gowundodum', font.size) if missing else font, ink


def text_width(font, style, text):
    face = style.get('face')
    if face not in STUDIO_FONTS:
        return font.getlength(text)
    return sum(f.getlength(s) for s, f, _ in fallback_runs(text, font, face))

from .frame_engine import caption_pen
from .portrait_layout import balanced_lines, centered_width

# Per 1000 of the frame width, for a caption nobody styled: web/cueDirection.mjs lookSize.
LOOKS = {"dialogue": (38, "#fffdf8"), "emphasis": (54, None), "aside": (33, "#d6e5f5")}


def social_layer(size, look, text, font, direction=("dialogue","lower"),point=None,typography=None):
    w,h=size
    safe=look.get("safe")
    if not isinstance(safe,dict) or not all(type(safe.get(k)) in (float,int) and 0<=safe[k]<=.30 for k in ('top','bottom','left','right')):
        raise ValueError("Invalid social margins")
    limit=centered_width(w,safe["left"],safe["right"],.012)
    story=look.get('story')
    if story and not isinstance(story,dict): raise ValueError('Invalid story')
    comic=bool(story and story.get('comic'))
    if story: limit=w*.82
    img=Image.new("RGBA",size)
    pen=caption_pen(img)
    def font_scale(p,default):
        if not isinstance(p,dict) or "size" not in p: return default
        if type(p["size"])!=int or not 30<=p["size"]<=100: raise ValueError("Invalid text size")
        return p["size"]/1000
    def xy(p):
        if p is None: return None
        if not isinstance(p,dict) or any(type(p.get(k)) not in (float,int) or not 0<=p[k]<=1 for k in ('x','y')):
            raise ValueError('Invalid text position')
        return (p['x']*w,p['y']*h)
    style=style_options(look.get('headingStyle'))
    def line(value,y,scale,color,cx=None,source="",offset=0):
        if not value: return
        f=styled_font(font,round(w*scale),style)
        while f.getlength(value)>limit and f.size>round(.038*w):
            f=styled_font(font,f.size-1,style)
        if f.getlength(value)>limit: raise ValueError("Shorten social text")
        runs=inline_runs(source,value,offset,style,f)
        if runs:
            while sum(ff.getlength(st) for st,ff,_ in runs)>limit and f.size>round(.025*w):
                f=f.font_variant(size=f.size-1)
                runs=inline_runs(source,value,offset,style,f)
            draw_runs(pen,runs,w/2 if cx is None else cx,y,w,color,style)
            return
        l,t,r,b=f.getbbox(value)
        x=round(max(2-l,min(w-r-2,(w/2 if cx is None else cx)-(l+r)/2)))
        top=round(max(2-t,min(h-b-2,y-(t+b)/2)))
        draw_styled(pen,(x,top),value,f,color,w,style)
    title=look.get('heading','')
    if not isinstance(title,str) or len(title)>70 or len(title.splitlines())>2: raise ValueError("Invalid heading")
    gold='#ffdb70'
    y=h*safe['top']+.043*w
    hp=xy(look.get('headingPoint'))
    gap=font_scale(look.get('headingPoint'),style.get('size',74)/1000)*style.get('leading',123)/100
    if hp:y=hp[1]-(len(title.splitlines())-1)*gap*w/2
    offset=0
    if story: gold='#ffffff' if comic else '#76e3d1'
    def note(value,x,y,size,ink,left=False):
        if not isinstance(value,str) or len(value)>52 or '\n' in value: raise ValueError('Invalid attribution')
        if not value:return
        f=font(round(size*w))
        while f.getlength(value)>.8*w and f.size>8:f=f.font_variant(size=f.size-1)
        pen.text((x*w,y*h),value,font=f,fill=ink,anchor='lm' if left else 'mm',stroke_width=1 if left else 0,stroke_fill='black')
    note(look.get('credit',''),.5,.058 if comic else .89,.028,'#364752' if comic else '#b9b9bf')
    for i,s in enumerate(title.splitlines()):
        scale=font_scale(look.get('headingPoint'),style['size']/1000 if 'size' in style else (.068 if not i else .077))
        if story and not i: scale*=.86 if comic else .81
        if comic and i:
            cx,cy=hp[0] if hp else w/2,y+i*gap*w
            half=min(limit,styled_font(font,round(w*scale),style).getlength(s))/2+.012*w
            pen.rounded_rectangle((cx-half,cy-gap*w/2,cx+half,cy+gap*w/2),radius=.01*w,fill='#106b90')
        line(s,y+i*gap*w,scale,gold if i else ('#172733' if comic else '#fffdf8'),hp[0] if hp else None,title,offset)
        offset+=len(s)+1
    if text:
        mode,placement=direction
        plain,color=LOOKS[mode]
        color=color or gold
        style=style_options(typography)
        if comic:note(style.get('reaction',''),.04,.224,.041,'white',True)
        leading=style.get('leading',119)/100
        scale=font_scale(point,style.get('size',plain)/1000)
        f=styled_font(font,round(scale*w),style)
        lines=balanced_lines(text,lambda s: text_width(f,style,s),limit)
        bottom=h*{'lower':1-safe['bottom'],'picture':.561,'middle':.47}[placement]-.04*w
        cp=xy(point)
        if cp:bottom=cp[1]+(len(lines)-1)*scale*leading*w/2
        offset=0
        for i,s in enumerate(lines):
            offset=text.find(s,offset)
            line(s,bottom-(len(lines)-1-i)*scale*leading*w,scale,color,cp[0] if cp else None,text,offset)
            offset+=len(s)
    return img


def style_options(value):
    import re
    if value is None: return {}
    if not isinstance(value,dict) or value.get('face','bold') not in ('regular','bold','serif',*STUDIO_FONTS):
        raise ValueError('Invalid font')
    if not isinstance(value.get('keyword',''),str) or len(value.get('keyword',''))>60: raise ValueError('Invalid highlight')
    if value.get('intro','off') not in ('off','pop','rise'): raise ValueError('Invalid motion')
    for k in ('ink','edge','accent','shadowColor'):
        if k in value and (not isinstance(value[k],str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',value[k])):
            raise ValueError('Invalid text color')
    for k,a,b in [('shadowX',-50,50),('shadowY',-50,50),('shadowBlur',0,60),('shadowOpacity',0,100),('outline',0,10),('leading',100,180),('size',30,100)]:
        if k in value and (type(value[k])!=int or not a<=value[k]<=b): raise ValueError('Invalid type setting')
    for k in ('plate','shadow','exit'):
        if k in value and type(value[k])!=bool: raise ValueError('Invalid text effect')
    if 'marks' in value:
        marks=value['marks']
        if not isinstance(marks,dict) or not isinstance(marks.get('text'),str) or len(marks['text'])>500 or not isinstance(marks.get('runs'),list) or len(marks['runs'])>500: raise ValueError('Invalid selection')
        cursor=0
        for r in marks['runs']:
            if not isinstance(r,dict) or any(type(r.get(k))!=int for k in ('from','to')) or not cursor<=r['from']<r['to']<=len(marks['text']): raise ValueError('Invalid range')
            if type(r.get('scale',100))!=int or not 50<=r.get('scale',100)<=200 or not isinstance(r.get('ink',''),str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',r.get('ink','#ffffff')): raise ValueError('Invalid selection style')
            cursor=r['to']
    return value


@lru_cache(maxsize=24)
def _style_face(path, size, face):
    from PIL import ImageFont
    if face == 'serif':
        for family in ('/System/Library/Fonts/Supplemental/AppleMyungjo.ttf',
                       '/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc'):
            try:
                return ImageFont.truetype(family, size, index=0 if family.endswith('.ttf') else 1)
            except OSError:
                continue
        raise ValueError('Serif font unavailable')
    for index in range(32):
        try:
            font = ImageFont.truetype(path, size, index=index)
        except OSError:
            break
        if font.getname()[1].lower() in ('regular', 'normal'):
            return font
    return None


def styled_font(default, size, style):
    from .cut_render import FONT_PATH
    face = style.get('face', 'bold')
    if face in STUDIO_FONTS:
        return studio_font(face, size)
    if face in ('regular', 'serif'):
        font = _style_face(FONT_PATH, size, face)
        if font is not None:
            return font
    return default(size)


def draw_styled(pen,xy,text,font,color,width,style,anchor=None):
    x,y=xy
    if style.get('plate'):
        a,b,c,d=pen.textbbox(xy,text,font=font,anchor=anchor)
        pad=max(1,round(font.size*.09))
        pen.rounded_rectangle((a-pad,b-pad,c+pad,d+pad),radius=pad,fill=(0,0,0,184))
    if style.get('shadow',bool(style)):
        from PIL import ImageDraw, ImageFilter, ImageColor
        dx,dy=(round(font.size*style.get(k,v)/100) for k,v in [('shadowX',0),('shadowY',6)])
        radius=font.size*style.get('shadowBlur',0)/200
        alpha=round(255*style.get('shadowOpacity',100)/100)
        ink=style.get('shadowColor','#000000')
        if not radius and alpha==255:
            pen.text((x+dx,y+dy),text,font=font,anchor=anchor,fill=ink)
        elif alpha:
            a,b,c,d=pen.textbbox((0,0),text,font=font,anchor=anchor)
            pad=int(radius*4)+2
            tile=Image.new('RGBA',(c-a+pad*2,d-b+pad*2))
            ImageDraw.Draw(tile).text((pad-a,pad-b),text,font=font,anchor=anchor,fill=ImageColor.getrgb(ink)+(alpha,))
            if radius:tile=tile.filter(ImageFilter.GaussianBlur(radius))
            canvas=pen._image
            pos=(round(x+dx+a-pad),round(y+dy+b-pad))
            if canvas.mode=='RGBA':canvas.alpha_composite(tile,pos)
            else:canvas.paste(tile,pos,tile)
    stroke=round(width*style['outline']/2000) if 'outline' in style else max(1,width//500)
    pen.text(xy,text,font=font,anchor=anchor,fill=style.get('ink',color),stroke_width=stroke,stroke_fill=style.get('edge','#101017'))

    keyword=style.get('keyword','').strip()
    if keyword and keyword in text:
        # Repaint only the matched glyphs, preserving the original line anchor.
        origin=x-font.getlength(text)/2 if anchor=='mm' else x
        offset=0
        while (pos:=text.find(keyword,offset))>=0:
            pen.text((origin+font.getlength(text[:pos]),y),keyword,font=font,anchor='lm' if anchor=='mm' else None,fill=style.get('accent','#ffd448'))
            offset=pos+len(keyword)


def inline_runs(text, line, offset, style, font):
    runs = _marked_runs(text, line, offset, style, font)
    face = style.get('face')
    if face not in STUDIO_FONTS or not any(missing_syllable(face, c) for c in line):
        return runs
    return [part for value, f, ink in (runs or [(line, font, None)])
            for part in fallback_runs(value, f, face, ink)]


def _marked_runs(text, line, offset, style, font):
    """Offsets in Unicode code points, not UTF-16 units."""
    marks=style.get('marks')
    if not marks or marks['text']!=text or offset<0:return []
    runs=[]
    for r in marks['runs']:
        a=max(0,r['from']-offset)
        b=min(len(line),r['to']-offset)
        if b>a:runs.append((a,b,r))
    if not runs:return []
    out=[]
    cursor=0
    for a,b,r in runs:
        if a>cursor:out.append((line[cursor:a],font,None))
        size=round(font.size*r.get('scale',100)/100)
        out.append((line[a:b],font.font_variant(size=max(1,size)) if size!=font.size else font,r.get('ink')))
        cursor=b
    if cursor<len(line):out.append((line[cursor:],font,None))
    return out


def draw_runs(pen,runs,cx,cy,width,color,style):
    x=cx-sum(f.getlength(s) for s,f,_ in runs)/2
    for s,f,ink in runs:
        opts=style if not ink else {**style,'ink':ink,'keyword':''}
        draw_styled(pen,(x,cy),s,f,color,width,opts,'lm')
        x+=f.getlength(s)
