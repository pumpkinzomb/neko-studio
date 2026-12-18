"""Shared typography for portrait dialogue and framed interview shorts."""
from dataclasses import dataclass


def dialogue_size(width):
    return round(width * .0694)


def centered_width(width, left, right, padding=.012):
    # An asymmetric action rail narrows the text area; it never moves the axis.
    return int(width * (1 - 2 * (max(left, right) + padding)))


def balanced_lines(text, measure, limit):
    if not text.strip():
        return []
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if len(lines) == 1 and measure(lines[0]) > limit:
        line = lines[0]
        candidates = []
        for i in range(1, len(line)):
            a, b = line[:i].strip(), line[i:].strip()
            if not a or not b or b[0] in ".,!?…:;)]":
                continue
            wa, wb = measure(a), measure(b)
            if max(wa, wb) <= limit:
                candidates.append((not line[i].isspace(), abs(wa-wb), a, b))
        if candidates:
            return list(min(candidates)[2:])
    if len(lines) > 2 or any(measure(line) > limit for line in lines):
        raise ValueError("Split caption into shorter cues: two readable lines required")
    return lines


@dataclass(frozen=True)
class InterviewLayout:
    width: int
    height: int
    top: int
    bottom: int
    gap: int
    size: int
    line_step: int
    limit: int
    safe_top: int
    safe_bottom: int

    @classmethod
    def create(cls, width, height, *, top=.12, bottom=.26, left=.05, right=.16):
        if width <= 0 or height <= width or not all(0 <= x < .4 for x in (top,bottom,left,right)):
            raise ValueError("Invalid portrait or inset")
        safe_top = round(height*top)
        safe_bottom = int(height*(1-bottom))
        size = dialogue_size(width)
        gap = round(width*.094)
        step = round(size*1.17)
        y0 = safe_top + round(width*.19) + gap
        y1 = safe_bottom - gap - step - size
        limit = centered_width(width,left,right)
        if y1-y0 < width*.42 or limit < size*6:
            raise ValueError("Not enough space: reduce margins or choose full-frame video")
        return cls(width,height,y0,y1,gap,size,step,limit,safe_top,safe_bottom)

    def draw(self, image, text, font_for_size, color, *, role='dialogue'):
        """Use ink bounds rather than font metrics. Return actual boxes for preflight."""
        from PIL import Image, ImageDraw
        if image.size != (self.width,self.height):
            raise ValueError("Canvas does not match layout")
        sizes = {'label':.029,'title':.062,'accent':.066}
        size = self.size if role=='dialogue' else round(self.width*sizes[role])
        font = font_for_size(2*size)
        lines = balanced_lines(text,lambda s: font.getlength(s)/2,self.limit)
        if role!='dialogue' and len(lines)>1:
            raise ValueError("Shorten heading")
        boxes=[]
        for i,line in enumerate(lines):
            box = font.getbbox(line)
            mask = Image.new('L',(box[2]-box[0]+4,box[3]-box[1]+4))
            ImageDraw.Draw(mask).text((2-box[0],2-box[1]),line,font=font,fill=255)
            mask = mask.crop(mask.getbbox())
            w,h = max(1,round(mask.width/2)),max(1,round(mask.height/2))
            x = (self.width-w)//2
            y = {'label':self.safe_top,'title':self.safe_top+round(self.width*.05),
                 'accent':self.top-self.gap-h,'dialogue':self.bottom+self.gap+i*self.line_step}[role]
            if w>self.limit+1 or y+h>self.safe_bottom or (role!='dialogue' and y+h>self.top-self.gap):
                raise ValueError("Text outside safe region")
            image.paste(color,(x,y,x+w,y+h),mask.resize((w,h),Image.Resampling.LANCZOS))
            boxes.append((x,y,x+w,y+h))
        return boxes
