import {describe,expect,it,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ChannelManager,type ChannelManagerProps} from './ChannelManager';
import {targetStatus} from './channelAccounts';
import {channelView,isLocalStudio,publishTranslator,trustedStudioUrl,type ChannelStatus} from './publishCore';

const off=(reason:string):ChannelStatus=>({available:false,connected:false,maxBytes:1,reason});
const ready:ChannelStatus={available:true,connected:false,maxBytes:1};
const connected:ChannelStatus={...ready,connected:true,binding:'b1',label:'네코 극장',expiresAt:Date.now()+3600000};
vi.stubGlobal('location',{origin:'http://localhost:4174',protocol:'http:',hostname:'localhost'});
const none=()=>undefined;
function html(youtube:ChannelStatus|'loading'|'error',props:Partial<ChannelManagerProps>={}){
  const status=typeof youtube==='string'?youtube:{channels:{youtube,instagram:ready,tiktok:props.channel==='tiktok'?youtube:off('notConfigured')}};
  return renderToStaticMarkup(<ChannelManager ko status={status} channel="youtube" onChannel={none} onSelect={none} failed={[]} lapsed={[]} checkFailed={false} checked={false}
    busy={false} agreed={false} analytics={false} onAnalytics={none} onConnect={none} onVerify={none} onDisconnect={none}
    onRefresh={none} onInvalid={none} storageNote="" local={false} {...props}/>);
}
const signIn=(markup:string)=>markup.match(/<button[^>]*>(?:(?!<\/button>).)*로 로그인<\/span><\/button>/)?.[0]??'';

describe('channel states',()=>{
  it('asks to reconnect only with evidence',()=>{
    expect(channelView(ready)).toBe('ready');
    expect(channelView({...ready,reconnect:false})).toBe('ready');
    expect(channelView({...ready,reconnect:true})).toBe('reconnect');
    expect(channelView(ready,true)).toBe('reconnect');
    expect(channelView(connected)).toBe('connected');
    expect(channelView(connected,true)).toBe('reconnect');
    expect(channelView({...connected,label:undefined})).toBe('reconnect');
    expect(channelView({...off('notConfigured'),reconnect:true})).toBe('unavailable');
  });
  it('links to another Studio address only when it is a web address',()=>{
    expect(channelView({...off('originMismatch'),openAt:'http://127.0.0.1:4173'})).toBe('moved');
    expect(channelView({...off('originMismatch'),openAt:'javascript:alert(1)'})).toBe('unavailable');
    expect(trustedStudioUrl('https://studio.example.com/x?y')).toBe('https://studio.example.com');
  });
});

describe('channel settings',()=>{
  it('gives creators a manual route and keeps operator terms away from public addresses',()=>{
    for(const reason of ['notConfigured','redirectInvalid','httpsRedirectRequired']){
      const page=html(off(reason));
      expect(page).toContain('직접 올리는 방법');
      expect(page).toContain('https://studio.youtube.com/');
      expect(page).not.toMatch(/VIMAX_|NEKO_|OAuth|README|callback|서버/);
      expect(signIn(page)).toBe('');
      const local=html(off(reason),{local:true});
      expect(local).toContain('<details class="channel-admin">');
      expect(local).toContain('VIMAX_YOUTUBE_CLIENT_ID');
    }
    expect(publishTranslator('ko')('reason.notConfigured')).not.toMatch(/README|OAuth|서버/);
    expect(publishTranslator('en')('reason.redirectInvalid')).not.toMatch(/README|OAuth|server/);
    expect(isLocalStudio('me.localhost')).toBe(true);
    expect(isLocalStudio('localhost.example.com')).toBe(false);
  });
  it('leads with one connect action and gates actual Google sign-in on consent',()=>{
    const page=html(ready);
    expect(page).toContain('유튜브 연결');
    expect(page).not.toContain('시청 유지율도 조회하기');
    expect(page).not.toContain('영상 업로드');
    expect(signIn(page)).toBe('');
    const expired={...ready,reconnect:true};
    expect(html(expired)).toContain('설정에서 YouTube 약관 확인');
    expect(html(expired)).not.toContain('위 약관에 동의합니다');
    expect(html(expired,{agreed:true})).not.toContain('설정에서 YouTube 약관 확인');
    expect(signIn(html(expired))).toContain('disabled=""');
    expect(signIn(html(expired,{agreed:true}))).not.toContain('disabled');
    expect(html(ready,{channel:'instagram'})).toContain('인스타그램 연결');
  });
  it('shows the account and results first once connected, with refused access as optional',()=>{
    const page=html(connected);
    expect(page.indexOf('네코 극장')).toBeLessThan(page.indexOf('최근 영상 실적 보기'));
    expect(page.indexOf('최근 영상 실적 보기')).toBeLessThan(page.indexOf('연결 해제'));
    expect(page).toContain('시청 유지율 · 허용 안 함 (선택)');
    expect(html({...connected,analytics:true})).not.toContain('권한 추가');
    const tiktok=html(connected,{channel:'tiktok'});
    expect(tiktok).toContain('공개 영상 실적 · 허용 안 함 (선택)');
    expect(tiktok).not.toContain('최근 영상 실적 보기');
  });
  it('offers sign-in after expiry and a retry after a failed status read',()=>{
    expect(html({...ready,reconnect:true})).toContain('유튜브에 다시 로그인해 주세요');
    expect(html(connected,{checkFailed:true})).toContain('다시 확인');
    const failed=html('error');
    expect(failed).toContain('다시 확인');
    expect(failed).not.toContain('로그인해 주세요');
  });
  it('keeps one tab in the keyboard order',()=>{
    const tabs=html(ready).match(/<button[^>]*role="tab"[^>]*>/g)!;
    expect(tabs.map(tab=>tab.includes('tabindex="0"'))).toEqual([true,false,false]);
  });
});

describe('several accounts',()=>{
  const twins:ChannelStatus={...ready,accounts:[
    {binding:'aa11',label:'네코 극장',connected:true},{binding:'bb22',label:'네코 극장',connected:false,reconnect:true}]};
  it('lists accounts without choosing one, and hides adding on older servers',()=>{
    const page=html(twins,{current:targetStatus(twins,{ask:true})});
    expect(page).toContain('네코 극장 #aa11');
    expect(page).toContain('네코 극장 #bb22');
    expect(page).toContain('계정 추가');
    expect(page).not.toContain('checked=""');
    expect(page).not.toMatch(/최근 영상 실적 보기|연결 해제/);
    expect(html(connected)).not.toContain('계정 추가');
  });
  it('shows only the chosen account, and lets an expired one be renewed or removed',()=>{
    const first=html(twins,{current:targetStatus(twins,{binding:'aa11',ask:true})});
    expect(first.match(/checked=""/g)).toHaveLength(1);
    expect(first).toContain('최근 영상 실적 보기');
    const expired=html(twins,{current:targetStatus(twins,{binding:'bb22',ask:true})});
    expect(expired).toContain('네코 극장 #bb22 · 다시 로그인해 주세요');
    expect(expired).toContain('연결 해제');
    expect(expired).not.toContain('최근 영상 실적 보기');
  });
  it('mentions the TikTok test environment only when the server says so',()=>{
    expect(html({...ready,sandbox:true},{channel:'tiktok'})).toContain('TikTok 테스트 환경');
    expect(html(ready,{channel:'tiktok'})).not.toContain('테스트 환경');
    expect(html({...ready,sandbox:true})).not.toContain('테스트 환경');
  });
});
