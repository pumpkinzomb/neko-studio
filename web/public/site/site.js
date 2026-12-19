(()=>{
  const root=document.documentElement;
  const read=k=>{try{return localStorage.getItem(k)}catch{return null}};
  const write=(k,v)=>{try{localStorage.setItem(k,v)}catch{}};
  const localeKey='neko-studio-locale',themeKey='vimax-web-theme';
  const pref=read(localeKey),tone=read(themeKey);
  // Single-language pages (with a hreflang twin) keep their server-rendered language; the picker opens the twin.
  const fixed=root.hasAttribute('data-lang-fixed');
  const locale=['ko','en'].includes(pref)?pref:(/^ko(?:-|$)/i.test(navigator.language)?'ko':'en');
  if(!fixed)root.lang=locale;
  root.dataset.theme=['dark','light'].includes(tone)?tone:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
  const svg=(content,cls='',n=17)=>'<svg aria-hidden="true" class="'+cls+'" width="'+n+'" height="'+n+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+content+'</svg>';
  function ready(){
    const doc=document.body.classList.contains('docs');
    const top=document.querySelector('.top');
    const world=svg('<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>');
    const down=svg('<path d="m6 9 6 6 6-6"/>','',13);
    const sun=svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>','sun',18);
    const moon=svg('<path d="M20.6 14A9 9 0 0 1 10 3.4 9 9 0 1 0 20.6 14Z"/>','moon',18);
    top.insertAdjacentHTML('beforeend','<div class="tools"><label class="lang">'+world+'<select><option value="ko">한국어</option><option value="en">English</option></select>'+down+'</label><button class="theme" type="button">'+sun+moon+'</button></div>');
    const select=top.querySelector('select'), theme=top.querySelector('button');
    function update(){
      const ko=root.lang==='ko',dark=root.dataset.theme==='dark';
      select.value=root.lang;
      select.setAttribute('aria-label',ko?'언어':'Language');
      theme.title=ko?(dark?'라이트 모드로 전환':'다크 모드로 전환'):(dark?'Switch to light mode':'Switch to dark mode');
      theme.setAttribute('aria-label',theme.title);
      // Titles and links are server-rendered for crawlers; bilingual pages carry both titles.
      const title=root.getAttribute('data-title-'+root.lang);
      if(title)document.title=title;
      const nav=document.querySelector('nav[data-links]');
      if(nav&&!fixed)nav.setAttribute('aria-label',ko?'서비스 안내':'Studio information');
      const home=top.querySelector('.home');
      if(home)home.title=ko?'메인으로 돌아가기':'Back to Studio';
    }
    const themeName=()=>root.dataset.theme==='dark'?'filled_black':'outline';
    function renderGoogle(){
      if(doc)return;
      const el=document.querySelector('.g_id_signin');
      // Pages that share this script without the Google button (OAuth consent, notices).
      if(!el)return;
      el.dataset.locale=root.lang;
      el.dataset.theme=themeName();
      if(!window.google?.accounts?.id)return;
      el.replaceChildren();
      google.accounts.id.renderButton(el,{type:'standard',theme:themeName(),size:'large',shape:'rectangular',text:'continue_with',width:280,locale:root.lang});
    }
    theme.onclick=()=>{root.dataset.theme=root.dataset.theme==='dark'?'light':'dark';write(themeKey,root.dataset.theme);update();renderGoogle()};
    select.onchange=()=>{
      write(localeKey,select.value);
      if(fixed){
        const twin=document.querySelector('link[rel=alternate][hreflang="'+select.value+'"]');
        if(twin&&select.value!==root.lang)location.href=new URL(twin.href).pathname;
        return;
      }
      root.lang=select.value;
      update();
      renderGoogle();
    };
    update();
    renderGoogle();
  }
  if(document.body)ready();else document.addEventListener('DOMContentLoaded',ready,{once:true});
})();
