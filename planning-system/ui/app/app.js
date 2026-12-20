
'use strict';
const initial=()=>({name:'ERP · планирование ресурсов',role:'R-02',status:'DRAFT',revision:1,version:1,scenario:false,demand:6,allocation:6,availability:4,confirmed:false,reviewRound:0,baseline:null,publication:'FAILED',events:['Создан демонстрационный черновик'],attachment:false,date:todayMSK()});
let oidcConfig, refreshToken, refreshAt=0, renewing;
let state=initial(), token='', authMode='demo', plan=null, projectId='10000000-0000-4000-8000-000000000002', pending=false;
const screens=[['annual','Годовой план','14'],['home','Мой кабинет','00'],['people','Сотрудники','13'],['portfolio','Портфель и проекты','01'],['structure','Декомпозиция','02'],['demand','Потребность','03'],['resources','Доступность и назначения','04'],['gantt','Диаграмма Ганта','05'],['conflicts','Конфликты ресурсов','06'],['scenarios','Сравнение сценариев','07'],['approval','Согласование версии','08'],['calendar','Личный календарь','09'],['attachments','Вложения','10'],['forecast','План-факт и прогноз','11'],['exchange','Журнал обмена','12']];
let screen=location.hash.slice(1)||'home', mode='normal',timer;
const $=id=>document.getElementById(id), escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hasRole=(...roles)=>roles.some(role=>(state.identity?.roles||[state.role]).includes(role));
const editable=()=>state.projectStatus!=='ARCHIVED'&&state.status==='DRAFT'&&hasRole('R-02','R-03');
const roleScreens=()=>{
 const visible=new Set(hasRole('R-01','R-02','R-03','R-04','R-05','R-06')?['home']:[]);
 if(hasRole('R-01','R-02','R-03'))screens.filter(x=>!['exchange','calendar','annual'].includes(x[0])).forEach(x=>visible.add(x[0]));
 if(hasRole('R-01'))visible.add('annual');
 if(hasRole('R-04'))['portfolio','people','resources','conflicts','gantt','approval'].forEach(x=>visible.add(x));
 if(hasRole('R-05'))['calendar'].forEach(x=>visible.add(x));
 if(hasRole('R-06'))visible.add('exchange');
 return [...visible];
};
const overload=()=>state.overloadHours??Math.max(state.allocation-state.availability,0), deficit=()=>state.deficitHours??Math.max(state.demand-state.allocation,0);
function save(message){$('saved').textContent='Сохранено на сервере · редакция '+state.revision;if(message)toast(message)}
function toast(text){$('toast').textContent=text;clearTimeout(timer);timer=setTimeout(()=>{$('toast').textContent=''},5500)}
function change(message){state.revision++;state.events.push(message);save(message);render()}
function confirmAction(title,text,fn){$('confirm-title').textContent=title;$('confirm-text').textContent=text;$('confirm').showModal();$('confirm-yes').onclick=()=>{$('confirm').close();fn()};$('confirm-no').onclick=()=>$('confirm').close()}
const link=(id,text)=>`<a href="#${id}">${text}</a>`, button=(action,text,primary=false,disabled=false)=>`<button data-action="${action}" ${primary?'class="primary"':''} ${disabled?'disabled':''}>${text}</button>`;
const badge=()=>`<span class="badge ${state.status==='ACTIVE'?'good':''}">${state.status} · V${state.version}</span>`;
const sections=[
 ['Мой кабинет',['home','annual','calendar']],
 ['Проекты',['portfolio','structure','gantt','demand','scenarios','attachments']],
 ['Сотрудники',['people','resources','conflicts']],
 ['Контроль',['approval','forecast','exchange']]
];
function nav(){
 const ids=roleScreens();
 if(!ids.length){screen='';$('nav').replaceChildren();$('section-tools').replaceChildren();return}
 if(!ids.includes(screen))screen='home';
 const tabs=sections.map(([title,list])=>[title,list.filter(x=>ids.includes(x))]).filter(x=>x[1].length);
 $('nav').innerHTML=tabs.map(([title,list])=>`<a href="#${list[0]}" ${list.includes(screen)?'aria-current="page"':''}>${title}</a>`).join('');
 const secondary=tabs.find(x=>x[1].includes(screen))[1];
 $('section-tools').hidden=secondary.length<2;
 $('section-tools').innerHTML=secondary.map(id=>`<a href="#${id}" ${screen===id?'aria-current="page"':''}>${id==='people'?'Каталог':screens.find(x=>x[0]===id)[1]}</a>`).join('');
 $('role').value=state.identity?.superadmin?'R-07':state.role;
 adminControls();
 $('inbox').hidden=true;$('bell').setAttribute('aria-expanded','false');
 document.body.dataset.view=screen;
}

function render(){nav();watchExecution();const title=screens.find(s=>s[0]===screen)?.[1];if(!title){$('main').textContent='У вашей учётной записи нет доступа к Planning System.';return;}$('main').innerHTML=`<div class="notice"><strong>Planning System.</strong> Данные сохраняются на сервере. ${authMode==='demo'?'Учебный вход и локальные интеграционные заглушки; переключение ролей разрешено только в этой среде.':'Вход через Keycloak.'}</div>${['STALE','UNAVAILABLE'].includes(state.hrCache?.quality)?`<div class="notice hr-warning" role="status"><strong>Кадровые данные ${state.hrCache.quality==='STALE'?'устарели':'недоступны'}.</strong> ${state.hrCache.refreshFailed?'Последнее обновление не удалось. ':''}Новые назначения требуют актуального справочника. Последний срез: ${escape(state.hrCache.readTime||'ещё не получен')}.</div>`:''}<div class="page-top"><div><div class="eyebrow">Портфель ERP / ${escape(state.name)}</div><h1>${title}</h1><span class="muted">Версия ${state.version}${state.scenario?' · сценарий «Что если»':''}</span></div><div>${badge()}<div class="status-line">Редакция ${state.revision}</div></div></div><details class="screen-debug" ${authMode!=='demo'?'hidden':''}><summary>Проверка состояний экрана</summary><div class="tools" style="margin-bottom:20px"><label for="view-state">Проверка состояния экрана</label><select id="view-state"><option value="normal">Обычный экран</option><option value="loading">Загрузка</option><option value="empty">Нет данных</option><option value="error">Ошибка</option></select></div></details><div id="project-context"></div><div id="content"></div><footer>Planning System · планирование проектов и ресурсов</footer>`;$('view-state').value=mode;$('view-state').onchange=e=>{mode=e.target.value;render()};if(mode!=='normal'){$('content').innerHTML=`<div class="card empty" role="status"><h2>${{loading:'Загрузка данных…',empty:'Пока нет данных',error:'Не удалось загрузить данные'}[mode]}</h2><p>${mode==='loading'?'Подождите завершения запроса. Это демонстрационное состояние.':mode==='empty'?'Данные появятся после создания плана или назначения.':'Последний сохранённый план не изменён. Проверьте соединение и повторите.'}</p>${button('normal',mode==='error'?'Повторить':'Вернуться к данным',true)}</div>`;return}$('content').innerHTML=cards[screen]();showGuide();bindFields();guideActions();openWorkspace();}
const cards={
 home:()=>'<div id="dashboard" role="region" aria-label="Сводка">Загрузка сводки…</div>',
 people:()=>'<div id="directory">Загрузка сотрудников…</div>',
 portfolio:()=>`<div class="grid"><div class="card"><div class="eyebrow">Проект в портфеле</div><div class="stat">01</div><span class="muted">ERP · годовой план</span></div><div class="card"><div class="eyebrow">Оценка до завершения</div><div class="stat">8 <small>ч</small></div><span class="muted">Ручная оценка планировщика</span></div><div class="card"><div class="eyebrow">Ресурсный конфликт</div><div class="stat">${overload()} <small>ч</small></div><span class="muted">Перегрузка · 5 октября</span></div></div><div class="card"><h2>Проекты</h2><div class="scroll"><table><thead><tr><th>Проект</th><th>Владелец</th><th>План</th><th>Следующий шаг</th></tr></thead><tbody><tr><td><strong>${escape(state.name)}</strong><br><span class="muted">ERP-A · приоритет 1</span></td><td>Демо-руководитель</td><td>${badge()}</td><td>${link('structure','Открыть структуру →')}</td></tr></tbody></table></div></div><div class="card"><h3>Три демонстрационных маршрута</h3><p>${link('structure','Годовое планирование')} → ${link('resources','Ресурсы')} → ${link('approval','Согласование')}.</p><p>${link('conflicts','Конфликт')} → ресурсный руководитель подтверждает доступность → планировщик отправляет версию.</p><p>${link('scenarios','Сценарий')} → сравнение с baseline → новое согласование.</p></div>`,
 structure:()=>`<div class="card"><h2>Работы проекта</h2>${draftHelp()}<label class="field">Название проекта<input id="project-name" value="${escape(state.name)}" ${editable()?'':'disabled'} maxlength="120"></label><p class="muted">Название черновика сохраняется автоматически. Для изменения утверждённого плана создайте сценарий.</p><div class="scroll"><table><thead><tr><th>Элемент</th><th>Тип</th><th>Срок</th><th>План</th></tr></thead><tbody><tr><td>Релиз ERP 1.0</td><td>RELEASE</td><td>05.10 — ${escape(state.date)}</td><td>${state.demand} ч</td></tr><tr><td>↳ Планирование</td><td>EPIC</td><td>05.10 — ${escape(state.date)}</td><td>${state.demand} ч</td></tr><tr><td>　↳ Интерфейс</td><td>FEATURE</td><td>05.10</td><td>${state.demand} ч</td></tr><tr><td>　↳ Приёмка</td><td>MILESTONE</td><td>${escape(state.date)}</td><td>0 ч</td></tr></tbody></table></div><div class="actions">${link('demand','Далее: потребность →')}</div></div>`,
 demand:()=>`<div class="card"><h2>Потребность по ролям и грейдам</h2><p>Интерфейс · FEATURE · 05.10.2026</p><table><thead><tr><th>Специализация</th><th>Грейд</th><th>Часы</th></tr></thead><tbody><tr><td>Разработчик</td><td>Middle</td><td><label><span class="sr-only">Часы потребности</span><input id="demand-hours" type="number" min="1" max="24" value="${state.demand}" ${editable()?'':'disabled'}></label></td></tr></tbody></table><p class="muted">Оценка задаётся листу. Родитель суммирует листья и не добавляет часы повторно.</p><div class="actions">${link('resources','Далее: доступность и назначения →')}</div></div>`,
 resources:()=>`<div class="grid two"><div class="card"><h2>Доступность · 5 октября</h2><p>Демо-сотрудник · employees/demo-1</p><label class="field">Доступно часов<input id="available-hours" type="number" min="0" max="24" value="${state.availability}" ${state.role==='R-04'?'':'disabled'}></label><p class="muted">Доступность равна норме за вычетом времени отсутствия. Изменение здесь моделирует подтверждённую плановую предпосылку.</p>${button('confirm-resource','Подтвердить доступность и назначение',true,state.role!=='R-04'||state.status!=='DRAFT'||overload()>0||deficit()>0)}<p>${state.confirmed?'<span class="badge good">Подтверждено</span>':'Ожидает ресурсного руководителя'}</p></div><div class="card"><h2>Назначение на работу</h2><label class="field">Назначено часов<input id="allocation-hours" type="number" min="1" max="24" value="${state.allocation}" ${editable()?'':'disabled'}></label><p>Потребность: ${state.demand} ч</p><p>Перегрузка: <strong>${overload()} ч</strong> · дефицит: <strong>${deficit()} ч</strong></p><div class="actions">${link('conflicts','Проверить конфликты →')}</div></div></div>`,
 gantt:()=>'<div class="card">Загрузка диаграммы проекта…</div>',
 conflicts:()=>`<div class="card"><h2>${!state.versionId?'Плана пока нет':resourceIssues().length?'Нужно уточнить ресурсы':'По выбранной версии конфликтов не видно'}</h2><p>Потребность — ${hourLabel(state.demand)} ч. Назначено — ${hourLabel(state.allocation)} ч.</p>${!state.versionId?'<p>'+escape(editReason())+'</p>':resourceIssues().map(x=>'<p>'+escape(x)+'</p>').join('')}<p class="muted">При подтверждении сервер также проверит занятость в других проектах.</p><div class="actions">${link('resources','Проверить назначения →')} ${link('approval','Перейти к согласованию →')}</div></div>`,
 scenarios:()=>`<div class="grid two"><div class="card"><h2>Действующий план</h2><p>${state.baseline?`Версия ${state.baseline.version} · ${state.baseline.demand} ч · веха ${escape(state.baseline.date)}`:'Пока нет. Сначала утвердите и активируйте первоначальный план.'}</p><span class="badge good">Содержимое не редактируется</span></div><div class="card"><h2>Вариант «Что если»</h2><p>Копия сохраняет связь с исходной версией. До активации варианта команда работает по прежним датам.</p>${button('scenario','Создать сценарий',true,!state.baseline||!hasRole('R-02','R-03')||state.scenario&&state.status==='DRAFT')}<label class="field">Веха сценария<input id="scenario-date" type="date" min="${escape(plan?.horizonStart||'')}" max="${escape(plan?.horizonEnd||'')}" value="${escape(state.date)}" ${state.scenario&&editable()?'':'disabled'}></label><p>${state.scenario&&state.baseline?`Вариант V${state.version}: ${state.date===state.baseline.date?'срок не изменён':'срок изменён, требуется новое согласование'}`:''}</p>${link('approval','Согласовать вариант →')}</div></div>`,
 approval:()=>`<div class="card"><div class="steps">${['DRAFT','ON_REVIEW','APPROVED','ACTIVE'].map(x=>`<span class="step ${x===state.status?'done':''}">${x}</span>`).join('')}</div><h2 style="margin-top:24px">Решение по версии ${state.version}</h2><p>Раунд ${state.reviewRound} · перегрузка ${overload()} ч · дефицит ${deficit()} ч · ресурсы ${state.confirmed?'подтверждены':'не подтверждены'}.</p><p class="muted">Отправка: R-02/R-03. Финальное решение и активация: R-01. Возврат открывает новый цикл редактирования.</p><div class="actions">${button('submit','Отправить на согласование',true,!editable()||!state.confirmed||overload()>0||deficit()>0||state.allocation>state.demand)}${button('approve','Утвердить',true,!hasRole('R-01')||state.status!=='ON_REVIEW')}${button('return','Вернуть на доработку',false,!hasRole('R-01')||state.status!=='ON_REVIEW')}${button('activate','Активировать',true,!hasRole('R-01')||state.status!=='APPROVED')}</div><label class="field">Комментарий для возврата<input id="return-comment" placeholder="Укажите причину"></label></div>`,
 calendar:()=>`<div class="card"><h2>Личные назначения</h2><p>Индивидуальный календарь доступен участнику команды. Загрузку сотрудников проекта можно посмотреть в разделе «Доступность и назначения».</p>${link('resources','Посмотреть назначения →')}</div>`,
 attachments:()=>`<div class="card"><h2>Обоснования проекта</h2><p>${hasRole('R-02','R-03')?'Выберите непустой файл TXT, PDF, PNG или JPEG размером до 20 МиБ.':'Загрузку выполняет планировщик или руководитель проекта. Для скачивания нужны права на просмотр документов проекта.'}</p>${state.attachment?'<p>Загруженные файлы перечислены ниже.</p>':'<p class="muted">Вложений пока нет.</p>'}<div class="actions">${hasRole('R-02','R-03')?button('attachment','Загрузить вложение',true):''}</div></div>`,
 forecast:()=>`<div class="grid"><div class="card"><div class="eyebrow">Факт</div><div class="stat">12 ч</div><p>Абсолютный срез Task Tracker </p></div><div class="card"><div class="eyebrow">Остаток ETC</div><div class="stat">8 ч</div><p>Явная оценка планировщика</p></div><div class="card"><div class="eyebrow">Полная трудоёмкость</div><div class="stat">20 ч</div><p>Факт + ETC</p></div></div><div class="card"><h2>Качество прогноза <span class="badge bad">PARTIAL</span></h2><p>Нет подтверждённой ставки. Денежный итог не рассчитан. Арифметический остаток задачи не подменяет оценку будущей работы.</p>${link('scenarios','Создать сценарий по отклонению →')}</div>`,
 exchange:()=>`<div class="card"><h2>Публикация плана · Task Tracker</h2><p>Состояние: <strong>${state.publicationId?escape(state.publication):'Нет публикации'}</strong> </p><p>Публикация ${escape(state.publicationId||'ещё не создана')}.</p>${button('retry','Повторить доставку',true,state.publication==='SUCCEEDED'||!state.baseline)}<p class="muted">Повтор сохраняет действующий план и ключ публикации. Без активного плана отправка недоступна.</p></div><div class="card"><h2>Журнал действий</h2><div class="timeline">${state.events.slice(-10).map(x=>`<p>${escape(x)}</p>`).join('')}</div></div>`
};
function takeTokens(value){
 token=value.access_token;
 refreshToken=value.refresh_token;
 refreshAt=Date.now()+Math.max(0,(value.expires_in-20))*1000;
}
async function refreshOidc(){
 if(authMode!=='oidc'||!refreshToken||Date.now()<refreshAt)return;
 renewing ||= fetch(oidcConfig.tokenEndpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
  body:new URLSearchParams({grant_type:'refresh_token',client_id:oidcConfig.clientId,refresh_token:refreshToken})})
 .then(async response=>{
  if(!response.ok){token='';refreshToken=null;throw Error('Сеанс завершён. Войдите снова.')}
  takeTokens(await response.json());
 }).finally(()=>{renewing=null});
 await renewing;
}
async function api(path,method='GET',body=null,revision=null){
 await refreshOidc();
 const headers={Authorization:'Bearer '+token};
 if(method!=='GET'){headers['Idempotency-Key']=crypto.randomUUID();if(revision!==null)headers['If-Match']='"'+revision+'"'}
 if(body!==null && !(body instanceof FormData))headers['Content-Type']='application/json';
 if(accessMode)headers['X-Planning-Role']=accessMode;
 const response=await fetch(path,{method,headers,body:body===null?null:body instanceof FormData?body:JSON.stringify(body)});
 if(!response.ok){const error=await response.json().catch(()=>({message:'Ошибка сервера'}));throw Object.assign(Error(error.message||error.detail||'Ошибка '+response.status),{status:response.status})}
 return response.headers.get('content-type')?.includes('json')?response.json():response;
}
let selection='active', refreshSequence=0;
async function refresh(){
 const ticket=++refreshSequence;
 const next=await api('/api/v1/workspace?projectId='+encodeURIComponent(projectId)+'&view='+encodeURIComponent(screen)+'&selection='+selection).catch(async error=>{
  const me=await api('/api/v1/me');
  if(error.status===404&&me.roles.includes('R-01')){const list=await api('/api/v1/project-cards');if(!list.items.length){screen='annual';return {name:'Годовой план',role:'R-01',status:'—',version:0,allocations:[],events:[],attachment:false}}}
  if(error.message!=='Нет собственных назначений')throw error;
  if(!me.roles.includes('R-05'))throw error;
  return {projectId,name:'Мой календарь',role:'R-05',status:'—',version:0,allocations:[],events:[],attachment:false,emptyCalendar:true};
 });
 if(ticket!==refreshSequence)return;
 const identity=await api('/api/v1/me');
 const currentPlan=next.versionId&&identity.roles.some(r=>['R-01','R-02','R-03'].includes(r))?await api('/api/v1/versions/'+next.versionId):null;
 if(next.role==='R-04'){const rows=await api('/api/v1/availability');next.availabilityRecord=rows.find(x=>x.data.id===next.availabilityId)}
 if(ticket!==refreshSequence)return;
 state={...initial(),...next,identity};plan=currentPlan;
 $('session-name').textContent=authMode==='oidc'?identity.displayName:'';
 sessionStorage.setItem('planning-project',projectId);render();save();
}
async function command(fn){
 if(pending){toast('Предыдущее действие ещё выполняется. Дождитесь его завершения и повторите.');return}
 pending=true;
 $('planning-problem').hidden=true;
 $('saved').textContent='Выполняем запрос…';
 let completed=false;
 try{
  await fn();completed=true;await refresh();
 }catch(e){
  $('saved').textContent=completed?'Не удалось обновить данные':'Проверьте результат действия';
  showProblem(completed?new Error('Запрос выполнен, но данные не обновились. Обновите страницу перед повтором. '+actionAdvice(e)):e);
 }finally{pending=false}
}
function draft(){return Object.fromEntries(['name','planningMode','horizonStart','horizonEnd','items','dependencies','demands','allocations'].map(k=>[k,structuredClone(plan[k])]))}
async function saveDraft(next){await api('/api/v1/versions/'+plan.id+'/draft','PUT',next,plan.revision)}
function bindFields(){
 for(const[id,field]of [['demand-hours','demand'],['allocation-hours','allocation'],['available-hours','availability']])if($(id))$(id).onchange=e=>command(async()=>{
  const n=Number(e.target.value);if(!Number.isFinite(n)||n<0||n>24)throw Error('Введите часы 0–24');
  if(field==='availability'){
   const row=state.availabilityRecord;if(!row)throw Error('Нет кадрового входа');
   await api('/api/v1/availability/'+row.data.id,'PUT',{...row.data,nominalHours:n+row.data.absenceHours,availableHours:n},row.revision);
  }else{
   const d=draft();
   if(field==='demand'&&!d.demands.length)throw Error('Сначала создайте потребность');
   if(field==='allocation'&&!d.allocations.length)throw Error('Сначала создайте назначение');
   if(field==='demand'){d.demands[0].hours=n;const item=d.items.find(x=>x.id===d.demands[0].planItemId);item.plannedHours=n;for(const p of d.items.filter(x=>['EPIC','RELEASE'].includes(x.type)))p.plannedHours=n}
   else d.allocations[0].hours=n;
   await saveDraft(d);
  }
 });
 if($('project-name'))$('project-name').onchange=e=>command(()=>api('/api/v1/projects/'+projectId,'PATCH',{name:e.target.value.trim()},state.projectRevision));
 if($('scenario-date'))$('scenario-date').onchange=e=>command(async()=>{if(!e.target.value||!e.target.checkValidity())throw Error('Выберите дату в горизонте плана от '+plan.horizonStart+' до '+plan.horizonEnd+'.');const d=draft();for(const x of d.items){if(['MILESTONE','EPIC','RELEASE'].includes(x.type))x.finish=e.target.value;if(x.type==='MILESTONE')x.start=e.target.value}await saveDraft(d)});
 if(screen==='attachments'&&hasRole('R-01','R-02','R-03')){
  const content=$('content');content.insertAdjacentHTML('beforeend','<div class="card"><label class="field">Выбрать файл<input type="file" id="upload-file" accept=".txt,.pdf,.png,.jpg,.jpeg"></label><div id="file-list"></div></div>');
  $('file-list').innerHTML=(state.attachments||[]).map(x=>`<p>${escape(x.fileName)} · ${x.sizeBytes} байт <button data-download="${escape(x.id)}">Скачать</button></p>`).join('');
 }
 if(screen==='forecast'){
  const {forecast:f}=state;
  const canCalculate=state.versionId&&state.projectStatus!=='ARCHIVED'&&hasRole('R-02','R-03');
  $('content').innerHTML=`<div class="grid"><div class="card"><h2>Факт</h2><div class="stat">${state.actualHours??f?.actualHours??'—'} ч</div></div><div class="card"><h2>Остаток ETC</h2><div class="stat">${f?.remainingHours??'—'} ч</div></div><div class="card"><h2>Прогноз стоимости</h2>${f?.actualHours!=null&&f.actualHours!==state.actualHours?'<p>Факт изменился. Пересчитайте прогноз.</p>':''}<div class="stat">${f?.estimatedTotalCost??'—'} ${escape(f?.currencyCode||'')}</div></div></div><div class="card"><h2>${escape(f?.quality||'Не рассчитан')}</h2><p>Оценка завершения: <strong id="forecast-finish">${escape(f?.forecastFinish||'—')}</strong></p>${f?.budgetAdjustment!=null?`<p>Отклонение от бюджета: ${f.budgetAdjustment} ${escape(f.currencyCode)}</p>`:''}${forecastNotes(f)}<button data-action="forecast" ${canCalculate?'':'disabled'}>Пересчитать прогноз</button></div>`;
 }
 if(screen==='calendar' && state.role==='R-05')$('content').innerHTML='<div class="card"><h2>Мои назначения</h2>'+((state.emptyCalendar||!state.allocations?.length)?'<p>Пока нет подтверждённых назначений.</p>':'')+(state.allocations||[]).map(x=>`<p>${escape(x.date)} · ${x.hours} ч · ${escape(x.employeeName||x.employeeId)}</p>`).join('')+'</div>';
}
document.addEventListener('click',e=>{
 const download=e.target.closest('[data-download]');if(download){command(async()=>{const response=await api('/api/v1/attachments/'+download.dataset.download+'/content');const url=URL.createObjectURL(await response.blob());const a=document.createElement('a');a.href=url;a.download='attachment';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)});return}
 const button=e.target.closest('[data-action]');if(!button||button.disabled)return;
 const action=button.dataset.action;if(action==='normal'){mode='normal';render();return}
 if(action==='return'&&!$('return-comment').value.trim()){
  $('return-comment').focus();showProblem(new Error('Укажите в комментарии, что автор должен изменить, затем нажмите «Вернуть на доработку».'));return;
 }
 const execute=()=>command(async()=>{
  const prefix='/api/v1/versions/'+state.versionId;
  if(action==='confirm-resource')await api(prefix+'/confirm-resources','POST',{},state.revision);
  if(action==='submit')await api(prefix+'/submit','POST',{reviewers:[{subject:state.finalApprover,role:'FINAL_APPROVER',resourceScope:[]}]},state.revision);
  if(['approve','return'].includes(action))await api(prefix+'/decisions','POST',{reviewRound:state.reviewRound,contentRevision:state.contentRevision,decision:action==='approve'?'APPROVE':'RETURN',comment:action==='return'?$('return-comment').value.trim():null},state.revision);
  if(action==='activate')await api(prefix+'/activate','POST',{projectRevision:state.projectRevision},state.revision);
  if(action==='scenario')await api('/api/v1/projects/'+projectId+'/versions','POST',{baseVersionId:state.versionId,kind:'SCENARIO',name:'Сценарий «Что если»'});
  if(action==='attachment'){
   const file=$('upload-file')?.files[0];if(!file)throw Error('Выберите файл');
   const data=new FormData();data.set('ownerType','PROJECT');data.set('ownerId',projectId);data.set('file',file);
   await api('/api/v1/attachments','POST',data);
  }
  if(action==='retry')await api('/api/v1/publications/'+state.publicationId+'/retry','POST',{reason:'Повтор из интерфейса'});
  if(action==='forecast')await api(prefix+'/forecasts','POST',{contentRevision:state.contentRevision});
 });
 if(action==='activate')confirmAction('Активировать план?','Утверждённая версия станет действующей.',execute);else execute();
});
$('role').onchange=async e=>{
 if(authMode!=='demo')return;
 contextRequest++;
 accessMode='';token='demo-'+e.target.value;
 await refresh().catch(e=>showProblem(e));
};
$('reset').hidden=true;
window.addEventListener('hashchange',()=>{
 $('planning-problem').hidden=true;
 const previous=screen;
 screen=location.hash.slice(1)||'home';mode='normal';
 if(screen!=='gantt')selectedWork=null;
 if(projectId!==state.projectId||['forecast','gantt'].includes(screen)||['forecast','gantt'].includes(previous)){
  selection=screen==='gantt'&&(selectedWork||previous==='scenarios')?'latest':'active';
  $('main').textContent='Загрузка версии…';
  void refresh().catch(error=>{$('main').textContent=actionAdvice(error)});
  return;
 }
 if((hasRole('R-05','R-06')&&hasRole('R-01','R-02','R-03','R-04'))||screen==='home')void refresh().catch(error=>showProblem(error));
 else render();
 $('main').focus();
});
async function start(){
 const config=await (await fetch('/auth/config')).json();authMode=config.mode;oidcConfig=config;
 if(authMode==='demo'){token='demo-R-02';const remembered=sessionStorage.getItem('planning-project');if(remembered){const projects=await api('/api/v1/project-cards');if(projects.items.some(p=>p.id===remembered))projectId=remembered;}await refresh();return}
 $('role').hidden=true;
 $('role-label').hidden=true;
 $('switch-user').onclick=()=>confirmAction('Сменить пользователя?',
  'Несохранённые изменения будут потеряны. Откроется форма входа Keycloak.',()=>{
   sessionStorage.removeItem('planning-project');
   // Reload the document to discard the previous user's in-memory tokens and data.
   location.replace('/?switchUser=1');
  });
 const url=new URL(location.href);const code=url.searchParams.get('code');
 if(code){
  $('switch-user').hidden=false;
  if(url.searchParams.get('state')!==sessionStorage.getItem('oidc-state'))throw Error('Неверный state входа');
  const verifier=sessionStorage.getItem('oidc-verifier');sessionStorage.removeItem('oidc-state');sessionStorage.removeItem('oidc-verifier');
  const r=await fetch(config.tokenEndpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',client_id:config.clientId,redirect_uri:location.origin+'/',code,code_verifier:verifier})});
  if(!r.ok)throw Error('Не удалось завершить вход');takeTokens(await r.json());history.replaceState({},'',location.origin+'/');
  const me=await api('/api/v1/me');const remembered=sessionStorage.getItem('planning-project');if(me.roles.some(r=>['R-01','R-02','R-03','R-04'].includes(r))){const list=await api('/api/v1/project-cards');projectId=list.items.find(p=>p.id===remembered)?.id||list.items.find(p=>me.projects.includes(p.id))?.id||list.items[0]?.id||projectId;}else if(me.projects.length)projectId=me.projects[0];await refresh();return;
 }
 const bytes=crypto.getRandomValues(new Uint8Array(32));const encode=b=>btoa(String.fromCharCode(...b)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
 const verifier=encode(bytes),stateId=crypto.randomUUID(),challenge=encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
 sessionStorage.setItem('oidc-verifier',verifier);sessionStorage.setItem('oidc-state',stateId);
 const login=new URL(config.authorizationEndpoint);login.search=new URLSearchParams({client_id:config.clientId,response_type:'code',scope:'openid',redirect_uri:location.origin+'/',state:stateId,code_challenge:challenge,code_challenge_method:'S256'});
 // Request fresh credentials even if the browser has a Keycloak SSO cookie.
 if(url.searchParams.get('switchUser')==='1')login.searchParams.set('prompt','login');
 location.replace(login);
}

async function portfolioScreen(){
 try{
  const params=new URLSearchParams({pageSize:'50'});if(state.projectFilter)params.set('q',state.projectFilter);
  const list=await api('/api/v1/projects?'+params);if(screen!=='portfolio')return;
  const container=document.createElement('div');container.className='card';container.innerHTML=`<h2>Реестр проектов</h2><label class="field">Поиск по названию<input id="project-filter" value="${escape(state.projectFilter||'')}"></label><div class="scroll"><table><thead><tr><th>Код</th><th>Название</th><th>Состояние</th><th></th></tr></thead><tbody>${list.items.map(x=>`<tr><td>${escape(x.code)}</td><td>${escape(x.name)}</td><td>${escape(x.status)}</td><td><button data-project="${x.id}">Открыть</button></td></tr>`).join('')}</tbody></table></div>${list.nextCursor?'<p>Показаны первые 50 проектов. Уточните поиск.</p>':''}<details><summary>Создать проект</summary><label class="field">Код<input id="new-code" maxlength="40"></label><label class="field">Название<input id="new-name" maxlength="120"></label><label class="field">Цель<input id="new-goal" maxlength="500"></label><label class="field">Руководитель проекта<select id="new-manager" disabled><option value="">Загрузка руководителей…</option></select></label><button data-extra="new-project" class="primary">Создать</button></details>`;
  $('content').appendChild(container);
  $('project-filter').onchange=()=>{state.projectFilter=$('project-filter').value;render()};
 }catch(e){showProblem(e)}
}
// Live tracker fields stay outside draft(), so editing a plan cannot publish them back.
// Tracker-only cards are live rows. They never enter the editable or approved plan.
function trackerChildren(version){
 const groups=new Map(), rows=version?.execution||[];
 const planned=new Set(version.items.map(i=>i.logicalItemId));
 const byId=new Map(rows.map(row=>[row.workItemId,row]));
 for(const row of rows){
  if(!row.workItemId||row.type==='PROJECT'||row.logicalItemId)continue;
  let parent=byId.get(row.parentId), depth=1;
  while(parent&&parent.type!=='PROJECT'&&!planned.has(parent.logicalItemId)&&depth<=rows.length){
   parent=byId.get(parent.parentId);depth++;
  }
  const key=parent&&planned.has(parent.logicalItemId)?parent.logicalItemId:null;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push({...row,depth});
 }
 for(const group of groups.values())group.sort((a,b)=>a.depth-b.depth||(a.title||'').localeCompare(b.title||'','ru'));
 return groups;
}
const trackerType={EPIC:'Эпик',TASK:'Задача',BUG:'Ошибка',SUBTASK:'Подзадача'};
function trackerLink(row){
 const url=location.protocol+'//'+location.hostname+':3000/work-items/'+encodeURIComponent(row.workItemId);
 return `<a href="${escape(url)}" target="_blank" rel="noopener">${escape(row.title||'Без названия')} ↗</a>`;
}
function showTrackerChildren(){
 const body=$('structure-items');
 if(!body)return;
 body.querySelectorAll('[data-tracker-child]').forEach(row=>row.remove());
 if(!hasExecution())return;
 const groups=trackerChildren(plan);
 for(const [key,children] of groups){
  const anchor=key&&Array.from(body.rows).find(tr=>tr.dataset.logical===key);
  const html=children.map(r=>`<tr data-tracker-child="${escape(r.workItemId)}">
   <td style="padding-left:${12+16*r.depth}px">${trackerLink(r)}<small class="muted"> · Task Tracker</small></td>
   <td>${trackerType[r.type]||escape(r.type)}</td><td>${executionMarkup([r],false)}</td>
   <td>${escape(r.startDate||'—')}</td><td>${escape(r.dueDate||'—')}</td>
   <td>${r.plannedHours==null?'—':hourLabel(r.plannedHours)}</td><td></td></tr>`).join('');
  if(anchor)anchor.insertAdjacentHTML('afterend',html);else body.insertAdjacentHTML('beforeend',html);
 }
}
function trackerGanttRow(r,first,last,unit){
 const start=r.startDate&&dayNumber(r.startDate),end=r.dueDate&&dayNumber(r.dueDate);
 const from=Math.max(start??end,first),to=Math.min(end??start,last);
 const range=[r.startDate,r.dueDate].filter(Boolean).join(' — ')||'Нет дат';
 const bar=(start!=null||end!=null)&&from<=to?
  `<span class="gantt-bar" style="background:#087769;left:${(from-first)*unit}px;width:${Math.max(4,(to-from+1)*unit)}px"></span>`:
  '<span class="muted">'+escape(range)+'</span>';
 return `<div class="gantt-name" data-tracker-child="${escape(r.workItemId)}" style="padding-left:${12+r.depth*16}px">
  ${trackerLink(r)}<small>Task Tracker · ${escape(executionLabel(r))} · ${r.plannedHours==null?'—':hourLabel(r.plannedHours)+' ч'}</small></div>
  <div class="gantt-track" title="${escape(range+' · '+r.status)}">${bar}</div>`;
}
function executionLabel(row){
 return row.assigneeName||row.assigneeId||'Не назначен';
}
function executionMarkup(rows,compact){
 // A direct epic assignment has both a container and a personal task in the tracker.
 if(rows.some(r=>r.type==='EPIC')&&rows.some(r=>r.type==='TASK')){
  rows=rows.filter(r=>r.type!=='TASK'||!rows.some(e=>e.type==='EPIC'&&e.assigneeId===r.assigneeId));
 }
 if(!rows.length)return compact?'':'—';
 return rows.map(row=>{
  const name=escape(executionLabel(row));
  const summary=escape([row.status,row.priority,row.plannedHours==null?null:'Оценка '+hourLabel(row.plannedHours)+' ч'].filter(Boolean).join(' · '));
  return compact?`<span title="${name} · ${summary}">${name}</span>`:
   `<span class="tracker-person">${name}<small class="muted">${summary}</small></span>`;
 }).join(compact?', ':'');
}
function hasExecution(){
 return plan&&state.projectStatus!=='ARCHIVED'&&
  (plan.execution||plan.status==='ACTIVE'||(plan.status==='DRAFT'&&plan.baseVersionId));
}
function executionSlot(id,compact=false){
 if(!hasExecution())return '';
 const rows=(plan.execution||[]).filter(row=>row.logicalItemId===id);
 return `<span data-execution="${escape(id)}" data-compact="${compact}">${executionMarkup(rows,compact)}</span>`;
}
function projectExecution(){
 return hasExecution()?`<p>Исполнитель проекта в Task Tracker · ${executionSlot(projectId)}</p>`:'';
}
function executionTable(rows){
 if(!rows.length)return '';
 const types={PROJECT:'Проект',EPIC:'Эпик',TASK:'Задача',BUG:'Ошибка',SUBTASK:'Подзадача'};
 const items=rows.map(r=>`<tr><td>${types[r.type]||escape(r.type)}</td><td>${escape(r.title||'—')}</td><td>${escape(executionLabel(r))}</td><td>${escape(r.status||'—')}</td><td>${escape(r.priority||'—')}</td><td>${r.plannedHours==null?'—':hourLabel(r.plannedHours)}</td><td>${r.actualHours==null?'—':hourLabel(r.actualHours)}</td></tr>`).join('');
 return `<h3>Текущие исполнители в Task Tracker</h3><div class="scroll"><table><thead><tr><th>Тип</th><th>Работа</th><th>Исполнитель</th><th>Статус</th><th>Приоритет</th><th>Оценка, ч</th><th>Факт, ч</th></tr></thead><tbody>${items}</tbody></table></div><h3>Плановые назначения</h3>`;
}
let executionTimer,executionRequest=0;
function watchExecution(){
 clearTimeout(executionTimer);
 const current=plan,pid=projectId,view=screen,request=++executionRequest;
 if(!hasExecution()||!['structure','gantt','resources'].includes(view))return;
 const stillOpen=()=>request===executionRequest&&plan===current&&projectId===pid&&screen===view;
 async function update(){
  if(!stillOpen())return;
  try{
   if(document.hidden)return;
   const {execution}=await api('/api/v1/projects/'+encodeURIComponent(pid)+'/synchronization?view=execution');
   if(!stillOpen()||!Array.isArray(execution)||JSON.stringify(current.execution)===JSON.stringify(execution))return;
   const changedChildren=view==='gantt'&&JSON.stringify([...trackerChildren(current)])!==JSON.stringify([...trackerChildren({...current,execution})]);
   current.execution=execution;
   if(view==='structure')showTrackerChildren();
   if(changedChildren){
    const scroll=document.querySelector('.gantt-scroll')?.scrollLeft||0;
    await ganttScreen();
    const chart=document.querySelector('.gantt-scroll');
    if(chart)chart.scrollLeft=scroll;
   }
   const byWork=new Map();
   for(const row of execution){
    if(!byWork.has(row.logicalItemId))byWork.set(row.logicalItemId,[]);
    byWork.get(row.logicalItemId).push(row);
   }
   for(const slot of document.querySelectorAll('[data-execution]')){
    slot.innerHTML=executionMarkup(byWork.get(slot.dataset.execution)||[],slot.dataset.compact==='true');
   }
   if($('execution-table'))$('execution-table').innerHTML=executionTable(execution);
  }catch(error){
   if(stillOpen()&&[401,403,404].includes(error.status)){
    current.execution=null;
    document.querySelectorAll('[data-tracker-child]').forEach(row=>row.remove());
    if(view==='gantt')void ganttScreen();
    for(const slot of document.querySelectorAll('[data-execution]'))slot.textContent='';
    $('execution-table')?.replaceChildren();
   }
  }finally{
   if(stillOpen()&&current.execution!==null)executionTimer=setTimeout(update,2000);
  }
 }
 executionTimer=setTimeout(update,2000);
}
let selectedDemandItem=null, selectedDemand=null;
function structureScreen(){
 if(!plan&&state.projectStatus==='ARCHIVED'){$('content').innerHTML='<div class="card">'+escape(editReason())+'</div>';return;}
 if(!plan){$('content').innerHTML='<div class="card"><h2>План ещё не создан</h2>'+(hasRole('R-02','R-03')?'<button data-extra="first-plan">Создать первый план</button>':'<p>План создаёт планировщик или руководитель проекта.</p>')+'</div>';return;}
 const itemRows=plan.items.map(x=>`<tr data-logical="${escape(x.logicalItemId)}"><td><input data-item="${x.id}" data-field="name" value="${escape(x.name)}" ${editable()?'':'disabled'} aria-label="Название работы"></td><td>${escape(workTypes[x.type]||x.type)}</td>${hasExecution()?`<td>${executionSlot(x.logicalItemId)}</td>`:''}<td><input type="date" data-item="${x.id}" data-field="start" value="${x.start}" ${editable()?'':'disabled'} aria-label="Начало работы"></td><td><input type="date" data-item="${x.id}" data-field="finish" value="${x.finish}" ${editable()?'':'disabled'} aria-label="Окончание работы"></td><td><input type="number" data-item="${x.id}" data-field="plannedHours" value="${x.plannedHours}" ${editable()?'':'disabled'} min="0" step="0.01" aria-label="Плановые часы"></td><td>${editable()?`<button data-need="${x.id}">Потребность</button> <button data-remove-item="${x.id}">Удалить</button>`:''}</td></tr>`).join('');
 $('content').innerHTML=`<div class="card"><h2>Работы проекта</h2>${draftHelp()}<label class="field">Название проекта<input id="project-name" value="${escape(state.name)}" ${editable()?'':'disabled'}></label>${projectExecution()}<div class="scroll"><table><thead><tr><th>Работа</th><th>Тип</th>${hasExecution()?'<th>Исполнитель в Task Tracker</th>':''}<th>Начало</th><th>Окончание</th><th>Часы</th><th></th></tr></thead><tbody id="structure-items">${itemRows}</tbody></table></div>${editable()?`<details open class="add-work"><summary>Добавить работу</summary><label class="field">Название<input id="new-item-name"></label><label class="field">Тип<select id="new-item-type">${['FEATURE','STAGE','EPIC','RELEASE','MILESTONE'].map(x=>'<option value="'+x+'">'+workTypes[x]+'</option>').join('')}</select></label><label class="field">Родитель<select id="new-item-parent"><option value="">Без родителя</option>${plan.items.filter(x=>x.type!=='MILESTONE').map(x=>`<option value="${x.id}">${escape(x.name)}</option>`).join('')}</select></label><div class="filter-grid"><label class="field">Начало<input id="new-item-start" type="date" value="${defaultDay(plan.horizonStart,plan.horizonEnd)}"></label><label class="field">Окончание<input id="new-item-finish" type="date" value="${plan.horizonEnd}"></label></div><button data-extra="new-item" class="primary">Добавить работу</button></details>`:''}<div class="actions">${link('demand','Далее: потребность →')}</div></div>`;
 showTrackerChildren();
 for(const button of document.querySelectorAll('[data-need]'))button.onclick=()=>{
  selectedDemandItem=button.dataset.need;
  location.hash='demand';
 };
 for(const input of document.querySelectorAll('[data-item]:not([type=date])'))input.onchange=()=>command(async()=>{const d=draft();const item=d.items.find(x=>x.id===input.dataset.item);item[input.dataset.field]=input.dataset.field==='plannedHours'?Number(input.value):input.value;await saveDraft(d)});
 $('project-name').onchange=e=>command(()=>api('/api/v1/projects/'+projectId,'PATCH',{name:e.target.value.trim(),goal:state.goal||'Планирование проекта'},state.projectRevision));
 $('content').insertAdjacentHTML('beforeend',dependencyForm());
 for(const field of document.querySelectorAll('[data-item][type=date]'))field.onchange=()=>{
  const item=plan.items.find(x=>x.id===field.dataset.item);
  const start=item.type==='MILESTONE'||field.dataset.field==='start'?field.value:item.start;
  const finish=item.type==='MILESTONE'||field.dataset.field==='finish'?field.value:item.finish;
  previewMove(plan,item,start,finish);
 };
 if($('new-item-parent'))$('new-item-parent').onchange=()=>{const parent=plan.items.find(x=>x.id===$('new-item-parent').value);$('new-item-start').value=defaultDay(parent?.start||plan.horizonStart,parent?.finish||plan.horizonEnd);$('new-item-finish').value=parent?.finish||plan.horizonEnd};
 if($('save-horizon'))$('save-horizon').onclick=()=>void command(async()=>{const d=draft();d.horizonStart=$('horizon-start').value;d.horizonEnd=$('horizon-end').value;await saveDraft(d)});
 if($('add-dependency'))$('add-dependency').onclick=()=>void command(async()=>{const d=draft();d.dependencies.push({id:crypto.randomUUID(),predecessorId:$('dependency-from').value,successorId:$('dependency-to').value,type:'FS',lagWorkingDays:Number($('dependency-lag').value)});await saveDraft(d)});
 document.querySelectorAll('[data-remove-dependency]').forEach(b=>b.onclick=()=>void command(async()=>{const d=draft();d.dependencies=d.dependencies.filter(x=>x.id!==b.dataset.removeDependency);await saveDraft(d)}));
}
// Keep the prototype's twelve screens, substituting live records in its cards.
const originalBind=bindFields;
bindFields=function(){
 originalBind();if(screen==='portfolio')void portfolioScreen();if(screen==='structure')structureScreen();
 if(screen==='resources' && plan && !plan.allocations.length)$('content').insertAdjacentHTML('beforeend','<div class="card"><p>Назначить сотрудника на первую потребность</p><label class="field">HR resource name<input id="new-allocation-employee" value="employees/demo-1"></label><button data-extra="new-allocation">Создать назначение</button></div>');
 if(screen==='forecast'&&state.versionId&&state.projectStatus!=='ARCHIVED'&&hasRole('R-02','R-03')){
  const inputs=state.forecastInputs||{},canWriteCost=state.identity?.scopes.includes('cost.write');
  const rate=canWriteCost?`<label class="field">Ставка за час<input id="forecast-rate" type="number" min="0" step="0.01" value="${escape(inputs.rate??'')}"></label><label class="field">Валюта ставки<input id="forecast-currency" maxlength="3" value="${escape(inputs.currencyCode??'')}"></label>`:'';
  $('content').insertAdjacentHTML('beforeend',`<div class="card"><div class="filter-grid"><label class="field">Оценка до завершения, ч<input id="etc-hours" type="number" min="0" step="0.01" value="${escape(inputs.etc??'')}"></label>${rate}</div><button data-extra="save-etc">Сохранить оценку</button></div>`);
  if(canWriteCost&&editable())$('content').insertAdjacentHTML('beforeend',`<div class="card"><h2>Денежный бюджет версии</h2><div class="filter-grid"><label class="field">Плановая сумма<input id="money-baseline" type="number" min="0" step="0.01" value="${escape(plan?.baselineBudget??'')}"></label><label class="field">Валюта бюджета<input id="baseline-currency" maxlength="3" value="${escape(plan?.currencyCode??'')}"></label></div><button data-extra="save-money-baseline">Сохранить бюджет</button></div>`);
 }
};
document.addEventListener('click',e=>{
 const selected=e.target.closest('[data-project]');if(selected){
  projectId=selected.dataset.project;selection='active';
  const target=selected.dataset.projectScreen||(state.role==='R-04'?'resources':'structure');
  if(screen===target)void command(()=>Promise.resolve());
  else location.hash=target;
  return;
 }
 const removed=e.target.closest('[data-remove-item]');if(removed){command(async()=>{const d=draft(),id=removed.dataset.removeItem;if(d.items.some(x=>x.parentItemId===id))throw Error('Сначала удалите дочерние работы');const demands=d.demands.filter(x=>x.planItemId===id).map(x=>x.id);d.items=d.items.filter(x=>x.id!==id);d.dependencies=d.dependencies.filter(x=>x.predecessorId!==id&&x.successorId!==id);d.demands=d.demands.filter(x=>x.planItemId!==id);d.allocations=d.allocations.filter(x=>!demands.includes(x.demandId));await saveDraft(d)});return}
 const extra=e.target.closest('[data-extra]');if(!extra)return;
 command(async()=>{
  if(extra.dataset.extra==='new-project'){
   if(!$('new-code').value.trim()||!$('new-name').value.trim()||!$('new-goal').value.trim()||!$('new-manager').value)throw Error('Заполните код, название и цель проекта, затем выберите руководителя.');

   const period=hasRole('R-02','R-03')?readPeriod():{};
   const created=await api('/api/v1/projects','POST',{portfolioId:state.portfolioId,programId:null,code:$('new-code').value.trim(),name:$('new-name').value.trim(),goal:$('new-goal').value.trim(),managerSubject:$('new-manager').value.trim(),...($('new-hour-budget') ? {hourBudget:readBudget($('new-hour-budget'))} : {})});projectId=created.id;
   if(hasRole('R-02','R-03'))await api('/api/v1/projects/'+created.id+'/versions','POST',{baseVersionId:null,kind:'PLAN',name:'Первый план',...period});
  }
  if(extra.dataset.extra==='save-hour-budget'){
   const field=$('hour-budget'), reason=$('hour-budget-reason');
   if(!field.reportValidity()||!reason.reportValidity()||!reason.value.trim())throw Error('Проверьте бюджет часов и напишите причину его изменения.');
   await api('/api/v1/projects/'+projectId,'PATCH',{hourBudget:readBudget(field),hourBudgetReason:reason.value.trim()},state.projectRevision);
   toast('Бюджет часов сохранён');
  }
  if(extra.dataset.extra==='first-plan')await api('/api/v1/projects/'+projectId+'/versions','POST',{baseVersionId:null,kind:'PLAN',name:'Первый план',...readPeriod()});
  if(extra.dataset.extra==='new-item'){
   const d=draft(),type=$('new-item-type').value,parentId=$('new-item-parent').value||null,parent=d.items.find(x=>x.id===parentId),start=$('new-item-start').value,finish=$('new-item-finish').value;
   if(!$('new-item-name').value.trim())throw Error('Введите название работы в блоке «Добавить работу».');
   if(!start||!finish||start>finish)throw Error('Укажите обе даты. Начало работы не может быть позже окончания.');
   const left=parent?.start||d.horizonStart,right=parent?.finish||d.horizonEnd;
   if(start<left||finish>right)throw Error('Выберите даты от '+left+' до '+right+' или расширьте '+(parent?'период родительской работы.':'горизонт планирования.'));
   d.items.push({id:crypto.randomUUID(),logicalItemId:crypto.randomUUID(),parentItemId:parentId,type,name:$('new-item-name').value.trim(),start:type==='MILESTONE'?finish:start,finish,plannedHours:0});await saveDraft(d);
  }
  if(extra.dataset.extra==='new-demand'){
   if(!$('new-demand-hours').value||!$('new-demand-hours').checkValidity())throw Error('Укажите неотрицательное число часов с точностью до сотых, например 3,25.');
   const d=draft(),item=d.items.find(x=>x.id===$('new-demand-item').value);if(!item)throw Error('Добавьте работу в декомпозиции');
   const h=Number($('new-demand-hours').value);d.demands.push({id:crypto.randomUUID(),planItemId:item.id,roleCode:$('new-demand-role').value.trim(),gradeCode:$('new-demand-grade').value.trim(),periodStart:item.start,periodEnd:item.finish,hours:h});syncWorkHours(d);await saveDraft(d);
  }
  if(extra.dataset.extra==='new-allocation'){
   const d=draft(),dem=d.demands[0];if(!dem)throw Error('Сначала создайте потребность');
   d.allocations.push({id:crypto.randomUUID(),demandId:dem.id,employeeId:$('new-allocation-employee').value.trim(),date:dem.periodStart,hours:dem.hours,status:'PROPOSED'});await saveDraft(d);
  }
  if(extra.dataset.extra==='save-etc'){
   if(!$('etc-hours').checkValidity()||($('forecast-rate')&&!$('forecast-rate').checkValidity()))throw Error('Остаток и ставка должны быть неотрицательными числами с точностью до сотых.');
   if(!$('etc-hours').value)throw Error('Введите остаток работы в часах');
   const data={etc:Number($('etc-hours').value)},rate=$('forecast-rate')?.value,currency=$('forecast-currency')?.value.trim().toUpperCase();
   if(rate||currency){if(!rate||!/^[A-Z]{3}$/.test(currency))throw Error('Укажите ставку и трёхбуквенный код валюты вместе, например 1000 и RUB.');data.rate=Number(rate);data.currencyCode=currency;}
   await api('/api/v1/versions/'+state.versionId+'/forecast-inputs','PUT',data);
  }
  if(extra.dataset.extra==='save-money-baseline'){
   const amount=$('money-baseline').value,currencyCode=$('baseline-currency').value.trim().toUpperCase();
   if(!amount||!$('money-baseline').checkValidity()||!/^[A-Z]{3}$/.test(currencyCode))throw Error('Введите сумму бюджета и трёхбуквенный код валюты, например 18000 и RUB.');
   await api('/api/v1/versions/'+state.versionId+'/money-baseline','PUT',{baselineBudget:Number(amount),currencyCode},state.revision);
  }
 });
});

// Project cards and per-work assignments share their filters with server XLSX exports.
const projectFilters={q:'',status:'',dateFrom:'',dateTo:'',employeeId:''};
const assignmentFilters={employeeId:'',status:'',dateFrom:'',dateTo:''};
const projectStatusLabels={DRAFT:'Черновик',ACTIVE:'Активный',ON_HOLD:'Приостановлен',COMPLETED:'Завершён',ARCHIVED:'Архив'};
const assignmentStatusLabels={PROPOSED:'Предложено',CONFIRMED:'Подтверждено',CANCELLED:'Отменено'};
let projectRequest=0,resourceRequest=0;
const query=values=>new URLSearchParams(Object.entries(values).filter(([,v])=>v!==''&&v!==null&&v!==undefined)).toString();
const options=(labels,selected,empty)=>`<option value="">${empty}</option>`+Object.entries(labels).map(([value,label])=>`<option value="${escape(value)}" ${value===selected?'selected':''}>${escape(label)}</option>`).join('');
async function downloadExcel(kind,values){
 try{
  const response=await api('/api/v1/downloads/'+kind+'.xlsx?'+query(values));
  const url=URL.createObjectURL(await response.blob());const anchor=document.createElement('a');
  anchor.href=url;anchor.download=kind==='projects'?'Проекты.xlsx':'Назначения.xlsx';anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);toast('Файл Excel сформирован');
 }catch(e){showProblem(e)}
}
const filterDates=(prefix,values)=>`<label class="field">С даты<input id="${prefix}-from" type="date" value="${escape(values.dateFrom)}"></label><label class="field">По дату<input id="${prefix}-to" type="date" value="${escape(values.dateTo)}"></label>`;
cards.portfolio=()=>`<div class="card"><div class="section-heading"><div><h2>Проекты</h2><p class="muted">Общая выгрузка содержит все доступные проекты, работы и сотрудников. «Выгрузить по фильтрам» учитывает выбранного сотрудника и остальные параметры. Выберите хотя бы один фильтр, чтобы появилась кнопка персональной выгрузки.</p></div>${state.role!=='R-04'?'<div class="actions"><button id="export-all-projects" class="primary">Все проекты и сотрудники · Excel</button><button id="export-projects" hidden>Выгрузить по фильтрам · Excel</button></div>':''}</div><div class="filter-grid"><label class="field">Название или код<input id="cards-search" value="${escape(projectFilters.q)}" placeholder="Найти проект"></label><label class="field">Статус проекта<select id="cards-status">${options(projectStatusLabels,projectFilters.status,'Все статусы')}</select></label><label class="field">Сотрудник<select id="cards-employee"><option value="">Все сотрудники</option></select></label>${filterDates('cards',projectFilters)}</div><div class="actions"><button id="cards-apply" class="primary">Применить фильтры</button><button id="cards-reset">Сбросить</button></div><p class="muted">Период: пересечение с горизонтом последней версии плана.</p></div>${hasRole('R-01','R-02','R-03')?`<details class="card create-project"><summary>Создать проект</summary><div class="filter-grid"><label class="field">Код<input id="new-code" maxlength="40"></label><label class="field">Название<input id="new-name" maxlength="120"></label><label class="field">Цель<input id="new-goal" maxlength="500"></label><label class="field">Руководитель проекта<select id="new-manager" disabled><option value="">Загрузка руководителей…</option></select></label>${hasRole('R-01')?budgetInput('new-hour-budget',null):''}</div><button data-extra="new-project" class="primary">Создать</button></details>`:''}<p id="project-count" class="muted" role="status">Загрузка проектов…</p><div id="project-grid" class="project-groups"></div>`;
portfolioScreen=async function(){
 const request=++projectRequest;
 const syncExportButton=()=>{const button=$('export-projects');if(button)button.hidden=!['cards-search','cards-status','cards-employee','cards-from','cards-to'].some(id=>$(id).value.trim());};
 for(const id of ['cards-search','cards-status','cards-employee','cards-from','cards-to']){ $(id).addEventListener('input',syncExportButton);$(id).addEventListener('change',syncExportButton); }
 syncExportButton();
 const readFilters=()=>{projectFilters.employeeId=$('cards-employee').value;projectFilters.q=$('cards-search').value.trim();projectFilters.status=$('cards-status').value;projectFilters.dateFrom=$('cards-from').value;projectFilters.dateTo=$('cards-to').value;};
 $('cards-apply').onclick=()=>{readFilters();render()};
 $('cards-reset').onclick=()=>{Object.keys(projectFilters).forEach(k=>projectFilters[k]='');render()};
 $('cards-search').onkeydown=e=>{if(e.key==='Enter'){readFilters();render()}};
 if($('export-all-projects'))$('export-all-projects').onclick=()=>void downloadExcel('projects',{});
 if($('export-projects'))$('export-projects').onclick=()=>{readFilters();if(!Object.values(projectFilters).some(Boolean))return;render();void downloadExcel('projects',projectFilters)};
 try{
  const choices=await api('/api/v1/export-options');if(screen!=='portfolio'||request!==projectRequest)return;
  $('cards-employee').innerHTML='<option value="">Все сотрудники</option>'+choices.employees.map(x=>`<option value="${escape(x.id)}" ${x.id===projectFilters.employeeId?'selected':''}>${escape(x.name)}</option>`).join('');
  syncExportButton();
  const list=await api('/api/v1/project-cards?'+query(projectFilters));if(screen!=='portfolio'||request!==projectRequest)return;
  $('project-count').textContent=`Найдено проектов: ${list.total}`;
  splitProjects(list.items);
 }catch(e){if(screen==='portfolio'&&request===projectRequest){$('project-count').textContent='Не удалось загрузить проекты: '+actionAdvice(e);}}
};
const planStatusNames={DRAFT:'Черновик',ON_REVIEW:'На согласовании',APPROVED:'Утверждён',ACTIVE:'Действующий',SUPERSEDED:'Заменён',ARCHIVED:'Архив'};
const budgetStatuses={NOT_SET:'Бюджет не задан',WITHIN_BUDGET:'В пределах бюджета',AT_LIMIT:'На пределе',EXCEEDED:'Бюджет превышен'};
const hourLabel=value=>value==null?'—':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(value);
const budgetInput=(id,value)=>`<label class="field">Бюджет часов, чел.-ч<input id="${id}" type="number" min="0" max="9999999999.99" step="0.01" value="${value??''}" placeholder="Бюджет не задан"></label>`;
function readBudget(field){
 if(!field.checkValidity())throw Error('Введите неотрицательное число с точностью до сотых');
 return field.value===''?null:Number(field.value);
}
function budgetSummary(summary, full=false){
 if(!summary)return '';
 const b=summary,status=b.planVersionId?budgetStatuses[b.status]:'План отсутствует';
 const version=b.planVersionId?`V${b.planVersionNumber} · ${b.planVersionName} · ${planStatusNames[b.planVersionStatus]||b.planVersionStatus}`:'План отсутствует';
 return `<dl class="budget-summary"><dt>Текущий бюджет, чел.-ч</dt><dd>${b.hourBudget==null?'Бюджет не задан':hourLabel(b.hourBudget)}</dd>
 <dt>Плановые часы</dt><dd>${hourLabel(b.plannedHours)}</dd>
 <dt>Сравнение</dt><dd><strong>${escape(status||'—')}</strong>${b.status==='EXCEEDED'?' · '+hourLabel(b.exceededHours)+' ч':''}</dd>
 <dt>Выбранная версия</dt><dd>${escape(version)}</dd>
 ${full?`<dt>Остаток, чел.-ч</dt><dd>${hourLabel(b.remainingHours)}</dd><dt>Использование</dt><dd>${b.usagePercent==null?'—':hourLabel(b.usagePercent)+'%'}</dd>`:''}</dl>`;
}
function projectCard(p){
 const canPlan=hasRole('R-02','R-03'),resource=state.role==='R-04',archived=p.status==='ARCHIVED';
 const action=(target,label,primary=false)=>`<button data-project="${escape(p.id)}" data-project-screen="${target}" ${primary?'class="primary"':''}>${label}</button>`;
 let hint='',actions='';
 if(archived){hint='Архив: можно просматривать сохранённые работы и сроки. Изменения недоступны.';actions=action(resource?'gantt':'structure','Посмотреть архив',true);}
 else if(p.status==='COMPLETED'){hint='Проект завершён. Здесь можно посмотреть сроки и итоговые данные проекта.';actions=action('gantt','Посмотреть сроки',true)+(resource?'':action('forecast','Посмотреть итоги'));}
 else if(!p.versionNumber){hint=canPlan?'План ещё не создан. Создайте его, затем добавьте работы, потребности и сотрудников.':'План ещё не создан. Его создаёт планировщик или руководитель проекта.';actions=action(resource?'resources':'structure',canPlan?'Создать первый план':'Открыть проект',true);}
 else if(p.planStatus==='DRAFT'){
  hint=p.status==='ACTIVE'?'Проект работает по действующему плану. Отдельный черновик можно уточнить и отправить на согласование.':p.status==='ON_HOLD'?'Проект приостановлен. Можно уточнять черновик; для начала исполнения нужен согласованный действующий план.':'Черновик: добавьте работы, задайте потребности и назначьте сотрудников, затем отправьте план на согласование.';
  actions=action(resource?'resources':'structure',resource?'Ресурсы и назначения':canPlan?'Редактировать черновик':'Посмотреть работы',true)+action('gantt','Открыть Гант')+action('approval',canPlan?'Подготовить согласование':'Посмотреть согласование');
 }else if(p.planStatus==='ON_REVIEW'){
  hint=hasRole('R-01')?'План на согласовании: можно утвердить или вернуть на доработку.':'План на согласовании. Работы доступны для просмотра; редактирование — после возврата на доработку.';
  actions=action('approval',hasRole('R-01')?'Рассмотреть план':'Статус согласования',true)+action('gantt','Посмотреть сроки');
 }else if(p.planStatus==='APPROVED'){
  hint=hasRole('R-01')?'План утверждён. Проверьте его и активируйте в разделе согласования.':'План утверждён. Активацию выполняет руководитель портфеля; сроки можно просмотреть на Ганте.';
  actions=action('approval',hasRole('R-01')?'Перейти к активации':'Посмотреть утверждение',true)+action('gantt','Посмотреть сроки');
 }else{
  hint=p.status==='ACTIVE'?'Действующий план доступен для просмотра. Для изменения работ и сроков создайте отдельный сценарий.':'Можно просмотреть работы и сроки последней версии проекта.';
  actions=action('gantt','Посмотреть Гант',true)+(canPlan&&p.status==='ACTIVE'?action('scenarios','Подготовить сценарий'):'')+(resource?'':action('forecast','План-факт и прогноз'));
 }
 if(!resource&&p.status==='ACTIVE'&&['DRAFT','ON_REVIEW','APPROVED'].includes(p.planStatus)){
  actions+=action('forecast','План-факт и прогноз');
 }
 return `<article class="card project-card ${p.id===projectId?'selected-project':''}" data-project-status="${escape(p.status)}"><div class="section-heading"><span class="eyebrow">${escape(p.code)}</span><span class="badge ${p.status==='ACTIVE'?'good':''}">${escape(projectStatusLabels[p.status]||p.status)}</span></div><h2>${escape(p.name)}</h2><p class="project-goal">${escape(p.goal||'Планирование ресурсов проекта')}</p><dl><dt>Последняя версия плана</dt><dd>${p.versionNumber?'V'+p.versionNumber+' · '+escape(planStatusNames[p.planStatus]||p.planStatus):'План ещё не создан'}</dd><dt>Горизонт</dt><dd>${escape(p.start||'—')} — ${escape(p.finish||'—')}</dd></dl>${budgetSummary(p.hourBudgetComparison)}<div class="project-next"><h3>Что можно сделать</h3><p>${hint}</p><div class="actions">${actions}</div></div></article>`;
}
cards.resources=()=>'<div class="card" id="assignments-panel" role="status">Загрузка назначений…</div>';
async function assignmentScreen(){
 const captured=projectId,request=++resourceRequest;
 try{
  const [resource,list,projects]=await Promise.all([api('/api/v1/resource-options?projectId='+encodeURIComponent(captured)),api('/api/v1/assignments?'+query({projectId:captured,...assignmentFilters})),api('/api/v1/project-cards')]);
  if(screen!=='resources'||projectId!==captured||request!==resourceRequest)return;
  const hr=resource.hrCache||{quality:'DEMO'},hrReady=!hr.required||hr.quality==='CURRENT';
  const hrMessage=hr.quality==='CURRENT'?'Справочник сотрудников обновлён: '+new Date(hr.fetchedAt).toLocaleString('ru-RU'):hr.quality==='STALE'?'Справочник сотрудников устарел. Обратитесь к администратору для обновления.':hr.quality==='UNAVAILABLE'?'Справочник сотрудников пока не загружен. Обратитесь к администратору.':'Используется учебный набор сотрудников.';
  const employeeOptions=(selected,assignment=false)=>'<option value="">Выберите сотрудника</option>'+resource.employees.map(x=>`<option value="${escape(x.id)}" ${x.id===selected?'selected':''} ${assignment&&(!hrReady||x.eligibleForAssignment===false)?'disabled':''}>${escape(x.name)} · ${escape(x.id)}${assignment&&x.eligibleForAssignment===false?' · недоступен для назначения':''}</option>`).join('');
  const canAssign=hasRole('R-02','R-03','R-04')&&resource.planStatus==='DRAFT'&&state.projectStatus!=='ARCHIVED';
  const first=resource.demands[0];
  $('content').innerHTML=`<div class="card"><div class="section-heading"><div><h2>Назначения на работы</h2><p class="muted">Последняя версия каждого проекта. Каждый сотрудник назначается на конкретную потребность и дату.</p></div><button id="export-assignments">Скачать назначения Excel</button></div><label class="field">Проект<select id="assignment-project">${projects.items.map(p=>`<option value="${escape(p.id)}" ${p.id===projectId?'selected':''}>${escape(p.code+' · '+p.name)}</option>`).join('')}</select></label><div id="execution-table">${executionTable(plan?.execution||[])}</div><div class="filter-grid"><label class="field">Сотрудник<select id="filter-employee">${employeeOptions(assignmentFilters.employeeId)}</select></label><label class="field">Статус назначения<select id="filter-assignment-status">${options(assignmentStatusLabels,assignmentFilters.status,'Все статусы')}</select></label>${filterDates('assignments',assignmentFilters)}</div><p class="muted" id="hr-cache-status">${escape(hrMessage)}</p><div class="actions"><button id="assignments-apply" class="primary">Применить фильтры</button><button id="assignments-reset">Сбросить</button></div><p class="muted" id="assignment-count">Найдено назначений: ${list.total}</p><div class="scroll"><table><thead><tr><th>Работа</th><th>Сотрудник</th><th>Дата</th><th>Часы</th><th>Статус</th></tr></thead><tbody>${list.items.length?list.items.map(x=>`<tr><td>${escape(x.workName)}</td><td>${canAssign&&x.status!=='CANCELLED'?`<select data-assignment-employee="${escape(x.id)}" aria-label="Сотрудник для ${escape(x.workName)}">${employeeOptions(x.employeeId,true)}</select>`:escape(x.employeeName)}</td><td>${escape(x.date)}</td><td>${x.hours}</td><td><span data-assignment-status="${x.status}">${escape(assignmentStatusLabels[x.status])}</span>${canAssign&&x.status!=='CANCELLED'?` <button data-cancel-assignment="${escape(x.id)}">Отменить</button>`:''}</td></tr>`).join(''):'<tr><td colspan="5">Назначений по фильтрам нет</td></tr>'}</tbody></table></div></div>${canAssign?`<div class="card"><h2>Назначить сотрудника на работу</h2>${first?`<div class="filter-grid"><label class="field">Работа / потребность<select id="assignment-demand">${resource.demands.map(d=>`<option value="${escape(d.id)}">${escape(d.workName+' · '+d.roleCode+' / '+d.gradeCode)} · ${d.hours} ч</option>`).join('')}</select></label><label class="field">Сотрудник<select id="assignment-employee">${employeeOptions('',true)}</select></label><label class="field">Дата<input id="assignment-date" type="date" value="${defaultDay(first.periodStart,first.periodEnd)}" min="${first.periodStart}" max="${first.periodEnd}"></label><label class="field">Часы<input id="assignment-hours" type="number" min="0.01" step="0.01" value="${first.hours}"></label></div><p class="muted">Сотрудники показаны из доступных ресурсов Planning System. Новый ресурс сначала должен появиться в кадровом кэше/доступности.</p><button id="add-assignment" class="primary" ${!hrReady?'disabled':''}>Добавить назначение</button>`:'<p>Сначала создайте работу и потребность в разделе «Потребность».</p>'}</div>`:'<div class="card"><p>Добавление назначений доступно планировщику или ресурсному руководителю в черновике. Для утверждённого плана создайте сценарий.</p></div>'}${state.role==='R-04'?'<div class="card"><h2>Доступность и подтверждение ресурсов</h2><div class="filter-grid"><label class="field">Сотрудник<select id="availability-employee">'+employeeOptions(resource.employees[0]?.id||'')+'</select></label><label class="field">Дата<input id="availability-date" type="date" value="'+(todayMSK())+'"></label></div><div id="availability-editor"></div><button id="confirm-all-resources" class="primary" '+(resource.planStatus!=='DRAFT'?'disabled':'')+'>Подтвердить назначения моих сотрудников</button></div>':''}`;
  guideAssignments(resource,hrReady);
  bindStaffing(resource,hrReady);
  const readFilters=()=>{assignmentFilters.employeeId=$('filter-employee').value;assignmentFilters.status=$('filter-assignment-status').value;assignmentFilters.dateFrom=$('assignments-from').value;assignmentFilters.dateTo=$('assignments-to').value;};
  $('assignment-project').onchange=e=>{Object.keys(assignmentFilters).forEach(k=>assignmentFilters[k]='');projectId=e.target.value;void command(()=>Promise.resolve())};
  $('assignments-apply').onclick=()=>{readFilters();void assignmentScreen()};
  $('assignments-reset').onclick=()=>{Object.keys(assignmentFilters).forEach(k=>assignmentFilters[k]='');void assignmentScreen()};
  $('export-assignments').onclick=()=>{readFilters();void assignmentScreen();void downloadExcel('assignments',{projectId:captured,...assignmentFilters})};
  const editAssignment=(id,changes)=>void command(async()=>{const row=list.items.find(x=>x.id===id);await api('/api/v1/versions/'+resource.versionId+'/assignments/'+id,'PATCH',{demandId:row.demandId,employeeId:row.employeeId,date:row.date,hours:row.hours,...changes},resource.revision);});
  document.querySelectorAll('[data-assignment-employee]').forEach(select=>select.onchange=()=>editAssignment(select.dataset.assignmentEmployee,{employeeId:select.value}));
  document.querySelectorAll('[data-cancel-assignment]').forEach(button=>button.onclick=()=>editAssignment(button.dataset.cancelAssignment,{status:'CANCELLED'}));
  if($('assignment-demand'))$('assignment-demand').onchange=()=>{const demand=resource.demands.find(d=>d.id===$('assignment-demand').value);$('assignment-date').value=defaultDay(demand.periodStart,demand.periodEnd);$('assignment-date').min=demand.periodStart;$('assignment-date').max=demand.periodEnd;$('assignment-hours').value=demand.hours;};
  if(selectedDemand&&$('assignment-demand')&&resource.demands.some(d=>d.id===selectedDemand)){
   $('assignment-demand').value=selectedDemand;
   $('assignment-demand').dispatchEvent(new Event('change'));
   $('assignment-employee').focus();
  }
  selectedDemand=null;
  if($('add-assignment'))$('add-assignment').onclick=()=>void command(async()=>{
   const date=$('assignment-date'),hours=$('assignment-hours');
   if(!date.value||!date.checkValidity())throw Error('Выберите дату назначения от '+date.min+' до '+date.max+'.');
   if(!hours.value||!hours.checkValidity())throw Error('Назначьте больше нуля часов с точностью до сотых, например 1,25.');
   const employeeId=$('assignment-employee').value;if(!employeeId)throw Error('Выберите сотрудника');
   await api('/api/v1/versions/'+resource.versionId+'/assignments','POST',{demandId:$('assignment-demand').value,employeeId,date:$('assignment-date').value,hours:Number($('assignment-hours').value)},resource.revision);
   toast('Назначение добавлено. Оно ожидает подтверждения ресурсов.');
  });
  if(state.role==='R-04'){
   const availabilityEditor=()=>{const row=resource.availability.find(r=>r.data.employeeId===$('availability-employee').value&&r.data.date===$('availability-date').value);$('availability-editor').innerHTML=row?`<label class="field">Доступно часов<input id="resource-hours" type="number" min="0" max="24" step="0.01" value="${row.data.availableHours}"></label><button id="save-resource-hours">Сохранить доступность</button>`:'<p class="muted">Нет записи на этот день. Выберите другую дату или попросите администратора добавить день в календарь сотрудника.</p>';if(row){
    const hours=$('resource-hours'),limit=Number((24-row.data.absenceHours).toFixed(2));
    hours.max=String(limit);
    const validate=()=>explainButton($('save-resource-hours'),hours.value&&hours.checkValidity()?'':'Введите от 0 до '+hourLabel(limit)+' ч с точностью до сотых. Отсутствие за день — '+hourLabel(row.data.absenceHours)+' ч.');
    hours.oninput=validate;validate();
    $('save-resource-hours').onclick=()=>void command(()=>api('/api/v1/availability/'+row.data.id,'PUT',{...row.data,availableHours:Number(hours.value),nominalHours:Number((Number(hours.value)+row.data.absenceHours).toFixed(2))},row.revision));
   }};
   $('availability-employee').onchange=availabilityEditor;$('availability-date').onchange=availabilityEditor;availabilityEditor();
   $('confirm-all-resources').onclick=()=>void command(()=>api('/api/v1/versions/'+resource.versionId+'/confirm-resources','POST',{},resource.revision));
  }
 }catch(e){if(screen==='resources'&&request===resourceRequest)$('content').innerHTML='<div class="card"><h2>Не удалось загрузить назначения</h2><p>'+escape(actionAdvice(e))+'</p><p>При истечении сеанса обновите страницу для повторного входа.</p></div>';}
}
function demandScreen(){
 if(!plan){$('content').innerHTML='<div class="card">Сначала создайте план в разделе «Декомпозиция».</div>';return;}
 const works=Object.fromEntries(plan.items.map(x=>[x.id,workTypes[x.type]+' · '+x.name]));

 $('content').innerHTML=`<div class="card"><h2>Потребность по работам</h2>${draftHelp()}<p class="muted">Назначения доступны для всех типов работ. У родительской работы укажите только её собственные часы. Часы дочерних работ добавятся автоматически.</p><div class="scroll"><table><thead><tr><th>Работа</th><th>Специализация</th><th>Грейд</th><th>Период</th><th>Часы</th></tr></thead><tbody>${plan.demands.map(d=>`<tr><td>${escape(works[d.planItemId])}</td><td>${escape(choiceName('specialties',d.roleCode))}</td><td>${escape(choiceName('grades',d.gradeCode))}</td><td>${d.periodStart} — ${d.periodEnd}</td><td><input data-demand-hours="${d.id}" aria-label="Часы потребности ${escape(works[d.planItemId])}" type="number" min="0" step="0.01" value="${d.hours}" ${editable()?'':'disabled'}>${editable()?` <button data-assign-demand="${d.id}">Назначить</button>`:''}</td></tr>`).join('')||'<tr><td colspan="5">Потребность ещё не задана</td></tr>'}</tbody></table></div></div>${editable()?`<div class="card"><h2>Добавить потребность на работу</h2><div class="filter-grid"><label class="field">Работа<select id="new-demand-item">${plan.items.map(x=>`<option value="${x.id}">${workTypes[x.type]} · ${escape(x.name)}</option>`).join('')}</select></label><label class="field">Специализация<select id="new-demand-role" disabled><option>Загрузка…</option></select></label><label class="field">Грейд<select id="new-demand-grade" disabled><option>Загрузка…</option></select></label><label class="field">Часы<input id="new-demand-hours" type="number" min="0" step="0.01" value="6"></label></div><button data-extra="new-demand" class="primary" ${plan.items.length?'':'disabled'}>Добавить потребность</button></div>`:''}`;
 if(selectedDemandItem&&$('new-demand-item')&&plan.items.some(x=>x.id===selectedDemandItem)){
  $('new-demand-item').value=selectedDemandItem;
  $('new-demand-item').focus();
 }
 selectedDemandItem=null;
 for(const button of document.querySelectorAll('[data-assign-demand]'))button.onclick=()=>{
  selectedDemand=button.dataset.assignDemand;
  location.hash='resources';
 };
 document.querySelectorAll('[data-demand-hours]').forEach(input=>input.onchange=()=>void command(async()=>{const d=draft();const demand=d.demands.find(x=>x.id===input.dataset.demandHours);demand.hours=Number(input.value);syncWorkHours(d);await saveDraft(d);}));
}
const bindBeforeCards=bindFields;
bindFields=function(){bindBeforeCards();if(screen==='resources')void assignmentScreen();if(screen==='demand')demandScreen();if(screen==='gantt')ganttScreen();void projectContext();void fillPlanningChoices();};
// Card selection changes the working project, then opens its work structure.
function dependencyForm(){
 const names=Object.fromEntries(plan.items.map(x=>[x.id,x.name]));
 return `<div class="card"><h2>Горизонт планирования</h2><p class="muted">Все работы должны находиться внутри этого периода. Сначала расширьте горизонт, если нужны другие даты.</p><div class="filter-grid"><label class="field">Начало периода<input type="date" id="horizon-start" value="${plan.horizonStart}" ${editable()?'':'disabled'}></label><label class="field">Окончание периода<input type="date" id="horizon-end" value="${plan.horizonEnd}" ${editable()?'':'disabled'}></label></div>${editable()?'<button id="save-horizon">Сохранить горизонт</button>':''}</div><div class="card"><h2>Зависимости работ</h2><p class="muted">Следующая работа начинается после завершения предыдущей с учётом рабочих дней. Выходные: суббота и воскресенье.</p>${plan.dependencies.map(d=>`<p>${escape(names[d.predecessorId])} → ${escape(names[d.successorId])} · ${d.lagWorkingDays} раб. дн. ${editable()?`<button data-remove-dependency="${d.id}">Удалить связь</button>`:''}</p>`).join('')||'<p>Зависимостей пока нет.</p>'}${editable()&&plan.items.length>1?`<div class="filter-grid"><label class="field">Предыдущая работа<select id="dependency-from">${plan.items.map(x=>`<option value="${x.id}">${escape(x.name)}</option>`).join('')}</select></label><label class="field">Следующая работа<select id="dependency-to">${plan.items.map(x=>`<option value="${x.id}">${escape(x.name)}</option>`).join('')}</select></label><label class="field">Задержка, рабочих дней<input type="number" id="dependency-lag" min="0" max="365" value="0"></label></div><button id="add-dependency">Добавить связь</button>`:''}</div>`;
}
const workTypes={RELEASE:'Релиз',STAGE:'Этап',EPIC:'Эпик',FEATURE:'Работа',MILESTONE:'Веха'};
let planningChoices=null,contextRequest=0,ganttZoom='week',ganttPixels=null,selectedWork=null;
const choiceName=(kind,id)=>planningChoices?.[kind]?.find(x=>x.id===id)?.name||id;
const draftHelp=()=>editable()?'<p class="muted">Изменения в таблице сохраняются после выхода из поля.</p>':'<div class="action-hint">'+escape(editReason())+'</div>';
function syncWorkHours(d){
 const total=id=>{const children=d.items.filter(x=>x.parentItemId===id);const item=d.items.find(x=>x.id===id);item.plannedHours=children.reduce((n,x)=>n+total(x.id),0)+d.demands.filter(x=>x.planItemId===id).reduce((n,x)=>n+x.hours,0);return item.plannedHours;};
 d.items.filter(x=>!x.parentItemId).forEach(x=>total(x.id));
}
async function fillPlanningChoices(){
 const current=screen,pid=projectId;
 if(!['portfolio','demand'].includes(current)||!hasRole('R-01','R-02','R-03'))return;
 try{
  const data=await api('/api/v1/planning-options?portfolioId='+encodeURIComponent(state.portfolioId));
  if(screen!==current||projectId!==pid)return;planningChoices=data;
  for(const [id,kind,defaultValue] of [['new-manager','managers',state.role==='R-03'?state.identity.subject:'demo-R-03'],['new-demand-role','specialties','developer'],['new-demand-grade','grades','middle']]){
   const select=$(id);if(!select)continue;select.innerHTML=data[kind].map(x=>`<option value="${escape(x.id)}">${escape(x.name)}</option>`).join('');
   if(data[kind].some(x=>x.id===defaultValue))select.value=defaultValue;select.disabled=!data[kind].length;
  }
  explainChoices();
 }catch(e){if(screen===current&&pid===projectId){explainChoices(true);showProblem(e)}}
}
async function projectContext(){
 const target=$('project-context'),request=++contextRequest;
 if(target&&state.versionChoices&&['gantt','forecast'].includes(screen)){
  const {active,latest}=state.versionChoices;
  const picker=document.createElement('div');
  picker.className='card project-switch';
  picker.innerHTML=`<label class="field">Версия плана<select id="plan-selection"><option value="active">V${active} · Действующая</option><option value="latest">V${latest} · Последняя</option></select></label>`+
   (state.status==='DRAFT'&&screen==='forecast'?'<p>Прогноз черновика не попадает в Reports.</p>':'');
  target.before(picker);
  const control=$('plan-selection');
  control.value=state.version===active?'active':'latest';
  control.onchange=()=>{selection=control.value;selectedWork=null;void command(async()=>{})};
 }
 if(!target||!['structure','demand','gantt','conflicts','scenarios','approval'].includes(screen))return;
 try{
  const projects=await api('/api/v1/project-cards');if(request!==contextRequest||!target.isConnected)return;
  target.insertAdjacentHTML('beforeend',`<div class="card project-switch"><label class="field">Текущий проект<select id="working-project">${projects.items.map(x=>`<option value="${escape(x.id)}" ${x.id===projectId?'selected':''}>${escape(x.code+' · '+x.name)}</option>`).join('')}</select></label><p class="muted">Все работы, потребности и сроки ниже относятся к этому проекту.</p></div>`);
  $('working-project').onchange=e=>{projectId=e.target.value;selection='active';selectedWork=null;void command(async()=>{});};
  const budget=plan ? await api('/api/v1/versions/'+plan.id+'/hour-budget') : projects.items.find(p=>p.id===projectId)?.hourBudgetComparison;
  if(request!==contextRequest||!target.isConnected)return;
  if(budget){
   const canEdit=hasRole('R-01')&&state.projectStatus!=='ARCHIVED';
   target.insertAdjacentHTML('beforeend',`<section class="card"><h2>Бюджет часов</h2><p>С текущим бюджетом проекта</p>
    ${budgetSummary(budget,true)}
    ${canEdit?`<details><summary>Изменить бюджет часов</summary><div class="filter-grid">
      ${budgetInput('hour-budget',budget.hourBudget)}
      <label class="field">Причина изменения<input id="hour-budget-reason" required maxlength="500"></label>
      </div><button data-extra="save-hour-budget" class="primary">Сохранить бюджет</button></details>`:''}</section>`);
  }
 }catch(e){showProblem(e)}
}
const dayNumber=value=>Math.floor(Date.parse(value+'T00:00:00Z')/86400000);
const isoDay=value=>new Date(value*86400000).toISOString().slice(0,10);
const shortDate=value=>new Date(value+'T00:00:00Z').toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit',timeZone:'UTC'});
async function ganttScreen(){
 const pid=projectId;
 $('content').innerHTML='<div class="card">Загрузка сроков проекта…</div>';
 try{
  const v=plan??await api('/api/v1/project-timeline?projectId='+encodeURIComponent(pid));if(screen!=='gantt'||pid!==projectId)return;
  const extras=trackerChildren(v);
  if(!v.items.length&&!extras.size){$('content').innerHTML='<div class="card empty"><h2>Работ пока нет</h2><p>Добавьте работы и их даты в декомпозиции — они появятся здесь автоматически.</p>'+link('structure','Добавить работы →')+'</div>';return;}
  const ordered=[];const visit=(parent,depth)=>v.items.filter(x=>x.parentItemId===parent).forEach(x=>{ordered.push({...x,depth});
   for(const row of extras.get(x.logicalItemId)||[])ordered.push({tracker:{...row,depth:row.depth+depth}});
   visit(x.id,depth+1)});visit(null,0);
  for(const row of extras.get(null)||[])ordered.push({tracker:row});
  const first=dayNumber(v.horizonStart),last=dayNumber(v.horizonEnd),days=last-first+1;
  const px=ganttPixels??(ganttZoom==='day'?42:ganttZoom==='week'?16:4),width=Math.max(600,days*px),unit=width/days;
  const x=day=>(day-first)*unit;const labels=[];
  for(let day=first;day<=last;day++){
   const date=new Date(day*86400000),show=ganttZoom==='day'||(ganttZoom==='week'?date.getUTCDay()===1:date.getUTCDate()===1)||day===first;
   if(show)labels.push(`<span class="gantt-date" style="left:${x(day)}px">${shortDate(isoDay(day))}${ganttZoom==='month'?'.'+date.getUTCFullYear():''}</span>`);
  }
  const rowY=id=>ordered.findIndex(i=>i.id===id)*48+24;
  const arrows=v.dependencies.map(dep=>{const a=ordered.find(i=>i.id===dep.predecessorId),b=ordered.find(i=>i.id===dep.successorId);if(!a||!b)return '';const ax=x(dayNumber(a.finish)+1),bx=x(dayNumber(b.start)),ay=rowY(a.id),by=rowY(b.id);return `<path d="M ${ax} ${ay} H ${ax+8} V ${by} H ${bx}" fill="none" stroke="#64748b" stroke-width="1.5" marker-end="url(#arrow)"><title>${escape(a.name+' → '+b.name+'; задержка '+dep.lagWorkingDays+' раб. дн.')}</title></path>`;}).join('');
  const chosen=ordered.find(i=>i.id===selectedWork);
  $('content').innerHTML=`<div class="card"><div class="section-heading"><div><h2>Сроки работ · ${escape(state.name)}</h2>${projectExecution()}<p class="muted">${shortDate(isoDay(first))} — ${shortDate(isoDay(last))} · ${ordered.length} элементов. ${editable()?'Для переноса перетащите полосу, для изменения длительности потяните за край.':'Нажмите на полосу, чтобы посмотреть даты работы.'}</p></div><label class="field">Масштаб<select id="gantt-zoom"><option value="day">Дни</option><option value="week">Недели</option><option value="month">Месяцы</option></select></label></div><label class="field gantt-range">Масштаб: ${px} пикс./день<input id="gantt-scale-slider" type="range" min="4" max="64" step="1" value="${px}"></label><p class="gantt-legend">Синяя полоса — работа · зелёная — задача Task Tracker · тёмная — группа работ · ◆ — веха · стрелка — зависимость «окончание → начало»</p><div class="scroll gantt-scroll" tabindex="0" aria-label="Диаграмма сроков с горизонтальной прокруткой"><div class="live-gantt" style="width:${260+width}px"><div class="gantt-heading">Работа</div><div class="gantt-scale" style="width:${width}px">${labels.join('')}</div>${ordered.map(i=>i.tracker?trackerGanttRow(i.tracker,first,last,unit):`<div class="gantt-name" style="padding-left:${12+i.depth*16}px" title="${escape(i.name)}">${escape(i.name)}<small>${executionSlot(i.logicalItemId,true)}<span>${workTypes[i.type]} · ${i.plannedHours} ч</span></small></div><div class="gantt-track" style="width:${width}px"><button class="gantt-bar ${i.type==='MILESTONE'?'milestone':ordered.some(c=>c.parentItemId===i.id)?'summary-bar':''}" data-gantt-work="${escape(i.id)}" style="left:${x(dayNumber(i.start))}px;width:${i.type==='MILESTONE'?Math.min(24,unit):Math.max(4,(dayNumber(i.finish)-dayNumber(i.start)+1)*unit)}px" aria-label="${escape(i.name)}: ${i.start} — ${i.finish}" title="${escape(i.name)} · ${i.start} — ${i.finish}">${editable()&&i.type!=='MILESTONE'?'<span class="gantt-handle left" data-resize="start" aria-hidden="true"></span>':''}<span class="gantt-bar-text">${i.type==='MILESTONE'?'◆':escape(i.name)}</span>${editable()&&i.type!=='MILESTONE'?'<span class="gantt-handle right" data-resize="finish" aria-hidden="true"></span>':''}</button></div>`).join('')}<svg class="gantt-links" width="${width}" height="${ordered.length*48}" style="left:260px"><defs><marker id="arrow" markerWidth="6" markerHeight="6" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="#64748b"/></marker></defs>${arrows}</svg></div></div><label class="field gantt-range">Прокрутка по времени<input id="gantt-scroll-slider" type="range" min="0" max="1000" value="0"></label><p class="muted">${editable()?'До сохранения вы увидите все изменения. Зависимые работы, периоды потребностей и даты назначений сдвигаются вместе; назначения требуют нового подтверждения ресурсов.':'Просмотр сроков без редактирования.'}</p><div id="gantt-drag-status" role="status" aria-live="polite"></div></div>${chosen?`<div class="card"><h2>${escape(chosen.name)}</h2>${hasExecution()?`<p>Исполнитель в Task Tracker · ${executionSlot(chosen.logicalItemId)}</p>`:''}<p>${workTypes[chosen.type]} · ${chosen.plannedHours} ч · ${chosen.start} — ${chosen.finish}</p>${editable()?`<div class="filter-grid"><label class="field">Начало<input id="gantt-start" type="date" value="${chosen.start}"></label><label class="field">Окончание<input id="gantt-finish" type="date" value="${chosen.finish}"></label></div><button class="primary" id="gantt-save">Проверить перенос</button><p class="muted">Сохранение синхронизирует декомпозицию, потребности, назначения и зависимые работы. Доступность сотрудников не переносится: её нужно подтвердить на новые даты.</p>`:draftHelp()}</div>`:''}`;
  $('gantt-zoom').value=ganttZoom;$('gantt-zoom').onchange=e=>{ganttZoom=e.target.value;ganttPixels=null;void ganttScreen()};
  $('gantt-scale-slider').onchange=e=>{ganttPixels=Number(e.target.value);void ganttScreen()};
  const scroll=document.querySelector('.gantt-scroll'),slider=$('gantt-scroll-slider');
  slider.oninput=()=>{scroll.scrollLeft=(scroll.scrollWidth-scroll.clientWidth)*Number(slider.value)/1000};
  scroll.onscroll=()=>{slider.value=scroll.scrollWidth===scroll.clientWidth?0:Math.round(scroll.scrollLeft/(scroll.scrollWidth-scroll.clientWidth)*1000)};
  bindGanttDragging(v,unit,first);
  addTeamRows(v,unit,first,width,labels,chosen);

  if($('gantt-save'))$('gantt-save').onclick=()=>previewMove(v,chosen,$('gantt-start').value,chosen.type==='MILESTONE'?$('gantt-start').value:$('gantt-finish').value);
 }catch(e){if(screen==='gantt'&&pid===projectId)$('content').innerHTML='<div class="card">Не удалось загрузить диаграмму: '+escape(actionAdvice(e))+'</div>';}
}


function bindGanttDragging(v,unit,first){
 for(const el of document.querySelectorAll('[data-gantt-work]')){
  const item=v.items.find(x=>x.id===el.dataset.ganttWork);let gesture=null,suppressClick=false;
  el.onclick=()=>{if(suppressClick){suppressClick=false;return}selectedWork=item.id;void ganttScreen()};
  if(!editable())continue;
  el.classList.add('draggable');
  el.onpointerdown=e=>{
   if(e.button!==0||pending)return;
   gesture={x:e.clientX,scroll:document.querySelector('.gantt-scroll').scrollLeft,edge:e.target.closest('[data-resize]')?.dataset.resize,start:dayNumber(item.start),finish:dayNumber(item.finish),moved:false};
   el.setPointerCapture(e.pointerId);e.preventDefault();
  };
  el.onpointermove=e=>{
   if(!gesture)return;
   const scroll=document.querySelector('.gantt-scroll');
   const delta=Math.round((e.clientX-gesture.x+scroll.scrollLeft-gesture.scroll)/unit);
   const g=gesture;g.moved=g.moved||Math.abs(e.clientX-g.x)>3;
   let start=g.start+(g.edge==='finish'?0:delta),finish=g.finish+(g.edge==='start'?0:delta);
   if(start>finish){if(g.edge==='start')start=finish;else finish=start;}
   if(item.type==='MILESTONE')finish=start;
   g.nextStart=start;g.nextFinish=finish;
   el.style.left=((start-first)*unit)+'px';el.style.width=(item.type==='MILESTONE'?Math.min(24,unit):Math.max(4,(finish-start+1)*unit))+'px';
   el.classList.add('dragging');$('gantt-drag-status').textContent=item.name+': '+isoDay(start)+' — '+isoDay(finish);
  };
  el.onpointerup=e=>{
   if(!gesture)return;const g=gesture;gesture=null;el.releasePointerCapture(e.pointerId);el.classList.remove('dragging');
   if(!g.moved)return;suppressClick=true;
   if(g.nextStart===g.start&&g.nextFinish===g.finish){void ganttScreen();return;}
   selectedWork=item.id;
   previewMove(v,item,isoDay(g.nextStart),isoDay(g.nextFinish));
  };
  el.onpointercancel=()=>{gesture=null;suppressClick=true;void ganttScreen()};
  el.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key)||pending)return;e.preventDefault();const delta=e.key==='ArrowRight'?1:-1;selectedWork=item.id;previewMove(v,item,isoDay(dayNumber(item.start)+delta),isoDay(dayNumber(item.finish)+delta));};
 }
}

start().catch(e=>{$('main').innerHTML='<div class="card"><h1>Не удалось загрузить рабочее пространство</h1><p>'+escape(actionAdvice(e))+'</p></div>'});
