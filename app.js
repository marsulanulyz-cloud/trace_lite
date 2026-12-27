let R, skipped=0, tab='data', focus, depth=2, filter=40, mode='tx';
const $=s=>document.querySelector(s), esc=s=>String(s).replace(/[&<>"]/g,c=>`&#${c.charCodeAt(0)};`);
let marks=new Set(); try{marks=new Set(JSON.parse(localStorage.marks||'[]'))}catch{}
const badge=s=>`<span class="${level(s)}">${s} ${level(s)}</span>`;
const acc=id=>`<a data-acc="${esc(id)}">${esc(id)}</a>`;
const table=(head,rows)=>`<div class="scroll"><table><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</table></div>`;
const mark=id=>`<button data-mark="${esc(id)}">${marks.has(id)?'✓ Отмечено':'Отметить для проверки'}</button>`;
function save(name,text){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\uFEFF'.repeat(name==='results.csv'?0:1)+text],{type:'text/csv'}));a.download=name;a.click()}

function render(){
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on',b.dataset.tab===tab));
  const {tx,accounts,chains}=R; let h='';
  if(tab==='data'){
    h=`<div class="stats"><p><b>${tx.length}</b>операций</p><p><b>${Object.keys(accounts).length}</b>счетов</p><p><b>${fmt(tx.reduce((s,x)=>s+x.amount,0))}</b>общая сумма</p><p><b>${tx.filter(x=>x.score>=70).length}</b>высокий риск</p></div>`
    +(skipped?`<p class="средний">Пропущено некорректных строк или дублей: ${skipped}</p>`:'')
    +table(['ID','Время','Отправитель','Получатель','Сумма','Канал','Город','Возраст, дн.'],tx.map(x=>[x.transaction_id,x.timestamp,x.sender_account,x.receiver_account,fmt(x.amount),x.channel,x.city,x.sender_account_age_days].map(esc)));
  } else if(tab==='risk'){
    const list=(mode==='tx'?tx:Object.values(accounts)).filter(x=>x.score>=filter).sort((a,b)=>b.score-a.score);
    h=`<p><select id="mode"><option value="tx">Операции</option><option value="acc">Счета</option></select> <select id="filter"><option value="70">Высокий риск</option><option value="40">Средний и высокий</option><option value="0">Все</option></select> <button id="res">Скачать results.csv</button> Найдено: ${list.length}</p>`
    +table(mode==='tx'?['Операция','Риск','Откуда → куда','Сумма','Причины','']:['Счёт','Риск','Операций','Причины',''],list.map(x=>{
      const why=x.reasons.map(esc).join('<br>');
      return mode==='tx'?[esc(x.transaction_id),badge(x.score),acc(x.sender_account)+' → '+acc(x.receiver_account),fmt(x.amount),why,mark(x.transaction_id)]:[acc(x.id),badge(x.score),x.n,why,mark(x.id)]}));
  } else {
    const a=accounts[focus];
    h=`<p><input id="acc" list="ids" value="${esc(focus)}" aria-label="Счёт"><datalist id="ids">${Object.keys(accounts).map(i=>`<option value="${esc(i)}">`).join('')}</datalist> <select id="depth"><option value="1">1 шаг</option><option value="2">2 шага</option></select> ${mark(focus)} <button id="report">Скачать отчёт по счёту</button></p><p>${badge(a.score)}. ${a.reasons.map(esc).join('; ')}</p>${graph()}<h2>Цепочки посредников: ${chains.length}</h2>`
    +table(['Путь денег','Начальная сумма','Тип'],chains.map(c=>[[c.path[0].sender_account,...c.path.map(p=>p.receiver_account)].map(acc).join(' → '),fmt(c.path[0].amount),c.ring?'кольцо':'цепочка']));
  }
  $('#view').innerHTML=h;
  for(const [id,v] of [['mode',mode],['filter',filter],['depth',depth]]) if($('#'+id)) $('#'+id).value=v;
}

// Слева источники денег, в центре выбранный счёт, справа получатели
function graph(){
  const col={[focus]:0};
  for(const [dir,from,to] of [[1,'sender_account','receiver_account'],[-1,'receiver_account','sender_account']]){
    let front=[focus];
    for(let d=1;d<=depth;d++){
      const found=new Set(R.tx.filter(x=>front.includes(x[from])&&!(x[to] in col)).map(x=>x[to]));
      front=[...found].sort((a,b)=>R.accounts[b].score-R.accounts[a].score).slice(0,14);
      front.forEach(i=>col[i]=d*dir);
    }
  }
  const pos={}, groups={}; for(const [i,c] of Object.entries(col)) (groups[c]??=[]).push(i);
  const height=Math.max(320,...Object.values(groups).map(g=>g.length*44+40));
  for(const [c,g] of Object.entries(groups)) g.forEach((i,n)=>pos[i]=[500+c*220,(n+1)*height/(g.length+1)]);
  const edges={};
  for(const x of R.tx){const s=x.sender_account,r=x.receiver_account;
    if(s in pos&&r in pos&&(Math.abs(col[s]-col[r])===1||x.score>=70)){const e=edges[s+'>'+r]??={s,r,sum:0,score:0,n:0};e.sum+=x.amount;e.n++;e.score=Math.max(e.score,x.score)}}
  const color=s=>`var(--${s>=70?'hi':s>=40?'mid':'low'})`;
  const lines=Object.values(edges).map(e=>{const [a,b]=pos[e.s],[c,d]=pos[e.r],mx=(a+c)/2,my=(b+d)/2+(a===c?0:(c<a?40:0));
    // стрелка стоит в середине линии
    const ang=Math.atan2(d-b,c-a)*180/Math.PI;
    return `<g stroke="${color(e.score)}" opacity="${e.score>=70?1:.45}"><path d="M${a} ${b}Q${mx} ${2*my-(b+d)/2} ${c} ${d}" fill="none" stroke-width="${e.score>=70?2.5:1}"/><path d="M-7-5L5 0L-7 5Z" fill="${color(e.score)}" transform="translate(${mx} ${my}) rotate(${ang})"/><title>${esc(e.s)} → ${esc(e.r)}: ${e.n} оп., ${fmt(e.sum)}</title></g>`}).join('');
  const nodes=Object.entries(pos).map(([i,[x,y]])=>`<a data-acc="${esc(i)}"><circle cx="${x}" cy="${y}" r="${i===focus?14:9}" fill="${color(R.accounts[i].score)}"/><text x="${x}" y="${y+25}" text-anchor="middle">${esc(i)}</text></a>`).join('');
  return `<p>Слева откуда пришли деньги, справа куда ушли. Показано до 14 самых рискованных счетов в колонке. Нажмите на узел, чтобы раскрыть его.</p><div class="scroll"><svg viewBox="0 0 1000 ${height}" style="min-width:800px;width:100%">${lines}${nodes}</svg></div>`;
}

$('#file').onchange=async e=>{
  const f=e.target.files[0]; if(!f)return;
  try{const p=parseCSV(await f.text());skipped=p.skipped;R=analyze(p.rows);
    focus=R.chains[0]?.path[0].sender_account??Object.keys(R.accounts)[0];
    tab='data';$('nav').hidden=false;$('#msg').textContent='Загружен файл '+f.name;render();
  }catch(err){$('#msg').textContent='Не удалось загрузить. '+err.message}
  e.target.value='';
};
document.onclick=e=>{
  const t=e.target.closest('[data-tab],[data-acc],[data-mark],#res,#report'); if(!t)return;
  if(t.id==='res') return save('results.csv',resultsCSV(R.tx));
  if(t.id==='report') return save(focus+'_report.csv','transaction_id;timestamp;sender;receiver;amount;risk_score;reasons;marked\n'+R.tx.filter(x=>x.sender_account===focus||x.receiver_account===focus).map(x=>[x.transaction_id,x.timestamp,x.sender_account,x.receiver_account,x.amount,x.score,'"'+x.reasons.join(' | ')+'"',marks.has(x.transaction_id)?'да':''].join(';')).join('\n'));
  if(t.dataset.tab) tab=t.dataset.tab;
  if(t.dataset.acc){focus=t.dataset.acc;tab='graph';scrollTo(0,0)}
  if(t.dataset.mark){const i=t.dataset.mark;marks.has(i)?marks.delete(i):marks.add(i);try{localStorage.marks=JSON.stringify([...marks])}catch{}}
  render();
};
document.onchange=e=>{const {id,value}=e.target;
  if(id==='mode')mode=value; else if(id==='filter')filter=+value; else if(id==='depth')depth=+value;
  else if(id==='acc'&&R.accounts[value])focus=value; else return;
  render();
};
