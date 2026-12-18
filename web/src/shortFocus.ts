import {strategies} from './shortStrategy';
import type {Locale} from './i18n';

export const hooks = {
  beauty: {
    ko:['표정 · 안무','첫 프레임부터 가장 좋은 표정이나 동작을 보여준다. 시선과 손끝을 따라가고 한 동작이 끝나기 전에 자르지 않는다. 마지막 포즈를 한 박자 남긴다.'],
    en:['Performance','Open on the strongest expression or move. Follow the eyes and hands. Keep the movement intact and hold the final pose for a beat.']},
  detail: {
    ko:['숨은 디테일','첫 1초에 작은 단서 하나를 보여준다. 같은 모양이나 동작이 바뀌어 나타나는 순간만 골라 마지막에 처음의 의미를 눈으로 확인시킨다.'],
    en:['Hidden detail','Show one clue in the first second. Follow only visual echoes of that motif. End with a reveal that changes how the first frame reads.']},
  explain: {
    ko:['궁금증 · 설명','첫 화면에서 질문 하나를 던지고 새로운 사실마다 화면을 바꾼다. 핵심어 하나만 강조한다. 마지막에 답을 실제 장면으로 보여준다.'],
    en:['One question','Ask one question on the first image. Change shots as evidence changes. Emphasize one key term at a time. Show the answer in the final image.']},
  proof: {
    ko:['제품 · 변화','결과를 먼저 보여주고 같은 구도에서 전후를 비교한다. 한 가지 장점만 증명하고 제품이 기억되는 장면으로 끝낸다.'],
    en:['Product proof','Show the result first. Match the before and after framing, demonstrate a single benefit, then hold on the product.']},
};
export type Hook = keyof typeof hooks;
export function shortIdea(idea:string,hook:Hook|'',locale:Locale){
  if(!hook||!idea.trim())return idea;
  const framing=locale==='ko'?'9:16 숏폼. 초점을 하나만 유지한다. 단체는 화면을 넓히고 인물은 얼굴과 손을 보존한다.':'9:16 short. One focal point. Widen for groups, protect faces and hands.';
  return [idea.trim(),framing,hooks[hook][locale][1],strategies[hook][locale].title,strategies[hook][locale].check,'[short:'+hook+']'].join('\n');
}
