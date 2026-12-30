'use strict';
// 网页版没有本机程序，页面里的 /api/* 由这里接手：进度和 AI 设置存在浏览器的 IndexedDB 里，不联网同步。
// 不用 localStorage：同一网站下的别的页面会清空它。对外只有 webApi 一个名字，免得和 app.js 重名。
window.webApi=(()=>{
  let conn;
  const db=()=>conn??=new Promise((ok,no)=>{const r=indexedDB.open('toeic',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onerror=()=>no(r.error);
    r.onsuccess=()=>{r.result.onclose=()=>{conn=null};ok(r.result)}});
  // 手机切到后台久了，浏览器可能断开数据库；出错就丢掉旧连接，下次重连
  const kv=async(mode,work)=>{
    try{const d=await db();return await new Promise((ok,no)=>{const t=d.transaction('kv',mode);work(t.objectStore('kv'));t.oncomplete=()=>ok();t.onerror=t.onabort=()=>no(t.error)})}
    catch(e){conn=null;throw e}
  };
  const get=async k=>{let r;await kv('readonly',s=>{r=s.get(k)});return r.result},put=(k,v)=>kv('readwrite',s=>{s.put(v,k)});
  const saveState=async(seq,body)=>{ // 已有同样新或更新的进度，说明另一个窗口存过，不能盖掉
    let old=false;await kv('readwrite',s=>{const r=s.get('seq');r.onsuccess=()=>{if(r.result>=seq)old=true;else{s.put(seq,'seq');s.put(body,'state')}}});
    return old?409:200;
  };
  const ask=async body=>{
    const [url,key]=await get('ai')||[];if(!url)return new Response('还没有设置 AI 接口',{status:400});
    const u=url.replace(/\/+$/,'');
    try{return await fetch(u.includes('/chat/completions')?u:u+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body,signal:AbortSignal.timeout(120000)})}
    catch{return new Response('连不上 AI 接口。请检查网络和地址；有的接口不允许网页直接调用',{status:502})}
  };
  const api=async(url,{method='GET',body}={})=>{
    const [path,q]=url.split('?');
    if(path==='/api/state'){
      if(method==='POST')return new Response('',{status:await saveState(+q,body)});
      const s=q==='bak'?undefined:await get('state');return new Response(s??null,{status:s===undefined?204:200});
    }
    if(path==='/api/ai')return ask(body);
    if(path==='/api/ai-config'){
      const old=await get('ai')||[];if(method==='GET')return new Response(old[0]?old[0]+'\n'+old[2]:'');
      if(!body){await put('ai',null);return new Response('ok')} // 清除密钥
      const [u,k,m]=body.split('\n');if(!/^[!-~]*$/.test(k))return new Response('密钥里有非法字符',{status:400});
      let origin;try{origin=new URL(u).origin}catch{return new Response('接口地址不正确',{status:400})}
      if(!k&&old[1]&&new URL(old[0]).origin!==origin)return new Response('接口地址换了，请重新填写密钥',{status:400}); // 旧密钥不能发给别的网站
      await put('ai',[u,k||old[1]||'',m]);return new Response('ok');
    }
    return new Response('',{status:404});
  };
  return Object.assign(api,{db,get,put,ai:['https://dashscope.aliyuncs.com/compatible-mode/v1','deepseek-v4-flash-0731']}); // ai：设置页里预填的接口和模型
})();
navigator.storage?.persist?.().catch(()=>{}); // 请浏览器不要自动清理进度
navigator.serviceWorker?.register('sw.js').catch(()=>{}); // 离线可用；没装上也不影响使用
