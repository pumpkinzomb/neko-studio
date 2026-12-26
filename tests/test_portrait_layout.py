import unittest
from PIL import Image
from agent_runtime.portrait_layout import InterviewLayout,balanced_lines
from agent_runtime.cut_render import _font,render_caption_image
from agent_runtime.social_frame import social_layer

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
 def test_words_stay_whole(self):
  text='오늘은 임산부 이야기를 해볼게요 정말로'
  for limit in range(6,22):
   try:lines=balanced_lines(text,len,limit)
   except ValueError:continue
   self.assertEqual(' '.join(lines),text)
   self.assertLessEqual(max(map(len,lines)),limit)
  # A two-line split by letter used to win over three whole-word lines.
  self.assertEqual(balanced_lines('가나다 라마바사아 자차카타',len,8),['가나다','라마바사아','자차카타'])
  self.assertEqual(balanced_lines('해줘~ 100%라고',len,6),['해줘~','100%라고'])
 def test_only_a_word_wider_than_a_line_breaks(self):
  self.assertEqual(balanced_lines('나 '+'가'*12,len,8),['나','가'*8,'가'*4])
 def test_written_breaks_stay(self):
  self.assertEqual(balanced_lines('임산부,\n심신 약자는 안 돼요',len,30),['임산부,','심신 약자는 안 돼요'])
  self.assertEqual(balanced_lines('하나\n둘\n셋',len,30),['하나','둘','셋'])
  with self.assertRaises(ValueError):balanced_lines('하나\n둘\n셋\n넷',len,30)
 def test_plain_caption_has_the_recipe_size(self):
  look=dict(safe=dict(top=.05,bottom=.05,left=.04,right=.04))
  for mode,size in (('dialogue',38),('emphasis',54),('aside',33)):
   plain,sized=[social_layer((960,540),look,'임산부 이야기',_font,(mode,'lower'),typography=t) for t in (None,dict(size=size,shadow=False))]
   self.assertEqual(plain.tobytes(),sized.tobytes())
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
