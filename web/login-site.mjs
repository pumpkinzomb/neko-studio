// Where the Google landing lives and how its cookies look.
// Production: https://<domain> with <account>.<domain> hosts and __Host-/Secure cookies.
// Local: http://localhost:<port> with <account>.localhost:<port> hosts. Browsers drop
// __Host- and Secure cookies on plain http in some engines, so local cookies are host-only Lax.
export function loginSite({domain='',port}={}){
  if(domain)return {secure:true,root:domain,origin:'https://'+domain,account:name=>name+'.'+domain,
    cookie:name=>'__Host-'+name,attrs:'; Path=/; Secure; HttpOnly'};
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('Local login needs the listening port');
  const root='localhost:'+port;
  return {secure:false,root,origin:'http://'+root,account:name=>name+'.'+root,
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
