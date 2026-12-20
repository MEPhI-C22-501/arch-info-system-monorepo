'use strict';
// Calendar days are Moscow business dates. Use UTC arithmetic only for ISO day offsets.
function todayMSK(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date())}
const plusDay=(iso,n)=>isoDay(dayNumber(iso)+n);
const defaultDay=(a,b)=>todayMSK()<a?a:todayMSK()>b?b:todayMSK();
const daysIn=(a,b)=>Array.from({length:Math.max(0,dayNumber(b)-dayNumber(a)+1)},(_,i)=>plusDay(a,i));
const total=(list,fn=x=>x.hours)=>Math.round(list.reduce((n,x)=>n+Number(fn(x)),0)*100)/100;
const displayDate=d=>d?d.split('-').reverse().join('.'):'—';
const periods=(a,b)=>['7 дней','30 дней','Этот месяц'].map((x,i)=>`<button type="button" data-range="${a},${b},${i}">${x}</button>`).join('');
function addDates(){
 const create=document.querySelector('[data-extra="new-project"],[data-extra="first-plan"]');
 if(create&&hasRole('R-02','R-03')&&!$('period-start')){
  create.insertAdjacentHTML('beforebegin',`<fieldset class="period"><legend>Период первого плана</legend><div class="actions">${['30 дней','Год','Свой период'].map((x,i)=>`<button type="button" data-period="${i}" aria-pressed="${!i}">${x}</button>`).join('')}</div>
  <div class="actions"><label>Начало <input type="date" id="period-start" value="${todayMSK()}"></label><label>Окончание <input type="date" id="period-end" value="${plusDay(todayMSK(),29)}"></label></div></fieldset>`);
  const a=$('period-start'),b=$('period-end');
  function choose(i){document.querySelectorAll('[data-period]').forEach(x=>x.setAttribute('aria-pressed',String(+x.dataset.period===i)))}
  document.querySelectorAll('[data-period]').forEach(el=>el.onclick=()=>{
   const i=+el.dataset.period;choose(i);
   if(i===0){a.value=todayMSK();b.value=plusDay(a.value,29)}
   if(i===1){const year=(a.value||todayMSK()).slice(0,4);a.value=year+'-01-01';b.value=year+'-12-31'}
  });
  a.onchange=b.onchange=()=>{if(document.querySelector('[data-period="1"][aria-pressed="true"]'))return;choose(2)};
 }
 for(const prefix of ['cards','assignments']){
  const end=$(prefix+'-to');
  if(end&&!end.dataset.quick){end.dataset.quick='1';end.closest('label').insertAdjacentHTML('afterend','<div class="actions">'+periods(prefix+'-from',prefix+'-to')+'</div>')}
 }
 for(const field of document.querySelectorAll('#main input[type=date]:not([data-calendar])')){
  field.dataset.calendar='1';
  if(field.disabled||field.readOnly)continue;
  const btn=document.createElement('button');btn.className='today';btn.type='button';btn.textContent='Сегодня';
  field.after(btn);
  btn.onclick=e=>{
   e.preventDefault();const now=todayMSK();
   if(field.min&&now<field.min||field.max&&now>field.max){toast('Сегодня вне разрешённого периода. Выберите дату с '+field.min+' по '+field.max);return}
   field.value=now;field.dispatchEvent(new Event('change',{bubbles:true}));
  };
 }
}
document.addEventListener('click',e=>{
 if(e.target.matches('input[type=date]')&&!e.target.disabled){try{e.target.showPicker?.()}catch{}}
 const btn=e.target.closest('[data-range]');
 if(btn){
  const [a,b,i]=btn.dataset.range.split(','),now=todayMSK();
  $(a).value=i==='2'?now.slice(0,8)+'01':now;
  $(b).value=i==='2'?new Date(Date.UTC(+now.slice(0,4),+now.slice(5,7),0)).toISOString().slice(0,10):plusDay(now,i==='0'?6:29);
  $(b).dispatchEvent(new Event('change',{bubbles:true}));
 }
});
new MutationObserver(addDates).observe(document.querySelector('main'),{childList:true,subtree:true});
function readPeriod(){
 const horizonStart=$('period-start').value,horizonEnd=$('period-end').value;
 const planningMode=document.querySelector('[data-period="1"][aria-pressed="true"]')?'ANNUAL':'ROLLING';
 if(!horizonStart||!horizonEnd||horizonStart>horizonEnd)throw Error('Выберите обе даты. Окончание не может быть раньше начала.');
 if(planningMode==='ANNUAL'&&horizonStart.slice(0,4)!==horizonEnd.slice(0,4))throw Error('Обе даты должны быть в одном году. Для перехода через январь выберите «Свой период».');
 return {horizonStart,horizonEnd,planningMode};
}

let overview,overviewRequest=0,memberId=null,focusDay=null,rangeStart='',rangeEnd='';
function jump(id,title,pid='',work=''){
 return `<button type="button" class="jump" data-view="${id}" data-pid="${escape(pid)}" data-work="${escape(work)}">${escape(title)}</button>`;
}
document.addEventListener('click',e=>{
 const go=e.target.closest('button[data-view]');
 if(go){
  if(go.dataset.pid)projectId=go.dataset.pid;
  selectedWork=go.dataset.work||null;
  if(screen===go.dataset.view)void refresh().catch(showProblem);else location.hash=go.dataset.view;
 }
 if(!e.target.closest('#inbox,#bell')){$('inbox').hidden=true;$('bell').setAttribute('aria-expanded','false')}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){$('inbox').hidden=true;$('bell').setAttribute('aria-expanded','false')}});
function splitProjects(items){
 const box=$('project-grid');
 if(!items.length){box.innerHTML='<p>Нет проектов по выбранным условиям. Сбросьте фильтры.</p>';return}
 const p=items.find(x=>x.id===projectId)||items[0];
 box.innerHTML=`<div class="split"><div class="project-list">${items.map(x=>`<button data-project="${escape(x.id)}" data-project-screen="portfolio" aria-pressed="${p.id===x.id}"><small>${escape(x.code)} · ${escape(projectStatusLabels[x.status]||x.status)}</small>${escape(x.name)}</button>`).join('')}</div><div>${projectCard(p)}<div id="brief"></div></div></div>`;
 box.dataset.pid=p.id;brief();
}
function person(id){return overview?.people.find(x=>x.id===id)?.name||id}
function brief(){
 if(!$('brief')||!overview)return;
 const pid=$('project-grid').dataset.pid,p=overview.projects.find(x=>x.id===pid);
 const v=overview.plans.find(x=>x.latest&&x.projectId===pid);
 if(p&&p.status!=='ARCHIVED'&&hasRole('R-01','R-03')){
  const actions=document.createElement('details');
  actions.innerHTML=`<summary>Управление проектом</summary>${hasRole('R-01')?`<label>Приоритет (1 — высший) <input id="priority" type="number" min="1" max="9999" value="${p.priority}"></label><button id="save-priority">Сохранить приоритет</button>`:''}<p><label>Причина архивирования <input id="archive-reason"></label><button id="archive-project">Архивировать проект</button></p>`;
  $('brief').before(actions);
  if($('save-priority'))$('save-priority').onclick=()=>command(()=>api('/api/v1/projects/'+pid,'PATCH',{priority:Number($('priority').value)},p.revision));
  $('archive-project').onclick=()=>{
   const reason=$('archive-reason').value.trim();if(!reason){toast('Укажите причину архивирования.');return}
   confirmAction('Архивировать '+p.name+'?', 'Версии сохранятся, редактирование станет недоступным. Публикация будет отозвана.',()=>command(()=>api('/api/v1/projects/'+pid+'/archive','POST',{reason},p.revision)));
  };
 }
 if(!v){$('brief').textContent='Нет доступной версии плана.';return}
 $('brief').innerHTML=`<h2>Команда · V${v.versionNumber}</h2><p>${[...new Set(v.allocations.map(x=>x.employeeId))].map(id=>escape(person(id))).join(' · ')||'Назначений пока нет'}</p><h2>Сроки работ</h2>${mini(v.items.slice(0,8),v.horizonStart,v.horizonEnd,v.projectId)}`;
}
function mini(rows,start,end,pid){
 const count=dayNumber(end)-dayNumber(start)+1;
 const pos=d=>(dayNumber(d)-dayNumber(start))*100/count;
 return `<div class="mini"><div class="ends"><span>${displayDate(start)}</span><span>${displayDate(end)}</span></div>${rows.map(x=>`<div>${jump('gantt',x.name,pid,x.id)}<div class="track"><span style="left:${pos(x.start)}%;width:${pos(x.finish)-pos(x.start)+100/count}%" title="${x.start} — ${x.finish}"></span></div></div>`).join('')||'Укажите сроки работ в декомпозиции.'}</div>`
}
function workOf(v,x){return v.items.find(i=>i.id===v.demands.find(d=>d.id===x.demandId)?.planItemId)}
function shortage(v,d){return Math.max(0,Math.round((d.hours-total(v.allocations.filter(x=>x.demandId===d.id)))*100)/100)}
function capacity(id,day){return overview.av.get(id+'|'+day)}
function daily(id,day){
 const rows=overview.byDay.get(id+'|'+day)||[],load=total(rows),limit=capacity(id,day);
 return {rows,day,load,limit,balance:limit==null?null:Math.round((limit-load)*100)/100};
}
async function openWorkspace(){
 const req=++overviewRequest;
 overview=null;addDates();
 $('bell').innerText='Уведомления';$('inbox').innerHTML='Загрузка…';
 $('bell').onclick=()=>{$('inbox').hidden=!$('inbox').hidden;$('bell').setAttribute('aria-expanded',String(!$('inbox').hidden))};
 try{
  const result=await api('/api/v1/overview');if(req!==overviewRequest)return;
  overview={plans:[],people:[],tasks:[],projects:[],availability:[],...result,av:new Map(),byDay:new Map()};
  const o=overview;
  o.latest=o.plans.filter(v=>v.latest&&!o.projects.some(p=>p.id===v.projectId&&p.status==='ARCHIVED'));
  for(const x of o.availability)o.av.set(x.employeeId+'|'+x.date,x.hrAbsent?0:x.availableHours);
  for(const v of o.latest)for(const x of v.allocations){
   const key=x.employeeId+'|'+x.date;
   if(!o.byDay.has(key))o.byDay.set(key,[]);
   o.byDay.get(key).push({...x,project:v.project,pid:v.projectId,work:workOf(v,x)?.name||'Работа'});
  }
  document.querySelector('.live-gantt')?.dispatchEvent(new Event('overview'));
  showEvents();
  if(screen==='home')dashboard();
  if(screen==='portfolio')brief();
  if(screen==='people')directory();
  if(screen==='scenarios')comparePlans();
  if(screen==='approval')decisionLog();
  if(screen==='conflicts')conflictDetails();
 }catch(err){
  if(req!==overviewRequest)return;
  const message='Сводка недоступна. '+actionAdvice(err);
  $('inbox').textContent=message;
  const box=$('dashboard')||$('directory')||$('brief');
  if(box){box.innerHTML=escape(message)+' <button id="retry-view">Повторить</button>';$('retry-view').onclick=openWorkspace}
  else showProblem(err);
 }
}
function showEvents(){
 const o=overview,items=[];
 for(const v of o.latest){
  if(v.status==='ON_REVIEW'||v.status==='APPROVED'||v.decisions?.length)items.push(jump('approval',v.project+' · V'+v.versionNumber+' · '+(v.decisions?.at(-1)?.comment||planStatusNames[v.status]||v.status),v.projectId));
  const gap=total(v.demands,d=>shortage(v,d));
  if(gap&&state.role!=='R-04')items.push(jump('resources',v.project+' · не распределено '+hourLabel(gap),v.projectId));
  const f=v.forecasts.at(-1);
  if(f?.forecastFinish>v.horizonEnd)items.push(jump('forecast',v.project+' · прогноз выходит за горизонт плана',v.projectId));
 }
 for(const [key,rows] of o.byDay){
  const x=rows[0],d=daily(x.employeeId,x.date);
  if(d.balance===null||d.balance<0)items.push(jump('resources',person(x.employeeId)+' · '+displayDate(x.date)+' · '+(d.balance===null?'неизвестна доступность':'перегрузка '+hourLabel(-d.balance)),x.pid));
 }
 for(const x of o.notices||[])items.push(jump(x.view,x.project+' · V'+x.version+' / '+x.revision+' · '+x.reason+' · '+new Date(x.at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}),x.projectId));
 for(const t of o.tasks.sort((a,b)=>String(b.sourceChangedAt).localeCompare(String(a.sourceChangedAt))))items.push(jump('forecast','Задача '+t.externalTaskId+' · '+t.taskStatus+' · '+hourLabel(t.actualHours),t.projectId));
 for(const x of o.mine||[])if(x.date>=todayMSK())items.push(jump('calendar',displayDate(x.date)+' · '+x.work,x.projectId));
 for(const x of o.publications||[])if(x.status==='FAILED')items.push(jump('exchange','Ошибка публикации в Task Tracker',x.projectId));
 o.messages=[...new Set(items)];
 $('bell').innerHTML=`<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 10a7 7 0 1 1 14 0v5l2 3H3l2-3zM10 21h4"/></svg> ${o.messages.length}`;
 $('inbox').innerHTML='<h2>Уведомления</h2>'+(o.messages.join('')||'Нет событий для показа.');
}

function dashboard(){
 const o=overview;
 let html='';
 if(o.publications){
  html='<h2>Публикации в Task Tracker</h2>'+[...new Set(o.publications.map(x=>x.status))].map(s=>`<p>${escape(s)} <meter min="0" max="${o.publications.length}" value="${o.publications.filter(x=>x.status===s).length}"></meter> ${o.publications.filter(x=>x.status===s).length}</p>`).join('')+jump('exchange','Журнал обмена');
  const stats=Object.entries(o.errors||{});
  html+='<h2>Ошибки доставки по дням · UTC</h2>'+(stats.length?stats.map(([date,n])=>`<p>${displayDate(date)} <meter min="0" max="${Math.max(1,...Object.values(o.errors))}" value="${n}"></meter> ${n}</p>`).join(''):'После обновления попыток доставки пока не было.');
 }else if(o.mine){
  html='<h2>Мой график по проектам</h2><input aria-label="Месяц" id="my-month" type="month" value="'+todayMSK().slice(0,7)+'"><div id="mine"></div>';
 }else if(state.role==='R-04'){
  html='<h2>Загрузка команды · ближайшие 7 дней</h2><p>Назначено / доступно, ч. Нажмите на день для просмотра работ.</p>'+heat(o.people.filter(x=>x.active!==false),daysIn(todayMSK(),plusDay(todayMSK(),6)));
 }else if(state.role==='R-01'){
  html='<h2>Отклонение от утверждённых сроков · дни</h2><p>Последний расчёт за каждую неделю. Положительные значения означают отставание. Разрыв линии означает отсутствие прогноза.</p>'+trends();
 }else{
  const rows=o.latest.flatMap(v=>v.items.filter(i=>i.type==='MILESTONE').map(i=>({i,v}))).sort((a,b)=>a.i.finish.localeCompare(b.i.finish));
  html='<h2>Ближайшие вехи</h2><div class="milestones">'+rows.map(({i,v})=>{
   const predecessors=new Set();
   function walk(id){for(const x of v.dependencies)if(x.successorId===id&&!predecessors.has(x.predecessorId)){predecessors.add(x.predecessorId);walk(x.predecessorId)}}
   walk(i.id);
   const names=v.items.filter(x=>predecessors.has(x.id)).map(x=>x.name);
   const gap=total(v.demands.filter(x=>predecessors.has(x.planItemId)||(!predecessors.size&&x.periodEnd<=i.finish)),x=>shortage(v,x));
   return `<article><strong>${displayDate(i.finish)}${i.finish<todayMSK()?' · дата прошла':''}</strong>${jump('gantt',v.project+' / '+i.name,v.projectId,i.id)}<small>${escape(names.join(' → ')||'Нет предшественников')}</small>${gap?jump('resources','Не распределено '+hourLabel(gap),v.projectId):''}</article>`;
  }).join('')+'</div>'+(rows.length?'': 'В доступных планах нет вех. ')+jump('portfolio','Открыть проекты');
 }
 $('dashboard').innerHTML=`<section>${html}</section><section class="attention"><h2>Требует внимания</h2>${o.messages.slice(0,10).join('')||'Сейчас нет событий.'}</section>`;
 if($('my-month')){
  const draw=()=>{
   const m=$('my-month').value;if(!m)return;
   const days=daysIn(m+'-01',new Date(Date.UTC(+m.slice(0,4),+m.slice(5),0)).toISOString().slice(0,10));
   const rows=o.mine.filter(x=>x.date.startsWith(m));
   $('mine').innerHTML=rows.length?`<div class="scroll"><table class="heat"><thead><tr><th>Проект / работа</th>${days.map(day=>`<th class="${day===todayMSK()?'now':''}">${day.slice(-2)}</th>`).join('')}</tr></thead><tbody>${[...new Set(rows.map(x=>x.projectId))].map(pid=>{
    const group=rows.filter(x=>x.projectId===pid);
    return `<tr><th colspan="${days.length+1}">${escape(group[0].project)} · V${group[0].version}</th></tr>`+[...new Set(group.map(x=>x.work))].map(w=>`<tr><th>${escape(w)}</th>${days.map(day=>{
     const h=total(group.filter(x=>x.work===w&&x.date===day));return `<td class="${day===todayMSK()?'now':''} ${h?'booked':''}">${h?jump('calendar',h+' ч',pid):''}</td>`;
    }).join('')}</tr>`).join('');
   }).join('')}</tbody></table></div>`:'Нет подтверждённых назначений в действующих планах за этот месяц.';
  };$('my-month').onchange=draw;draw();
 }
}
function trends(){
 const monday=d=>plusDay(d,-((new Date(d+'T00:00:00Z').getUTCDay()+6)%7));
 const points=[];
 for(const v of overview.plans.filter(v=>['ACTIVE','SUPERSEDED','APPROVED'].includes(v.status))){
  const due=v.items.map(x=>x.finish).sort().at(-1);if(!due)continue;
  const byWeek=new Map();
  for(const f of v.forecasts)if(f.forecastFinish&&f.calculatedAt){
   const d=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date(f.calculatedAt));
   byWeek.set(monday(d),dayNumber(f.forecastFinish)-dayNumber(due));
  }
  if(byWeek.size)points.push({v,byWeek});
 }
 if(!points.length)return 'Для графика нужен прогноз окончания утверждённого плана. '+jump('forecast','Проверить исходные данные');
 const last=points.flatMap(x=>[...x.byWeek.keys()]).sort().at(-1);
 const weeks=Array.from({length:8},(_,i)=>plusDay(last,7*(i-7)));
 const max=Math.max(1,...points.flatMap(x=>[...x.byWeek.values()].map(Math.abs)));
 return points.map(({v,byWeek})=>{
  const y=d=>65-48*d/max;
  return `<div class="trend">${jump('forecast',v.project+' · V'+v.versionNumber,v.projectId)}<svg viewBox="0 0 640 150" role="img" aria-label="Отклонение по неделям"><path d="M25 65H615" stroke="#a9bacc" stroke-dasharray="4 4"/>${weeks.map((w,i)=>{
   const n=byWeek.get(w),prev=byWeek.get(weeks[i-1]),x=40+i*80;
   return `<text x="${x}" y="144">${shortDate(w)}</text>`+(n==null?'':`${prev==null?'':`<path stroke="#235cca" stroke-width="3" d="M${x-80} ${y(prev)}L${x} ${y(n)}"/>`}<circle cx="${x}" cy="${y(n)}" r="5" fill="${n>0?'#d85e00':'#235cca'}"/><text x="${x}" y="${y(n)-9}">${n>0?'+':''}${n}</text>`)
  }).join('')}</svg></div>`;
 }).join('');
}
function cell(id,day){
 const d=daily(id,day);
 return `<button data-member="${escape(id)}" data-day="${day}" class="slot ${d.balance==null?'unknown':d.balance<0?'over':'ok'} ${day===todayMSK()?'now':''}" title="${displayDate(day)}">${d.load} / ${d.limit??'?'}${d.balance<0?' !':''}</button>`
}
function heat(people,days){
 return `<div class="scroll"><table class="heat"><thead><tr><th>Сотрудник</th>${days.map(d=>'<th>'+shortDate(d)+'</th>').join('')}</tr></thead><tbody>${people.map(x=>`<tr><th>${escape(x.name)}</th>${days.map(d=>'<td>'+cell(x.id,d)+'</td>').join('')}</tr>`).join('')}</tbody></table></div>`
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-member]');if(!b)return;
 memberId=b.dataset.member||null;focusDay=b.dataset.day;
 if(screen!=='people'){rangeStart=focusDay||'';rangeEnd=focusDay?plusDay(focusDay,6):'';location.hash='people'}else directory();
});
function labelFor(group,key){return overview[group]?.find(x=>x.id===key)?.name||key||'Не указано'}
const staffFilter={};
function directory(){
 const box=$('directory');
 const from=rangeStart||todayMSK(),to=rangeEnd||plusDay(from,6);
 const user=overview.people.find(x=>x.id===memberId);
 box.innerHTML=`<div class="actions">${user?'<button data-member="">← Все сотрудники</button>':'<input id="find-person" type="search" aria-label="Поиск сотрудников" placeholder="ФИО, роль или грейд">'}<label>С <input type="date" id="people-a" value="${from}"></label><label>По <input type="date" id="people-b" value="${to}"></label>${periods('people-a','people-b')}</div><p>Последние версии доступных проектов, включая черновики. ${overview.availability.some(x=>x.calendarCode==='training-5x2')?'Есть учебные нормы 5×2. ':''} Автоматический график на 30 дней: 8 ч по будням, 0 ч в выходные и дни отсутствия. В ячейках — назначено / доступно, ч. Знак «?» означает, что норма неизвестна.</p><div id="profiles"></div>`;
 const fields=[['departments','Подразделение'],['positions','Должность'],['role','Специализация'],['grade','Грейд']];
 const values=(x,k)=>Array.isArray(x[k])?x[k]:[x[k]].filter(Boolean);
 if(!user){
  const toolbar=document.createElement('div');
  toolbar.className='staff-filters';
  toolbar.innerHTML=fields.map(([key,title])=>{
   const codes=[...new Set(overview.people.flatMap(x=>values(x,key)))];
   const name=v=>key==='role'?labelFor('specialties',v):key==='grade'?labelFor('grades',v):v;
   return '<label>'+title+'<select data-staff="'+key+'"><option value="">Все</option>'+
    codes.sort((a,b)=>name(a).localeCompare(name(b),'ru')).map(v=>'<option value="'+escape(v)+'">'+escape(name(v))+'</option>').join('')+
    '<option value="__empty__">Не указано</option></select></label>';
  }).join('')+'<label>Состав<select data-staff="status"><option value="">Действующие</option><option value="past">Архив и неактивные</option><option value="all">Все</option></select></label><button id="reset-staff">Сбросить</button><span id="staff-count" role="status"></span>';
  $('profiles').before(toolbar);
  $('find-person').value=staffFilter.q||'';
  for(const el of toolbar.querySelectorAll('select')){
   el.value=staffFilter[el.dataset.staff]||'';
   if(!el.value){el.value='';staffFilter[el.dataset.staff]=''}
   el.onchange=()=>{staffFilter[el.dataset.staff]=el.value;draw()};
  }
  $('reset-staff').onclick=()=>{for(const key of Object.keys(staffFilter))delete staffFilter[key];directory()};
 }
 const draw=()=>{
  const a=$('people-a').value,b=$('people-b').value,panel=$('profiles');
  if(!a||!b||b<a){panel.textContent='Выберите даты в порядке от начала к окончанию.';return}
  if(dayNumber(b)-dayNumber(a)>365){panel.textContent='Для подробного календаря выберите до 366 дней.';return}
  if(rangeStart||a!==todayMSK()||b!==plusDay(a,6)){rangeStart=a;rangeEnd=b}
  const days=daysIn(a,b),needle=$('find-person')?.value.toLowerCase()||'';
  const members=user?[user]:overview.people.filter(x=>{
   if(staffFilter.status!=='all' && (x.active===false)!==(staffFilter.status==='past'))return false;
   return fields.every(([key])=>{
    const f=staffFilter[key],list=values(x,key);
    return !f||(f==='__empty__'?!list.length:list.includes(f));
   });
  });
  let count=0;
  panel.className=user?'':'profile-grid';
  panel.innerHTML=members.map(x=>{
   const name=x.name,role=x.role?labelFor('specialties',x.role)+' · '+labelFor('grades',x.grade):'Квалификация не указана';
   const job=[...(x.departments||[]),...(x.positions||[])].join(' · ');
   if(!(name+' '+role+' '+job).toLowerCase().includes(needle))return '';
   count++;
   const warning=x.active===false?'Неактивен · только история':!x.eligibleForAssignment?'Назначение недоступно · проверьте профиль и учётную запись в справочнике.':!x.role||!x.grade?'Для подбора ресурсному руководителю нужно подтвердить специализацию и грейд.':'';
   const data=days.map(t=>daily(x.id,t)),known=data.every(d=>d.balance!=null),balance=total(data,d=>d.balance||0);
   const head=`<div class="who"><span>${escape(name.split(' ').slice(0,2).map(s=>s[0]).join(''))}</span><div><strong>${escape(name)}</strong><small>${escape(job||'Должность и подразделение не указаны')}</small><small>${escape(role)}</small>${warning?'<small class="staff-notice">'+escape(warning)+'</small>':''}</div></div>`;
   const sum=`<p>Назначено ${hourLabel(total(data,d=>d.load))} ч · <strong>${!known?'Нет полной нормы':balance>=0?'Свободно '+hourLabel(balance)+' ч':'Перегрузка '+hourLabel(-balance)+' ч'}</strong></p>`;
   if(!user)return `<article class="card"><button class="open-profile" data-member="${escape(x.id)}">${head}</button>${sum}<div class="strip">${days.slice(0,7).map(d=>`<div><small>${shortDate(d)}</small>${cell(x.id,d)}</div>`).join('')}</div>${days.length>7?'Первые 7 дней · весь период в профиле':''}</article>`;
   const chosen=days.includes(focusDay)?focusDay:days[0],detail=daily(x.id,chosen);
   const history=data.filter(d=>d.rows.length).reverse();
   return head+sum+heat([x],days)+`<h2>${displayDate(chosen)}</h2><p>${detail.balance==null?'Доступность не подтверждена':detail.balance<0?'Перегрузка '+hourLabel(-detail.balance):'Свободно '+hourLabel(detail.balance)}</p>${detail.rows.map(r=>jump('resources',r.project+' · '+r.work+' · '+hourLabel(r.hours),r.pid)).join('')||'Назначений нет.'}
    <h2>История загрузки по проектам</h2><div class="scroll"><table><thead><tr><th>Дата</th><th>Проект</th><th>Работа</th><th>Часы</th><th>Статус</th></tr></thead><tbody>${history.flatMap(d=>d.rows.map(r=>`<tr><td>${displayDate(d.day)}</td><td>${escape(r.project)}</td><td>${escape(r.work)}</td><td>${r.hours}</td><td>${escape(assignmentStatusLabels[r.status]||r.status)}</td></tr>`)).join('')}</tbody></table></div>${x.active!==false&&x.canEdit?`<h2>Квалификация для подбора</h2><div class="actions">${['specialties','grades'].map((k,i)=>`<label>${i?'Грейд':'Специализация'} <select id="skill-${i}">${options(Object.fromEntries(overview[k].map(o=>[o.id,o.name])),i?x.grade:x.role,'Выберите')}</select></label>`).join('')}<button id="save-skill">Подтвердить квалификацию</button></div>`:''}`;
  }).join('')||'<p>Сотрудники не найдены. Проверьте фильтр и доступ к календарям.</p>';
  if($('staff-count'))$('staff-count').textContent='Найдено: '+count;
  if(user?.canEdit&&user.active!==false)availabilityForm(user,days.includes(focusDay)?focusDay:days[0]);
  if($('save-skill'))$('save-skill').onclick=()=>command(()=>api('/api/v1/qualification','PUT',{employeeId:user.id,portfolio:user.portfolio,role:$('skill-0').value,grade:$('skill-1').value},user.skillRevision||0));
 };
 $('people-a').onchange=$('people-b').onchange=draw;
 if($('find-person'))$('find-person').oninput=e=>{staffFilter.q=e.target.value;draw()};
 draw();
}

async function previewMove(v,item,start,finish){
 const path='/api/v1/versions/'+v.id,body={itemId:item.id,start,finish};
 const source=screen;
 const restore=()=>{if(screen===source){if(source==='gantt')void ganttScreen();else structureScreen()}};
 try{
  const result=await api(path+'/preview','POST',body,v.revision);
  if(screen!==source||v.projectId&&v.projectId!==projectId)return;
  if(!result.changes.length){restore();return}
  const dlg=document.createElement('dialog');
  dlg.className='move-preview';
  dlg.innerHTML=`<h2>Проверка переноса</h2><table><thead><tr><th>Работа</th><th>Было</th><th>Станет</th></tr></thead><tbody>${result.changes.map(x=>`<tr><td>${escape(x.name)}</td><td>${x.before.map(displayDate).join(' — ')}</td><td>${x.after.map(displayDate).join(' — ')}</td></tr>`).join('')}</tbody></table><p>Назначений для повторной проверки — ${result.reconfirm}. Календарь доступности останется без изменений.</p><form method="dialog" class="actions"><button value="cancel" autofocus>Отмена</button><button class="primary" value="apply">Применить</button></form>`;
  document.body.append(dlg);dlg.onclose=()=>{
   dlg.remove();
   if(dlg.returnValue==='apply'&&screen===source&&(!v.projectId||v.projectId===projectId))void command(async()=>{try{await api(path+'/timeline','PATCH',body,v.revision)}catch(e){restore();throw e}});
   else restore();
  };dlg.showModal();
 }catch(e){restore();showProblem(e)}
}
function addTeamRows(v,unit,first,width,labels,chosen){
 const grid=document.querySelector('.live-gantt');
 if(!grid)return;
 const now=dayNumber(todayMSK())-first;
 if(now>=0&&now<=dayNumber(v.horizonEnd)-first)grid.style.setProperty('--now',(260+unit*now)+'px');
 for(const el of grid.querySelectorAll('[data-gantt-work]'))el.classList.toggle('picked',el.dataset.ganttWork===chosen?.id);
 const renderRows=()=>{
  if(!grid.isConnected||grid.querySelector('.staff-header'))return;
  const full=overview?.plans.find(p=>p.id===v.id)||v;
  const rows=(full.allocations||[]).filter(x=>x.status!=='CANCELLED');
  grid.insertAdjacentHTML('beforeend',`<div class="gantt-heading staff-header">Сотрудники · часы</div><div class="gantt-scale" style="width:${width}px">${labels.join('')}</div>`);
  if(!rows.length)grid.insertAdjacentHTML('beforeend','<div class="gantt-name">Нет назначений</div><div class="gantt-track"></div>');
  for(const id of new Set(rows.map(x=>x.employeeId))){
   const assignments=rows.filter(x=>x.employeeId===id);
   const related=x=>chosen&&workOf(full,x)?.id===chosen.id;
   const marks=[...new Set(assignments.map(x=>x.date))].map(day=>{
    const same=assignments.filter(x=>x.date===day),h=total(same);
    return `<button class="person-day ${same.some(related)?'picked':''}" style="left:${unit*(dayNumber(day)-first)}px;width:${unit}px" aria-label="${day} · ${h} ч" title="${escape(same.map(x=>workOf(full,x)?.name).join(', '))} · ${h} ч" data-day="${day}" data-member="${escape(id)}">${unit>=15?h:''}</button>`;
   }).join('');
   grid.insertAdjacentHTML('beforeend',`<div class="gantt-name ${assignments.some(related)?'picked':''}">${escape(person(id))}<small>${hourLabel(total(assignments))}</small></div><div class="gantt-track">${marks}</div>`);
  }
 };
 if(overview)renderRows();else grid.addEventListener('overview',renderRows,{once:true});
}
function bindStaffing(resource,ready){
 if(!$('add-assignment')||!$('assignment-demand')||!ready||!hasRole('R-02','R-04'))return;
 const add=$('add-assignment');
 add.insertAdjacentHTML('afterend','<button id="recommend">Подобрать исполнителей</button><section id="proposal"></section>');
 const panel=$('proposal'),select=$('assignment-demand'),path='/api/v1/versions/'+resource.versionId+'/staffing';
 select.addEventListener('change',()=>panel.replaceChildren());
 $('recommend').onclick=async()=>{
  const demandId=select.value;
  panel.textContent='Подбираем по специализации, грейду и свободным часам…';
  try{
   const r=await api(path,'POST',{demandId},resource.revision);
   if(!panel.isConnected||select.value!==demandId)return;
   if(!r.left){panel.textContent='Потребность уже покрыта. Измените действующие назначения.';return}
   const slots=r.slots.filter(x=>x.match);
   panel.innerHTML=`<h2>Распределение по дням</h2><p>Осталось назначить ${hourLabel(r.left)}. Сначала предлагаем сотрудников с наибольшим запасом времени, затем ближайшие свободные дни.</p>
    ${r.missing?`<p>Не хватает ${hourLabel(r.missing)}. Проверьте квалификацию сотрудников, подтверждённые календари и сроки потребности.</p>`:''}
    ${slots.length?`<div class="scroll"><table><thead><tr><th>Сотрудник</th><th>День</th><th>Свободно</th><th>Назначить, ч</th></tr></thead><tbody>${slots.map((x,i)=>`<tr><td>${escape(x.name)}</td><td>${displayDate(x.date)}</td><td>${x.hours}</td><td><input aria-label="Часы ${escape(x.name)} ${x.date}" type="number" step=".01" min="0" max="${x.hours}" value="${r.rows.find(a=>a.employeeId===x.employeeId&&a.date===x.date)?.hours||0}" data-slot="${i}"></td></tr>`).join('')}</tbody></table></div><p role="status" id="proposal-total"></p><button id="clear-slots">Заполнить вручную</button> <button class="primary" id="accept-slots">Принять распределение</button>`:'<p>Нет свободных исполнителей с подтверждённой квалификацией. Для ручного назначения используйте форму выше.</p>'}`;
   if(!slots.length)return;
   const fields=[...panel.querySelectorAll('[data-slot]')];
   function update(){
    const n=total(fields,x=>+x.value),problem=fields.some(x=>!x.checkValidity())?'Укажите не больше свободных часов за день.':n>r.left?'Сумма превышает потребность.':!n?'Введите часы хотя бы в одной строке.':'';
    $('proposal-total').textContent=problem||'Выбрано '+hourLabel(n)+' из '+hourLabel(r.left)+'. Потребуется подтверждение ресурсного руководителя.';
    $('accept-slots').disabled=!!problem;$('accept-slots').setAttribute('aria-describedby','proposal-total');
   }
   fields.forEach(x=>x.oninput=update);update();
   $('clear-slots').onclick=()=>{fields.forEach(x=>x.value=0);update();fields[0].focus()};
   $('accept-slots').onclick=()=>command(()=>api(path,'POST',{demandId,rows:fields.map((x,i)=>({date:slots[i].date,employeeId:slots[i].employeeId,hours:+x.value})).filter(x=>x.hours>0)},resource.revision));
  }catch(e){panel.textContent=actionAdvice(e)}
 };
}
function decisionLog(){
 const v=overview.plans.find(x=>x.id===state.versionId);if(!v?.reviewers?.length)return;
 $('content').insertAdjacentHTML('beforeend',`<section><h2>Решения по версии</h2>${v.reviewers.map(r=>`<p>${escape(r.subject)} · ${escape(r.role)}</p>`).join('')}${v.decisions.map(d=>`<p>${escape(d.decision)} · ${escape(d.comment||'Без комментария')}</p>`).join('')||'Ожидается решение'}</section>`)
}
function comparePlans(){
 const all=overview.plans.filter(v=>v.projectId===projectId).sort((a,b)=>b.versionNumber-a.versionNumber);
 if(all.length<2)return;
 const base=all.find(v=>v.status==='ACTIVE')||all.at(-1),others=all.filter(v=>v.id!==base.id);
 const selector=others.map((v,i)=>`<option value="${i}">V${v.versionNumber} · ${escape(v.name)}</option>`).join('');
 $('content').insertAdjacentHTML('beforeend',`<section><h2>Сравнение версий</h2><p>Синяя полоса — ${base.status==='ACTIVE'?'действующая':'исходная'} версия V${base.versionNumber}. Оранжевая — выбранный вариант А.</p><div class="actions"><label>Вариант А <select id="variant-a">${selector}</select></label>${others.length>1?`<label>Вариант Б <select id="variant-b">${selector}</select></label>`:''}</div><div id="variants"></div></section>`);
 if($('variant-b'))$('variant-b').selectedIndex=1;
 function draw(){
  const variant=others[+$('variant-a').value],versions=[base,variant];
  if($('variant-b')&&$('variant-b').value!==$('variant-a').value)versions.push(others[+$('variant-b').value]);
  const metrics=[['Завершение',v=>displayDate(v.items.map(i=>i.finish).sort().at(-1))],['Потребность',v=>hourLabel(total(v.demands))],['Назначено',v=>hourLabel(total(v.allocations))],['Дефицит',v=>hourLabel(total(v.demands,d=>shortage(v,d)))],['Перегрузка',versionOverload],['Данные прогноза',v=>v.forecasts.at(-1)?.dataAsOf||'Нет расчёта']];
  if(state.identity.scopes.includes('cost.read'))metrics.push(['Прогноз стоимости',v=>{const f=v.forecasts.at(-1);return f?.cost!=null?f.cost+' '+f.currency:'Нет данных'}]);
  const start=[base.horizonStart,variant.horizonStart].sort()[0],end=[base.horizonEnd,variant.horizonEnd].sort()[1];
  const unit=100/(dayNumber(end)-dayNumber(start)+1),ids=new Set([...base.items,...variant.items].map(x=>x.logicalItemId||x.id));
  const graph=[...ids].map(id=>{
   const pair=[base,variant].map(v=>v.items.find(i=>(i.logicalItemId||i.id)===id));
   return `<div>${jump('gantt',(pair[1]||pair[0]).name,projectId,(pair[1]||pair[0]).id)}<div class="track">${pair.map((i,n)=>i?`<span class="v${n}" title="${i.start} — ${i.finish}" style="left:${(dayNumber(i.start)-dayNumber(start))*unit}%;width:${(dayNumber(i.finish)-dayNumber(i.start)+1)*unit}%"></span>`:'').join('')}</div></div>`;
  }).join('');
  $('variants').innerHTML=`<div class="scroll"><table><thead><tr><th>Показатель</th>${versions.map(v=>`<th>V${v.versionNumber} · ${escape(v.name)}</th>`).join('')}</tr></thead><tbody>${metrics.map(([title,fn])=>`<tr><th>${title}</th>${versions.map(v=>'<td>'+escape(fn(v))+'</td>').join('')}</tr>`).join('')}</tbody></table></div><div class="mini"><div class="ends"><span>${displayDate(start)}</span><span>${displayDate(end)}</span></div>${graph}</div>`;
 }
 $('variant-a').onchange=draw;if($('variant-b'))$('variant-b').onchange=draw;draw();
}

function versionOverload(v){
 const loads=new Map();
 for(const x of v.allocations){
  const key=x.employeeId+'|'+x.date;
  loads.set(key,(loads.get(key)||0)+x.hours);
 }
 for(const other of overview.plans.filter(p=>p.status==='ACTIVE'&&p.projectId!==v.projectId)){
  for(const x of other.allocations){
   const key=x.employeeId+'|'+x.date;
   if(loads.has(key))loads.set(key,loads.get(key)+x.hours);
  }
 }
 if([...loads.keys()].some(k=>!overview.av.has(k)))return 'Нет полной нормы';
 return hourLabel(total([...loads],([k,n])=>Math.max(0,n-overview.av.get(k))))+' ч';
}
function availabilityForm(user,day){
 const record=overview.availability.find(x=>x.employeeId===user.id&&x.date===day);
 $('profiles').insertAdjacentHTML('beforeend',`<h2>Рабочее время · ${displayDate(day)}</h2><p>${record?.hrAbsent?'В справочнике отмечено отсутствие. До его отмены доступно 0 ч.':'Выберите день в календаре.'} Изменение нормы потребует повторного согласования затронутых назначений.</p>
 <div class="actions"><label>Норма, ч <input type="number" step=".01" min="0" max="24" id="nominal" value="${record?.nominalHours??''}" required></label><label>Отсутствия, ч <input type="number" step=".01" min="0" max="24" id="absent" value="${record?.absenceHours??0}" required></label><button id="save-day">Подтвердить день</button></div>`);
 $('save-day').onclick=()=>{
  const nominalHours=+$('nominal').value,absenceHours=+$('absent').value;
  if(!$('nominal').checkValidity()||!$('absent').checkValidity()||absenceHours>nominalHours){showProblem(Error('Укажите норму от 0 до 24 ч. Отсутствие не может быть больше нормы.'));return}
  const data={employeeId:user.id,date:day,nominalHours,absenceHours,availableHours:Math.round((nominalHours-absenceHours)*100)/100,status:'CONFIRMED',calendarCode:record?.calendarCode||'manual',timeZone:record?.timeZone||'Europe/Moscow'};
  const saveDay=()=>command(()=>record?api('/api/v1/availability/'+record.id,'PUT',{...data,id:record.id},record.revision):api('/api/v1/availability','POST',{...data,portfolioId:user.portfolio}));
  if(record)confirmAction('Изменить доступность на '+displayDate(day)+'?', 'Затронутые черновики и версии на согласовании потребуют повторного подтверждения.',saveDay);
  else saveDay();
 };
}

function conflictDetails(){
 const v=overview.latest.find(x=>x.projectId===projectId);if(!v)return;
 const rows=[];
 if(hasRole('R-01','R-02','R-03'))for(const d of v.demands){
  const diff=Math.round((d.hours-total(v.allocations.filter(x=>x.demandId===d.id)))*100)/100;
  if(diff)rows.push(jump('resources',(v.items.find(i=>i.id===d.planItemId)?.name||'Работа')+' · '+(diff>0?'дефицит ':'избыток ')+hourLabel(Math.abs(diff))+' ч',projectId));
 }
 for(const x of v.allocations){
  const d=daily(x.employeeId,x.date);
  if(d.balance===0)continue;
  const text=d.balance==null?'нет нормы':(d.balance<0?'перегрузка ':'свободно ')+hourLabel(Math.abs(d.balance))+' ч';
  rows.push(`<button class="jump" data-member="${escape(x.employeeId)}" data-day="${x.date}">${escape(person(x.employeeId))} · ${displayDate(x.date)} · ${text}</button>`);
 }
 if(rows.length)$('content').insertAdjacentHTML('beforeend','<section class="attention"><h2>Проверка по работам и дням</h2><p>Откройте строку для проверки назначения или рабочего календаря. Учтены последние версии доступных проектов.</p>'+[...new Set(rows)].join('')+'</section>');
}
