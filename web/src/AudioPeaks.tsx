export function AudioPeaks({enabled,ko,change,disabled=false}:{
 enabled:boolean;ko:boolean;change:(value:boolean)=>void;disabled?:boolean;
}){
 return <section className="nle-group mix-peaks">
  <label className="m-check"><input type="checkbox" disabled={disabled} checked={enabled}
    onChange={e=>change(e.target.checked)}/>{ko?'피크 노멀라이즈':'Normalize peaks'} · −1 dBTP</label>
  <small>{ko?'빨간 파형 끝은 소스 볼륨이 0 dBFS를 넘는 부분이에요.':'Red tips indicate source peaks above 0 dBFS.'}</small>
  {enabled&&<small>{ko?'렌더할 때 전체 믹스를 조절해요. 최대 +12 dB. 원본은 그대로예요.':'Applied to the rendered mix only. Maximum boost: +12 dB. Originals stay unchanged.'}</small>}
 </section>
}
