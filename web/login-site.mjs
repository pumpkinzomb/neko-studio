// Where the Google landing lives and how its cookies look.
// Production: https://<domain> with __Host-/Secure cookies.
// Local: http://localhost:<port>. Browsers drop
// __Host- and Secure cookies on plain http in some engines, so local cookies are host-only Lax.
export function loginSite({domain='',port}={}){
  if(domain)return {secure:true,root:domain,origin:'https://'+domain,
    cookie:name=>'__Host-'+name,attrs:'; Path=/; Secure; HttpOnly'};
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('Local login needs the listening port');
  const root='localhost:'+port;
  return {secure:false,root,origin:'http://'+root,
    cookie:name=>name,attrs:'; Path=/; HttpOnly'};
}

export const isLoopbackHost=host=>/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(host||'');
export const isLoopbackAddress=address=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address||'');

// The dev sign-in opens a local workspace without any credential. It only exists on a
// loopback-bound server with no public domain; asking for it anywhere else stops startup.
export function devLoginEnabled({domain='',env={},listenHost}){
  if(env.NEKO_DEV_LOGIN===undefined||env.NEKO_DEV_LOGIN===''||env.NEKO_DEV_LOGIN==='0')return false;
  if(env.NEKO_DEV_LOGIN!=='1')throw Error('NEKO_DEV_LOGIN must be 1 or unset');
  if(domain)throw Error('NEKO_DEV_LOGIN cannot be used with NEKO_DOMAIN');
  if(!isLoopbackHost(listenHost))throw Error('NEKO_DEV_LOGIN needs a loopback listen address');
  return true;
}

// Who may sign in with a verified provider account.
// Official Studio is public. Every other host, and local runs, keep the invitation list.
// NEKO_LOGIN_ACCESS=public|invited is the one explicit switch and always wins. On the official domain a leftover
// NEKO_LOGIN_EMAILS or NEKO_GOOGLE_HD (required by earlier releases) does not restrict sign-in by itself.
export const PUBLIC_DOMAIN='nekostudio.app';
export function loginAccess({domain='',env={}}={}){
  const mode=env.NEKO_LOGIN_ACCESS||(domain===PUBLIC_DOMAIN?'public':'invited');
  if(!['public','invited'].includes(mode))throw Error('NEKO_LOGIN_ACCESS must be public or invited');
  const invited=new Set((env.NEKO_LOGIN_EMAILS||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean));
  return {open:mode==='public',invited,allows:email=>mode==='public'||invited.has(email.toLowerCase())};
}
