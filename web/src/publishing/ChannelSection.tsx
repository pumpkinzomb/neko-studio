import {useI18n} from '../LocaleContext';
import {PublishPanel} from './PublishPanel';

/** Settings → Connected channels. App focuses this section by its id. */
export function ChannelSection() {
  const ko=useI18n().locale==='ko';
  return <section id="studio-channels" tabIndex={-1} aria-labelledby="studio-channels-title" className="config-section channel-settings">
    <header><h2 id="studio-channels-title">{ko?'채널 연결':'Connected channels'}</h2>
      <p>{ko?'내 채널로 로그인해 영상을 올리고 실적을 확인하세요. 자동으로 게시되는 일은 없어요.':'Sign in to upload videos and check their stats. Nothing is ever posted automatically.'}</p>
    </header>
    <PublishPanel title="" settings/>
  </section>;
}
