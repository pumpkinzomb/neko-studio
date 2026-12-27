import {PublishError} from './shared.mjs';

export const changed=()=>new PublishError(409,'connectionChanged','Select and review the destination again.');

// Keep legacy single-grant records readable. Multi-account records have no
// implicit active destination: each panel carries its own opaque binding.
export function destinations({account,now}) {
  const storage=key=>key==='tiktok'&&account?.tiktokSandbox?'tiktokSandbox':key;
  function all(session,key) {
    const saved=session?.tokens[storage(key)];
    return !saved?[]:Array.isArray(saved)?saved:[saved];
  }

  function commit(session,key,items,explicit=false) {
    const slot=storage(key),prev=session.tokens[slot];
    if(!items.length)delete session.tokens[slot];
    else session.tokens[slot]=items.length===1&&!explicit&&!Array.isArray(prev)?items[0]:items;
    try { account?.save(); }
    catch(error){
      if(prev)session.tokens[slot]=prev;
      else delete session.tokens[slot];
      throw error;
    }
  }

  function expire(session,key,entry) {
    const list=all(session,key);
    if(!entry || entry.reconnect || !list.includes(entry))return;
    // Drop credentials, retaining only what's needed to identify the reconnect target.
    const {accountId,binding,label,analytics}=entry;
    commit(session,key,list.map(t=>t===entry?{accountId,binding,label,analytics,reconnect:true}:t));
  }

  function find(session,key,binding) {
    const list=all(session,key);
    if(binding!==undefined){
      if(typeof binding!=='string'||!binding)throw changed();
      const item=list.find(t=>t.binding===binding);
      if(!item)throw changed();
      return item;
    }
    // Legacy clients cannot safely identify one of multiple destinations.
    if(list.length>1||Array.isArray(session?.tokens[storage(key)]))throw changed();
    return list[0];
  }

  function live(session,key,binding) {
    const entry=find(session,key,binding);
    if(!entry||entry.reconnect)return null;
    if(!Number.isFinite(entry.expiresAt)||entry.expiresAt<=now()){
      expire(session,key,entry);
      return null;
    }
    return entry;
  }

  function status(session,key) {
    for(const row of all(session,key)){
      if(!row.reconnect&&(!Number.isFinite(row.expiresAt)||row.expiresAt<=now()))expire(session,key,row);
    }
    const list=all(session,key);
    const accounts=list.filter(t=>t.binding).map(t=>({
      binding:t.binding,label:t.label||'',connected:!t.reconnect,
      ...(t.analytics?{analytics:true}:{}),
      ...(t.reconnect?{reconnect:true}:{expiresAt:t.expiresAt}),
    }));
    const single=list.length===1?accounts[0]:null;
    return {accounts,...(key==='tiktok'&&account?.tiktokSandbox?{sandbox:true}:{}),...(single?.connected?single:
      {connected:false,...(list.length===1&&list[0].reconnect?{reconnect:true}:{})})};
  }

  function prepare(session,key,body) {
    const mode=body.mode===undefined?'legacy':body.mode;
    if(body.mode!==undefined && !['add','reconnect'].includes(mode))throw changed();
    if(mode==='reconnect'){
      if(!body.binding)throw changed();
      const target=find(session,key,body.binding);
      if(!target?.accountId)throw changed();
      return {mode,targetId:target.accountId,previousBinding:target.binding};
    }
    if(body.binding!==undefined||mode==='legacy'&&Array.isArray(session.tokens[storage(key)]))throw changed();
    return {mode};
  }

  function attach(session,key,pending,token) {
    if(!token.accountId||!token.label||!token.binding)throw changed();
    const list=all(session,key).filter(t=>t.accountId);
    const index=list.findIndex(t=>t.accountId===token.accountId);
    if(pending.mode==='reconnect'&&(index<0||pending.targetId!==token.accountId||
      list[index].binding!==pending.previousBinding))throw changed();
    if(pending.mode==='legacy'){
      if(list.length>1)throw changed();
      commit(session,key,[token]);
    } else {
      if(index<0)list.push(token);
      else list[index]=token;
      commit(session,key,list,true);
    }
  }

  function detach(session,key,binding) {
    const token=find(session,key,binding);
    const others=all(session,key).filter(t=>t!==token);
    if(token)commit(session,key,others);
    // A provider revoke may cover sibling grants. Do not revoke them with this one.
    return {token,revoke:!!token?.accessToken&&!others.length};
  }
  return {live,status,prepare,attach,detach,expire};
}
