const $=s=>document.querySelector(s);
const SUBJ={B:'Biology',C:'Chemistry',P:'Physics',GK:'General Knowledge',E:'English'};
const CSUBJ={...SUBJ,general:'General'};
const SL={...SUBJ,MT:'Model Test'};
const CO={U:'UNMESH',R:'RETINA'};
const MODE={ON:'Online',OFF:'Offline'};
const PHASE_NAME={P:'Paper Final',S:'Subject Final',MT:'Model Test'};
const P=Object.assign({theme:'light',ui:'neu',gl:'full',accent:'#16315f',font:'Nunito',size:16},JSON.parse(localStorage.ui||'{}'));
let FONT_LIST=[];
function applyUI(){
 if(P.ui!=='glass')P.ui='neu';
 const r=document.documentElement,ac=P.accent==='#16315f'?(P.ui==='glass'?'#5eead4':P.theme==='dark'?'#8b93f0':P.accent):P.accent;
 const custom=FONT_LIST.find(f=>P.font==='custom:'+f.filename);
 const chosen=custom?`"${custom.family}"`:P.font==='system-ui'?'system-ui':P.font.startsWith('custom:')?'"Nunito"':`"${P.font}"`;
 r.dataset.theme=P.theme;r.dataset.ui=P.ui;r.dataset.gl=P.gl==='lite'?'lite':'full';r.style.setProperty('--ac',ac);
 r.style.setProperty('--ff',chosen+',"Hind Siliguri",system-ui,sans-serif');
 r.style.fontSize=P.size+'px';localStorage.ui=JSON.stringify(P)}
applyUI();

let FILES=[],IDX=[],F={co:'all',mo:'all',ph:'all',sb:new Set()},sv='new';
let practiceScope=null,previousFilters=null;
let queue=[],cur=0,curQ=null,answered=false,sess={c:0,i:0,s:0},timer=null,tok=0;
const QC=new Map(),key=r=>r.f+'#'+r.n,ST={c:'correct',i:'incorrect',s:'skipped','':''};
const toast=(m,ok)=>{const t=$('#toast');t.textContent=m;t.style.color=ok?'var(--ok)':'var(--bad)';t.style.display='block';setTimeout(()=>t.style.display='none',ok?2000:5000)};
const getJSON=async(u,options={})=>{
 const r=await fetch(u,options),type=(r.headers.get('content-type')||'').toLowerCase();
 if(!type.includes('application/json')){
  const body=(await r.text()).slice(0,160).trim();
  const html=type.includes('text/html')||body.startsWith('<');
  throw new Error(`${u} returned ${html?'HTML instead of JSON':'a non-JSON response'} (HTTP ${r.status}). Check that the Flask app and /api routes are deployed at this URL.`)}
 const data=await r.json();if(!r.ok)throw new Error(data.error||`HTTP ${r.status}`);return data};
const post=async(u,b,method='POST',h)=>getJSON(u,{method,headers:{'Content-Type':'application/json',...(h||{})},body:JSON.stringify(b||{})});
// GitHub sync runs quietly in the background; there is no persistent sync bar.
let syncPending=false,syncTimer=null;
function clearSyncTimer(){clearTimeout(syncTimer);syncTimer=null;}
function startSyncTimer(){clearSyncTimer();syncTimer=setTimeout(doSync,30000);}
async function doSync(){clearSyncTimer();try{const r=await post('/api/sync');syncPending=false;toast((r.pending?r.pending+' file(s) pending':'Synced'),1)}catch(e){toast('Sync failed: '+e);startSyncTimer();}}
function markDirty(){syncPending=true;startSyncTimer();}
const esc=s=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const sc=s=>s==='correct'?'up':s==='incorrect'?'dn':s==='skipped'?'sk':'';
const shuf=a=>{for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};
const one=s=>(s||'').replace(/\s*\n\s*/g,' ').trim();

// The storage filename remains unchanged; the interface shows descriptive names.
function fileLabel(name){
 const match=(name||'').match(/^(U|R)_(ON|OFF)_(?:(P|S)_(B|C|P|GK|E)|(MT))_(\d+)\.md$/i);
 if(!match)return (name||'Question file').replace(/\.md$/i,'');
 const [,co,mode,phase,subject,model,number]=match;
 return [CO[co.toUpperCase()],MODE[mode.toUpperCase()],PHASE_NAME[(model||phase).toUpperCase()],
  subject?SUBJ[subject.toUpperCase()]:'',`File ${number}`].filter(Boolean).join(' · ');
}

function md(s,inline,br){
 s=(s||'').replace(/\\\\(?=[a-zA-Z]{2,}|[()\[\]])/g,'\\');
 s=s.replace(/&lt;(\/?)(u|ins|mark)&gt;/gi,'<$1$2>');
 const ph=[];
 s=s.replace(/(?<!\\)\$\$[\s\S]+?(?<!\\)\$\$|(?<!\\)\$[^$\n]+?(?<!\\)\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/g,m=>(ph.push(m),'@@'+(ph.length-1)+'@@'));
 s=inline?marked.parseInline(s,{breaks:!!br}):marked.parse(s,{breaks:!!br});
 s=s.replace(/@@(\d+)@@/g,(_,i)=>ph[i]);
 // Treat all stored/AI/user Markdown as untrusted HTML. DOMPurify retains
 // safe Markdown output while dropping scripts, event handlers and unsafe URLs.
 if(window.DOMPurify)return DOMPurify.sanitize(s,{USE_PROFILES:{html:true},ADD_TAGS:['u','mark']});
 // Fail closed if the sanitizer CDN cannot load: show escaped content, never raw HTML.
 const box=document.createElement('div');box.textContent=s;return box.innerHTML}
const math=el=>{try{renderMathInElement(el,{delimiters:[{left:'$$',right:'$$',display:true},{left:'\\[',right:'\\]',display:true},{left:'$',right:'$',display:false},{left:'\\(',right:'\\)',display:false}],throwOnError:false,strict:'ignore',trust:false})}catch(e){}};

/* tabs */
function tab(t){
 if(t!=='questions'&&timer){cancelT();cur++;show()}
 if(t!=='cards')stopType();
 if(t!=='dash'){dashStop=true;cancelAnimationFrame(dashRaf);}
 document.querySelectorAll('main section').forEach(s=>s.hidden=s.id!=='t-'+t);
 document.querySelectorAll('#nav button').forEach(b=>b.classList.toggle('on',b.dataset.t===t));
 localStorage.tab=t;scrollTo(0,0);
 if(t==='dash')dash();
 if(t==='files')filesUI();
 if(t==='cards')loadCards();
 if(t==='settings')aiPanel();}
document.querySelectorAll('#nav button').forEach(b=>b.onclick=()=>tab(b.dataset.t));

/* stats / dashboard */
const pc=(x,y)=>y?Math.round(x/y*100):0;
function stats(L){let c=0,i=0,s=0;L.forEach(q=>{q.st==='correct'?c++:q.st==='incorrect'?i++:q.st==='skipped'&&s++});return{t:L.length,c,i,s,a:c+i+s}}
function ring(p,size=92){
 const r=size*.4,c=2*Math.PI*r,s=size/2;
 return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${s}" cy="${s}" r="${r}" fill="none" style="stroke:var(--track)" stroke-width="8"/>${p>0?`<circle class="rp" data-c="${c}" data-p="${p}" cx="${s}" cy="${s}" r="${r}" fill="none" style="stroke:var(--ac)" stroke-width="8" stroke-linecap="round" stroke-dasharray="0 ${c}" transform="rotate(-90 ${s} ${s})"/>`:''}<text x="${s}" y="${s}" text-anchor="middle" dominant-baseline="central" class="rt">0%</text></svg>`}
const sbk=q=>q.ph==='MT'?'MT':q.sb;

let dashRaf=0;
let dashStop=false;
let prCache=null;
const PR_REFRESH=20000;   // the server caches for 60s; re-check after 20s
function prPaint(){
 const box=$('#goprs-n'),card=$('#goprs');if(!box)return;
 if(!prCache){box.textContent='Checking GitHub…';return}
 if(prCache.error){box.textContent='Pull request status unavailable';return}
 const open=r=>r?`<div class="pr-line"><span class="pr-n">${r.count}</span> <span class="mut">open pull request${r.count===1?'':'s'}</span></div>`:'';
 const ea=t=>esc(t).replace(/"/g,'&quot;');
 const chip=(p,label,cls)=>{
  const tip=[p.title||'',p.branch?'branch: '+p.branch:'',p.merged_at?'merged '+String(p.merged_at).slice(0,10):''].filter(Boolean).join(' · ');
  return `<a class="pr-chip ${cls}" href="${ea(p.url||'#')}" target="_blank" rel="noopener" title="${ea(tip)}">${label}</a>`};
 const openChips=(prCache.open_prs||[]).map(p=>chip(p,'PR #'+p.number+' open','pr-open')).join('');
 const mergedChips=(prCache.merged||[]).map(p=>chip(p,'PR #'+p.number+' merged','pr-done')).join('');
 const repo=prCache.repo||'rafiulnoob-404/MAT_MCQ';
 box.innerHTML=(prCache.count?open(prCache):`<div class="pr-line mut">No open pull requests</div>`)
  +(openChips?`<div class="pr-chips">${openChips}</div>`:'')
  +(mergedChips?`<div class="pr-chips"><span class="pr-lab mut">Merged</span>${mergedChips}</div>`:'')
  +`<a class="pr-all" href="${ea('https://github.com/'+repo+'/pulls')}" target="_blank" rel="noopener">View all pull requests ›</a>`;
 if(card){
  const nums=(prCache.open_prs||[]).map(x=>'#'+x.number).join(' ');
  const done=(prCache.merged||[]).map(x=>'#'+x.number).join(' ');
  card.title=(nums?'Open: '+nums:'No open PRs')+(done?' · Merged: '+done:'');
 }
}
async function loadOpenPRs(force){
 const box=$('#goprs-n');if(!box)return;
 if(prCache&&!prCache.error&&!force&&Date.now()-(prCache.t||0)<PR_REFRESH){prPaint();return}
 if(!prCache)box.textContent='Checking GitHub…';else prPaint();
 try{
  const r=await getJSON('/api/github/prs');
  if(r.error)prCache={count:0,open_prs:[],merged:[],repo:r.repo||'',error:r.error,t:Date.now()};
  else prCache={...r,t:Date.now()};
 }catch(e){
  prCache={count:0,open_prs:[],merged:[],repo:'',error:'Could not load pull requests',t:Date.now()};
 }
 prPaint();
}
/* Stars are drawn, not typed: the Bangla webfonts we load have no U+2605, so a
   text star came out as an empty box on some phones. */
const starSVG=(size=14)=>`<svg class="ic-star" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2.4l2.98 6.04 6.67.97-4.83 4.7 1.14 6.64L12 17.62l-5.96 3.13 1.14-6.64-4.83-4.7 6.67-.97z"/></svg>`;

function dash(){
 dashStop=false;
 cancelAnimationFrame(dashRaf);
 const a=stats(IDX),files=FILES.length,acc=pc(a.c,a.c+a.i),att=pc(a.a,a.t);
 const R=48,C=2*Math.PI*R;let off=0;
 const arc=(n,v)=>{const l=a.t?n/a.t*C:0,o=off;off+=l;return l>0?`<circle class="da" data-l="${l}" data-o="${o}" data-c="${C}" r="${R}" cx="62" cy="62" fill="none" style="stroke:var(${v})" stroke-width="14" stroke-dasharray="0 ${C}" stroke-dashoffset="0" transform="rotate(-90 62 62)"/>`:''};
 $('#meta').textContent=`${files} files · ${a.t} questions`;
 const cnt=n=>`<span class="cnt-n" data-n="${n}">0</span>`;
 const coach=['U','R'].map(k=>{const L=IDX.filter(q=>q.co===k),s=stats(L),f=FILES.filter(x=>x.co===k).length;
  return `<div class="card rc"><span class="rwrap">${ring(pc(s.c,s.c+s.i),84)}</span><div><b>${CO[k]}</b><div class="mut">${cnt(s.t)} Q · ${cnt(f)} files</div><div class="mut">${cnt(s.a)}/${cnt(s.t)} attempted</div><div class="mut"><span class="up">${cnt(s.c)}</span> / <span class="dn">${cnt(s.i)}</span> / <span class="sk">${cnt(s.s)}</span></div></div></div>`}).join('');
 $('#ov').innerHTML=`
  <div class="g2"><div class="card"><div class="big">${cnt(a.t)}</div><div class="mut">Total questions</div></div><div class="card click" id="gofiles"><div class="big">${cnt(files)}</div><div class="mut">Total files ›</div></div></div>
  <div class="g2"><div class="card rc"><span class="rwrap">${ring(acc)}</span><div><div class="mut">Accuracy</div><div class="mut">${cnt(a.c)} / ${cnt(a.c+a.i)}</div></div></div>
  <div class="card rc"><span class="rwrap">${ring(att)}</span><div><div class="mut">Attempted</div><div class="mut">${cnt(a.a)} / ${cnt(a.t)}</div></div></div></div>
  <div class="g2">${coach}</div>
  <div class="card click" id="gostar"><b>${starSVG(15)}<span>Practice starred</span></b><div class="mut">${cnt(starredCount())} starred question${starredCount()===1?'':'s'} across every file · practise just those</div></div>
  <div class="card click" id="goprs"><b>Pull requests</b><div class="pr-body" id="goprs-n">Checking GitHub…</div></div>
  <div class="card donut"><span class="rwrap" style="padding:12px"><svg width="124" height="124" viewBox="0 0 124 124"><circle r="${R}" cx="62" cy="62" fill="none" style="stroke:var(--track)" stroke-width="14"/>${arc(a.c,'--ok')}${arc(a.i,'--bad')}${arc(a.s,'--amb')}</svg></span>
  <div class="leg"><div><b class="up">${cnt(a.c)}</b> correct</div><div><b class="dn">${cnt(a.i)}</b> incorrect</div><div><b class="sk">${cnt(a.s)}</b> skipped</div><div><b>${cnt(a.t-a.a)}</b> unattempted</div></div></div>`;
 $('#gofiles').onclick=()=>tab('files');
 /* the card body is a shortcut for mouse users; the links inside it (chips and
    "View all pull requests") are real anchors, so keyboard users use those */
 $('#goprs').onclick=e=>{
  if(e.target.closest&&e.target.closest('a'))return;
  const f=prCache;
  if(f&&!f.error&&!f.count&&!(f.merged||[]).length){toast('No pull requests yet',1);return}
  if(f&&f.error)toast(f.error);
  window.open(`https://github.com/${(f&&f.repo)||'rafiulnoob-404/MAT_MCQ'}/pulls`,'_blank','noopener');
 };
 $('#gostar').onclick=()=>{
  if(!starredCount()){toast('Star a question first — tap the star on any question');return}
  clearPracticeScope();
  F={co:'all',mo:'all',ph:'all',sb:new Set()};fUI();
  sv='starred';stc();tab('questions');build();
 };
 $('#sb').innerHTML=Object.keys(SL).map(k=>{
  const L=IDX.filter(q=>sbk(q)===k),s=stats(L),f=new Set(L.map(q=>q.f)).size;
  return`<button class="card tile" data-k="${k}"><span class="rwrap">${ring(pc(s.c,s.c+s.i),84)}</span><b>${SL[k]}</b><span class="mut">${cnt(s.a)}/${cnt(s.t)} done · ${cnt(f)} files</span><div class="track"><i data-w="${pc(s.a,s.t)}" style="width:0%"></i></div></button>`}).join('');
 loadOpenPRs();
 $('#sb').querySelectorAll('.tile').forEach(b=>b.onclick=()=>{
  const k=b.dataset.k;clearPracticeScope();
  F={co:'all',mo:'all',ph:k==='MT'?'MT':'all',sb:new Set(k==='MT'?[]:[k])};fUI();
  // A subject whose questions have all been answered would otherwise open an
  // empty round: fall back to every question in it and say why.
  if(sv!=='all'&&!IDX.some(q=>okq(q))){sv='all';toast(`All ${SL[k]} questions are already attempted — practising all`,1)}
  stc();tab('questions');build()});
 const root=$('#t-dash');
 const nums=[...root.querySelectorAll('.cnt-n')].map(el=>[el,+el.dataset.n]);
 const rings=[...root.querySelectorAll('.rp')].map(el=>[el,el.parentElement.querySelector('.rt'),+el.dataset.c,+el.dataset.p]);
 const arcs=[...root.querySelectorAll('.da')].map(el=>[el,+el.dataset.l,+el.dataset.o,+el.dataset.c]);
 const bars=[...root.querySelectorAll('.track i')].map(el=>[el,+el.dataset.w]);
 const draw=e=>{
  for(const[el,n]of nums)el.textContent=Math.round(n*e);
  for(const[el,tx,c,p]of rings){const v=p*e;el.setAttribute('stroke-dasharray',`${c*v/100} ${c}`);if(tx)tx.textContent=Math.round(v)+'%'}
  for(const[el,l,o,c]of arcs){const v=l*e;el.setAttribute('stroke-dasharray',`${v} ${c-v}`);el.setAttribute('stroke-dashoffset',`${-o*e}`)}
  for(const[el,w]of bars)el.style.width=(w*e).toFixed(2)+'%'
 };
 const reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(root.hidden||reduce||(!a.t&&!files)){draw(1);return}
 draw(0);
 const boxes=[...root.querySelectorAll('.card')];
 if(!boxes.length)return;
 let bi=0;
 const next=()=>{
  if(dashStop||bi>=boxes.length){dashRaf=0;return}
  const box=boxes[bi++];
  const nums=[...box.querySelectorAll('.cnt-n')].map(e=>[e,+e.dataset.n]);
  const rings=[...box.querySelectorAll('.rp')].map(e=>[e,e.parentElement.querySelector('.rt'),+e.dataset.c,+e.dataset.p]);
  const arcs=[...box.querySelectorAll('.da')].map(e=>[e,+e.dataset.l,+e.dataset.o,+e.dataset.c]);
  const bars=[...box.querySelectorAll('.track i')].map(e=>[e,+e.dataset.w]);
  const t0=performance.now(),dur=800;
  const step=now=>{
   if(dashStop){dashRaf=0;return}
   const t=Math.min(1,(now-t0)/dur),x=1-Math.pow(1-t,3);
   for(const[n,v]of nums)n.textContent=Math.round(v*x);
   for(const[e,tx,pv,cp]of rings){const vv=cp*x;e.setAttribute('stroke-dasharray',`${pv*vv/100} ${pv}`);if(tx)tx.textContent=Math.round(vv)+'%'}
   for(const[e,l,o,cc]of arcs){const v=l*x;e.setAttribute('stroke-dasharray',`${v} ${cc-v}`);e.setAttribute('stroke-dashoffset',`${-o*x}`)}
   for(const[e,w]of bars)e.style.width=(w*x).toFixed(2)+'%';
   if(t<1)dashRaf=requestAnimationFrame(step);else next()
  };
  dashRaf=requestAnimationFrame(step)
 };
 next()}

/* Question filters. The default includes both finals and model tests. */
const starredCount=()=>IDX.reduce((n,q)=>n+(q.star?1:0),0);
const stfOptions=()=>{const n=starredCount();return [['starred',`${starSVG(13)}Starred${n?` (${n})`:''}`],
 ['new','Unattempted'],['all','All questions'],['incorrect','Incorrect'],['skipped','Skipped'],['correct','Correct']]};
const PHASES=[['P','Paper Final (P)'],['S','Subject Final (S)'],['MT','Model Test (MT)'],['all','All']];
function seg(id,opts,curv,fn){
 $(id).innerHTML=opts.map(([k,v])=>`<button type="button" class="chip${curv===k?' on':''}" data-k="${k}" aria-pressed="${curv===k}">${v}</button>`).join('');
 $(id).querySelectorAll('.chip').forEach(b=>b.onclick=()=>fn(b.dataset.k))}
function fUI(){
 seg('#f-co',[['all','Both'],['U','UNMESH'],['R','RETINA']],F.co,k=>{F.co=k;fUI();build()});
 seg('#f-mo',[['all','Both'],['ON','Online'],['OFF','Offline']],F.mo,k=>{F.mo=k;fUI();build()});
 seg('#f-ph',PHASES,F.ph,k=>{F.ph=k;if(k==='MT')F.sb.clear();fUI();build()});
 $('#f-sbw').hidden=F.ph==='MT';
 $('#subject-note').hidden=F.ph!=='all'||!F.sb.size;
 $('#chips').innerHTML=Object.entries(SUBJ).map(([k,v])=>`<button type="button" class="chip${F.sb.has(k)?' on':''}" data-k="${k}" aria-pressed="${F.sb.has(k)}">${v}</button>`).join('');
 $('#chips').querySelectorAll('.chip').forEach(b=>b.onclick=()=>{F.sb.has(b.dataset.k)?F.sb.delete(b.dataset.k):F.sb.add(b.dataset.k);fUI();build()})}
function stc(){seg('#stc',stfOptions(),sv,k=>{sv=k;stc();build()})}

/* Star a question from wherever it is shown. The tick lives in the question
   file (## category), next to its status, so it survives a reload and syncs
   with the rest of the data. */
async function toggleStar(file,n,btn){
 const item=IDX.find(q=>q.f===file&&q.n===n);
 const next=!(item&&item.star);
 try{await post('/api/category',{file,n,category:next?'starred':''})}
 catch(e){toast('Save failed: '+e);return}
 if(item)item.star=next;
 const cached=QC.get(file+'#'+n);if(cached)cached.cat=next?'starred':'';
 queue.forEach(r=>{if(r.f===file&&r.n===n)r.star=next});
 const buttons=[btn,document.getElementById('star-btn')].filter(Boolean);
 buttons.forEach(b=>{if(b.dataset.n&&Number(b.dataset.n)!==n)return;b.classList.toggle('on',next);b.setAttribute('aria-pressed',String(next))});
 stc();
 toast(next?'Starred — practise it from the Starred filter':'Star removed',1);
}
const starBtn=(file,n,on)=>`<button type="button" class="star${on?' on':''}" ${file?`data-n="${n}" data-star="${esc(file)}"`:''} id="${file?'':'star-btn'}" aria-pressed="${on?true:false}" aria-label="Star this question" title="Starred questions can be practised on their own">${starSVG(15)}</button>`;
$('#filter-toggle').onclick=()=>{
 const wrap=$('#filter-wrap'),button=$('#filter-toggle');
 wrap.hidden=!wrap.hidden;
 button.setAttribute('aria-expanded',String(!wrap.hidden));
 button.textContent=wrap.hidden?'Filters ▸':'Filters ▾';
 $('#filter-sum').textContent=wrap.hidden?'Filters hidden':'Filters open — tap to hide';
};
function phaseMatches(phase){
 return F.ph==='all'||F.ph===phase;
}
function okq(q,status=sv){
 // Model tests do not have a single subject, so a subject selection excludes them.
 return (!practiceScope||(q.f===practiceScope.file&&(practiceScope.number===null||q.n===practiceScope.number)))
  &&(F.co==='all'||q.co===F.co)&&(F.mo==='all'||q.mo===F.mo)&&phaseMatches(q.ph)
  &&(!F.sb.size||(q.ph!=='MT'&&F.sb.has(q.sb)))
  &&(status==='all'||(status==='new'?!q.st:status==='starred'?q.star:q.st===status));
}
function build(){queue=shuf(IDX.filter(q=>okq(q)));cur=0;sess={c:0,i:0,s:0};show()}
// Restarting after a file round must not dead-end when every question in the
// current status filter has just been answered: widen to all and say so.
function restartRound(){
 if(!IDX.some(q=>okq(q))){
  sv='all';
  if(practiceScope){practiceScope={...practiceScope,status:'all'};updatePracticeScope()}
  stc();
  toast('Nothing left with that status — practising all questions',1);
 }
 build();
}

function updatePracticeScope(){
 $('#practice-scope').hidden=!practiceScope;
 if(practiceScope){
  const suffix=practiceScope.number!==null?`question ${practiceScope.number}`
   :practiceScope.status==='new'?'unattempted questions'
   :practiceScope.status==='incorrect'?'incorrect questions':'all questions';
  $('#practice-scope-label').textContent=`Practising ${fileLabel(practiceScope.file)} · ${suffix}`;
 }
}
function clearPracticeScope(){
 practiceScope=null;
 if(previousFilters){F=previousFilters.filter;sv=previousFilters.status;previousFilters=null}
 updatePracticeScope();
}
function practiceFile(file,number=null,status='all'){
 const wanted=q=>(number===null||q.n===number)&&(status==='all'||(status==='new'?!q.st:q.st===status));
 if(!IDX.some(q=>q.f===file&&wanted(q))){toast('No questions match this practice mode in the file.');return}
 if(!practiceScope)previousFilters={filter:{...F,sb:new Set(F.sb)},status:sv};
 practiceScope={file,number,status};
 // A direct practice action ignores the filters from the Questions tab.
 F={co:'all',mo:'all',ph:'all',sb:new Set()};sv=status;
 updatePracticeScope();fUI();stc();tab('questions');build();
}
$('#scope-clear').onclick=()=>{clearPracticeScope();fUI();stc();build()};
$('#scope-back').onclick=()=>{const file=practiceScope&&practiceScope.file;if(file){tab('files');openFile(file)}};

/* lazy question loading: only a small window of full questions is ever fetched */
async function need(from){
 const items=queue.slice(from,from+12).filter(r=>!QC.has(key(r))).map(r=>[r.f,r.n]);
 if(!items.length)return;
 const L=await post('/api/questions',{items});
 L.forEach(q=>QC.set(q.file+'#'+q.n,q));
 while(QC.size>150)QC.delete(QC.keys().next().value)}

function cancelT(){clearTimeout(timer);timer=null;const b=$('#cd');if(b)b.hidden=true}
function sched(ms){
 cancelT();const b=$('#cd');
 if(b){const i=b.firstElementChild;b.hidden=false;i.style.animation='none';i.offsetWidth;i.style.animation='';i.style.animationDuration=ms+'ms'}
 timer=setTimeout(()=>{timer=null;cur++;show()},ms)}

async function show(){
 cancelT();const my=++tok;
 if(!queue.length){
  const otherStatus=sv!=='all'&&IDX.some(q=>okq(q,'all'));
  $('#card').innerHTML=`<div class="card q"><p class="mut">No questions match these filters.</p>${otherStatus?'<p class="mut">Matching questions have a different status. You can practise them again.</p><button type="button" class="btn p" id="show-all-status">Show all questions</button>':''}</div>`;
  if(otherStatus)$('#show-all-status').onclick=()=>{sv='all';stc();build()};
  $('#cnt').textContent='';return
 }
 if(cur>=queue.length){
  $('#cnt').textContent='';
  const back=practiceScope&&practiceScope.file?`<button class="btn" id="again-back">Back to file</button>`:'';
  $('#card').innerHTML=`<div class="card q">Round complete: ${sess.c} correct, ${sess.i} incorrect, ${sess.s} skipped.<div class="acts"><button class="btn p" id="again">Shuffle again</button>${back}</div>${back?`<p class="mut">Shuffle again resumes ${esc(fileLabel(practiceScope.file))}; it drops the status filter if nothing matches.</p>`:''}</div>`;
  $('#again').onclick=restartRound;
  if($('#again-back'))$('#again-back').onclick=()=>{const f=practiceScope.file;tab('files');openFile(f)};
  return
 }
 const r=queue[cur];
 $('#cnt').textContent=`${cur+1} / ${queue.length}`;
 let q=QC.get(key(r));
 if(!q){
  $('#card').innerHTML='<div class="card q mut">Loading…</div>';
  try{await need(cur)}catch(e){if(my===tok)toast('Load failed: '+e);return}
  if(my!==tok)return;
  q=QC.get(key(r));
  if(!q){cur++;return show()}
 }
 answered=false;curQ=q;q.r=r;
 $('#card').innerHTML=`<div class="card q"><div class="qh"><span>${esc(fileLabel(q.file))} · Q${q.n}</span><span class="qh-r"><span class="${sc(q.st)}">${q.st||'new'}</span>${starBtn('',q.n,!!r.star)}</span></div>
 <div class="stem">${md(q.stem)}</div>
 <div id="opts">${q.opts.map((o,i)=>`<div class="opt" data-i="${i}"><b>${'ABCD'[i]||i+1}</b><span>${md(o,1)}</span></div>`).join('')}</div>
 <div id="sol"></div>
 <div class="acts"><button class="btn" id="skip">Skip</button><button class="btn" id="aib">Explain with AI</button>
  <div class="dd"><button class="btn p" id="atc">Add to card ▾</button><div class="menu" id="atm" hidden><button data-m="mcq">MCQ</button><button data-m="exp">Explanation</button><button data-m="both">Both</button></div></div></div>
 <div class="cd" id="cd" hidden><i></i></div></div>`;
 math($('#card'));
 $('#star-btn').onclick=()=>toggleStar(q.file,q.n,$('#star-btn'));
 $('#opts').querySelectorAll('.opt').forEach(o=>o.onclick=()=>pick(+o.dataset.i));
 $('#skip').onclick=async()=>{if(!answered)await mark(q,'skipped');cur++;show()};
 $('#aib').onclick=()=>ai(q);
 $('#atc').onclick=e=>{e.stopPropagation();const m=$('#atm');m.hidden=!m.hidden;if(!m.hidden)cancelT();else if(answered)sched(2000)};
 $('#atm').querySelectorAll('button').forEach(b=>b.onclick=async e=>{e.stopPropagation();$('#atm').hidden=true;await addCard(q,b.dataset.m);if(answered)sched(1500)});
 need(cur+1).catch(()=>{})}
document.addEventListener('click',()=>{const m=$('#atm');if(m&&!m.hidden){m.hidden=true;if(answered)sched(2000)}});

async function mark(q,st){
 try{await post('/api/status',{file:q.file,n:q.n,status:st});q.st=st;if(q.r)q.r.st=st;sess[st[0]]++;markDirty()}
 catch(e){toast('Save failed: '+e)}}
async function pick(i){
 if(answered)return;answered=true;const q=curQ,a=q.ans;
 document.querySelectorAll('#opts .opt').forEach((o,k)=>{o.classList.add('done');if(k===a)o.classList.add('ok');else if(k===i)o.classList.add('bad')});
 $('#skip').hidden=true;sol(q);
 sched(a>=0&&i===a?2000:5000);   // correct: 2s, incorrect: 5s
 if(a<0)toast('Could not read the answer; check the "## answer" line.');
 else await mark(q,i===a?'correct':'incorrect')}
function sol(q){
 if(q!==curQ||!$('#sol'))return;
 $('#sol').innerHTML=`<div class="sol inset"><div class="shd"><h4>Solution</h4><button class="lnk" id="xed">${q.exp?'✎ Edit':'✎ Add explanation'}</button></div>${q.ans>=0?`<p class="mut">Answer: ${'ABCD'[q.ans]}</p>`:''}<div class="md">${q.exp?md(q.exp,0,1):'<p class="mut">No explanation.</p>'}</div></div>`;
 $('#xed').onclick=()=>editExp(q.exp||'',`${fileLabel(q.file)} · Q${q.n}`,async text=>{
  const r=await post('/api/ai/explanation',{file:q.file,n:q.n,text});
  q.exp=r.explanation;if(typeof r.ans==='number'&&r.ans>=0)q.ans=r.ans;
  sol(q);toast('Explanation saved',1);markDirty()},1);
 math($('#sol'))}

/* explanation editor: edit the AI response (or any stored explanation) */
let xSave=null,xResume=false;
function editExp(text,title,onSave,resume){
 cancelT();xSave=onSave;xResume=!!resume;
 $('#xem').textContent=title||'';$('#xet').value=text||'';
 $('#xe').hidden=false;$('#xet').focus();
}
function closeExp(){
 $('#xe').hidden=true;xSave=null;
 if(xResume&&answered&&$('#sol')&&$('#cmp').hidden)sched(3000);
 xResume=false}
$('#xecancel').onclick=()=>{$('#xet').value='';closeExp()};
$('#xesave').onclick=async()=>{
 const text=$('#xet').value.trim();
 if(!text)return toast('Explanation is empty');
 const b=$('#xesave'),cb=xSave;b.disabled=true;b.textContent='Saving…';
 try{await cb(text);closeExp();markDirty()}
 catch(e){toast('Save failed: '+e)}
 finally{b.disabled=false;b.textContent='Save'}
};
$('#xet').onkeydown=e=>{
 if(e.key==='Escape'){e.preventDefault();$('#xecancel').click()}
 else if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();$('#xesave').click()}};

/* Explain with AI */
let cmpQ=null,cmpNew='';
async function ai(q){
 cancelT();const b=$('#aib');b.disabled=true;b.textContent='Thinking…';
 try{
  const r=await post('/api/ai/explain',{file:q.file,n:q.n});
  if(r.saved){q.exp=r.explanation;if(q.ans<0&&r.ans>=0)q.ans=r.ans;answered=true;sol(q);toast('Explanation saved',1)}
  else{
   cmpQ=q;cmpNew=r.explanation;
   renderCmp();$('#cmp').hidden=false}
 }catch(e){toast('AI failed: '+e)}
 finally{const x=$('#aib');if(x){x.disabled=false;x.textContent='Explain with AI'}}}
function renderCmp(){
 const q=cmpQ;if(!q)return;
 $('#cmpb').innerHTML=`<div class="cmpg"><div><h4>1 · Existing</h4><div class="sol inset md">${md(q.exp,0,1)}</div></div><div><div class="shd"><h4>2 · New (AI)</h4><button class="lnk" id="xec">✎ Edit</button></div><div class="sol inset md">${md(cmpNew,0,1)}</div></div></div>`;
 math($('#cmpb'));
 $('#xec').onclick=()=>editExp(cmpNew,`${fileLabel(q.file)} · Q${q.n}`,async text=>{
  cmpNew=text;renderCmp();toast('Edited — choose Keep to save',1)})}
async function keep(ch){
 const q=cmpQ;if(!q)return;
 try{const r=await post('/api/ai/keep',{file:q.file,n:q.n,choice:ch,text:cmpNew});q.exp=r.explanation;$('#cmp').hidden=true;cmpQ=null;answered=true;sol(q);toast('Saved',1);markDirty()}
 catch(e){toast('Save failed: '+e)}}
$('#k1').onclick=()=>keep('keep1');$('#k2').onclick=()=>keep('keep2');$('#kb').onclick=()=>keep('both');

/* add question -> flashcard */
function qSubj(q){
 const sb=q&&(q.sb||(q.r&&q.r.sb));
 if(sb&&CSUBJ[sb])return sb;
 const m=(q&&q.file||'').match(/^(?:U|R)_(?:ON|OFF)_(?:P|S)_(B|C|P|GK|E)_\d+\.md$/i);
 return m?m[1].toUpperCase():'general'}
function cardMd(q,m){
 const line=q.ans>=0&&q.opts[q.ans]?one(q.stem)+' — '+one(q.opts[q.ans]):'';   // exactly 1 line: question + answer
 if(m==='mcq')return line;
 if(m==='exp')return (q.exp||'').trim();                                      // raw explanation only
 return [line,(q.exp||'').trim()].filter(Boolean).join('\n\n')}
async function addCard(q,m){
 const body=cardMd(q,m);
 if(!body){toast(m==='mcq'?'No answer to add':m==='exp'?'No explanation to add':'Nothing to add');return}
 const subject=qSubj(q);
 try{const added=await post('/api/cards',{body,color:CC[C.length%CC.length],subject});C.push(added);toast(`Added to ${CSUBJ[subject]||'General'} cards`,1);markDirty()}
 catch(e){toast('Card save failed: '+e)}}

/* flashcards */
let C=[],csb='all',deck=[],di=0,edId=null,edColor='#fff3a3',edSubj='general',edOrigSubj=null,edMode='markdown',twTimer=null,twStop=null;
/* study session state: a shuffled deck, a review queue and simple counters */
let studyShuf=localStorage.studyShuf!=='0',studyTotal=0,studyGot=0,studyAgain=0,againSeen=new Map();
const CC=['#fff3a3','#ffd6e0','#d4f5dd','#d6e8ff','#ead9ff'];
const BN_SEG=typeof Intl!=='undefined'&&Intl.Segmenter?new Intl.Segmenter('bn',{granularity:'grapheme'}):null;
const graphemes=s=>BN_SEG?[...BN_SEG.segment(s)].map(x=>x.segment):[...s];
function stopType(){clearTimeout(twTimer);twTimer=null;if(twStop){twStop();twStop=null}}
function typeCard(el,onDone){
 stopType();
 const cur=document.createElement('span');cur.className='cursor';cur.setAttribute('aria-hidden','true');
 const steps=[];
 const hide=n=>{if(n.nodeType===1&&n.tagName!=='TD'&&n.tagName!=='TH')n.classList.add('tw-h')};
 const showAnc=n=>{for(let p=n.nodeType===3?n.parentElement:n;p&&p!==el;p=p.parentElement)p.classList.remove('tw-h')};
 function walk(parent){
  for(const n of [...parent.childNodes]){
   if(n.nodeType===3){
    const v=n.nodeValue;
    if(!v||(!/\S/.test(v)&&v.includes('\n')))continue;
    n.nodeValue='';
    steps.push({k:'t',n,u:graphemes(v),f:v,i:0});
   }else if(n.nodeType===1){
    if(n.matches('.katex,.katex-display,img,svg,hr')){hide(n);steps.push({k:'a',el:n})}
    else if(n.tagName==='BR'){hide(n);steps.push({k:'b',el:n})}
    else{hide(n);walk(n)}
   }
  }
 }
 walk(el);
 let last=null,done=false;
 const placeEnd=()=>{
  if(last){
   if(last.k==='t')last.n.after(cur);else last.el.after(cur);
   let p=cur.parentElement;
   while(p&&p!==el&&/^(A|MARK|CODE|U|S|DEL|STRIKE|STRONG|B|EM|I|SPAN)$/.test(p.tagName)&&!p.classList.contains('katex')&&!p.classList.contains('katex-display')&&!cur.nextSibling){
    p.after(cur);p=cur.parentElement;
   }
  }else el.append(cur);
 };
 const finish=()=>{
  if(done)return;done=true;clearTimeout(twTimer);twTimer=null;twStop=null;
  el.classList.remove('typing');el.onclick=null;
  if(onDone)onDone();
 };
 const reveal=()=>{
  if(done)return;
  clearTimeout(twTimer);twTimer=null;
  for(const s of steps){
   if(s.k==='t')s.n.nodeValue=s.f;
   else s.el.classList.remove('tw-h');
   last=s;
  }
  el.querySelectorAll('.tw-h').forEach(x=>x.classList.remove('tw-h'));
  placeEnd();finish();
 };
 twStop=()=>{clearTimeout(twTimer);twTimer=null;done=true;el.classList.remove('typing');el.onclick=null};
 if(!steps.length||(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches)){reveal();return}
 el.classList.add('typing');
 el.prepend(cur);
 el.onclick=()=>{if(!done)reveal()};
 let si=0;
 function tick(){
  if(done)return;
  while(si<steps.length&&steps[si].k==='t'&&steps[si].i>=steps[si].u.length)si++;
  if(si>=steps.length){placeEnd();finish();return}
  const s=steps[si];last=s;
  if(s.k==='b'){showAnc(s.el);s.el.after(cur);si++;twTimer=setTimeout(tick,30);return}
  if(s.k==='a'){showAnc(s.el);s.el.after(cur);si++;twTimer=setTimeout(tick,90);return}
  const ch=s.u[s.i++];
  if(s.i===1)showAnc(s.n);
  s.n.nodeValue+=ch;
  s.n.after(cur);
  if(s.i>=s.u.length)si++;
  const ms=/^\s+$/.test(ch)?15:/^[.!?।…]$/.test(ch)?85:/^[,;:—–]$/.test(ch)?55:36;
  twTimer=setTimeout(tick,ms);
 }
 tick();
}
async function loadCards(){
 stopType();
 try{C=await getJSON('/api/cards')}catch(e){toast('Cards load failed: '+e.message)}
 $('#t-cards').classList.remove('studying');$('#sv').hidden=true;$('#cg').hidden=false;cardsUI()}
function cQuery(){const el=$('#c-q');return (el?el.value:'').trim().toLowerCase()}
function cList(){
 const q=cQuery();
 return C.filter(c=>{
  const sb=c.subject||'general';
  if(csb!=='all'&&sb!==csb)return false;
  if(!q)return true;
  return (c.body||'').toLowerCase().includes(q)||sb.toLowerCase().includes(q)||(CSUBJ[sb]||'').toLowerCase().includes(q);
 });
}
function csbUI(){
 const counts={all:C.length};
 Object.keys(CSUBJ).forEach(k=>counts[k]=0);
 C.forEach(c=>{const s=c.subject||'general';counts[s]=(counts[s]||0)+1});
 const opts=[['all','All'],...Object.entries(CSUBJ)];
 $('#c-sb').innerHTML=opts.map(([k,v])=>`<button class="chip${csb===k?' on':''}" data-k="${k}">${v}<span class="cnt-b">${counts[k]||0}</span></button>`).join('');
 $('#c-sb').querySelectorAll('.chip').forEach(b=>b.onclick=()=>{csb=b.dataset.k;stopType();$('#sv').hidden=true;$('#cg').hidden=false;cardsUI()})}
function cardsUI(){
 csbUI();
 const list=cList();
 const q=cQuery();
 $('#ccnt').textContent=q?`${list.length} matching · ${C.length} cards`
  :csb==='all'?`${C.length} cards`:`${list.length} / ${C.length} cards · ${CSUBJ[csb]||csb}`;
 const newest=[...list].sort((a,b)=>b.id-a.id);
 $('#cg').innerHTML=newest.length?newest.map(c=>{
  const sb=c.subject||'general';
  const opts=Object.entries(CSUBJ).map(([k,v])=>`<option value="${k}"${k===sb?' selected':''}>${v}</option>`).join('');
  return `<div class="note" data-id="${c.id}" data-sb="${sb}" style="--nc:${c.color};background:${c.color}"><div class="nh"><span class="nsb-wrap" title="Change subject"><select class="nsb" aria-label="Card subject">${opts}</select></span><span class="nid">#${c.id}</span></div><div class="nb md">${md(c.body,0,1)}</div><div class="na"><button data-a="f">AI format</button><button data-a="e">Edit</button><button data-a="d">Delete</button></div></div>`
 }).join(''):`<div class="mut">${q?`No cards match “${esc(q)}”.`:C.length?'No cards in '+(CSUBJ[csb]||csb)+'.':'No cards yet. Tap "Add card".'}</div>`;
 math($('#cg'));
 $('#cg').querySelectorAll('.nsb').forEach(sel=>sel.onchange=async()=>{
  const noteEl=sel.closest('.note'),id=+noteEl.dataset.id,oldSb=noteEl.dataset.sb||'general',newSb=sel.value;
  if(newSb===oldSb)return;
  sel.disabled=true;
  try{
   const updated=await post('/api/cards/'+id,{subject:newSb,source_subject:oldSb},'PUT');
   const idx=C.findIndex(x=>x.id===id&&(x.subject||'general')===oldSb);
   if(idx>=0)C[idx]=updated;else await loadCards();
   toast(`Moved to ${CSUBJ[newSb]||newSb}`,1);cardsUI();markDirty()
  }catch(e){sel.value=oldSb;sel.disabled=false;toast('Move failed: '+e)}});
 $('#cg').querySelectorAll('.note .na button').forEach(b=>b.onclick=async()=>{
  const noteEl=b.closest('.note'),id=+noteEl.dataset.id,sb=noteEl.dataset.sb||'general',c=C.find(x=>x.id===id&&(x.subject||'general')===sb)||C.find(x=>x.id===id),a=b.dataset.a;
  if(!c)return;
  if(a==='e')openEd(c);
  else if(a==='f'){
   b.disabled=true;b.textContent='…';
   try{
    const r=await post('/api/ai/format-card',{body:c.body,instructions:$('#ai-instr').value.trim(),current_subject:sb});
    const out=(r.body||'').trim();
    if(!out)throw new Error('AI returned an empty card.');
    const norm=t=>t.replace(/\s+/g,' ').trim();
    if(norm(out)===norm(c.body)){toast('AI returned the same text — try again or add an instruction',0);b.disabled=false;b.textContent='AI format';return}
    const det=CSUBJ[r.subject]?r.subject:sb;
    await post('/api/cards/'+id,{body:out,color:c.color,subject:det,source_subject:sb},'PUT');
    toast(det!==sb?`Formatted · moved to ${CSUBJ[det]}`:'Formatted',1);loadCards();markDirty()}
   catch(e){toast('AI failed: '+e);b.disabled=false;b.textContent='AI format'}}
  else if(await dlg({title:'Delete card?',msg:'This cannot be undone.',danger:1,ok:'Delete'})){try{await post('/api/cards/'+id+'?subject='+encodeURIComponent(sb),{},'DELETE');loadCards();markDirty()}catch(e){toast('Delete failed: '+e)}}})}
function closeStudy(){stopType();$('#t-cards').classList.remove('studying');$('#sv').hidden=true;$('#cg').hidden=false;cardsUI()}
function shufUI(){
 const b=$('#shufb');if(!b)return;
 b.textContent='Shuffle: '+(studyShuf?'on':'off');
 b.setAttribute('aria-pressed',studyShuf?'true':'false');
}
function study(){
 const list=cList();
 if(!list.length)return toast(cQuery()?'No cards match your search':C.length?'No cards in this subject':'No cards yet');
 deck=studyShuf?shuf([...list]):[...list];
 studyTotal=deck.length;studyGot=0;studyAgain=0;againSeen.clear();
 di=0;$('#t-cards').classList.add('studying');$('#cg').hidden=true;$('#sv').hidden=false;deckUI();
}
function nextCard(){stopType();if(di<deck.length)di++;deckUI()}
function gotCard(){if(di>=deck.length)return;studyGot++;nextCard()}
function prevCard(){if(di<=0)return;stopType();di--;deckUI()}
function againCard(){
 if(di>=deck.length)return;
 stopType();
 const c=deck[di],k=(c.subject||'general')+'#'+c.id,seen=againSeen.get(k)||0;
 if(seen>=2){toast('Seen twice already — moving on');di++;deckUI();return}
 againSeen.set(k,seen+1);studyAgain++;deck.push(c);di++;deckUI();
}
function studyBody(){return $('#sv')&&$('#sv').querySelector('.note .nb')}
function isTyping(){const b=studyBody();return !!(b&&b.classList.contains('typing'))}
function revealCard(){const b=studyBody();if(b&&b.onclick){b.onclick();return true}return false}
function deckUI(){
 stopType();
 const sv=$('#sv');
 if(!deck.length){sv.innerHTML='';return}
 if(di>=deck.length){
  sv.innerHTML=`<div class="study-shell"><div class="card q study-done">
   <h3>Round complete</h3>
   <p class="mut">${studyTotal} card${studyTotal===1?'':'s'} in this round${studyShuf?' · shuffled order':' · in order'}.</p>
   <div class="ugrid study-stats">
    <div class="ustat inset"><span class="mut">Got it</span><b class="up">${studyGot}</b></div>
    <div class="ustat inset"><span class="mut">Again</span><b class="sk">${studyAgain}</b></div>
    <div class="ustat inset"><span class="mut">Cards</span><b>${studyTotal}</b></div>
   </div>
   <div class="acts"><button class="btn p" id="rs">Study again</button><button class="btn" id="back">Back to cards</button></div>
   <p class="mut">${studyShuf?'The next round reshuffles automatically.':'Shuffle is off — the next round keeps card order.'}</p>
  </div></div>`;
  $('#rs').onclick=study;$('#back').onclick=closeStudy;return;
 }
 const c=deck[di],sb=c.subject||'general',total=deck.length,pct=(di+1)/total*100;
 sv.innerHTML=`<div class="study-shell">
  <div class="study-head"><span class="study-pos" aria-live="polite"><b>${di+1}</b> / ${total}</span><span class="mut">${studyShuf?'Shuffled':'In order'} · ${esc(CSUBJ[sb]||sb)}</span><button type="button" class="lnk" id="cl">✕ Close</button></div>
  <div class="track study-track" role="progressbar" aria-label="Study progress" aria-valuemin="1" aria-valuemax="${total}" aria-valuenow="${di+1}"><i id="sp-bar" style="width:${pct.toFixed(2)}%"></i></div>
  <div class="note lg" id="study-note" style="--nc:${c.color};background:${c.color}">
   <span class="nsb-tag">${esc(CSUBJ[sb]||sb)}</span>
   <div class="nb md">${md(c.body,0,1)}</div>
  </div>
  <div class="acts study-acts">
   <button type="button" class="btn" id="pv"${di?'':' disabled'}>← Back</button>
   <button type="button" class="btn" id="ag">Again</button>
   <button type="button" class="btn p" id="gt">Got it</button>
  </div>
  <p class="mut study-keys">Tap the card to show it all · <kbd>Space</kbd> / <kbd>→</kbd> got it · <kbd>R</kbd> again · <kbd>←</kbd> back · <kbd>Esc</kbd> close</p>
 </div>`;
 const bodyEl=sv.querySelector('.note .nb');
 math(bodyEl);
 const note=sv.querySelector('#study-note');
 typeCard(bodyEl,()=>{note.classList.remove('typing');note.onclick=null});
 note.classList.add('typing');
 note.onclick=()=>{if(bodyEl.onclick)bodyEl.onclick()};
 $('#pv').onclick=prevCard;
 $('#ag').onclick=againCard;
 $('#gt').onclick=gotCard;
 $('#cl').onclick=closeStudy;
}
$('#studyb').onclick=study;
$('#addc').onclick=()=>openEd(null);
$('#shufb').onclick=()=>{studyShuf=!studyShuf;localStorage.studyShuf=studyShuf?'1':'0';shufUI();toast('Shuffle '+(studyShuf?'on':'off')+' for study',1)};
let cqTimer=null;
$('#c-q').oninput=()=>{clearTimeout(cqTimer);cqTimer=setTimeout(cardsUI,120)};
shufUI();
/* keyboard shortcuts for the study screen (ignored while typing in a field) */
document.addEventListener('keydown',e=>{
 if($('#t-cards').hidden||$('#sv').hidden)return;
 if(!$('#ed').hidden||!$('#cmp').hidden||!$('#xe').hidden||!$('#dlg').hidden||!$('#tpl').hidden)return;
 if($('#pad-panel')&&!$('#pad-panel').hidden)return;
 const t=e.target||{};
 if(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName||''))return;
 if(e.ctrlKey||e.metaKey||e.altKey)return;
 const k=e.key;
 if((k===' '||k==='Enter')&&t.tagName==='BUTTON')return;
 if(k===' '||k==='Enter'||k==='ArrowRight'){
  e.preventDefault();
  if(di>=deck.length)return;
  if(isTyping())revealCard();else gotCard();
 }else if(k==='ArrowLeft'){e.preventDefault();prevCard()}
 else if(k==='r'||k==='R'){e.preventDefault();againCard()}
 else if(k==='Escape'){e.preventDefault();closeStudy()}
});

/* editor */
function edSbUI(){
 $('#ed-sb').innerHTML=Object.entries(CSUBJ).map(([k,v])=>`<button type="button" class="chip${edSubj===k?' on':''}" data-k="${k}" aria-pressed="${edSubj===k}">${v}</button>`).join('');
 $('#ed-sb').querySelectorAll('.chip').forEach(b=>b.onclick=()=>{edSubj=b.dataset.k;edSbUI()})}
function swUI(){$('#csw').innerHTML=CC.map(c=>`<button type="button" data-c="${c}" style="background:${c}" class="${c===edColor?'on':''}" title="Card colour ${c}" aria-label="Card colour ${c}" aria-pressed="${c===edColor}"></button>`).join('');
 $('#csw').querySelectorAll('button').forEach(b=>b.onclick=()=>{edColor=b.dataset.c;swUI()})}
function renderEdPreview(){
 const body=$('#edit-md').value;
 const preview=$('#edit-preview');
 preview.innerHTML=body.trim()?md(body,0,1):'<p class="mut">Your preview will appear here.</p>';
 math(preview)}
function edModeUI(mode,focus=true){
 if(mode!==edMode){
  if(mode==='visual'){
   $('#edit').innerHTML=md($('#edit-md').value,0,1);math($('#edit'));
  }else{
   $('#edit-md').value=h2m($('#edit'));renderEdPreview();
  }
 }
 edMode=mode;
 const isMarkdown=mode==='markdown';
 $('#ed-markdown-panel').hidden=!isMarkdown;
 $('#ed-visual-panel').hidden=isMarkdown;
 $('#ed-md-tab').classList.toggle('on',isMarkdown);
 $('#ed-md-tab').setAttribute('aria-pressed',String(isMarkdown));
 $('#ed-visual-tab').classList.toggle('on',!isMarkdown);
 $('#ed-visual-tab').setAttribute('aria-pressed',String(!isMarkdown));
 $('#ed-mode-hint').textContent=isMarkdown?'Write Markdown — the preview updates as you type.':'Use the formatting toolbar to edit visually.';
 if(focus)(isMarkdown?$('#edit-md'):$('#edit')).focus()}
$('#ed-md-tab').onclick=()=>edModeUI('markdown');
$('#ed-visual-tab').onclick=()=>edModeUI('visual');
$('#edit-md').oninput=renderEdPreview;
function openEd(c){
 edId=c?c.id:null;edColor=c?c.color:CC[C.length%CC.length];
 edOrigSubj=c?(c.subject||'general'):null;
 edSubj=c?(c.subject||'general'):(csb!=='all'&&CSUBJ[csb]?csb:'general');
 $('#edt').textContent=c?'Edit card':'New card';
 const body=c?(c.body||''):'';
 $('#edit-md').value=body;renderEdPreview();
 $('#edit').innerHTML=md(body,0,1);math($('#edit'));
 edMode='markdown';edModeUI('markdown',false);
 edSbUI();swUI();$('#ed').hidden=false;$('#edit-md').focus();document.execCommand('styleWithCSS',false,false)}
function closeEd(){$('#ed').hidden=true}
$('#ecancel').onclick=closeEd;
$('#ed').addEventListener('click',e=>{if(e.target===$('#ed'))closeEd()});
document.addEventListener('keydown',e=>{
 if($('#ed').hidden)return;
 if(e.key==='Escape'){e.preventDefault();closeEd()}
 else if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();$('#esave').click()}
});
$('#tbar').onmousedown=e=>e.preventDefault();
$('#tbar').onclick=async e=>{
 const b=e.target.closest('button');if(!b)return;const c=b.dataset.c;$('#edit').focus();
 if(c==='h')document.execCommand('formatBlock',false,document.queryCommandValue('formatBlock').toLowerCase()==='h3'?'div':'h3');
 else if(c==='quote'){
  const sel=getSelection(),n=sel.rangeCount?sel.getRangeAt(0).commonAncestorContainer:null;
  const bq=(n&&n.nodeType===3?n.parentElement:n)?.closest?.('#edit blockquote');
  if(bq){
   const frag=document.createDocumentFragment();
   while(bq.firstChild){
    const ch=bq.firstChild;
    if(ch.nodeType===1&&/^(P|DIV|H[1-6]|UL|OL|TABLE|BLOCKQUOTE)$/.test(ch.tagName))frag.append(ch);
    else{const d=document.createElement('div');d.append(ch);while(bq.firstChild&&!(bq.firstChild.nodeType===1&&/^(P|DIV|H[1-6]|UL|OL|TABLE|BLOCKQUOTE)$/.test(bq.firstChild.tagName)))d.append(bq.firstChild);frag.append(d)}
   }
   bq.replaceWith(frag);
  }else document.execCommand('formatBlock',false,'blockquote')}
 else if(c==='mark'){
  const sel=getSelection(),t=sel?sel.toString():'';
  if(t)document.execCommand('insertHTML',false,'<mark>'+esc(t)+'</mark>');
  else if(sel&&sel.rangeCount){
   const r=sel.getRangeAt(0);const m=document.createElement('mark');m.textContent='\u200b';
   r.deleteContents();r.insertNode(m);r.setStart(m.firstChild,1);r.collapse(true);
   sel.removeAllRanges();sel.addRange(r);
  }else{toast('Select the text to highlight');return}
 }
 else if(c==='table'){
  const sel=getSelection(),rng=sel.rangeCount?sel.getRangeAt(0).cloneRange():null;
  const v=await dlg({title:'Insert table',msg:'Rows × columns (max 20 × 8)',input:[3,2,'Rows','Columns'],ok:'Insert'});
  if(!v)return;$('#edit').focus();if(rng){sel.removeAllRanges();sel.addRange(rng)}
  const r=Math.min(Math.max(+v[0]||0,1),20),k=Math.min(Math.max(+v[1]||0,1),8);let h='<table>';
  for(let i=0;i<r;i++){h+='<tr>'+Array(k).fill(i?'<td>&nbsp;</td>':'<th>&nbsp;</th>').join('')+'</tr>'}
  document.execCommand('insertHTML',false,h+'</table><div><br></div>')}
 else if(c==='clear')document.execCommand('removeFormat');
 else document.execCommand(c)};
$('#ed-ai').onclick=async()=>{
 const body=(edMode==='markdown'?$('#edit-md').value:h2m($('#edit'))).trim();
 if(!body)return toast('Card is empty');
 const b=$('#ed-ai');b.disabled=true;b.textContent='Formatting…';
 try{
  const r=await post('/api/ai/format-card',{body,instructions:$('#ai-instr').value.trim(),current_subject:edId?(edOrigSubj||edSubj):''});
  const out=(r.body||'').trim();
  if(!out)throw new Error('AI returned an empty card.');
  const norm=t=>t.replace(/\s+/g,' ').trim();
  if(norm(out)===norm(body)){toast('AI returned the same text — try again or add an instruction',0);return}
  if(edMode==='markdown'){$('#edit-md').value=out;renderEdPreview()}
  else{$('#edit').innerHTML=md(out,0,1);math($('#edit'))}
  const det=CSUBJ[r.subject]?r.subject:'';
  if(det&&det!==edSubj){edSubj=det;edSbUI();toast(`Formatted · subject: ${CSUBJ[det]}`,1)}
  else toast('Formatted',1)
 }catch(e){toast('AI failed: '+e)}
 finally{b.disabled=false;b.textContent='✨ AI format'}};
$('#edit').onpaste=e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'))};
$('#esave').onclick=async()=>{
 const body=(edMode==='markdown'?$('#edit-md').value:h2m($('#edit'))).trim();
 if(!body)return toast('Card is empty');
 const btn=$('#esave');if(btn.disabled)return;
 btn.disabled=true;btn.textContent='Saving…';
 try{edId?await post('/api/cards/'+edId,{body,color:edColor,subject:edSubj,source_subject:edOrigSubj},'PUT'):await post('/api/cards',{body,color:edColor,subject:edSubj});
  $('#ed').hidden=true;if(!$('#t-cards').hidden)loadCards();else toast('Card saved',1);markDirty()}
 catch(e){toast('Save failed: '+e)}
 finally{btn.disabled=false;btn.textContent='Save'}};

/* HTML (editor) -> Markdown */
function h2m(root){
 const wrap=(s,m)=>{const t=s.trim();return t?s.match(/^\s*/)[0]+m+t+m+s.match(/\s*$/)[0]:s};
 const kids=n=>[...n.childNodes].map(node).join('');
 // Browsers can represent an underline as a styled span instead of a <u> tag.
 // Store either representation as <u> so it survives editing and reloading.
 const underlined=(n,text)=>{
  const style=n.style;
  return style&&/\bunderline\b/i.test(`${style.textDecoration} ${style.textDecorationLine}`)
   ?'<u>'+text+'</u>':text;
 };
 function node(n){
  if(n.nodeType===3)return n.textContent.replace(/\u00a0/g,' ');
  if(n.nodeType!==1)return'';
  // KaTeX-rendered math (e.g. after AI format): recover the LaTeX source
  // from the annotation so $...$ / $$...$$ survives a save round-trip.
  if(n.classList&&(n.classList.contains('katex')||n.classList.contains('katex-display'))){
   const ann=n.querySelector('annotation');
   const tex=ann?ann.textContent.trim():'';
   if(tex)return n.classList.contains('katex-display')?'$$'+tex+'$$':'$'+tex+'$';
   return''}
  const t=n.tagName.toLowerCase();
  switch(t){
   case'b':case'strong':return underlined(n,wrap(kids(n),'**'));
   case'i':case'em':return underlined(n,wrap(kids(n),'*'));
   case's':case'strike':case'del':return underlined(n,wrap(kids(n),'~~'));
   case'u':case'ins':return'<u>'+kids(n)+'</u>';
   case'mark':return underlined(n,'<mark>'+kids(n)+'</mark>');
   case'pre':return'\n\n```\n'+n.textContent.replace(/\u00a0/g,' ').trimEnd()+'\n```\n\n';
   case'code':return'`'+kids(n)+'`';
   case'img':return '!['+(n.alt||'')+']('+(n.src||'')+')';
   case'a':return '['+kids(n)+']('+(n.href||'')+')';
   case'br':return'\n';
   case'h1':case'h2':case'h3':case'h4':case'h5':case'h6':return'\n\n'+'#'.repeat(+t[1])+' '+kids(n).trim()+'\n\n';
   case'blockquote':{
    const inner=kids(n).replace(/\n{3,}/g,'\n\n').trim();
    if(!inner)return'';
    return'\n\n'+inner.split('\n').map(l=>l?'> '+l:'>').join('\n')+'\n\n'}
   case'ul':case'ol':return'\n\n'+[...n.children].filter(x=>x.tagName==='LI').map((li,i)=>(t==='ol'?(i+1)+'. ':'- ')+kids(li).trim().replace(/\n/g,'\n   ')).join('\n')+'\n\n';
   case'table':{
    const rows=[...n.querySelectorAll('tr')].map(r=>[...r.children].map(c=>kids(c).trim().replace(/\n+/g,'<br>').replace(/\|/g,'\\|')||' '));
    if(!rows.length)return'';
    const w=Math.max(...rows.map(r=>r.length)),row=r=>'| '+Array.from({length:w},(_,i)=>r[i]||' ').join(' | ')+' |';
    return'\n\n'+row(rows[0])+'\n|'+' --- |'.repeat(w)+'\n'+rows.slice(1).map(row).join('\n')+'\n\n'}
   case'p':return underlined(n,kids(n))+'\n\n';
   case'div':return underlined(n,kids(n))+'\n';
   default:return underlined(n,kids(n))}}
 return node(root).replace(/\n{3,}/g,'\n\n').trim()}

/* files (list is light; question bodies are paged in 25 at a time) */
let FST='all',FSORT='name',fqTimer=null;
const FILE_STATUS=[['all','All'],['new','Not started'],['wip','In progress'],['done','Completed']];
function fileEntries(){
 const byFile={};IDX.forEach(q=>{(byFile[q.f]=byFile[q.f]||[]).push(q)});
 return FILES.map(f=>{
  const k=stats(byFile[f.f]||[]);
  return {f:f.f,label:fileLabel(f.f),k,u:Math.max(0,k.t-k.a)};
 });
}
const fileStatus=e=>!e.k.t||!e.k.a?'new':e.k.a>=e.k.t?'done':'wip';
function filesUI(){
 FV.file=null;
 $('#fv').hidden=true;$('#newq-view').hidden=true;$('#files-list').hidden=false;
 const all=fileEntries(),q=($('#f-q').value||'').trim().toLowerCase();
 const cName=(a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true});
 const searched=q?all.filter(e=>e.label.toLowerCase().includes(q)||e.f.toLowerCase().includes(q)):all;
 const counts={all:searched.length,new:0,wip:0,done:0};
 searched.forEach(e=>counts[fileStatus(e)]++);
 seg('#f-st',FILE_STATUS.map(([k,v])=>[k,`${v}<span class="cnt-b">${counts[k]||0}</span>`]),FST,k=>{FST=k;filesUI()});
 let list=searched.filter(e=>FST==='all'||fileStatus(e)===FST);
 if(FSORT==='progress')list.sort((a,b)=>(a.k.t?a.k.a/a.k.t:1)-(b.k.t?b.k.a/b.k.t:1)||cName(a,b));
 else if(FSORT==='size')list.sort((a,b)=>b.k.t-a.k.t||cName(a,b));
 else list.sort(cName);
 const sortSel=$('#f-sort');if(sortSel)sortSel.value=FSORT;
 const shown=list.reduce((n,e)=>n+e.k.t,0);
 $('#f-cnt').textContent=q?`${list.length} matching file${list.length===1?'':'s'} · ${shown} questions`
  :`${list.length} of ${all.length} files · ${shown} questions`;
 $('#fl').innerHTML=list.length?`<div class="file-list">`+list.map(e=>{
  const k=e.k,bits=[`${k.t} question${k.t===1?'':'s'}`,`${k.a} done`];
  if(e.u)bits.push(`${e.u} new`);
  if(k.i)bits.push(`${k.i} incorrect`);
  return `<button type="button" class="card tile" data-f="${e.f}"><b class="file-name">${esc(e.label)}</b><span class="mut">${bits.join(' · ')}</span><div class="track"><i style="width:${pc(k.a,k.t)}%"></i></div></button>`;
 }).join('')+`</div>`:`<div class="mut">${FILES.length?(q?`No files match “${esc($('#f-q').value.trim())}”.`:'No files match these filters.'):'No question files yet. Create one from the template to get started.'}</div>`;
 $('#fl').querySelectorAll('.tile').forEach(b=>b.onclick=()=>openFile(b.dataset.f))}
$('#f-q').oninput=()=>{clearTimeout(fqTimer);fqTimer=setTimeout(filesUI,120)};
$('#f-sort').onchange=e=>{FSORT=e.target.value;filesUI()};
/* new question file (hand-written KaTeX Markdown from the template) */
let TPL=null;
async function getTemplate(){
 if(TPL)return TPL;
 try{TPL=await getJSON('/api/template')}catch(e){toast('Template load failed: '+e.message);TPL={template:'',example:''}}
 return TPL}
function nqFilename(){
 const phase=$('#nq-phase').value,model=phase==='MT';
 $('#nq-subject-wrap').hidden=model;
 return [$('#nq-co').value,$('#nq-mode').value,phase,...(model?[]:[$('#nq-subject').value]),$('#nq-number').value].join('_')+'.md';
}
function updateNqName(){$('#nq-name').textContent=$('#nq-number').value?fileLabel(nqFilename()):'Choose a file number'}
['nq-co','nq-mode','nq-phase','nq-subject','nq-number'].forEach(id=>$('#'+id).addEventListener('input',updateNqName));
updateNqName();
$('#add-nq').onclick=async()=>{
 $('#files-list').hidden=true;$('#fv').hidden=true;$('#newq-view').hidden=false;
 $('#nq-result').hidden=true;
 if(!$('#nq-text').value){const tpl=await getTemplate();$('#nq-text').value=tpl.template||''}
};
$('#nq-back').onclick=filesUI;
$('#nq-form').onsubmit=async e=>{
 e.preventDefault();const btn=$('#nq-submit'),result=$('#nq-result');
 const name=nqFilename(),text=$('#nq-text').value;
 btn.disabled=true;btn.textContent='Saving…';result.hidden=true;result.replaceChildren();
 try{
  const d=await post('/api/question-file',{name,text});
  const title=document.createElement('strong');title.className='up';title.textContent=`Saved ${fileLabel(d.filename)} · ${d.questions} questions`;result.append(title);
  const info=document.createElement('p');info.className='mut';info.textContent=`Saved to ${d.location}`;result.append(info);
  markDirty();try{await loadIndex()}catch(_){const note=document.createElement('p');note.className='mut';note.textContent='Saved, but the file list could not be refreshed. Reload the page to see it.';result.append(note)}
 }catch(err){const msg=document.createElement('p');msg.className='dn';msg.textContent=err.message||String(err);result.append(msg)}
 finally{result.hidden=false;btn.disabled=false;btn.textContent='Save file'}
};

/* question template viewer (rendered example + raw Markdown) */
$('#tpl-btn').onclick=async()=>{
 const tpl=await getTemplate();
 $('#tpl-render').innerHTML=md(tpl.example||'',0,1);
 math($('#tpl-render'));
 $('#tpl-raw').textContent=tpl.template||'';
 $('#tpl').hidden=false;
};
$('#tpl-close').onclick=()=>{$('#tpl').hidden=true};
$('#tpl-copy').onclick=async()=>{
 try{await navigator.clipboard.writeText($('#tpl-raw').textContent);toast('Template copied',1)}
 catch(e){toast('Copy failed: '+e)}
};

function fileCard(q){
 return `<div class="card q"><div class="qh"><span>Q${q.n}</span><span class="qh-r"><span class="${sc(q.st)}">${q.st||'new'}</span>${starBtn(q.file,q.n,q.cat==='starred')}</span></div>
  <div class="stem">${md(q.stem)}</div>
  <div class="acts file-practice"><button type="button" class="btn" data-practice-q="${q.n}">Practice this question</button></div>
  ${q.opts.map((o,i)=>`<div class="opt done${i===q.ans?' ok':''}"><b>${'ABCD'[i]||i+1}</b><span>${md(o,1)}</span></div>`).join('')}
  ${q.exp?`<div class="sol inset md">${md(q.exp,0,1)}</div>`:''}</div>`;
}
/* File view: the question list can be filtered by status and sorted by
   status (incorrect -> correct -> skipped -> unattempted). The sort choice is
   remembered per browser; filtering/sorting is applied on the server, so
   "Load more" keeps the same order across pages. */
const FV_STATUS=[['all','All'],['incorrect','Incorrect'],['correct','Correct'],['skipped','Skipped'],['new','Unattempted']];
let FV={file:null,status:'all',sort:'number'},fvTok=0;
function fvStatusUI(counts){
 const total=counts&&typeof counts.all==='number'?counts:null;
 if(total){
  $('#fv-status').innerHTML=FV_STATUS.map(([k,v])=>`<button type="button" class="chip${FV.status===k?' on':''}" data-k="${k}" aria-pressed="${FV.status===k}">${v}<span class="cnt-b">${total[k]||0}</span></button>`).join('');
  $('#fv-status').querySelectorAll('.chip').forEach(b=>b.onclick=()=>{FV.status=b.dataset.k;openFile(FV.file,true)});
 }
 $('#fv-sort').value=FV.sort;
}
function saveFv(){
 try{localStorage.fvSort=FV.sort}catch(_){}
}
function restoreFv(){
 const so=(()=>{try{return localStorage.fvSort}catch(_){return''}})();
 return so==='status'?'status':'number';
}
async function openFile(name,keepScroll){
 const items=IDX.filter(q=>q.f===name),s=stats(items),u=Math.max(0,s.t-s.a);
 // A newly opened file starts on "All"; the status sort is remembered.
 const fresh=name!==FV.file;
 FV={file:name,status:fresh?'all':FV.status,sort:fresh?restoreFv():FV.sort};
 const token=++fvTok;let offset=0;
 const alreadyOpen=!$('#fv').hidden;
 if(!alreadyOpen){
  $('#files-list').hidden=true;$('#newq-view').hidden=true;$('#fv').hidden=false;
 }
 $('#fv-info').innerHTML=`<h3>${esc(fileLabel(name))}</h3>
   <span class="mut">${s.t} questions · ${s.a} attempted · ${u} unattempted</span>
   <span class="mut"><span class="up">${s.c} correct</span> · <span class="dn">${s.i} incorrect</span> · <span class="sk">${s.s} skipped</span></span>`;
 $('#fv-acts').innerHTML=`<button class="btn p" id="practice-file" ${s.t?'':'disabled'}>Practice all</button>
   <button class="btn" id="practice-new" ${u?'':'disabled'}>Practice unattempted${u?' ('+u+')':''}</button>
   <button class="btn" id="practice-wrong" ${s.i?'':'disabled'}>Review incorrect${s.i?' ('+s.i+')':''}</button>`;
 $('#fb').onclick=filesUI;
 $('#practice-file').onclick=()=>practiceFile(name);
 $('#practice-new').onclick=()=>practiceFile(name,null,'new');
 $('#practice-wrong').onclick=()=>practiceFile(name,null,'incorrect');
 $('#fv-sort').value=FV.sort;
 const list=$('#fq'),moreButton=$('#fm');
 list.innerHTML='';
 moreButton.hidden=true;
 $('#fv-status').innerHTML='';
 $('#fv-cnt').textContent='';
 $('#fv-sort').onchange=e=>{FV.sort=e.target.value;saveFv();openFile(FV.file,true)};
 list.onclick=e=>{
  const button=e.target.closest('[data-practice-q]');
  if(button){practiceFile(name,Number(button.dataset.practiceQ));return}
  const star=e.target.closest('.star[data-star]');
  if(star)toggleStar(name,Number(star.dataset.n),star);
 };
 if(!keepScroll)scrollTo(0,0);
 const more=async()=>{
  moreButton.disabled=true;
  try{
   const data=await getJSON(`/api/file/${encodeURIComponent(name)}?offset=${offset}&limit=25&status=${encodeURIComponent(FV.status)}&sort=${encodeURIComponent(FV.sort)}`);
   if(token!==fvTok||!list.isConnected)return;
   if(!Array.isArray(data.items))throw data.error||'load failed';
   fvStatusUI(data.counts);
   const block=document.createElement('div');block.innerHTML=data.items.map(fileCard).join('');math(block);list.append(...block.childNodes);
   offset+=data.items.length;moreButton.hidden=offset>=data.total;
   $('#fv-cnt').textContent=(FV.status==='all'?`${data.total} question${data.total===1?'':'s'}`
     :`${data.total} ${FV_STATUS.find(([k])=>k===FV.status)[1].toLowerCase()} · ${data.counts.all} total`)
     +(FV.sort==='status'?' · sorted by status':'');
   if(!data.total)list.innerHTML=`<p class="mut">${FV.status==='all'?'No questions in this file.':`No ${FV_STATUS.find(([k])=>k===FV.status)[1].toLowerCase()} questions in this file.`}</p>`;
  }catch(e){if(token===fvTok&&list.isConnected)toast('Load failed: '+e)}
  finally{if(token===fvTok)moreButton.disabled=false}
 };
 moreButton.onclick=more;moreButton.hidden=false;await more();
}

/* settings */
const ACC=['#16315f','#7b83e0','#0f9d8a','#d9485f','#e08a1e'];
function updateFontOptions(){
 const select=$('#font');
 select.querySelectorAll('option[data-custom-font]').forEach(option=>option.remove());
 FONT_LIST.forEach(font=>{
  const option=new Option(font.name+' (custom TTF)','custom:'+font.filename);
  option.dataset.customFont='1';select.add(option);
 });
 const exists=[...select.options].some(option=>option.value===P.font);
 if(!exists&&P.font.startsWith('custom:'))P.font='Nunito';
 select.value=P.font;applyUI();
}
async function loadCustomFonts(){
 try{
  FONT_LIST=await getJSON('/api/fonts');
  let style=document.getElementById('custom-font-faces');
  if(!style){style=document.createElement('style');style.id='custom-font-faces';document.head.append(style)}
  style.textContent=FONT_LIST.map(font=>`@font-face{font-family:"${font.family}";src:url("${font.url}") format("truetype");font-display:swap}`).join('\n');
  updateFontOptions();
 }catch(e){$('#font-hint').textContent='Custom fonts could not be loaded.'}
}
function setUI(){
 document.querySelectorAll('#gl-mode button').forEach(b=>b.classList.toggle('on',b.dataset.g===(P.gl==='lite'?'lite':'full')));
 document.querySelectorAll('#ui-style button,#lp-ui button,.lp-style').forEach(b=>b.classList.toggle('on',b.dataset.u===P.ui));
 document.querySelectorAll('#theme button').forEach(b=>b.classList.toggle('on',b.dataset.v===P.theme));
 $('#sw').innerHTML=ACC.map(c=>`<button data-c="${c}" style="background:${c}" class="${c===P.accent?'on':''}"></button>`).join('')+`<input type="color" id="cc" value="${P.accent}">`;
 $('#sw').querySelectorAll('button').forEach(b=>b.onclick=()=>{P.accent=b.dataset.c;applyUI();setUI()});
 $('#cc').onchange=e=>{P.accent=e.target.value;applyUI();setUI()};
 $('#font').value=P.font;$('#size').value=P.size;$('#szv').textContent=P.size+'px'}
document.querySelectorAll('#theme button').forEach(b=>b.onclick=()=>{P.theme=b.dataset.v;applyUI();setUI()});
const setStyle=u=>{P.ui=u;applyUI();setUI()};
document.querySelectorAll('#gl-mode button').forEach(b=>b.onclick=()=>{P.gl=b.dataset.g;applyUI();setUI()});
document.querySelectorAll('#ui-style button,#lp-ui button,.lp-style').forEach(b=>b.onclick=()=>setStyle(b.dataset.u));
$('#ui-quick').onclick=()=>{setStyle(P.ui==='glass'?'neu':'glass');toast((P.ui==='glass'?'Glass':'Neumorphic')+' interface',1)};
$('#lp-theme').onclick=()=>{P.theme=P.theme==='dark'?'light':'dark';applyUI();setUI()};
$('#font').onchange=e=>{P.font=e.target.value;applyUI()};
$('#size').oninput=e=>{P.size=+e.target.value;$('#szv').textContent=P.size+'px';applyUI()};
setUI();loadCustomFonts();
const fmt=n=>{n=+n||0;return n>=1e6?(n/1e6).toFixed(n>=1e7?0:1)+'M':n>=1e3?(n/1e3).toFixed(n>=1e4?0:1)+'k':n.toLocaleString()};
async function aiPanel(){
 try{
  const u=await getJSON('/api/ai/usage');
  $('#u-req').textContent=fmt(u.requests);
  $('#u-in').textContent=fmt(u.prompt_tokens);
  $('#u-out').textContent=fmt(u.output_tokens);
  $('#u-tot').textContent=fmt(u.total_tokens);
  const bits=[];
  if(u.failed)bits.push(`${fmt(u.failed)} failed`);
  if(u.last_model)bits.push(`last model: ${u.last_model}`);
  if(u.last_at)bits.push(`last call: ${new Date(u.last_at).toLocaleString()}`);
  if(u.since)bits.push(`counting since: ${new Date(u.since).toLocaleTimeString()}`);
  $('#um').textContent=bits.length?bits.join(' · '):'No AI call in this process yet.';
  $('#gm').textContent=(u.server_key?'Server key is set.':'No server key found on the server.')
   +` Default model: ${u.model}. Key and model are read from the server (GEMINI_API_KEY, GEMINI_MODEL).`
  spPanel();
 }catch(e){$('#um').textContent='Usage unavailable: '+e}
}
$('#ureset').onclick=async()=>{try{await post('/api/ai/usage/reset');await aiPanel();toast('Counters reset',1)}catch(e){toast('Reset failed: '+e)}};
let SP=null;
async function spPanel(){
 const view=$('#sp-view'),btn=$('#sp-toggle');
 try{
  SP=await getJSON('/api/ai/system-prompt');
  const hl=SP.highlights_explanation&&SP.highlights_card;
  $('#sp-sum').innerHTML=`${hl?'✅':'⚠️'} <mark>&lt;mark&gt;</mark> highlight instructions: explanation ${SP.highlights_explanation?'on':'missing'}, card ${SP.highlights_card?'on':'missing'} · ${SP.explanation.length+SP.card_format.length} chars`;
 }catch(e){$('#sp-sum').textContent='System prompt unavailable: '+e;return}
 const draw=()=>{
  const open=!view.hidden;
  btn.textContent=open?'Hide system prompt ▴':'Show system prompt ▾';
  btn.setAttribute('aria-expanded',String(open));
  if(open&&SP)view.textContent='# Explanation system prompt\n'+SP.explanation+'\n\n# Card format system prompt\n'+SP.card_format;
 };
 btn.onclick=()=>{view.hidden=!view.hidden;draw()};
 draw();
}
async function loadIndex(){
 const d=await getJSON('/api/index');
 if(!Array.isArray(d))throw new Error('Question index returned an invalid format.');
 FILES=d;QC.clear();
 if(!FILES.length)toast('No question files found. Check questions/ or configure DATA_REPO for GitHub storage.');
 IDX=d.flatMap(f=>f.q.map(([n,c,s])=>({f:f.f,n,st:ST[c]||'',star:!!s,co:f.co,mo:f.mo,ph:f.ph,sb:f.sb})));
 dash();landStats();fUI();stc();build();if(!$('#t-files').hidden && $('#newq-view').hidden)filesUI()}

$('#go').onclick=build;
const t0=localStorage.tab;
tab(['dash','questions','cards','files','settings'].includes(t0)?t0:'dash');
fUI();stc();
loadIndex().catch(e=>toast('Load failed: '+e));

/* ---------- landing page ---------- */
const TABS=['dash','questions','cards','files','settings'];
function landStats(){
 const q=document.querySelector('[data-s=q]');if(!q)return;
 const a=stats(IDX);
 q.textContent=a.t.toLocaleString();
 document.querySelector('[data-s=f]').textContent=FILES.length.toLocaleString();
 document.querySelector('[data-s=a]').textContent=(a.c+a.i)?pc(a.c,a.c+a.i)+'%':'—'}
function showLanding(){
 document.documentElement.dataset.view='landing';
 $('#landing').hidden=false;sessionStorage.landed='';
 if(location.hash!=='#home')history.replaceState(null,'','#home');
 math($('.lp-visual'));landStats();scrollTo(0,0)}
function openApp(t){
 document.documentElement.dataset.view='app';
 $('#landing').hidden=true;sessionStorage.landed='1';
 if(location.hash==='#home')history.replaceState(null,'',location.pathname+location.search);
 tab(TABS.includes(t)?t:(TABS.includes(localStorage.tab)?localStorage.tab:'dash'))}
document.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openApp(b.dataset.open));
$('#go-home').onclick=showLanding;
$('#lp-more').onclick=()=>$('#lp-features').scrollIntoView({behavior:'smooth',block:'start'});
$('#lp-subj').querySelectorAll('.chip').forEach(b=>b.onclick=()=>{
 openApp('dash');
 const tile=$('#sb .tile[data-k="'+b.dataset.k+'"]');if(tile)tile.click()});
addEventListener('hashchange',()=>{if(location.hash==='#home')showLanding();else if($('#landing')&&!$('#landing').hidden)openApp()});
if(location.hash==='#home'||!sessionStorage.landed)showLanding();else document.documentElement.dataset.view='app';

/* rotating taglines: type one, hold, erase, next, forever */
(()=>{const el=document.getElementById('app-tag');if(!el)return;
 const T=[
  'a web for practicing MAT questions','UNMESH · RETINA MCQs','10k+ solved',
  'Practice. Review. Repeat.','One question at a time.','Make every practice count.',
  'Your next mock starts here.','Build confidence, one MCQ at a time.',
  'From questions to understanding.','Small steps. Stronger scores.',
  'Study smarter, one session at a time.','Keep learning. Keep improving.',
  'KaTeX math, clearer concepts.','Every attempt is progress.',
  'Ready when you are.','Learn a little. Improve a lot.'
 ];
 const reduce=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
 const cur=document.createElement('span');cur.className='cursor';
 let i=0,n=0,dir=1;
 const draw=()=>{el.textContent=T[i].slice(0,n);el.appendChild(cur)};
 if(reduce){el.textContent=T[0];setInterval(()=>{i=(i+1)%T.length;el.textContent=T[i]},3000);return}
 const tick=()=>{
  draw();
  if(dir===1){if(n<T[i].length){n++;return setTimeout(tick,55)}dir=-1;return setTimeout(tick,1800)}
  if(n>0){n--;return setTimeout(tick,28)}
  dir=1;i=(i+1)%T.length;setTimeout(tick,350)};
 setTimeout(tick,1300)})();

/* themed dialogs (replace native confirm/prompt) */
function dlg({title,msg='',input,danger,ok='OK'}){return new Promise(res=>{
 const d=$('#dlg'),b=$('#dlb'),o=$('#dlo');
 $('#dlt').textContent=title;$('#dlm').textContent=msg;$('#dlm').hidden=!msg;o.textContent=ok;o.classList.toggle('dng',!!danger);
 b.innerHTML=input?`<div class="dg"><input type="text" id="dli1" inputmode="numeric" value="${input[0]}" aria-label="${input[2]}"><span class="mut">×</span><input type="text" id="dli2" inputmode="numeric" value="${input[1]}" aria-label="${input[3]}"></div>`:'';
 const done=v=>{d.hidden=true;o.onclick=c.onclick=d.onkeydown=null;res(v)};
 const c=$('#dlc');
 o.onclick=()=>done(input?[$('#dli1').value,$('#dli2').value]:true);
 c.onclick=()=>done(input?null:false);
 d.onkeydown=e=>{if(e.key==='Escape')c.click();else if(e.key==='Enter')o.click()};
 d.hidden=false;(input?$('#dli1'):o).focus()})}
