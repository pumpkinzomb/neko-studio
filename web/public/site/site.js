(()=>{
  const root=document.documentElement;
  const read=k=>{try{return localStorage.getItem(k)}catch{return null}};
  const write=(k,v)=>{try{localStorage.setItem(k,v)}catch{}};
  const localeKey='neko-studio-locale',themeKey='vimax-web-theme';
  const pref=read(localeKey),tone=read(themeKey);
  // Single-language pages (with a hreflang twin) keep their server-rendered language; the picker opens the twin.
  const fixed=root.hasAttribute('data-lang-fixed');
  const locale=['ko','en'].includes(pref)?pref:(/^ko(?:-|$)/i.test(navigator.language)?'ko':'en');
  // Bilingual documents inherit the language of the link, not a different app preference.
  const requested=new URLSearchParams(location.search).get('lang');
  if(!fixed)root.lang=['ko','en'].includes(requested)?requested:locale;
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
    const main=document.querySelector('main');
    let skip=null,begin=null;
    if(main){
      main.id||='main';main.tabIndex=-1;
      document.body.insertAdjacentHTML('afterbegin','<a class="skip" href="#'+main.id+'"></a>');
      skip=document.body.firstElementChild;
    }
    if(doc){
      top.querySelector('.tools').insertAdjacentHTML('afterbegin','<a class="begin"></a>');
      begin=top.querySelector('.begin');
    }
    // The page's own h3 + p question pairs fold into <details>. Without this script they read as plain text.
    for(const heading of document.querySelectorAll('article>h2')){
      const pairs=[];
      let node=heading.nextElementSibling;
      while(node?.tagName==='H3'&&node.nextElementSibling?.tagName==='P'){pairs.push([node,node.nextElementSibling]);node=node.nextElementSibling.nextElementSibling}
      if(node||pairs.length<2)continue;
      const list=document.createElement('div');list.className='faq';heading.after(list);
      for(const [question,answer] of pairs){
        const item=document.createElement('details'),summary=document.createElement('summary');
        summary.append(question);item.append(summary,answer);list.append(item);
      }
    }
    // The vertical frame follows the horizontal position, as in the editor. It moves only with the person's hand.
    for(const figure of document.querySelectorAll('.reframe')){
      const label=figure.querySelector('.focus'),range=label.querySelector('input'),shown=label.querySelector('output');
      label.hidden=false;
      const place=()=>{figure.style.setProperty('--x',range.value);shown.textContent=Number(range.value).toFixed(2)};
      range.oninput=place;
      place(); // A reload keeps the slider where it was left.
    }
    const tabs=document.querySelector('.docs main>nav');
    function revealCurrent(){
      const link=tabs?.querySelector('a[aria-current]');
      if(!link)return;
      const row=tabs.getBoundingClientRect(),item=link.getBoundingClientRect();
      if(item.right>row.right)tabs.scrollLeft+=Math.ceil(item.right-row.right);
      else if(item.left<row.left)tabs.scrollLeft-=Math.ceil(row.left-item.left);
    }
    if(tabs){
      new ResizeObserver(revealCurrent).observe(tabs);
      document.fonts?.ready.then(revealCurrent);
    }
    function update(){
      revealCurrent();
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
      if(home){
        home.title=ko?'메인으로 돌아가기':'Back to Studio';
      }
      if(!fixed){
        for(const back of document.querySelectorAll('.top a.home, a.back'))back.href=ko?'/':'/en/';
      }
      for(const link of document.querySelectorAll('a[href*=".html"]')){
        const url=new URL(link.href);
        if(url.origin!==location.origin||!url.pathname.startsWith('/site/')||!url.pathname.endsWith('.html'))continue;
        url.searchParams.set('lang',root.lang);
        link.href=url.pathname+url.search+url.hash;
      }
      if(skip)skip.textContent=ko?'본문으로 건너뛰기':'Skip to content';
      if(begin){begin.textContent=ko?'시작하기':'Get started';begin.href=ko?'/':'/en/'}
    }
    // Set the HTML API width before GIS loads. Re-render only on width/locale changes.
    const el=doc?null:document.querySelector('.landing .g_id_signin');
    const narrow=matchMedia('(max-width:859px)');
    function renderGoogle(){
      if(!el)return;
      const width=narrow.matches?Math.min(400,Math.floor(el.parentElement.getBoundingClientRect().width)):199;
      if(!width||(+el.dataset.width===width&&el.dataset.locale===root.lang))return;
      el.dataset.width=String(width);
      el.dataset.locale=root.lang;
      if(!window.google?.accounts?.id)return;
      el.replaceChildren();
      google.accounts.id.renderButton(el,{type:'standard',theme:'outline',size:'large',shape:'rectangular',text:'continue_with',logo_alignment:'left',width,locale:root.lang});
    }
    if(el){
      const resize=new ResizeObserver(renderGoogle);
      resize.observe(el.closest('.entry'));
      narrow.addEventListener('change',renderGoogle);
    }
    theme.onclick=()=>{root.dataset.theme=root.dataset.theme==='dark'?'light':'dark';write(themeKey,root.dataset.theme);update()};
    select.onchange=()=>{
      write(localeKey,select.value);
      if(fixed){
        const twin=document.querySelector('link[rel=alternate][hreflang="'+select.value+'"]');
        if(twin&&select.value!==root.lang)location.href=new URL(twin.href).pathname;
        return;
      }
      root.lang=select.value;
      if(requested){
        const url=new URL(location.href);
        url.searchParams.set('lang',root.lang);
        history.replaceState(history.state,'',url);
      }
      update();
      renderGoogle();
    };
    update();
    renderGoogle();
  }
  if(document.body)ready();else document.addEventListener('DOMContentLoaded',ready,{once:true});
})();
