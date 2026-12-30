'use strict';
// 网页版由 web/site/host.js 提供 webApi，代替本机程序的 /api/*；进度只存在浏览器里，没有电脑间同步
const WEB=!!window.webApi,api=window.webApi||((u,o)=>fetch(u,o));
const $=s=>document.querySelector(s),app=$('#app');
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const day=(d=new Date())=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const plus=n=>{const d=new Date();d.setDate(d.getDate()+n);return day(d)};
const mmss=s=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};

/* ---------- 题库索引 ---------- */
const IDX={},SETS={...BANK.sets},VOC=[],VM=Object.create(null),DICT=Object.create(null),FORM=Object.create(null);
// Part 7 按题干分题型，用来统计弱项
const TYPES=['主旨','细节','推断','NOT','同义词','句意','句子插入'];
const typeOf=s=>/positions marked/.test(s)?'句子插入':/closest in meaning/.test(s)?'同义词':/mean when/.test(s)?'句意':/\bNOT\b/.test(s)?'NOT'
  :/purpose|mainly|main topic|^Why (was|is|did|does) .*(written|write|sent|send|contact)/i.test(s)?'主旨':/suggest|impl(y|ied)|infer|indicat|most likely|probably|true (about|of)|(stated|mentioned) about/i.test(s)?'推断':'细节';
const addSetIdx=s=>s.q.forEach((q,i)=>IDX[s.id+'-'+(i+1)]={q,set:s,part:s.part,tag:'Part '+s.part,ty:s.part===7?typeOf(q.q):''});
for(const q of Object.values(BANK.p5))IDX[q.id]={q,part:5,tag:q.tag};
Object.values(BANK.sets).forEach(addSetIdx);
for(const m of Object.values(BANK.mocks)){for(const q of m.p5)IDX[q.id]={q,part:5,tag:q.tag};for(const s of m.sets){SETS[s.id]=s;addSetIdx(s)}}
for(const l of (window.VOCAB_RAW||'').split('\n')){const f=l.trim().split('|');if(f.length===3)VOC.push(VM[f[0]]={w:f[0],m:f[1],e:f[2]})}
for(const l of (window.DICT_RAW||'').split('\n')){let i=l.indexOf('|');if(i>0)DICT[l.slice(0,i)]=l.slice(i+1);else if((i=l.indexOf('>'))>0)FORM[l.slice(0,i)]=l.slice(i+1)}
const right=q=>q.a??0;
// 诊断用的单句题从 f 批里等距抽，句长接近真题，考点比例也和题库一致
const DIAG={p5:Object.keys(BANK.p5).filter(k=>k[0]==='f').filter((_,i)=>i%13===6).slice(0,15),sets:['s601','s701','s704','s709']};

/* ---------- 进度与保存 ---------- */
let S;const LAST={};let page='home',busy=false,dirty=false,aiUrl='',aiModel='';
const fresh=()=>({v:1,seq:0,log:[],review:{},vocab:{},words:{},days:{},hist:{},reasons:{},results:[],official:[],session:null,exam:EXAM,mt:{}});
let seen; // 上次保存时各条目的内容，用来找出改了哪些
function save(){seen=stampTimes(S,seen,Date.now());S.seq++;dirty=true;flush()}
async function flush(){
  if(busy||!dirty)return;busy=true;dirty=false;
  try{const r=await api('/api/state?'+S.seq,{method:'POST',body:JSON.stringify(S)});if(!r.ok)throw r.status;$('#warn').style.display='none'}
  catch(e){dirty=true;$('#warn').textContent=e===409?'另一个窗口里有更新的进度，这个窗口的没有保存。请刷新本页再继续。':WEB?'进度暂时没能保存，正在重试。请不要关闭页面；如果一直这样，请检查是不是无痕模式，或者存储空间不够。':'进度暂时没能保存，正在重试。请不要关闭窗口；如果一直这样，请检查磁盘空间后重新打开程序。';$('#warn').style.display='block';if(e!==409)setTimeout(flush,3000);busy=false;return}
  busy=false;flush();
}
addEventListener('pagehide',()=>{if(!WEB&&S&&(dirty||busy))navigator.sendBeacon('/api/state?'+S.seq,JSON.stringify(S))});
const ownWord=w=>{if(!VM[w])VOC.unshift(VM[w]={w,...S.words[w],own:1})}; // 用户自己点选加入的词
async function load(){
  let had=false;
  for(const u of ['/api/state','/api/state?bak']){
    const r=await api(u);if(r.status===204)continue;had=true;
    try{if(!r.ok)throw 0;const s=JSON.parse(await r.text());if(!Array.isArray(s.log))throw 0;S=addTimes({...fresh(),...s});seen=itemsOf(S);Object.keys(S.words).forEach(ownWord);if(S.session&&!S.session.steps.every(validStep))S.session=null;return}catch{}
  }
  if(had){app.innerHTML='<div class="card"><h1>进度文件读不出来</h1><p>'+(WEB?'这个浏览器里存的进度已经损坏。':'原文件和备份都无法读取，位置在 %LOCALAPPDATA%\\ToeicReading。可以先复制留底，再重新开始。')+'</p><button id="re">重新开始</button></div>';
    await new Promise(r=>$('#re').onclick=r)}
  S=fresh();seen=itemsOf(S);
}
const validStep=s=>s.type==='word'?!!VM[s.w]:s.type==='q5'?!!IDX[s.id]:!!SETS[s.id];

/* ---------- 两台电脑同步 ---------- */
// 没有设置时 syn.on 为假，下面的都不执行。每台只写云端自己的文件，读到别人的就合并进来
const syn={on:false,dev:'',repo:'',run:null,want:false,seq:-1,at:0,msg:'',files:{}};
const calm=()=>['home','result','set'].includes(page); // 做题中、看列表时不合并，免得画面和数据对不上
const showSyn=()=>{const e=$('#syn');if(e&&syn.on)e.textContent=syn.msg};
const say=m=>{syn.msg=m;showSyn()};
async function synLoad(){const [d,p='']=(await(await fetch('/api/sync-config')).text()).split('\n');Object.assign(syn,{on:!!d,dev:d,repo:p,want:false,seq:-1,at:0,msg:'',files:{}})}
async function synCall(q){
  const r=await fetch('/api/sync?'+q,{method:'POST'}),t=await r.text();if(r.ok)return t;
  let m='';try{m=JSON.parse(t).message}catch{}
  const e=Error(r.status===401||r.status===403?'令牌失效或没有权限，请在设置里重新填写':r.status===404?'找不到私有仓，请检查仓名和令牌':m||(t.length<80&&t)||'错误 '+r.status);e.code=r.status;throw e;
}
function sync(){if(!syn.on)return Promise.resolve();return syn.run??=syncOnce().finally(()=>{syn.run=null})}
async function syncOnce(){
  syn.want=!calm();if(syn.want)return;say('正在同步…');
  for(let n=0;;n++)try{
    const list=JSON.parse(await synCall('list'));if(!Array.isArray(list))throw Error('Gitee 返回的内容不对');
    const now={},skip=[];for(const f of list){const d=/^([\w-]{1,32})\.json$/.exec(f.name)?.[1];if(!d)continue;
      if(syn.files[d]?.sha!==f.sha){const t=await synCall('get='+d);let s=null;try{s=checkState(JSON.parse(t))}catch{skip.push(d)}syn.files[d]={sha:f.sha,s}}else if(!syn.files[d].s)skip.push(d);
      now[d]=syn.files[d]}
    if(!await absorb(Object.values(now).map(f=>f.s).filter(Boolean))){syn.want=true;return say('有新进度，回到首页时合并')}
    await saved();const seq=S.seq,mine=now[syn.dev];const sha=await synCall('put='+(mine?.sha||''));
    syn.files[syn.dev]={sha,s:checkState(JSON.parse(JSON.stringify(S)))};syn.seq=seq;syn.at=Date.now();
    return say(`已同步 ${new Date().toTimeString().slice(0,5)}${skip.length?`，但云端 ${skip.join('、')} 的文件读不出来，已跳过`:''}`);
  }catch(e){if(e.code===400&&n<1)continue; // 云端自己的文件变过，重新拉取合并后再传
    return say(e.code===502?'未同步，联网后自动补上':'未同步：'+e.message)}
}
async function saved(){for(let i=0;busy||dirty;i++){if(i>200)throw Error('本机进度还没存好');await new Promise(r=>setTimeout(r,50))}}
// 合并进本机。先让程序另存一份；等待期间进度可能变了，所以存完重新算。返回假表示现在不方便合并
async function absorb(list){
  if(sameState(S,mergeStates(S,list)))return true;
  await saved();await synCall('backup');if(!calm())return false;
  S=mergeStates(S,list);seen=itemsOf(S);for(const k in LAST)delete LAST[k];for(const l of S.log)LAST[l.k]=l.t;
  for(let i=VOC.length;i--;)if(VOC[i].own){delete VM[VOC[i].w];VOC.splice(i,1)}Object.keys(S.words).forEach(ownWord);
  const s=S.session;if(s){const n=s.steps.slice(0,s.i).filter(validStep).length;s.steps=s.steps.filter(validStep);s.i=Math.min(n,s.steps.length-1);if(!s.steps.length)S.session=null} // 没做完的练习里，去掉已在另一台删掉的词
  save();if(page==='home'){go('home');say(syn.msg)}else if(page==='set')$('#ex').value=S.exam;
  return true;
}
addEventListener('online',()=>sync());
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&Date.now()-syn.at>6e5)sync()});
addEventListener('focus',()=>{if(Date.now()-syn.at>6e5)sync()});

/* ---------- 统计 ---------- */
const firsts=(p,n)=>S.log.filter(l=>l.f&&IDX[l.k]?.part===p).slice(-n);
const rate=a=>a.length?a.filter(l=>l.ok).length/a.length:null;
const pace=(a,sec)=>{a=a.filter(l=>l.ms>0);return a.length?a.reduce((t,l)=>t+Math.min(l.ms/1000,sec*3),0)/a.length:0}; // 平均每题秒数，中途走开的不多算
const daysLeft=()=>Math.ceil((new Date(S.exam+'T00:00')-new Date(day()+'T00:00'))/864e5);
// 原始分（满分 100）到阅读单项分的粗略换算，每次考试会浮动
const CURVE=[[0,5],[20,60],[30,105],[40,155],[50,210],[60,268],[65,298],[70,327],[75,357],[80,388],[85,420],[90,450],[95,480],[100,495]];
function score(raw){for(let i=1;i<CURVE.length;i++){const [a,x]=CURVE[i-1],[b,y]=CURVE[i];if(raw<=b)return Math.round((x+(raw-a)/(b-a)*(y-x))/5)*5}return 495}
const PARTS=[[5,30,60,10,.77,22],[6,16,24,4,.69,35],[7,54,60,8,.67,60]],SEC={5:22,6:35,7:60}; // 部分、题量、统计窗口、最少题数、达标线、建议秒数
// 估分 = 首次作答正确率 × 题量；照最近的速度 75 分钟做不完的 Part 7，只按蒙对四分之一算。区间按抽样误差取九成把握
function estimate(){
  const A={},T={};for(const [p,,win,min,,sec] of PARTS){A[p]=firsts(p,win);if(A[p].length<min)return null;T[p]=pace(A[p],sec)}
  const need=PARTS.reduce((t,[p,w])=>t+w*T[p],0),cut=need>4500&&T[7]?Math.min(54,(need-4500)/T[7]):0;let raw=cut/4,v=0;
  for(const [p,w] of PARTS){const r=rate(A[p]),n=A[p].length,x=(r*n+1)/(n+2),m=p===7?w-cut:w;raw+=m*r;v+=m*m*x*(1-x)/n}
  const d=1.64*Math.sqrt(v);return{s:score(raw),lo:score(Math.max(0,raw-d)),hi:score(Math.min(100,raw+d)),need,cut:Math.round(cut)};
}
function statBy(key){const t={};for(const l of S.log){const g=l.f&&IDX[l.k]?.[key];if(g)(t[g]??=[]).push(l)}
  for(const g in t){const a=t[g].slice(-30);t[g]={n:a.length,r:rate(a)}}return t}
const weak=t=>t?.2+(1-t.r*t.n/(t.n+2)):1; // 错得越多，抽到的机会越大

/* ---------- 组卷 ---------- */
const mkOrder=q=>q.a!==undefined?[0,1,2,3]:shuffle([0,1,2,3]);
const stepQ=(id,rv)=>({type:'q5',id,ord:[mkOrder(IDX[id].q)],rv});
const stepS=(id,only,rv)=>({type:'set',id,only:only||SETS[id].q.map((_,i)=>i+1),ord:SETS[id].q.map(mkOrder),rv});
const keys=s=>s.type==='q5'?[s.id]:s.type==='set'?s.only.map(n=>s.id+'-'+n):[];
function pickP5(n,tag){
  let pool=Object.keys(BANK.p5).filter(k=>!DIAG.p5.includes(k)||LAST[k]);if(tag)pool=pool.filter(k=>IDX[k].tag===tag);
  const st=statBy('tag');
  // 按错误率加权抽没做过的题；做完了就从最久没做的开始重练
  const un=pool.filter(k=>!LAST[k]).map(k=>[Math.random()**(1/weak(st[IDX[k].tag])),k]).sort((a,b)=>b[0]-a[0]).map(a=>a[1]);
  const old=pool.filter(k=>LAST[k]&&!S.review[k]).sort((a,b)=>LAST[a]-LAST[b]);
  return [...un,...old].slice(0,n);
}
// 题组：没做过的优先，弱题型多的更容易抽到。multi 限定单篇或多篇，ty 限定含某种题型
function pickSet(part,n=1,multi,ty){
  const last=s=>LAST[s.id+'-1']||0,st=statBy('ty'),types=s=>s.q.map((_,i)=>IDX[s.id+'-'+(i+1)].ty);
  const pool=Object.values(BANK.sets).filter(s=>s.part===part&&(!DIAG.sets.includes(s.id)||last(s))&&(multi===undefined||(s.docs.length>1)===multi)&&(!ty||types(s).includes(ty)));
  return pool.map(s=>[last(s),Math.random()**(types(s).length/types(s).reduce((t,y)=>t+weak(st[y]),0)),s.id]).sort((a,b)=>a[0]-b[0]||b[1]-a[1]).slice(0,n).map(a=>a[2]);
}
const due=()=>Object.entries(S.review).filter(([k,r])=>IDX[k]&&r.due<=day()).sort((a,b)=>a[1].due<b[1].due?-1:1).map(a=>a[0]);
function reviewSteps(max5,maxS){
  const d=due(),out=d.filter(k=>IDX[k].part===5).slice(0,max5).map(k=>stepQ(k,1)),g={};
  for(const k of d)if(IDX[k].set)(g[IDX[k].set.id]??=[]).push(+k.slice(k.lastIndexOf('-')+1));
  for(const [id,ns] of Object.entries(g).slice(0,maxS))out.push(stepS(id,ns.sort(),1));
  return out;
}
const dueWords=()=>Object.entries(S.vocab).filter(([w,v])=>VM[w]&&v.due<=day()).sort((a,b)=>a[1].due<b[1].due?-1:1).map(a=>a[0]);
function wordSteps(total,maxNew){ // 到期的先复习，剩下的名额学新词，至少留 3 个；积压超过两天的量就先不学新的
  const all=dueWords(),min=all.length>2*total?0:3,d=all.slice(0,total-min);
  // 新词优先选错题里出现过的
  const text=Object.keys(S.review).map(k=>{const i=IDX[k];return i?(i.set?i.set.docs.map(x=>x.t).join(' '):i.q.q)+' '+i.q.o.join(' '):''}).join(' ').toLowerCase();
  const nw=shuffle(VOC.filter(v=>!S.vocab[v.w])).map(v=>[text.includes(v.w),v.w]).sort((a,b)=>b[0]-a[0]).slice(0,Math.min(maxNew,total-d.length)).map(a=>a[1]);
  return [...d,...nw].map(w=>({type:'word',w}));
}
function start(kind,title,steps,secs){
  if(!steps.length)return alert('现在没有可以练的内容。');
  if(S.session&&!confirm('上次的练习还没做完，要放弃它重新开始吗？'))return;
  S.session={kind,title,steps,i:0,exam:!!secs,secs:secs||0,left:secs||0,ans:{},ms:{},done:{},t:Date.now()};save();go('run');
}
// 每日训练：到期错题先做，新题补足剩下的名额。积压多了就少出新题、多复习，保证错题总能按时回来。平时打基础，考前 60 天转到阅读
function startDaily(){
  const left=daysLeft(),near=left>=0&&left<=60,odd=Object.keys(S.days).length%2,p5=near?14:20,d=due();
  const sets=new Set(d.filter(k=>IDX[k].set).map(k=>IDX[k].set.id)).size,n5=d.filter(k=>!IDX[k].set).length,heavy=sets>8;
  const st=reviewSteps(p5-(n5>2*p5?2:near?4:6),heavy?4:sets>4?3:2);
  st.push(...pickP5(p5-st.filter(s=>s.type==='q5').length).map(k=>stepQ(k)));
  const add=(...a)=>st.push(...pickSet(...a).map(k=>stepS(k)));
  if(!odd&&!heavy)add(6);const one=(near&&odd?2:1)-(odd&&heavy?1:0);if(one)add(7,one,false);if(odd||near)add(7,1,true);
  st.push(...wordSteps(24,10));start('daily','今日训练',st);
}
const startDiag=()=>start('diag','水平诊断',[...DIAG.p5.map(k=>stepQ(k)),...DIAG.sets.map(k=>stepS(k))],20*60);
const startMock=id=>{const m=BANK.mocks[id];start('mock',m.title,[...m.p5.map(q=>stepQ(q.id)),...m.sets.map(s=>stepS(s.id))],75*60)};

/* ---------- 记录 ---------- */
// 单句题答错后隔 1、3、7 天再考；阅读题要重读全文，隔 3 天重做一次，答对就移出
function record(k,ok,ms,rv){
  const now=Date.now(),five=IDX[k].part===5,again=LAST[k]&&(rv||now-LAST[k]<60*864e5),r=S.review[k]; // 隔了 60 天以上再做，也算一次新的检验
  S.log.push({k,t:now,ok:ok?1:0,ms:Math.round(Math.min(ms,3e5)),...(again?{}:{f:1})});LAST[k]=now;
  if(!ok)S.review[k]={box:0,due:plus(five?1:3)};
  else if(rv&&r&&!(syn.on&&r.due>day())){const b=r.box+1;if(b>(five?2:0))delete S.review[k];else S.review[k]={box:b,due:plus([1,3,7][b])}}
}
function finish(){
  const s=S.session,items=[];
  for(const st of s.steps)for(const k of keys(st)){
    if(s.exam)record(k,s.ans[k]===right(IDX[k].q),s.ms[k]||0,0);
    if(s.exam||s.done[k])items.push({k,c:s.ans[k]??null,ms:Math.round(s.ms[k]||0),rv:st.rv});
  }
  S.results.push({kind:s.kind,title:s.title,t:Date.now(),items,...(s.secs?{used:Math.round(s.secs-Math.max(0,s.left))}:{})});
  if(S.results.length>60){const i=S.results.findIndex(r=>r.kind!=='mock'&&r.kind!=='diag');S.results.splice(Math.max(i,0),1)}
  if(s.kind==='daily')S.days[day()]=(S.days[day()]||0)+1;
  const e=estimate();if(e)S.hist[day()]=e.s;
  S.session=null;save();showResult(S.results.at(-1));
}

/* ---------- 页面 ---------- */
const NAV=[['home','首页'],['drill','专项练习'],['mock','模考'],['wrong','错题本'],['words','词汇'],['set','设置']];
let cleanup=null;
function go(p){cleanup?.();cleanup=null;page=p;app.className='';scrollTo(0,0);closePop();
  $('#nav').innerHTML='<b>托业阅读</b>'+(p==='run'?`<span>${esc(S.session.title)}</span><span class="r" id="tm"></span><button id="quit">暂停并返回</button>`:NAV.map(([k,t])=>`<button data-p="${k}" class="${k===p?'on':''}">${t}</button>`).join(''));
  document.querySelectorAll('[data-p]').forEach(b=>b.onclick=()=>go(b.dataset.p));
  if(p==='run'){$('#quit').onclick=()=>{hold();save();go('home')};run()}else({home,drill,mock,wrong,words,set:settings})[p]();
  if(p==='home'&&syn.on&&(syn.want||S.seq!==syn.seq))sync();
}
function home(){
  const e=estimate(),s=S.session,left=daysLeft(),did=S.days[day()],d=due().length,off=S.official.at(-1);
  const diag=S.results.some(r=>r.kind==='diag'),lm=S.results.filter(r=>r.kind==='mock').at(-1),gap=left<=21?7:42;
  const askMock=left>=0&&Object.keys(S.days).length>=5&&(!lm||Date.now()-lm.t>gap*864e5);
  const main=s?`<h1>${esc(s.title)}还没做完</h1><p class="dim">已到第 ${s.i+1} 步，共 ${s.steps.length} 步${s.exam?'，剩余 '+mmss(s.left):''}。</p><button class="pri big" id="go">继续</button> <button id="drop">放弃这次</button>`
    :!diag&&!S.log.length?`<h1>先测一下现在的水平</h1><p class="dim">28 题，限时 20 分钟，中途不显示对错。做完会给出估分和弱项，之后每天的题按弱项安排。</p><button class="pri big" id="go">开始诊断</button> <button id="skip">跳过，直接训练</button>`
    :`<h1>${did?'今天已经练完了':'今天的训练'}</h1><p class="dim">${did?'状态好可以再来一轮。':'约 30～40 分钟：错题复习、Part 5、阅读和单词，依次自动安排。'}${d?` 到期错题 ${d} 题${d>25?'，会分几天安排':''}。`:''}</p><button class="pri big" id="go">${did?'再练一轮':'开始今天'}</button>${diag?'':' <button id="dg">补做水平诊断（20 分钟）</button>'}`;
  const h=Object.entries(S.hist).sort().slice(-6);
  app.innerHTML=`${navigator.standalone===false?'<div class="x"><b>请先添加到主屏幕再练：</b>点“分享”→“添加到主屏幕”，以后从图标打开。Safari 里的进度带不过去，而且 7 天不用可能被系统清掉。</div>':''}<div class="card">${main}${askMock&&!s?`<p>${lm?'该做一次模考了，用来检验进度。':'建议先做一次完整模考，拿到可靠的起点分数。'}<button id="mk">去模考</button></p>`:''}</div>
  <div class="card"><div class="row" style="gap:48px"><div><div class="dim">阅读估分</div><div class="num">${e?e.lo+'～'+e.hi:'—'}</div><div class="dim small">${e?'目标 300。做的题越多，范围越窄。':'做完诊断或几天训练后显示'}${off?`<br>官方题最近一次：约 ${score(off.n)} 分`:''}</div></div>
  <div><div class="dim">距考试</div><div class="num">${left>=0?left+' 天':'已过'}</div><div class="dim small">${esc(S.exam)}，可在设置里改</div></div>
  <div><div class="dim">已训练</div><div class="num">${Object.keys(S.days).length} 天</div><div class="dim small">做过 ${Object.keys(LAST).length} 题</div></div></div></div>
  <div class="card"><h2>各部分表现</h2><table><tr><th>部分</th><th>首次作答正确率</th><th>达标线</th><th>平均每题用时</th><th>考试建议</th></tr>${PARTS.map(([p,,win,,g,sec])=>{const a=firsts(p,win),r=rate(a),t=pace(a,sec);return`<tr><td>Part ${p}</td><td class="${r===null?'':r>=g?'good':'bad'}">${r===null?'—':Math.round(r*100)+'%（'+a.length+' 题）'}</td><td>${Math.round(g*100)}%</td><td class="${t>sec?'bad':''}">${t?Math.round(t)+' 秒':'—'}</td><td>${sec} 秒内</td></tr>`}).join('')}</table>
  ${e&&e.need?`<p id="spd">照这个速度，做完 100 题约需 <b>${Math.round(e.need/60)} 分钟</b>，考试给 75 分钟${e.cut?`，<span class="bad">大约有 ${e.cut} 题来不及做</span>，估分已经算进去了。`:'，时间够用。'}</p>`:''}
  ${h.length?`<p class="dim small">估分记录：${h.map(([d,v])=>d.slice(5)+' <b>'+v+'</b>').join('　')}</p>`:''}</div>${syn.on?'<p class="dim small" id="syn" role="status"></p>':''}`;showSyn();
  $('#go').onclick=()=>s?go('run'):!diag&&!S.log.length?startDiag():startDaily();
  if($('#skip'))$('#skip').onclick=startDaily;if($('#mk'))$('#mk').onclick=()=>go('mock');if($('#dg'))$('#dg').onclick=startDiag;
  if($('#drop'))$('#drop').onclick=()=>{if(confirm('放弃后，这次没提交的答案不会保留。确定放弃吗？')){S.session=null;save();go('home')}};
}
function drill(){
  const st=statBy('tag'),sy=statBy('ty'),cnt={},cy={};Object.values(BANK.p5).forEach(q=>{const c=cnt[q.tag]??=[0,0];c[0]++;if(LAST[q.id])c[1]++});
  Object.values(BANK.sets).forEach(s=>s.part===7&&s.q.forEach((_,i)=>{const k=s.id+'-'+(i+1),c=cy[IDX[k].ty]??=[0,0];c[0]++;if(LAST[k])c[1]++}));
  const row=(name,t,b,c)=>`<tr><td>${name}</td><td>${t?Math.round(t.r*100)+'%':'—'}</td><td>${c[1]} / ${c[0]}</td><td><button data-t="${b}">练习</button></td></tr>`;
  const sc=p=>{const a=Object.values(BANK.sets).filter(s=>s.part===p);return[a.length,a.filter(s=>LAST[s.id+'-1']).length]};
  app.innerHTML=`<div class="card"><h1>专项练习</h1><p class="dim">单句题每次 15 题，阅读每次 2 篇（组）。选某个题型，会挑含有这种题的文章整篇来做。</p><table><tr><th>内容</th><th>正确率</th><th>已做</th><th></th></tr>${row('Part 7 阅读理解',st['Part 7'],'7',sc(7))}${TYPES.map(t=>row('　'+t+'题',sy[t],'y'+t,cy[t])).join('')}${row('Part 6 短文填空',st['Part 6'],'6',sc(6))}${Object.keys(cnt).map(t=>row('Part 5 '+t,st[t],t,cnt[t])).join('')}</table></div>`;
  app.querySelectorAll('[data-t]').forEach(b=>b.onclick=()=>{const t=b.dataset.t,y=t[0]==='y'?t.slice(1):'';/^[67]$/.test(t)||y?start('drill',y?y+'题专项':'Part '+t+' 专项',pickSet(y?7:+t,2,undefined,y).map(k=>stepS(k))):start('drill',t+'专项',pickP5(15,t).map(k=>stepQ(k)))});
}
const rawOf=r=>r.items.filter(i=>IDX[i.k]&&i.c===right(IDX[i.k].q)).length;
function mock(){
  app.innerHTML=`<div class="card"><h1>模考</h1><p class="dim">100 题，75 分钟，和真实考试的阅读部分一致。可以跳题和返回，到时间自动交卷。平时每 6 周一次，考前三周每周一次。中途暂停会停表，但尽量一次做完。</p><table><tr><th>试卷</th><th>成绩</th><th></th></tr>${Object.values(BANK.mocks).map(m=>{const rs=S.results.filter(r=>r.kind==='mock'&&r.title===m.title);return`<tr><td>${esc(m.title)}</td><td>${rs.map(r=>`${day(new Date(r.t))}：对 ${rawOf(r)} 题，约 ${score(rawOf(r))} 分 <button class="chip" data-r="${S.results.indexOf(r)}">看结果</button>`).join('<br>')||'未做'}</td><td><button class="${rs.length?'':'pri'}" data-m="${m.id}">${rs.length?'重做':'开始'}</button></td></tr>`}).join('')}</table></div>
  <div class="card"><h2>官方题集成绩</h2><p class="dim">题库是仿真题，难度和真题会有出入。做完官方题集后把答对的题数记在这里，和估分对照着看。</p>
  <div class="row"><input id="ot" placeholder="试卷名，可不填" aria-label="试卷名"><span>对</span><input id="on" type="number" min="0" max="100" style="width:90px" aria-label="答对题数"><span>/ 100 题</span><button id="oa">记录</button></div>
  ${S.official.length?`<table>${S.official.map((o,i)=>`<tr><td>${day(new Date(o.t))}</td><td>${esc(o.name||'官方题')}</td><td>对 ${o.n} 题，约 ${score(o.n)} 分</td><td><button class="chip" data-od="${i}">删除</button></td></tr>`).reverse().join('')}</table>`:''}</div>`;
  app.querySelectorAll('[data-m]').forEach(b=>b.onclick=()=>startMock(b.dataset.m));app.querySelectorAll('[data-r]').forEach(b=>b.onclick=()=>showResult(S.results[b.dataset.r]));
  $('#oa').onclick=()=>{const v=$('#on').value.trim(),n=+v;if(!v||!Number.isInteger(n)||n<0||n>100)return $('#on').focus();S.official.push({t:Date.now(),name:$('#ot').value.trim(),n});save();go('mock')};
  app.querySelectorAll('[data-od]').forEach(b=>b.onclick=()=>{if(confirm('删除这条成绩吗？')){S.official.splice(+b.dataset.od,1);save();go('mock')}});
}
function lastPick(k){for(let i=S.results.length-1;i>=0;i--){const x=S.results[i].items.find(x=>x.k===k);if(x&&x.c!==right(IDX[k].q))return x.c}}
const TIP='<p class="dim small">点任意英文单词看中文，可以加入词汇复习。</p>';
function wrong(){
  const ks=Object.keys(S.review).filter(k=>IDX[k]).sort((a,b)=>(LAST[b]||0)-(LAST[a]||0)),d=due().length,rs={};Object.entries(S.reasons).forEach(([k,r])=>{if(S.review[k])rs[r]=(rs[r]||0)+1});
  app.innerHTML=`<div class="card"><h1>错题本</h1><p class="dim">还有 ${ks.length} 题没掌握，其中 ${d} 题今天到期。单句题隔 1、3、7 天再考，阅读题隔 3 天重做一次，答对就移出。${Object.keys(rs).length?'<br>错因：'+Object.entries(rs).sort((a,b)=>b[1]-a[1]).map(([r,n])=>r+' '+n).join('，'):''}</p><button class="pri" id="rv" ${d?'':'disabled'}>复习到期的错题</button></div>${ks.length?TIP:''}${ks.slice(0,60).map(k=>`<div class="card">${explain(k,lastPick(k))}</div>`).join('')}${ks.length>60?'<p class="dim">只列出最近 60 题。</p>':''}`;
  $('#rv').onclick=()=>start('review','错题复习',reviewSteps(20,5));bindExplain();
}
function words(){
  const k=Object.entries(S.vocab).filter(([w])=>VM[w]),d=dueWords().length;
  app.innerHTML=`<div class="card"><h1>词汇</h1><p class="dim">共 ${VOC.length} 个词，学过 ${k.length} 个，今天到期 ${d} 个。做题时点单词可以加进来；新词优先选错题里出现过的。</p><button class="pri" id="w">学习 20 个词</button></div><div class="card"><table>${VOC.map(v=>`<tr><td><b>${esc(v.w)}</b></td><td>${esc(v.m)}</td><td class="dim">${esc(v.e)}</td><td class="small">${S.vocab[v.w]?(S.vocab[v.w].box>=4?'已掌握':'学习中'):''}${v.own?` <button class="chip" data-dw="${esc(v.w)}">删除</button>`:''}</td></tr>`).join('')}</table></div>`;
  $('#w').onclick=()=>start('words','词汇练习',wordSteps(20,20));
  app.querySelectorAll('[data-dw]').forEach(b=>b.onclick=()=>{const w=b.dataset.dw;if(S.session?.steps.some(s=>s.w===w))return alert('这个词正在没做完的练习里，做完再删。');delete S.words[w];delete S.vocab[w];delete VM[w];VOC.splice(VOC.findIndex(v=>v.w===w),1);save();go('words')});
}
function settings(){
  app.innerHTML=`<div class="card"><h1>设置</h1><label>考试日期<input type="date" id="ex" value="${esc(S.exam)}"></label></div>
  <div class="card"><h2>AI 讲解（可选）</h2><p class="dim">填一个兼容 OpenAI 格式的接口，就能对任何一题追问。不填也不影响训练，每题都自带解析。提问时题目内容会发给这个接口；${WEB?'密钥只存在这个浏览器里，只发给这个接口':'密钥加密保存在本机'}。</p>
  <label>接口地址<input id="au" placeholder="https://…/v1" value="${esc(aiUrl||(WEB?api.ai[0]:''))}"></label><label>模型名<input id="am" value="${esc(aiModel||(WEB?api.ai[1]:''))}"></label><label>密钥<input id="ak" type="password" placeholder="${aiUrl?'已保存，不改就留空':''}"></label>
  <button class="pri" id="as">保存并测试</button> ${WEB?'<button id="ax">清除密钥</button> ':''}<span id="ar" role="status"></span></div>
  ${WEB?'':`<div class="card"><h2>两台电脑同步（可选）</h2><p class="dim">通过一个 Gitee 私有仓合并两台电脑的进度，不需要同时开机。不填就只存在本机。没做完的练习不同步，要在同一台做完。令牌加密保存在本机。</p>
  <label>这台电脑的名字（每台不同，用英文，如 home、company）<input id="yd" value="${esc(syn.dev)}"></label><label>私有仓<input id="yr" value="${esc(syn.repo)}"></label><label>Gitee 私人令牌<input id="yk" type="password" placeholder="${syn.on?'已保存，不改就留空':''}"></label>
  <button class="pri" id="ys">保存并同步</button> ${syn.on?'<button id="yn">立即同步</button> <button id="yx">停用同步</button> ':''}<span id="syn" role="status"></span></div>`}
  <div class="card">${WEB?'<h2>进度</h2><p class="dim">只存在这个浏览器里，不和电脑版同步。清除浏览器数据时会一起清掉。</p>':'<h2>进度文件</h2><p class="dim">自动保存在 %LOCALAPPDATA%\\ToeicReading\\state.json，换电脑时复制这个文件即可。</p>'}<p class="dim small">点词释义来自开源词典 ECDICT。</p></div>`;
  $('#ex').onchange=e=>{if(e.target.value){S.exam=e.target.value;save()}};
  if(!WEB)synSettings();
  else $('#ax').onclick=async()=>{try{const r=await api('/api/ai-config',{method:'POST',body:''});if(!r.ok)throw Error(await r.text()||'清除失败');aiUrl=aiModel='';settings();$('#ar').textContent='密钥已清除。'}catch(e){$('#ar').textContent='没有成功：'+e.message}};
  $('#as').onclick=async()=>{const u=$('#au').value.trim(),o=$('#ar');if(!/^https?:\/\/\S+$/.test(u)||!$('#am').value.trim())return o.textContent='请填写完整的接口地址和模型名。';
    o.textContent='正在测试…';const mo=$('#am').value.trim();
    try{const r=await api('/api/ai-config',{method:'POST',body:u+'\n'+$('#ak').value.trim()+'\n'+mo});if(!r.ok)throw Error(await r.text()||'保存失败');aiUrl=u;aiModel=mo;await askAI([{role:'user',content:'只回复 OK'}]);o.textContent='可以使用了。'}catch(e){o.textContent='没有成功：'+e.message}};
}
function synSettings(){
  showSyn();const conf=async body=>{const r=await fetch('/api/sync-config',{method:'POST',body});if(!r.ok)throw Error(await r.text()||'保存失败')};
  $('#ys').onclick=async()=>{const d=$('#yd').value.trim(),p=$('#yr').value.trim(),k=$('#yk').value.trim();
    try{await syn.run;await conf(d+'\n'+p+'\n'+k);await synLoad();settings();await sync()}catch(e){$('#syn').textContent='没有成功：'+e.message}};
  if($('#yn'))$('#yn').onclick=()=>sync();
  if($('#yx'))$('#yx').onclick=async()=>{if(!confirm('停用后这台电脑只用本机进度，令牌会从本机删除，已有进度不变。确定吗？'))return;try{await syn.run;await conf('');await synLoad();settings()}catch(e){$('#syn').textContent='没有成功：'+e.message}};
}

/* ---------- 题目显示 ---------- */
// 各篇原文里要标底色的位置，重叠的合并成一段，记下是哪几题的依据
function marks(set,ns){
  const out=set.docs.map(()=>[]);for(const n of ns)for(const [i,a,b] of evidence(set,n))out[i].push([a,b,[n]]);
  return out.map(l=>l.sort((a,b)=>a[0]-b[0]).reduce((r,m)=>{const p=r.at(-1);if(p&&m[0]<p[1]){p[1]=Math.max(p[1],m[1]);if(!p[2].includes(m[2][0]))p[2].push(m[2][0])}else r.push(m);return r},[]));
}
// 原文。提交后标出依据、填好空格；复习时没考到的空直接填好
function docs(set,shown,ns){
  const mk=shown&&set.part===7?marks(set,ns):[];
  return set.docs.map((d,i)=>{let h='',p=0;for(const [a,b,n] of mk[i]||[]){h+=esc(d.t.slice(p,a))+`<mark data-n="${n.sort().join(',')}">${esc(d.t.slice(a,b))}</mark>`;p=b}h+=esc(d.t.slice(p));
    if(set.part===6)h=h.replace(/\[([1-4])\]/g,(_,n)=>shown||!ns.includes(+n)?`<b class="good">${esc(set.q[n-1].o[right(set.q[n-1])])}</b>`:`<b>____(${n})____</b>`);
    return`<div class="doc"><h3>${esc(d.h)}</h3><div class="${shown?'en':''}">${h}</div></div>`}).join('');
}
const L='ABCD';
function opts(k,ord,pick,show){const q=IDX[k].q,r=right(q);return ord.map((o,i)=>{const c=o===r?'ok':o===pick?'no':'';
  return show?`<div class="opt ${c}"><i>${L[i]}</i><span class="en">${esc(q.o[o])}</span>${c?`<em>${c==='ok'?'✓':'✗'}</em>`:''}</div>`
    :`<button class="opt ${o===pick?'sel':''}" data-k="${k}" data-o="${o}"><i>${L[i]}</i><span>${esc(q.o[o])}</span></button>`}).join('')}
const sentence=(q,shown)=>esc(q.q).replace('___',()=>shown?`<b class="good">${esc(q.o[right(q)])}</b>`:'_______');
const REASONS=['单词不认识','语法不懂','没找到依据','粗心','时间不够'];
const tail=(k,bad)=>`<div class="x en">${esc(IDX[k].q.x)}</div>${bad?`<div class="row small"><span class="dim">错因：</span>${REASONS.map(r=>`<button class="chip ${S.reasons[k]===r?'sel':''}" data-rs="${k}" data-r="${r}">${r}</button>`).join('')}<span class="dim hint"></span></div>`:''}<div class="row" style="margin-top:8px"><button class="chip" data-ai="${k}">问 AI</button></div><div data-aibox="${k}"></div>`;
function explain(k,c){const {q,set,part,tag,ty}=IDX[k],r=right(q);
  return`<div class="dim small">Part ${part}${part===5?' · '+tag:' · '+esc(set.title)+' 第 '+k.slice(k.lastIndexOf('-')+1)+' 题'+(ty?' · '+ty+'题':'')}</div><div class="q en">${sentence(q,1)}</div>${set?`<details><summary>看原文</summary>${docs(set,1,[+k.slice(k.lastIndexOf('-')+1)])}</details>`:''}<p>${c===r?`<span class="good">答对：<span class="en">${esc(q.o[r])}</span></span>`:`${c===undefined?'':`<span class="bad">你的答案：${c===null?'没有作答':`<span class="en">${esc(q.o[c])}</span>`}</span><br>`}<span class="good">正确答案：<span class="en">${esc(q.o[r])}</span></span>`}</p>${tail(k,c!==r)}`}
function bindExplain(root=app){
  root.querySelectorAll('[data-rs]').forEach(b=>b.onclick=()=>{S.reasons[b.dataset.rs]=b.dataset.r;save();root.querySelectorAll(`[data-rs="${b.dataset.rs}"]`).forEach(x=>x.classList.toggle('sel',x===b));b.parentElement.querySelector('.hint').textContent=b.dataset.r===REASONS[0]?'点一下不认识的词，加入词汇复习。':''});
  root.querySelectorAll('[data-ai]').forEach(b=>b.onclick=()=>openAI(b.dataset.ai,root.querySelector(`[data-aibox="${b.dataset.ai}"]`)));
}
async function askAI(messages){
  const r=await api('/api/ai',{method:'POST',body:JSON.stringify({model:aiModel,messages})}),t=await r.text();let j;try{j=JSON.parse(t)}catch{}
  if(!r.ok)throw Error(j?.error?.message||(j?'接口返回错误 '+r.status:t.slice(0,200))||'错误 '+r.status);
  const c=j?.choices?.[0]?.message?.content;if(!c)throw Error('接口没有返回内容');return c;
}
function openAI(k,box){
  if(!aiUrl){box.innerHTML='<p class="dim">还没有设置 AI 接口，可以在“设置”里填写。上面的解析不受影响。</p>';return}
  if(box.innerHTML)return;
  const {q,set}=IDX[k],c=S.session?.ans[k]??lastPick(k);
  const msgs=[{role:'system',content:'你是托业阅读老师，学生是中文母语者，目标阅读 300 分。用简体中文讲解，简短清楚，用纯文本，不用 Markdown。先说怎么找到答案，再说其他选项为什么错，最后列出题中 2～4 个值得记的词。'},
    {role:'user',content:(set?'原文：\n'+set.docs.map(d=>`[${d.h}]\n${d.t}`).join('\n\n')+'\n\n':'')+`题目：${q.q}\n选项：${q.o.join(' / ')}\n正确答案：${q.o[right(q)]}\n${c!=null&&c!==right(q)?'我选了：'+q.o[c]+'\n':''}请讲解这道题。`}];
  box.innerHTML='<div class="ai"></div><div class="row"><input style="flex:1" placeholder="继续追问" aria-label="继续追问"><button>发送</button></div>';
  const out=box.firstChild,inp=box.querySelector('input'),btn=box.querySelector('button');
  const send=async()=>{btn.disabled=true;const p=document.createElement('div');p.className='x';p.textContent='正在思考…';out.append(p);
    try{const a=await askAI(msgs);msgs.push({role:'assistant',content:a});p.textContent=a}catch(e){if(msgs.length>2)msgs.pop();p.textContent='没有成功：'+e.message+'。可以再发一次。'}btn.disabled=false};
  btn.onclick=()=>{const t=inp.value.trim();if(!t)return;inp.value='';const p=document.createElement('p');p.textContent='我：'+t;out.append(p);msgs.push({role:'user',content:t});send()};
  inp.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'&&!btn.disabled&&!e.isComposing)btn.click()};send();
}

/* ---------- 点词查义 ---------- */
const pop=$('#pop');
function closePop(){pop.hidden=true}
// 先看词汇表的释义，再看词典；变化形式转成原形
function look(raw){
  const w=raw.toLowerCase().replace(/’/g,"'").replace(/^[-']+|[-']+$/g,'').replace(/'s$/,'');
  for(const c of [w,FORM[w]])if(c&&(VM[c]||DICT[c]))return{w:c,m:VM[c]?.m||DICT[c],more:VM[c]&&!VM[c].own&&DICT[c]||''};
}
function wordAt(x,y,box){ // 鼠标点中的单词、它的位置和所在的句子
  const c=document.caretRangeFromPoint(x,y),n=c?.startContainer;if(n?.nodeType!==3||!box.contains(n))return;
  const t=n.data,o=c.startOffset,ok=/[A-Za-z’'-]/;let a=o,b=o;while(a>0&&ok.test(t[a-1]))a--;while(b<t.length&&ok.test(t[b]))b++;
  if(!/[A-Za-z]/.test(t.slice(a,b)))return;
  let hit=look(t.slice(a,b));if(!hit&&t.slice(a,b).includes('-')){const p=t.slice(a,o).lastIndexOf('-'),q=t.slice(o,b).indexOf('-');if(q>=0)b=o+q;if(p>=0)a+=p+1;hit=look(t.slice(a,b))} // 连字符词查不到，就查点中的那一段
  const g=document.createRange();g.setStart(n,a);g.setEnd(n,b);const r=g.getBoundingClientRect();if(x<r.left-4||x>r.right+4||y<r.top-4||y>r.bottom+4)return;
  g.setStart(box,0);const at=String(g).length-1,all=box.textContent;let s=0,e=all.length;
  for(const m of all.matchAll(/(?<!\b(?:Mr|Ms|Mrs|Dr|St|No|A\.M|P\.M))[.!?]["”]?(?=\s|$)|\n/g)){const z=m.index+m[0].length;if(z<=at)s=z;else{e=z;break}}
  return{raw:t.slice(a,b),hit,r,sent:all.slice(s,e).trim().slice(0,200)};
}
app.addEventListener('click',e=>{
  const box=e.target.closest('.en');if(!box||String(getSelection()))return;
  const v=wordAt(e.clientX,e.clientY,box);if(!v)return closePop();
  const {hit,r}=v,has=hit&&VM[hit.w]&&S.vocab[hit.w];
  pop.innerHTML=hit?`<b>${esc(hit.w)}</b>　${esc(hit.m)}${hit.more?`<div class="dim small">${esc(hit.more)}</div>`:''}<div style="margin-top:6px"><button class="chip" ${has?'disabled':''}>${has?'已在词汇复习里':'加入词汇复习'}</button></div>`:`<b>${esc(v.raw)}</b>　<span class="dim">词典里没有，可能是人名或地名。</span>`;
  pop.hidden=false;pop.style.left=Math.max(8,Math.min(r.left,innerWidth-pop.offsetWidth-16))+'px';pop.style.top=(r.bottom+pop.offsetHeight+12>innerHeight?r.top-pop.offsetHeight-6:r.bottom+6)+'px';
  const b=pop.querySelector('button');if(b)b.onclick=()=>{
    if(!VM[hit.w]){S.words[hit.w]={m:hit.m,e:v.sent};ownWord(hit.w)}
    S.vocab[hit.w]={box:0,due:plus(1)};save();b.disabled=true;b.textContent='已加入，明天开始复习'};
});
document.addEventListener('click',e=>{if(!pop.contains(e.target)&&!e.target.closest?.('.en'))closePop()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closePop()});
addEventListener('scroll',closePop,true);

/* ---------- 做题 ---------- */
let t0=0,drawn=0,tick=()=>{};
// 画面刚换就到的鼠标点击，多半是双击的第二下，忽略掉，免得误答下一题或跳过解析
document.addEventListener('click',e=>{if(e.detail&&page==='run'&&app.contains(e.target)&&performance.now()-drawn<300){e.stopPropagation();e.preventDefault()}},true);
function hold(){ // 把当前这一步花的时间记到题上
  const s=S.session;if(!s||!t0)return;const st=s.steps[s.i],ks=keys(st).filter(k=>!s.done[k]),ms=performance.now()-t0;t0=performance.now();for(const k of ks)s.ms[k]=(s.ms[k]||0)+ms/ks.length}
function run(){
  let last=Date.now(),n=0;
  tick=()=>{const s=S.session;if(!s||page!=='run')return;const now=Date.now(),dt=Math.min((now-last)/1000,5);last=now; // 电脑休眠的时间不算
    if(s.exam){s.left-=dt;$('#tm').textContent='剩余 '+mmss(Math.max(0,s.left));if(++n%20===0)save();if(s.left<=0){hold();alert('时间到，已自动交卷。');finish()}return}
    const ks=keys(s.steps[s.i]),open=ks.length&&!s.done[ks[0]],use=open?(performance.now()-t0+ks.reduce((t,k)=>t+(s.ms[k]||0),0))/1000:0,sug=open?ks.length*SEC[IDX[ks[0]].part]:0;
    $('#tm').innerHTML=(open?`<span class="${use>sug?'bad':''}">用时 ${mmss(use)}</span>，建议 ${mmss(sug)} 内　`:'')+`${s.i+1} / ${s.steps.length}`};
  const id=setInterval(()=>tick(),1000);document.addEventListener('keydown',onKey);cleanup=()=>{clearInterval(id);document.removeEventListener('keydown',onKey);t0=0;tick=()=>{}};step();
}
function move(i){const s=S.session;hold();if(i>=s.steps.length){finish();return}s.i=i;save();step()}
function step(){
  const s=S.session,st=s.steps[s.i],ks=keys(st),shown=!s.exam&&ks.length&&ks.every(k=>s.done[k]);t0=drawn=performance.now();closePop();scrollTo(0,0);app.className=st.type==='set'?'wide':'';
  const lastOne=s.i===s.steps.length-1,base=s.exam?s.steps.slice(0,s.i).reduce((t,x)=>t+keys(x).length,0):0;let h='';
  if(st.type==='word'){const v=VM[st.w];
    h=`<div class="card"><div class="dim small">单词</div><h1 style="font-size:34px">${esc(v.w)}</h1><p class="q">${esc(v.e)}</p><div id="mean" hidden><p class="q"><b>${esc(v.m)}</b></p></div><div class="row" id="wb"><button class="pri" data-show>看中文（空格）</button></div></div>`;
  }else if(st.type==='q5'){const k=st.id,q=IDX[k].q;
    h=`<div class="card"><div class="dim small">Part 5${s.exam?` · 第 ${base+1} 题`:''}${st.rv?' · 错题复习':''}${shown?' · '+q.tag:''}</div><p class="q ${shown?'en':''}">${sentence(q,shown)}</p>${opts(k,st.ord[0],s.ans[k],shown)}${shown?tail(k,s.ans[k]!==right(q))+TIP:''}</div>`;
  }else{const set=SETS[st.id];
    h=`<div class="set"><div class="card scroll">${shown?TIP.replace('</p>',set.part===7?'<mark>底色</mark>是答案依据，小数字是题号。</p>':'</p>'):''}${docs(set,shown,st.only)}</div><div class="card scroll"><div class="dim small">Part ${set.part}${['','','，双篇','，三篇'][set.docs.length]}${st.rv?' · 错题复习':''}</div>${st.only.map((n,j)=>{const k=st.id+'-'+n,q=set.q[n-1],no=s.exam?base+j+1+'. ':set.part===7?n+'. ':'';return`<p class="${shown?'en':''}"><b>${no}${esc(q.q)}</b>${shown&&IDX[k].ty?` <span class="dim small">${IDX[k].ty}题</span>`:''}</p>${opts(k,st.ord[n-1],s.ans[k],shown)}${shown?tail(k,s.ans[k]!==right(q)):''}<hr>`}).join('')}</div></div>`;
  }
  if(s.exam){let c=0;
    h+=`<div class="card"><div class="row"><button id="pv" ${s.i?'':'disabled'}>上一题</button><button class="pri" id="nx">${lastOne?'交卷':'下一题'}</button><button id="end" style="margin-left:auto">提前交卷</button></div><div class="grid">${s.steps.map((x,i)=>{const kk=keys(x),a=c+1;c+=kk.length;return`<button data-j="${i}" class="${kk.every(k=>s.ans[k]!==undefined)?'done':''} ${i===s.i?'cur':''}">${kk.length>1?a+'–'+c:a}</button>`}).join('')}</div></div>`;
  }else if(st.type!=='word')h+=shown?`<button class="pri" id="nx">${lastOne?'完成':'下一题（回车）'}</button>`:st.type==='set'?`<button class="pri" id="sub"></button>`:'';
  app.innerHTML=h;bindExplain();
  app.querySelectorAll('button.opt').forEach(b=>b.onclick=()=>choose(b.dataset.k,+b.dataset.o));
  if($('#nx'))$('#nx').onclick=()=>s.exam&&lastOne?hand():move(s.i+1);
  if($('#pv'))$('#pv').onclick=()=>move(s.i-1);if($('#end'))$('#end').onclick=hand;
  app.querySelectorAll('[data-j]').forEach(b=>b.onclick=()=>move(+b.dataset.j));
  if($('#sub')){subState();$('#sub').onclick=reveal}
  const sh=app.querySelector('[data-show]');if(sh)sh.onclick=()=>{drawn=performance.now();$('#mean').hidden=false;$('#wb').innerHTML=['认识（1）','模糊（2）','不认识（3）'].map((t,i)=>`<button data-g="${i}">${t}</button>`).join('');app.querySelectorAll('[data-g]').forEach(b=>b.onclick=()=>grade(st.w,+b.dataset.g))};
  tick();
}
// 第一次见就认识的词，隔 16 天再确认一次
function grade(w,g){if(g===0&&syn.on&&S.vocab[w]?.due>day())return move(S.session.i+1); // 已在另一台复习过，还没到期，不再推进
  const v=S.vocab[w]||{box:-1},b=g===0?Math.min(v.box<0?3:v.box+1,5):g===1?Math.max(v.box,0):0;S.vocab[w]={box:b,due:plus(g===0?[1,3,7,16,35,70][b]:1)};move(S.session.i+1)}
function hand(){const s=S.session,n=s.steps.flatMap(keys).filter(k=>s.ans[k]===undefined).length;if(confirm(n?`还有 ${n} 题没有作答，确定交卷吗？托业答错不扣分，建议全部选上。`:'确定交卷吗？')){hold();finish()}}
function subState(){const s=S.session,n=keys(s.steps[s.i]).filter(k=>s.ans[k]===undefined).length;$('#sub').disabled=!!n;$('#sub').textContent=n?`还有 ${n} 题没选`:'提交（回车）'}
function choose(k,o){const s=S.session,st=s.steps[s.i];s.ans[k]=o;
  if(s.exam&&st.type==='q5'&&s.i<s.steps.length-1)return move(s.i+1);
  if(!s.exam&&st.type==='q5')return reveal();
  app.querySelectorAll(`.opt[data-k="${k}"]`).forEach(b=>b.classList.toggle('sel',+b.dataset.o===o));save();
  if($('#sub'))subState();if(s.exam)app.querySelector('.cur').classList.toggle('done',keys(st).every(k=>s.ans[k]!==undefined));
}
function reveal(){const s=S.session,st=s.steps[s.i];hold();for(const k of keys(st))if(!s.done[k]){s.done[k]=1;record(k,s.ans[k]===right(IDX[k].q),s.ms[k]||0,st.rv)}save();step()}
function onKey(e){
  if(e.ctrlKey||e.altKey||e.metaKey||e.repeat||e.target.tagName==='INPUT')return;const s=S.session;if(!s)return;const st=s.steps[s.i];
  if(e.key==='Enter'||e.key===' '){const b=app.querySelector('[data-show]')||(e.key==='Enter'&&($('#sub')||(!s.exam&&$('#nx'))));if(b&&!b.disabled){e.preventDefault();b.click()}return}
  const i='1234'.indexOf(e.key)>=0?'1234'.indexOf(e.key):'abcd'.indexOf(e.key.toLowerCase());if(i<0||e.key.length>1)return;
  if(st.type==='word'){app.querySelector(`[data-g="${i}"]`)?.click();return}
  if(st.type==='q5')app.querySelectorAll('button.opt')[i]?.click();
}

/* ---------- 结果 ---------- */
function showResult(r){
  go('home');page='result';app.className='';const it=r.items.filter(i=>IDX[i.k]),ok=i=>i.c===right(IDX[i.k].q),n=it.filter(ok).length,none=it.filter(i=>i.c===null).length,e=estimate();
  const rows=PARTS.map(([p,,,,g,sec])=>{const a=it.filter(i=>IDX[i.k].part===p);if(!a.length)return'';return`<tr><td>Part ${p}</td><td>${a.filter(ok).length} / ${a.length}</td><td>${Math.round(a.reduce((t,i)=>t+i.ms,0)/a.length/1000)} 秒（建议 ${sec} 秒内）</td></tr>`}).join('');
  const tg={};it.forEach(i=>{const x=IDX[i.k],t=x.ty?'Part 7 '+x.ty+'题':x.tag;if(!ok(i))tg[t]=(tg[t]||0)+1});const weakest=Object.entries(tg).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([t,c])=>`${t}（错 ${c}）`).join('、');
  const bad=it.filter(i=>!ok(i));
  app.innerHTML=`<div class="card"><h1>${esc(r.title)} 完成</h1>${it.length?`<p>答对 <b>${n}</b> / ${it.length} 题${r.kind==='mock'?`，换算约 <b>${score(n)}</b> 分`:r.kind==='diag'&&e?`，目前估分 <b>${e.lo}～${e.hi}</b>`:''}。${r.used?`用时 ${Math.max(1,Math.round(r.used/60))} 分钟${none?`，<span class="bad">有 ${none} 题没有作答</span>`:''}。`:''}${weakest?'主要丢分：'+weakest+'。':''}</p><table><tr><th>部分</th><th>答对</th><th>平均每题用时</th></tr>${rows}</table>`:'<p>单词已经记下，会按间隔安排复习。</p>'}<p><button class="pri" id="bk">回首页</button></p></div>${bad.length?'<h2>错题讲解</h2>'+TIP:''}${bad.map(i=>`<div class="card">${explain(i.k,i.c)}</div>`).join('')}`;
  $('#bk').onclick=()=>go('home');bindExplain();
}

(async()=>{try{await load();for(const l of S.log)LAST[l.k]=l.t;[aiUrl,aiModel='']=(await (await api('/api/ai-config')).text()).split('\n');
  if(!WEB){new EventSource('/api/live');await synLoad()}if(syn.on){app.textContent='正在同步…';await Promise.race([sync(),new Promise(r=>setTimeout(r,2800))])}go('home')}
catch(e){app.innerHTML='<div class="card"><h1>没有打开成功</h1><p>'+(WEB?'请刷新页面再试。已有的进度没有改动。':'请关闭窗口后重新打开程序。你的进度文件没有改动。')+'</p><p class="dim small">'+esc(e&&e.stack||e)+'</p></div>'}})();
