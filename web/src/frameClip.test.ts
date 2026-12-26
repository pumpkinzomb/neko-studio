import {readFileSync} from 'node:fs'
import {expect,test} from 'vitest'

// A zoomed clip is larger than the frame. With overflow:hidden the frame could still be scrolled (focus,
// scrollIntoView), which moved the picture and its captions half a frame up. clip cannot be scrolled.
test('the preview frame cannot be scrolled by its zoomed picture',()=>{
 const css=readFileSync(new URL('./manual.css',import.meta.url),'utf8')
 const rule=css.match(/\.m-frame\{[^}]*\}/)?.[0]??''
 expect(rule).toMatch(/overflow:hidden;overflow:clip\}$/)
})
