import {useLayoutEffect, useRef, useState} from 'react';
import {ArrowRight, Film, Images, Replace} from 'lucide-react';
import {ReferenceStatus, ReferenceTray} from './direction/ReferenceTray';
import {useShotReferences} from './direction/useShotReferences';
import {bindingReplace, fileName, resolveReferences, supportsMotionReferences} from './direction/references';
import {directionText, type DirectionKey} from './direction/messages';
import {useI18n} from './LocaleContext';
import {traceTime,type Words} from './PlanningGraph';
import type {Segment} from './CutBoard';

export type ReferenceShot = {id:string; title:string; number:number; thumbnail?:string};

export function GenerationGraph({projectId, shots, shotId, onShot, onCut, cuts, onEdit, t}: {
  projectId:string; shots:ReferenceShot[]; shotId?:string; onShot:(id?:string)=>void; onCut:(id:string)=>void;
  cuts:(id:string)=>Segment[]; onEdit?:(id:string,generation?:boolean)=>void; t:Words;
}) {
  const {locale} = useI18n();
  const labels = directionText(locale);
  const refs = useShotReferences(projectId,undefined,shots.map(row=>row.id),true);
  const {tray, files} = refs;
  const [path,setPath] = useState('');
  const [to,setTo] = useState('');
  const [chosen,setChosen] = useState<string[]>([]);
  const [updated,setUpdated] = useState<{from:string;to:string;ids:string[];skipped:number}>();
  const details = useRef<HTMLElement>(null);
  const follow = useRef(false);
  const bindings = refs.readShots(shots.map(shot=>shot.id));
  const unknown=shots.filter(shot=>!bindings.has(shot.id));
  const shot = shots.find(row=>row.id===shotId);
  const selected = tray.assets.find(asset=>asset.path===path);
  const using = shots.filter(row=>bindings.get(row.id)?.includes(path));
  const candidates = using.filter(row=>!bindings.get(row.id)?.includes(to));
  const validTo = files.status==='ready' && to!==path && files.images?.has(to) && tray.assets.some(asset=>asset.path===to);
  const intended = chosen.filter(id=>candidates.some(row=>row.id===id));
  const describe = (row:ReferenceShot) => t('샷 ','Shot ') + row.number + ' · ' + row.title;
  const status = (value:string) => labels(`refs.status.${value}` as DirectionKey);
  useLayoutEffect(()=>{
    if(follow.current){follow.current=false;details.current?.focus();}
  },[path,shotId]);
  function pickImage(next:string) {
    if(next===path&&!shot){details.current?.focus();return;}
    follow.current=true;
    setPath(next);setTo('');setChosen([]);setUpdated(undefined);onShot();
  }
  function pickShot(id:string) {
    if(id===shotId&&!path){details.current?.focus();return;}
    follow.current=true;
    setPath('');setTo('');setChosen([]);setUpdated(undefined);onShot(id);
  }
  async function applyReplacement(){
    if(!validTo||!selected||!intended.length)return;
    const ids = await refs.replaceForShots(intended,path,to);
    setUpdated(prior=>({from:path,to,ids:[...new Set([...(prior?.from===path&&prior.to===to?prior.ids:[]),...ids])],skipped:intended.length-ids.length}));
    setChosen(intended.filter(id=>!ids.includes(id)));
  }

  if(!refs.scoped)return <section className="trace-view"><h3>{t('생성 참조','Generation references')}</h3>
    <p>{t('프로젝트를 열면 등록 이미지와 샷 연결을 볼 수 있어요.','Open a project to inspect registered images and shot bindings.')}</p></section>;

  return <section className="trace-view" aria-label={t('생성 참조 그래프','Generation reference graph')}>
    <header className="trace-heading"><h3>{t('생성 참조','Generation references')}</h3>
      <small>{t('등록 이미지와 샷 연결은 프로젝트에 저장됩니다.',
        'Registered images and shot bindings are saved in the project.')}</small></header>
    <ReferenceStatus refs={refs}/>
    {refs.storageReady && <div className="trace-layout">
      <nav aria-label={t('생성 참조 노드','Generation reference nodes')}>
        <h4>{t('등록 이미지','Registered images')} · {tray.assets.length}</h4>
        <ul className="trace-nodes">
          {tray.assets.map(asset=><li key={asset.path}><button type="button" aria-pressed={!shot&&selected?.path===asset.path}
            onClick={()=>pickImage(asset.path)}>{files.images?.has(asset.path) ? <img src={files.images.get(asset.path)} alt="" loading="lazy"/> : <Images size={15} aria-hidden/>}
            <span>{fileName(asset.path)}<small>{labels(`refs.kind.${asset.kind}`)} · {shots.filter(row=>bindings.get(row.id)?.includes(asset.path)).length} {t('샷','shots')}</small></span></button></li>)}
        </ul>
        {!tray.assets.length && <p>{t('등록된 이미지가 없습니다.','No registered images.')}</p>}
        <details className="trace-shot-index"><summary>{t('제작 샷','Production shots')} · {shots.length}</summary>
          {shots.length ? <ul className="trace-nodes">{shots.map(row=><li key={row.id}>
            <button type="button" aria-pressed={shot?.id===row.id} onClick={()=>pickShot(row.id)}>
              {row.thumbnail ? <img src={row.thumbnail} alt="" loading="lazy"/> : <Film size={15} aria-hidden/>}
              <span>{describe(row)}</span>
            </button></li>)}</ul> : <p>{t('저장된 제작 샷이 없습니다.','No saved production shots.')}</p>}
        </details>
      </nav>
      <section className="trace-detail" tabIndex={-1} ref={details} aria-label={t('선택한 참조의 연결','Selected reference connections')}>
        {shot ? <>
          <h4>{describe(shot)}</h4>
          {shot.thumbnail && <img className="trace-preview" src={shot.thumbnail} alt=""/>}
          <h5>{t('이 샷의 이미지 연결','Image bindings for this shot')}</h5>
          {resolveReferences(bindings.get(shot.id)??[],tray,files.images).map(ref=>
            <div className="trace-edge" key={ref.path}><ArrowRight size={15} aria-hidden/><div>
              {ref.asset ? <button type="button" className="trace-link" onClick={()=>pickImage(ref.path)}>{ref.name}</button> : <strong>{ref.name}</strong>}
              {ref.status!=='ok' && <small>{status(ref.status)}</small>}
            </div></div>)}
          {!bindings.has(shot.id) ? <p role="alert">{t('이 샷의 연결을 읽지 못했습니다.','Could not read this shot’s bindings.')}</p> :
            !bindings.get(shot.id)?.length && <p>{t('연결된 이미지 없음','No linked images')}</p>}
          {cuts(shot.id).map(row=><button key={row.clip_id} type="button" onClick={()=>onCut(row.clip_id)}>
            {traceTime(row.out_ms)} · {row.name||t('편집 컷','Edit cut')}</button>)}
          {!cuts(shot.id).length&&<small>{t('이 샷의 결과를 사용한 서버 컷 미확인','No verified saved cut uses this shot’s result')}</small>}
          {onEdit && bindings.has(shot.id) && <button type="button" onClick={()=>onEdit(shot.id)}>{t('샷 편집','Edit shot')}</button>}
        </> : selected ? <>
          <small>{labels(`refs.kind.${selected.kind}`)}</small>
          <h4>{fileName(path)}</h4>
          {selected.note && <p>{selected.note}</p>}
          {files.images?.has(path) ? <img className="trace-preview" src={files.images.get(path)} alt=""/> :
            <small>{status(files.status==='ready'?'missing':'unknown')}</small>}
          <h5>{t('연결된 샷','Linked shots')} · {using.length}</h5>
          {using.map(row=><div className="trace-edge" key={row.id}><ArrowRight size={15} aria-hidden/>
            <button type="button" className="trace-link" onClick={()=>pickShot(row.id)}>{describe(row)}</button></div>)}
          {!!unknown.length&&<p role="status">{t(`${unknown.length}개 샷의 연결을 읽지 못해 영향 범위가 일부 미확인입니다.`,
            `Impact is incomplete. Could not read bindings for ${unknown.length} shots.`)}</p>}
          {!using.length && !unknown.length && <p>{t('이 이미지를 연결한 제작 샷이 없습니다.','No production shot binds this image.')}</p>}
          {!!using.length && <fieldset className="trace-replacement" disabled={refs.busy||!!refs.missing.length}><legend><Replace size={15} aria-hidden/>{t('연결 이미지 교체','Replace linked image')}</legend>
            <label>{t('교체할 등록 이미지','Replacement image')}
              <select value={to} onChange={event=>{setTo(event.target.value);setChosen([]);setUpdated(undefined);}}>
                <option value="">{t('이미지 선택','Choose an image')}</option>
                {tray.assets.filter(asset=>asset.path!==path).map(asset=><option key={asset.path} value={asset.path}
                  disabled={files.status!=='ready'||!files.images?.has(asset.path)}>{fileName(asset.path)}</option>)}
              </select>
            </label>
            {validTo && <><img className="trace-preview" src={files.images?.get(to)} alt=""/>
              <p>{t('교체할 샷을 선택하세요.','Select the shots to update.')}</p>
              {using.map(row=>{
                const binding=bindings.get(row.id)??[];
                const duplicate=binding.includes(to);
                const supported=supportsMotionReferences(resolveReferences(bindingReplace(binding,path,to),tray,files.images));
                return <label className="trace-check" key={row.id}><input type="checkbox" disabled={duplicate} checked={chosen.includes(row.id)&&!duplicate}
                  onChange={event=>setChosen(ids=>event.target.checked?[...ids,row.id]:ids.filter(id=>id!==row.id))}/>
                  <span>{describe(row)}{duplicate ? <small>{t('이미 연결된 이미지','Image already linked')}</small> :
                    !supported && <small>{t('현재 참조 구성은 영상 생성에 미지원','Current reference set is unsupported for generation')}</small>}</span></label>;
              })}
              <button className="trace-primary" type="button" disabled={!intended.length} onClick={applyReplacement}>
                {t(`선택한 ${intended.length}개 샷의 연결 교체`,`Replace in ${intended.length} selected shots`)}
              </button>
              <small>{t('연결만 교체합니다. 생성은 샷마다 기존 비용 검토와 승인이 필요합니다.',
                'Updates bindings only. Generation uses the existing price review and approval for each shot.')}</small></>}
          </fieldset>}
          {updated?.from===path && <div className="trace-receipt">
            <p role="status">{t(`${updated.ids.length}개 샷 연결 교체 완료`,`Updated ${updated.ids.length} shot bindings`)}
              {!!updated.skipped && t(` · ${updated.skipped}개는 연결 변경 또는 저장 실패로 건너뜀`,` · ${updated.skipped} skipped because the binding changed or saving failed`)}</p>
            {updated.ids.map(id=>{
              const row=shots.find(shot=>shot.id===id);
              const binding=bindings.get(id)??[];
              if(!row||!binding.includes(updated.to)||binding.includes(updated.from))return null;
              const supported=files.status==='ready'&&supportsMotionReferences(resolveReferences(binding,tray,files.images));
              return <div className="trace-edge" key={id}><Film size={15} aria-hidden/><div>
                <strong>{describe(row)}</strong>
                {supported&&onEdit&&!refs.busy&&!refs.missing.length ? <button type="button" onClick={()=>onEdit(id,true)}>{t('재생성 검토 열기','Open regeneration review')}</button> :
                  <small>{supported ? t('샷 생성 화면을 열 수 없습니다.','Shot generation is unavailable here.') :
                    t('현재 연결 상태나 파일 형식으로는 생성할 수 없습니다.','Current bindings or file formats do not support generation.')}</small>}
              </div></div>;
            })}
          </div>}
        </> : <p>{t('이미지 또는 샷을 선택해 연결을 확인하세요.','Select an image or shot to inspect its connections.')}</p>}
      </section>
    </div>}
    <details className="trace-register"><summary>{t('참조 이미지 등록 및 관리','Register and manage reference images')}</summary>
      <ReferenceTray refs={refs} inShot={false} registrationOnly/>
    </details>
  </section>;
}
