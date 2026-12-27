// Правила риска TRACE Lite. Работает в браузере и в Node.
const COLS=['transaction_id','timestamp','sender_account','receiver_account','amount','channel','city','sender_account_age_days'];
const H=36e5, fmt=n=>Math.round(n).toLocaleString('ru-RU')+' ₸';
const level=s=>s>=70?'высокий':s>=40?'средний':'низкий';

function parseCSV(text){
  const lines=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  const sep=lines[0].includes(';')?';':',';
  const split=l=>l.split(sep).map(v=>v.trim().replace(/^"|"$/g,''));
  const head=split(lines[0]), miss=COLS.filter(c=>!head.includes(c));
  if(miss.length) throw Error('В файле нет колонок: '+miss.join(', '));
  let skipped=0; const rows=[], ids=new Set();
  for(const l of lines.slice(1)){
    const v=split(l), o={}; head.forEach((h,i)=>o[h]=v[i]);
    o.amount=Number(o.amount); o.t=Date.parse(String(o.timestamp).replace(' ','T')+'Z');
    if(!o.transaction_id||ids.has(o.transaction_id)||!o.sender_account||!o.receiver_account||!(o.amount>0)||isNaN(o.t)){skipped++;continue}
    ids.add(o.transaction_id); rows.push(o);
  }
  if(!rows.length) throw Error('В файле нет ни одной корректной операции.');
  return {rows,skipped};
}

function analyze(rows){
  const tx=rows.map(r=>({...r,hits:{},next:[],prev:[]})).sort((a,b)=>a.t-b.t);
  const out={}, inn={}, chains=[];
  for(const x of tx){(out[x.sender_account]??=[]).push(x);(inn[x.receiver_account]??=[]).push(x)}
  const hit=(x,w,why)=>{if(!x.hits[why]||x.hits[why]<w)x.hits[why]=w};
  const near=a=>[50000,100000,500000].find(T=>a<T&&a>=T*.95);

  // 1. Транзит: деньги ушли дальше за 2 часа почти той же суммой
  for(const x of tx) if(x.amount>=100000) for(const y of out[x.receiver_account]||[])
    if(y.t>x.t&&y.t-x.t<=2*H&&y.amount>=x.amount*.8&&y.amount<=x.amount*1.05){x.next.push(y);y.prev.push(x)}
  for(const x of tx){
    for(const y of x.next){
      hit(x,75,`получатель за ${Math.round((y.t-x.t)/6e4)} мин переслал ${Math.round(y.amount/x.amount*100)}% суммы дальше (${y.transaction_id})`);
      hit(y,75,`транзит: пересланы деньги, полученные операцией ${x.transaction_id}`);
    }
    if(x.next.length&&!x.prev.length){
      const path=[x]; let c=x; while(c.next.length&&path.length<10){c=c.next[0];path.push(c)}
      const ring=c.receiver_account===x.sender_account;
      // свой признак 1: кольцо
      if(ring) path.forEach(p=>hit(p,25,`кольцо: деньги вернулись на исходный счёт ${x.sender_account}`));
      if(path.length>1) chains.push({path,ring});
    }
  }
  for(const [a,list] of Object.entries(out)){
    const sorted=list.map(x=>x.amount).sort((p,q)=>p-q), med=sorted[sorted.length>>1], seen=new Set();
    list.forEach((x,i)=>{
      const win=ms=>list.filter(y=>Math.abs(y.t-x.t)<=ms);
      const hour=new Date(x.t).getUTCHours(), ratio=x.amount/med, isNew=i>0&&!seen.has(x.receiver_account);
      seen.add(x.receiver_account);
      if(ratio>=8&&x.amount>=100000&&list.length>=3) hit(x,30,`сумма в ${Math.round(ratio)} раз выше обычной для счёта`);
      if(x.amount>=100000&&+x.sender_account_age_days<30) hit(x,20,`крупный перевод со счёта возрастом ${x.sender_account_age_days} дн.`);
      if(hour<6&&x.amount>=20000) hit(x,15,`перевод ночью в ${x.timestamp.slice(11,16)}`);
      if(isNew&&x.amount>=40000) hit(x,10,'новый получатель для этого отправителя');
      if(hour<6&&x.amount>=20000){
        const b=win(H/2).filter(y=>new Date(y.t).getUTCHours()<6&&y.amount>=20000);
        if(b.length>=3) hit(x,70,`ночная серия: ${b.length} крупных переводов за полчаса`);
      }
      if(near(x.amount)){
        const s=win(24*H).filter(y=>near(y.amount)===near(x.amount));
        if(s.length>=3) hit(x,75,`дробление: ${s.length} переводов чуть ниже ${fmt(near(x.amount))} за сутки`);
        else hit(x,15,`сумма чуть ниже порога ${fmt(near(x.amount))}`);
      }
    });
    // свой признак 2: расщепление и повторный сбор на одном счёте
    for(const x of list){
      const parts=list.filter(y=>y.t>=x.t&&y.t-x.t<=H&&y.amount>=100000), to={};
      for(const p of parts) for(const q of p.next) (to[q.receiver_account]??=new Map()).set(p.receiver_account,[p,q]);
      for(const [c,m] of Object.entries(to)) if(m.size>=3){
        const pairs=[...m.values()], sum=pairs.reduce((s,p)=>s+p[0].amount,0);
        const why=`расщепление: сумма разбита на ${m.size} части и снова собрана на ${c}`;
        pairs.flat().forEach(t=>hit(t,80,why));
        (inn[a]||[]).filter(t=>t.t<x.t&&x.t-t.t<=2*H&&t.amount>=sum*.8).forEach(t=>hit(t,75,why));
      }
    }
  }
  // 2. Сбор от многих отправителей с быстрым выводом
  for(const [a,list] of Object.entries(out)) for(const y of list){
    const got=(inn[a]||[]).filter(x=>x.t<y.t&&y.t-x.t<=48*H), sum=got.reduce((s,x)=>s+x.amount,0);
    const n=new Set(got.map(x=>x.sender_account)).size;
    if(n>=5&&sum>=100000&&y.amount>=sum*.8&&y.amount<=sum*1.05){
      got.forEach(x=>hit(x,75,`сборный счёт: ${n} отправителей за 2 суток, затем вывод одним переводом (${y.transaction_id})`));
      hit(y,85,`вывод ${fmt(y.amount)}, собранных от ${n} отправителей за 2 суток`);
    }
  }
  const accounts={};
  for(const x of tx){
    const h=Object.entries(x.hits).sort((p,q)=>q[1]-p[1]);
    x.score=Math.min(100,h.reduce((s,e)=>s+e[1],0));
    x.reasons=h.length?h.slice(0,3).map(e=>e[0]):['признаков риска не найдено'];
    for(const id of [x.sender_account,x.receiver_account]){
      const a=accounts[id]??={id,score:-1,n:0}; a.n++;
      if(x.score>a.score) Object.assign(a,{score:x.score,reasons:x.reasons.map(r=>`${x.transaction_id}: ${r}`)});
    }
  }
  return {tx,accounts,chains};
}
const resultsCSV=tx=>'transaction_id,risk_score\n'+[...tx].sort((a,b)=>a.transaction_id.localeCompare(b.transaction_id)).map(x=>x.transaction_id+','+x.score).join('\n')+'\n';
if(typeof module!=='undefined') module.exports={parseCSV,analyze,resultsCSV};
