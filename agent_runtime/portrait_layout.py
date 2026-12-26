"""Shared typography for portrait dialogue and framed interview shorts."""
from dataclasses import dataclass
from itertools import combinations
import re

MAX_LINES = 3


def dialogue_size(width):
    return round(width * .0694)


def centered_width(width, left, right, padding=.012):
    # An asymmetric action rail narrows the text area; it never moves the axis.
    return int(width * (1 - 2 * (max(left, right) + padding)))


# A word ends at a space, or after full-width punctuation in text written without spaces.
# The preview keeps the same words together: glued() in web/src/TextSelection.tsx.
_WORD = re.compile(r"[^\s、。，！？」』）]*[、。，！？」』）]+|[^\s、。，！？」』）]+")


def _wrap(line, measure, limit):
    """Greedy: a word that does not fit goes to the next line whole. Only one wider than a line is broken."""
    out, start, end = [], 0, 0
    for word in _WORD.finditer(line):
        a, b = word.span()
        if end and measure(line[start:b]) <= limit:
            end = b
            continue
        if end:
            out.append(line[start:end])
        start, end = a, b
        while end - start > 1 and measure(line[start:end]) > limit:
            cut = start + 1
            while measure(line[start:cut + 1]) <= limit:
                cut += 1
            out.append(line[start:cut])
            start = cut
    out.append(line[start:end])
    return out


def _even(line, measure, limit, count):
    """The split of one written line whose lines are closest in width, first line longer on a tie."""
    words = [word.span() for word in _WORD.finditer(line)]
    best = None
    for breaks in combinations(range(1, len(words)), count - 1):
        edges = (0, *breaks, len(words))
        lines = [line[words[a][0]:words[b - 1][1]] for a, b in zip(edges, edges[1:])]
        widths = [measure(part) for part in lines]
        if max(widths) <= limit:
            key = (round(sum((limit - w) ** 2 for w in widths)), [-b for b in breaks])
            if best is None or key < best[0]:
                best = (key, lines)
    return best[1]


def balanced_lines(text, measure, limit):
    """The lines the editor shows (.stage-word: keep-all and balanced, as Chromium lays them out).

    Written line breaks stay, words stay whole, at most three lines.
    """
    written = [line.strip() for line in text.splitlines() if line.strip()]
    wrapped = [_wrap(line, measure, limit) for line in written]
    if sum(map(len, wrapped)) > MAX_LINES:
        raise ValueError("Split caption into shorter cues: three readable lines at most")
    if all(measure(word) <= limit for line in written for word in _WORD.findall(line)):
        # Chromium fills the last of several written lines instead of evening it out.
        for i, line in enumerate(written):
            if len(wrapped[i]) > 1 and (i < len(written) - 1 or not i):
                wrapped[i] = _even(line, measure, limit, len(wrapped[i]))
    return [part for lines in wrapped for part in lines]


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
