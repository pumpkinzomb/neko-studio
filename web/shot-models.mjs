// What Studio offers for shot generation. The server checks requests and the editor shows limits from this one table.
export const shotModels={
 seedance:{name:'Seedance 2.5',model:'dreamina-seedance-2-5-260628',max:30},
 magi:{name:'MAGI-2',model:'magi-2',max:30}
};
// A BytePlus endpoint ID does not say which model it runs, so Studio neither names a version nor
// goes past the 15 seconds that Seedance 2.0 endpoints accept.
const ENDPOINT={name:'Seedance',max:15};
export function shotModel(provider,endpoint){
 const known=shotModels[provider];
 return provider==='seedance'&&endpoint?{...known,...ENDPOINT,model:endpoint}:known;
}
