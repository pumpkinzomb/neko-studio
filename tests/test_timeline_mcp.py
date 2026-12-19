import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

try:
    from mcp import Client
    from mcp.client.stdio import StdioServerParameters
except ImportError:
    Client = None

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipIf(Client is None, 'MCP extra not installed')
class TimelineMCP(unittest.IsolatedAsyncioTestCase):
    async def test_shared_timeline(self):
        with tempfile.TemporaryDirectory() as home:
            def run(js):
                result = subprocess.run(
                    ['node','--input-type=module','-e',
                     'import {createEditStore} from '+json.dumps((ROOT/'web/edit-store.mjs').as_uri())+';'
                     'const db=createEditStore(process.cwd(),"timeline");'+js+';db.close()'],
                    cwd=home,capture_output=True,check=True)
                return result.stdout.decode()
            run("""db.save('demo',0,{version:1,heading:'First',
              tracks:[{id:2,type:'visual'},{id:3,type:'visual',locked:true}],
              overlays:[2,3].map(lane=>({lane,path:'local/private.png',at:400,duration:1200,x:0,y:20,size:40,opacity:80})),clips:[
              {id:'c1',path:'local/private.mp4',startMs:0,durationMs:3000,cues:[
               {startMs:0,endMs:1000,text:'Hello'},{startMs:1000,endMs:2000,text:'Locked',styleLocked:true}]}]})""")
            params = StdioServerParameters(command=sys.executable, cwd=Path(home),
                args=['-B',str(ROOT/'main_timeline_mcp.py'),'--project','demo'])
            async with Client(params) as client:
                async def call(tool, **payload):
                    result = await client.call_tool(tool,payload)
                    self.assertFalse(result.is_error,result.content)
                    return result.structured_content
                self.assertEqual({t.name for t in (await client.list_tools()).tools},{'timeline_read','timeline_edit','timeline_keyframes','timeline_mask','timeline_speed','timeline_subtitles','timeline_layer_speed'})
                first = await call('timeline_read')
                self.assertEqual(first['revision'],1)
                self.assertNotIn('private.mp4',json.dumps(first))
                args = dict(revision=1,operation='caption',clip_id='c1',text='수정')
                self.assertEqual((await call('timeline_edit',**args))['status'],'confirmation_required')
                self.assertEqual((await call('timeline_edit',**args,confirmed=True,cue_index=1))['status'],'invalid')
                self.assertEqual((await call('timeline_edit',**args,confirmed=True))['revision'],2)
                self.assertEqual((await call('timeline_edit',**args,confirmed=True))['status'],'conflict')
                self.assertEqual((await call('timeline_read'))['clips'][0]['cues'][0]['text'],'수정')
                self.assertEqual((await call('timeline_edit',revision=2,operation='focus',clip_id='c1',focus_x=.7,confirmed=True))['revision'],3)
                self.assertEqual((await call('timeline_edit',revision=3,operation='title',text='제목',confirmed=True))['revision'],4)
                keys=[dict(ms=0,x=15,y=30,size=30,opacity=100,ease="smooth"),dict(ms=1000,x=85,y=70,size=60,opacity=40)]
                self.assertNotIn('private.png',json.dumps(first))
                self.assertEqual((await call('timeline_keyframes',revision=4,layer_index=0,keys=keys))['status'],'confirmation_required')
                self.assertEqual((await call('timeline_keyframes',revision=4,layer_index=1,keys=keys,confirmed=True))['status'],'invalid')
                self.assertEqual((await call('timeline_keyframes',revision=4,layer_index=0,keys=keys,confirmed=True))['revision'],5)
                self.assertEqual((await call('timeline_keyframes',revision=4,layer_index=0,keys=keys,confirmed=True))['status'],'conflict')
                self.assertEqual((await call('timeline_read'))['layers'][0]['keyframes'],keys)
                args=dict(revision=5,layer_index=0,shape='circle')
                self.assertEqual((await call('timeline_mask',**args))['status'],'confirmation_required')
                self.assertEqual((await call('timeline_mask',**args,confirmed=True,size=101))['status'],'invalid')
                self.assertEqual((await call('timeline_mask',**dict(args,layer_index=1),confirmed=True))['status'],'invalid')
                self.assertEqual((await call('timeline_mask',**args,confirmed=True))['revision'],6)
                self.assertEqual((await call('timeline_mask',**args,confirmed=True))['status'],'conflict')
                self.assertEqual((await call('timeline_read'))['layers'][0]['mask'],dict(shape='circle',size=90,feather=8))
                self.assertEqual((await call('timeline_mask',revision=6,layer_index=0,shape='off',confirmed=True))['revision'],7)
                self.assertIsNone((await call('timeline_read'))['layers'][0]['mask'])
                self.assertEqual((await call('timeline_speed',revision=7,clip_id='c1',rate=1.5,confirmed=True))['revision'],8)
                self.assertEqual((await call('timeline_read'))['clips'][0]['durationMs'],2000)
                self.assertEqual((await call('timeline_subtitles',revision=8,clip_id='c1',subtitles='00:00.000 --> 00:01.000\nHello',confirmed=True))['status'],'invalid')
                self.assertEqual((await call('timeline_mask',revision=8,layer_index=0,shape='diamond',rotation=30,cx=35,confirmed=True))['revision'],9)
                self.assertEqual((await call('timeline_read'))['layers'][0]['mask']['rotation'],30)
            final=json.loads(run("console.log(JSON.stringify(db.read('demo')))"))
            self.assertEqual(final['data']['heading'],'제목')
            self.assertEqual(final['data']['clips'][0]['focusX'],.7)
