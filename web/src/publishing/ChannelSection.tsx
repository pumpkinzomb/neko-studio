import {useState} from 'react';
import {useI18n} from '../LocaleContext';
import {StudioSelect} from '../StudioSelect';
import {PublishPanel} from './PublishPanel';

export function ChannelSection({projects,initial}:{projects:{id:string;title:string}[];initial:string}){
  const ko=useI18n().locale==='ko';
  const [upload,setUpload]=useState(false);
  const [selected,select]=useState(initial);
  const project=projects.find(p=>p.id===selected);
  return <div className="social-view">
    <div className="social-content">
      <div className="social-tabs" role="group" aria-label={ko?'소셜 채널':'Social channels'}>
        <button aria-pressed={!upload} onClick={()=>setUpload(false)}>{ko?'채널과 실적':'Channels & insights'}</button>
        <button aria-pressed={upload} onClick={()=>setUpload(true)}>{ko?'프로젝트 업로드':'Upload a project'}</button>
      </div>
      {!upload?<section className="channel-settings">
        <p>{ko?'채널을 연결하고 최근 영상의 실적을 확인하세요. 연결만으로 게시되지는 않아요.':'Connect a channel and review recent videos. Connecting never publishes anything.'}</p>
        <PublishPanel title="" settings/>
      </section>:<section>
        <label className="social-project">{ko?'프로젝트':'Project'}
          <StudioSelect value={project?.id??''} onChange={e=>select(e.target.value)}>
            <option value="">{ko?'프로젝트 선택':'Choose a project'}</option>
            {projects.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
          </StudioSelect>
        </label>
        {project&&<PublishPanel key={project.id} projectId={project.id} title={project.title}/>}
      </section>}
    </div>
  </div>
}
