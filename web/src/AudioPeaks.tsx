export function AudioPeaks({enabled,ko,change,disabled=false}:{
 enabled:boolean;ko:boolean;change:(value:boolean)=>void;disabled?:boolean;
}){
 return <section className="nle-group mix-peaks">
  <label className="m-check"><input type="checkbox" disabled={disabled} checked={enabled}
    onChange={e=>change(e.target.checked)}/>{ko?'피크 노멀라이즈':'Normalize peaks'} · −1 dBTP</label>
  <small>{ko?'내보낼 때 전체 믹스에 적용해요. 타임라인의 클립 볼륨은 바뀌지 않아요.':'Applies to the full mix at export. Clip levels on the timeline stay unchanged.'}</small>
  {enabled&&<small>{ko?'최대 +12 dB · 원본 유지':'Maximum boost: +12 dB · Originals unchanged'}</small>}
 </section>
}
