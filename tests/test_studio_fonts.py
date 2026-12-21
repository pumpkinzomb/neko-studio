from pathlib import Path
import pytest
from agent_runtime.social_frame import (STUDIO_FONTS, styled_font, style_options,
                                        inline_runs, social_layer, missing_syllable)


@pytest.mark.parametrize('face', STUDIO_FONTS)
def test_shared_caption_fonts(face):
    style = style_options({'face': face, 'size': 45})
    font = styled_font(None, 40, style)
    path = Path(font.path)
    assert path.with_name('OFL.txt').is_file()
    css = (path.parents[3] / 'src/studioFonts.css').read_text()
    assert '/fonts/' + face + '/' + path.name in css
    safe = dict.fromkeys(('left','right','top','bottom'), .05)
    layer = social_layer((640,360), {'safe':safe}, '다시, 한 번 더 힣', None, typography=style)
    assert layer.getbbox()


def test_fallback_keeps_the_surrounding_type_and_marks():
    style = {'face':'gaegu','marks':{'text':'가힣나','runs':[{'from':1,'to':2,'ink':'#ffaa00'}]}}
    assert missing_syllable('gaegu', '힣')
    assert not missing_syllable('gaegu', '가')
    f = styled_font(None, 40, style)
    runs = inline_runs('가힣나','가힣나',0,style,f)
    assert [Path(r[1].path).parent.name for r in runs] == ['gaegu','gowundodum','gaegu']
    assert runs[1][2] == '#ffaa00'
    with pytest.raises(ValueError):
        style_options({'face':'../outside'})
