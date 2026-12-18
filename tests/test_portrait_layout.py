import unittest
from PIL import Image
from agent_runtime.portrait_layout import InterviewLayout,balanced_lines
from agent_runtime.cut_render import _font,render_caption_image

class LayoutTest(unittest.TestCase):
 def test_sizes(self):
  for w in (360,540,720,1080):
   for insets in [(.12,.26,.05,.16),(.14,.27,.06,.15),(.13,.26,.06,.17)]:
    a,b,l,r=insets
    layout=InterviewLayout.create(w,w*16//9,top=a,bottom=b,left=l,right=r)
    c=Image.new('RGB',(w,layout.height))
    heads=[layout.draw(c,text,_font,'white',role=role)[0] for text,role in [('SOLFA    /    4 : 1  소개팅','label'),('단점부터 말한 소개팅','title'),('마지막에 건넨 한마디','accent')]]
    self.assertLess(heads[0][3],heads[1][1]);self.assertLess(heads[1][3],heads[2][1])
    self.assertEqual(layout.top-heads[-1][3],layout.gap)
    for text in ('짧은 대사','그때 외모에 대한\n얘기를 들었어요'):
     boxes=layout.draw(c,text,_font,'white')
     self.assertEqual(boxes[0][1]-layout.bottom,layout.gap)
     for x,y,x2,y2 in boxes+heads:
      self.assertLessEqual(abs(x+x2-w),1)
      self.assertLessEqual(x2,w*(1-r))
      self.assertLessEqual(y2,layout.safe_bottom)
 def test_long(self):
  with self.assertRaises(ValueError):balanced_lines('a'*30,len,9)
 def test_render(self):
  for w in (540,720,1080):
   image=render_caption_image('가장 비슷하셨어서',w,w*16//9,portrait=True,safe=dict(top=.12,bottom=.26,left=.05,right=.16))
   x,y,x2,y2=image.getchannel('A').getbbox()
   self.assertLessEqual(abs(x+x2-w),5)
   self.assertLess(y2,image.height*.74)
   self.assertLessEqual(x2,w*.84)
 def test_legacy(self):
  image=render_caption_image("오늘 밤 우리는 아무도 모르는 길을 따라 끝까지 걸어가기로 했다 정말로아주아주아주아주아주긴단어",1080,1920,portrait=True)
  x,y,x2,y2=image.getchannel('A').getbbox()
  self.assertGreaterEqual(y,1920*.4)
  self.assertLessEqual(y2,1920*.8)
