'use strict';
// Additive UI over the existing workspace; all mutations still go through scoped API.
let annualYear=Number(todayMSK().slice(0,4)),annualQuarter=false,annualMetric='hours',annualFilters={},annualTicket=0,annualDefault=false;
const MONTHS=['Янв','Фев','Мар','Апр','Май','Июн','Июл','Авг','Сен','Окт','Ноя','Дек'];
const pretty=n=>n==null?'нет данных':hourLabel(n);
pageGuides.annual=['Годовой обзор проектов, ресурсов и решений в разрешённых портфелях.','Выберите год и фильтры, раскройте проект или нажмите его название.','Проверьте качество данных; для изменения состава используйте черновик инициативы и согласование.'];
cards.annual=()=>'<p role="status">Загрузка годового плана…</p>';
const renderBeforeStrategic=render;
render=function(){
 if(!annualDefault&&state.identity){annualDefault=true;if(screen==='home'&&hasRole('R-01'))screen='annual'}
 renderBeforeStrategic();
 if(screen==='annual')void annualScreen();
 else if(['structure','scenarios','approval','gantt','exchange'].includes(screen))void changeTools();
 if(screen==='structure'&&plan&&editable())workEditor();
};
function openView(view,pid){if(pid)projectId=pid;screen=view;history.replaceState(null,'','#'+view);void refresh().catch(showProblem)}
let exchangeTimer, lastExchange, changeRequest=0;
function showTrackerExchange(data){
 const pub=data.publication;
 const types={PROJECT:'Проект',EPIC:'Эпик',TASK:'Задача',BUG:'Ошибка',SUBTASK:'Подзадача'};
 const rows=[...(data.containers||[]), ...data.tasks].map(t=>{
  const name=escape(t.title||t.workName||'Без названия');
  const label=t.taskId?`<a target="_blank" rel="noopener" href="${escape(location.protocol+'//'+location.hostname+':3000/work-items/'+encodeURIComponent(t.taskId))}">${name}</a>`:name;
  const person=t.taskId?(t.assigneeName||t.assigneeId||'Не назначен'):t.employeeId;
  return `<tr><td>${types[t.type]||'Задача'}${t.retired?' · отозвана':''}</td><td>${label}</td>
    <td>${escape(person||'—')}</td><td>${escape(t.status||(t.taskId?'—':'Ожидает обмена'))}</td>
    <td>${escape(t.priority||'—')}</td><td>${pretty(t.plannedHours)}</td><td>${pretty(t.actualHours)}</td>
    <td>${t.at?new Date(t.at).toLocaleString('ru-RU'):'—'}</td></tr>`;
 }).join('');
 const html=`<h2>Задачи и исполнители Task Tracker</h2>
  <p>Публикация: ${escape(pub?.status||'нет')} · попыток ${pub?.attempts||0} · ${escape(pub?.lastError||'без ошибок')}</p>
  <div class="scroll"><table><thead><tr><th>Тип</th><th>Название</th><th>Исполнитель</th><th>Статус</th><th>Приоритет</th><th>План</th><th>Факт</th><th>Изменено</th></tr></thead>
  <tbody>${rows||'<tr><td colspan="8">Ожидаем данные из Task Tracker</td></tr>'}</tbody></table></div>`;
 let panel=$('tracker-exchange');
 if(!panel){
  panel=document.createElement('section');panel.id='tracker-exchange';panel.className='card';$('content').append(panel);
 }
 if(html!==lastExchange||!panel.hasChildNodes()){
  const scroll=panel.querySelector('.scroll')?.scrollLeft||0;
  panel.innerHTML=html;panel.querySelector('.scroll').scrollLeft=scroll;lastExchange=html;
 }
}
async function changeTools(){
 clearTimeout(exchangeTimer);
 const request=++changeRequest;
 const current=screen,pid=projectId;
 try{
  const data=await api('/api/v1/projects/'+pid+(screen==='exchange'?'/synchronization':'/changes'));
  if(screen!==current||projectId!==pid||request!==changeRequest)return;
  if(current==='exchange'){
   showTrackerExchange(data);
   exchangeTimer=setTimeout(()=>{if(screen===current&&projectId===pid)void changeTools()},2000);
   return;
  }
  const el=document.createElement('section');el.className='card change-management';
  const counts=data.synchronization;
  el.innerHTML=`<h2>Управление изменениями</h2><p>Действующий план: ${data.activeVersion?'V'+data.activeVersion:'не активирован'}. ${data.draftId?'Есть черновик изменений.':'Черновика нет.'} До новой активации действует прежний план.</p><div class="actions">${data.activeVersion&&hasRole('R-02','R-03')?'<button id="open-changes" class="primary">'+(data.draftId?'Открыть изменения':'Внести изменения')+'</button>':''}${data.diff?'<button id="show-changes">Сравнить версии</button>':''}${data.draftId&&hasRole('R-02','R-03')?'<button id="discard-changes">Отменить изменения</button>':''}</div>${counts?`<p>Предварительная синхронизация: создать ${counts.created}; обновить ${counts.updated}; отозвать ${counts.retired}; без изменений ${counts.unchanged}.</p>`:''}${data.synchronizationError?`<p role="status">До отправки нужно исправить: ${escape(data.synchronizationError)}</p>`:''}<div id="change-detail" hidden>${data.diff?`<p>Завершение: ${escape(data.diff.finishBefore||'—')} → ${escape(data.diff.finishAfter||'—')}. Назначений добавлено ${data.diff.assignmentsAdded.length}, снято ${data.diff.assignmentsRemoved.length}.</p><table><thead><tr><th>Работа</th><th>Действие</th><th>Изменения</th></tr></thead><tbody>${data.diff.works.map(x=>`<tr><td>${escape(x.name)}</td><td>${{ADD:'Добавлена',RETIRE:'Отменена',UPDATE:'Изменена'}[x.operation]}</td><td>${escape(x.fields.join(', '))}${x.before&&x.after?`<br>${x.before.start}–${x.before.finish}, ${x.before.plannedHours} ч → ${x.after.start}–${x.after.finish}, ${x.after.plannedHours} ч`:''}</td></tr>`).join('')}</tbody></table>`:''}<details><summary>История версий и действий</summary>${data.versions.map(v=>`<p>V${v.versionNumber} · ${escape(v.status)} · ${escape(v.name)}</p>`).join('')}${data.history.map(h=>`<p>${escape(h.at)} · ${escape(h.action)}</p>`).join('')}</details></div>`;
  $('project-context').prepend(el);
  if($('show-changes'))$('show-changes').onclick=()=>$('change-detail').hidden=!$('change-detail').hidden;
  if($('open-changes'))$('open-changes').onclick=()=>void command(async()=>{await api('/api/v1/projects/'+pid+'/changes','POST',{});screen='structure';history.replaceState(null,'','#structure')});
  if($('discard-changes'))$('discard-changes').onclick=()=>confirmAction('Отменить изменения?','Черновик сохранится в истории. Действующий план не изменится.',()=>void command(async()=>{const v=await api('/api/v1/versions/'+data.draftId);await api('/api/v1/versions/'+v.id+'/discard','POST',{},v.revision)}));
 }catch(e){if(screen===current&&projectId===pid)toast(e.message)}
}
function workEditor(){
 const el=document.createElement('details');el.className='card';el.innerHTML=`<summary>Изменить или отменить работу</summary><p>Название и описание меняются в черновике. Для сроков используйте Гант, для трудоёмкости — потребности. Отмена убирает поддерево только из новой версии, история TT сохраняется.</p><label class="field">Элемент<select id="edit-item">${plan.items.map(i=>`<option value="${i.id}">${escape(i.name)}</option>`).join('')}</select></label><label class="field">Название<input id="edit-title" maxlength="120"></label><label class="field">Описание<textarea id="edit-description" maxlength="5000"></textarea></label><div class="actions"><button id="edit-save">Сохранить</button><button id="edit-retire">Отменить работу и дочерние элементы</button></div>`;
 $('content').append(el);const show=()=>{const x=plan.items.find(x=>x.id===$('edit-item').value);$('edit-title').value=x?.name||'';$('edit-description').value=x?.description||''};$('edit-item').onchange=show;show();
 $('edit-save').onclick=()=>void command(async()=>{const d=draft(),i=d.items.find(i=>i.id===$('edit-item').value);if(!i)throw Error('Выберите работу');i.name=$('edit-title').value.trim();const text=$('edit-description').value.trim();i.description=text;await saveDraft(d)});
 $('edit-retire').onclick=()=>confirmAction('Отменить работу?','Из черновика удалится выбранная ветвь с её потребностями и назначениями. Действующая версия и факт TT сохраняются.',()=>void command(async()=>{const d=draft(),ids=new Set([$('edit-item').value]);let n;do{n=ids.size;d.items.filter(i=>ids.has(i.parentItemId)).forEach(i=>ids.add(i.id))}while(n!==ids.size);const demands=new Set(d.demands.filter(x=>ids.has(x.planItemId)).map(x=>x.id));d.items=d.items.filter(x=>!ids.has(x.id));d.dependencies=d.dependencies.filter(x=>!ids.has(x.predecessorId)&&!ids.has(x.successorId));d.demands=d.demands.filter(x=>!demands.has(x.id));d.allocations=d.allocations.filter(x=>!demands.has(x.demandId));syncWorkHours(d);await saveDraft(d)}));
}
async function annualScreen(){
 const ticket=++annualTicket;
 try{
  const data=await api('/api/v1/annual-plan?'+new URLSearchParams({year:annualYear,...annualFilters}));if(screen!=='annual'||ticket!==annualTicket)return;
  const opts=(items,key,label,value)=>'<option value="">Все</option>'+items.map(x=>`<option value="${escape(x[key])}" ${x[key]===value?'selected':''}>${escape(x[label])}</option>`).join('');
  $('content').innerHTML=`<section class="card"><h2>Годовой план организации</h2><p>Обзор только выданных портфелей. Раскройте проект для релизов, нажмите название для подробностей. Пустое значение означает отсутствие подтверждённых данных.</p><div class="actions"><button id="year-prev">← Год</button><input id="annual-year" type="number" min="2000" max="2100" value="${annualYear}"><button id="year-next">Год →</button><button id="year-current">Текущий год</button><button id="annual-quarter">${annualQuarter?'По месяцам':'По кварталам'}</button><select id="annual-metric"><option value="hours">Человеко-часы</option><option value="projects">Количество проектов</option><option value="progress">Выполнение по трудозатратам</option><option value="money">Финансы (при наличии)</option></select></div><div class="filter-grid"><label class="field">Портфель<select id="annual-portfolio">${opts(data.portfolios,'id','name',annualFilters.portfolioId)}</select></label><label class="field">Подразделение<select id="annual-unit">${opts(data.units,'id','name',annualFilters.unit)}</select></label><label class="field">Руководитель<select id="annual-manager">${opts([...new Map(data.projects.map(p=>[p.manager,p])).values()],'manager','managerName',annualFilters.manager)}</select></label><label class="field">Статус<select id="annual-status">${options(projectStatusLabels,annualFilters.status,'Все')}</select></label></div><p>Срез сформирован ${escape(data.dataAsOf)}. Факт и прогноз имеют собственную актуальность.</p></section><section class="card"><h2>Календарь проектов: ${annualYear}</h2><p class="annual-legend">Серый — baseline, синий — текущий план, зелёный — доля фактических часов, оранжевая метка — прогноз. Красная линия — сегодня.</p><div class="annual-scroll"><div class="annual-head"><b>Проект</b><div class="annual-axis">${(annualQuarter?['I квартал','II квартал','III квартал','IV квартал']:MONTHS).map(m=>`<span>${m}</span>`).join('')}</div></div>${annualProjectGroups(data)||'<p>В этом году нет проектов по фильтрам.</p>'}</div></section><section class="card"><h2>План, факт и мощность по месяцам</h2><div id="annual-chart"></div><h3>Накопительный план и факт</h3><div id="annual-cumulative"></div></section><section class="card"><h2>Подразделения × месяцы</h2><p>Цвет по назначено/мощность: до 80% — резерв, 80–100% — высокая загрузка, выше 100% — перегрузка. Факт без дневной разбивки не распределяется по месяцам.</p><div class="scroll"><table><thead><tr><th>Подразделение</th>${MONTHS.map(m=>'<th>'+m+'</th>').join('')}</tr></thead><tbody>${data.units.map((u,j)=>`<tr><th>${escape(u.name)}</th>${u.months.map((m,i)=>`<td><button class="heat ${m.loadPercent>100?'over':m.loadPercent>=80?'busy':''}" data-heat="${j},${i}">${pretty(m.planned)} / ${pretty(m.capacity)}<small>${m.loadPercent==null?'нет нормы':m.loadPercent+'%'}</small></button></td>`).join('')}</tr>`).join('')}</tbody></table></div><div id="heat-detail"></div></section><section class="card"><h2>Решения и контрольные точки</h2><div class="actions">${Object.entries(data.projects.reduce((a,p)=>(a[p.status]=(a[p.status]||0)+1,a),{})).map(([k,n])=>`<span class="badge">${escape(projectStatusLabels[k]||k)} ${n}</span>`).join('')}</div>${data.projects.filter(p=>p.deficit||p.delayDays>0||p.planStatus==='ON_REVIEW').map(p=>`<p><button data-annual-project="${p.id}">${escape(p.code+' · '+p.name)}</button> Дефицит ${p.deficit} ч; отклонение ${p.delayDays??'нет прогноза'} дн.; ${escape(p.planStatus)}</p>`).join('')||'<p>По доступным данным блокирующие решения не найдены.</p>'}${data.projects.flatMap(p=>p.milestones.filter(m=>m.finish>=data.today).map(m=>({p,m}))).sort((a,b)=>a.m.finish.localeCompare(b.m.finish)).slice(0,8).map(({p,m})=>`<p>${m.finish} · ${escape(p.code)} · ${escape(m.name)}</p>`).join('')}</section><section class="card"><details><summary>Создать годовую инициативу</summary><p>Создаётся отдельный черновик с укрупнённым релизом и потребностью. До детализации и согласования задачи в TT не отправляются.</p><div id="initiative-form">Загрузка справочников…</div></details><details><summary>Методика показателей</summary>${Object.entries(data.methodology).map(([k,v])=>'<p><b>'+escape(k)+'</b>: '+escape(v)+'</p>').join('')}</details></section><aside id="annual-detail" class="annual-detail" hidden></aside>`;
  const redraw=()=>void annualScreen();$('annual-metric').value=annualMetric;$('annual-metric').onchange=e=>{annualMetric=e.target.value;drawAnnualCharts(data)};
  $('year-prev').onclick=()=>{annualYear--;redraw()};$('year-next').onclick=()=>{annualYear++;redraw()};$('year-current').onclick=()=>{annualYear=+todayMSK().slice(0,4);redraw()};$('annual-year').onchange=e=>{annualYear=+e.target.value;redraw()};$('annual-quarter').onclick=()=>{annualQuarter=!annualQuarter;redraw()};
  for(const [id,k]of[['annual-portfolio','portfolioId'],['annual-unit','unit'],['annual-manager','manager'],['annual-status','status']])$(id).onchange=e=>{annualFilters[k]=e.target.value;redraw()};
  document.querySelectorAll('[data-annual-project]').forEach(b=>b.onclick=()=>{const p=data.projects.find(p=>p.id===b.dataset.annualProject);$('annual-detail').hidden=false;$('annual-detail').innerHTML=`<button id="annual-close">Закрыть</button><h2>${escape(p.name)}</h2><p>${escape(p.managerName)}</p><p>План ${pretty(p.planned)} ч; факт ${pretty(p.actual)} ч; назначено ${pretty(p.assigned)} ч; дефицит ${pretty(p.deficit)} ч.</p><p>Первоначальный срок ${p.baselineFinish||'—'}; текущий ${p.finish}; прогноз ${p.forecastFinish||'нет данных'} (${p.forecastQuality}).</p><p>Выполнение по часам ${pretty(p.progress)}%.</p>${p.cost!=null?`<p>Прогноз стоимости ${pretty(p.cost)} ${escape(p.currency||'')}</p>`:''}<button id="annual-open">Открыть проект</button>`;$('annual-close').onclick=()=>$('annual-detail').hidden=true;$('annual-open').onclick=()=>openView('gantt',p.id)});
  document.querySelectorAll('[data-heat]').forEach(b=>b.onclick=()=>{const[j,i]=b.dataset.heat.split(',').map(Number),u=data.units[j],m=u.months[i];$('heat-detail').innerHTML=`<h3>${escape(u.name)} / ${MONTHS[i]}</h3><p>Назначено ${m.planned} ч; мощность ${m.capacity} ч; резерв ${m.reserve} ч; факт ${pretty(m.actual)}.</p><p>Сотрудники: ${escape(m.employees.join(', '))}</p><p>Проекты: ${escape(m.projects.map(id=>data.projects.find(p=>p.id===id)?.name||id).join(', '))}</p>`});
  drawAnnualCharts(data);void initiativeForm(data,ticket);
 }catch(e){if(screen==='annual')$('content').innerHTML='<p role="alert">Не удалось получить годовой план: '+escape(e.message)+'</p>'}
}
function annualProjectGroups(data){
 let result='';for(const port of data.portfolios){const projects=data.projects.filter(p=>p.portfolioId===port.id);if(!projects.length)continue;result+='<h3>'+escape(port.name)+'</h3>';const ids=[...new Set(projects.map(p=>p.programId))];for(const id of ids){const program=data.programs.find(x=>x.id===id);if(program)result+='<h4>'+escape(program.name)+'</h4>';result+=projects.filter(p=>p.programId===id).map(annualProjectRow).join('')}}return result;
}
function annualProjectRow(p){
 const start=annualYear+'-01-01',end=annualYear+'-12-31',days=dayNumber(end)-dayNumber(start)+1;
 const pos=d=>Math.max(0,Math.min(100,(dayNumber(d)-dayNumber(start))*100/days));const bar=(a,b,cls)=>a&&b?`<span class="annual-bar ${cls}" style="left:${pos(a)}%;width:${Math.max(.5,pos(b)-pos(a)+100/days)}%"></span>`:'';
 const line=todayMSK().slice(0,4)===String(annualYear)?`<i class="annual-today" style="left:${pos(todayMSK())}%"></i>`:'';
 return `<details class="annual-project"><summary><button data-annual-project="${p.id}">${escape(p.code+' · '+p.name)}</button><div class="annual-track">${bar(p.baselineStart,p.baselineFinish,'baseline')}${bar(p.start,p.finish,'current')}${p.progress!=null?bar(p.start,isoDay(dayNumber(p.start)+Math.round((dayNumber(p.finish)-dayNumber(p.start))*p.progress/100)),'actual'):''}${p.forecastFinish?`<i class="annual-forecast" style="left:${pos(p.forecastFinish)}%">◆</i>`:''}${line}</div></summary>${p.levels.map(i=>`<div class="annual-child"><span>${escape(i.type+' · '+i.name)}</span><div class="annual-track">${bar(i.start,i.finish,'current')}${line}</div></div>`).join('')}${p.milestones.map(i=>`<div class="annual-child"><span>◆ ${escape(i.name)}</span><div class="annual-track"><i class="annual-forecast" style="left:${pos(i.finish)}%">◆</i>${line}</div></div>`).join('')}</details>`;
}
function drawAnnualCharts(data){
 const width=960,height=220,max=Math.max(1,...data.months.flatMap(m=>[m.planned,m.actual||0,m.capacity,m.forecast||0]));
 if(annualMetric==='money'){$('annual-chart').innerHTML='<p>Достоверные денежные прогнозы по проектам без сложения разных валют:</p>'+data.projects.map(p=>`<p>${escape(p.code)}: ${p.cost==null?'нет данных':pretty(p.cost)+' '+escape(p.currency||'')}</p>`).join('');$('annual-cumulative').innerHTML='<p>Месячной финансовой разбивки нет; распределение денег по месяцам не выдумывается.</p>';return}
 if(annualMetric==='progress'){$('annual-chart').innerHTML=data.projects.map(p=>`<p>${escape(p.code)} ${pretty(p.progress)}%</p><progress max="100" value="${p.progress||0}"></progress>`).join('');$('annual-cumulative').innerHTML='<p>Проценты разных проектов не суммируются.</p>';return}
 const values=data.months.map(m=>annualMetric==='projects'?{...m,planned:m.projectCount,actual:null,capacity:0}:m),peak=annualMetric==='projects'?Math.max(1,...values.map(m=>m.planned)):max;
 $('annual-chart').innerHTML='<p>Синий — план, зелёный — факт, серый — мощность, оранжевый — прогноз остатка. Прочерк — нет датированного факта. Будущие месяцы не имеют факта.</p><svg role="img" aria-label="Помесячный план, факт и мощность" viewBox="0 0 960 240">'+values.map((m,i)=>{const x=i*80+7;return ['capacity','planned','actual','forecast'].map((k,j)=>m[k]==null?'':`<rect x="${x+j*17}" y="${200-m[k]/peak*170}" width="15" height="${m[k]/peak*170}" fill="${['#a8b6c8','#315ee8','#258367','#ed7816'][j]}"><title>${MONTHS[i]} ${k}: ${m[k]}</title></rect>`).join('')+`<text x="${x}" y="225" font-size="13">${MONTHS[i]}</text>`}).join('')+'</svg><div class="scroll"><table><tr><th>Месяц</th>'+values.map(m=>'<th>'+MONTHS[m.month-1]+'</th>').join('')+'</tr>'+['planned','actual','capacity','forecast'].map(k=>'<tr><th>'+({planned:'План',actual:'Факт',capacity:'Мощность',forecast:'Прогноз остатка'}[k])+'</th>'+values.map(m=>'<td>'+pretty(m[k])+'</td>').join('')+'</tr>').join('')+'</table></div>';
 let sum=0;const planPoints=values.map((m,i)=>{sum+=m.planned;return [i*80+25,sum]});const peakSum=Math.max(1,sum);let actual=0;
 const actualPoints=values.flatMap((m,i)=>{if(m.actual==null)return [];actual+=m.actual;return [[i*80+25,actual]]});
 const points=xs=>xs.map(([x,y])=>x+','+(200-y/peakSum*170)).join(' ');
 $('annual-cumulative').innerHTML=`<svg role="img" aria-label="Накопительный план и датированный факт" viewBox="0 0 960 220"><polyline points="${points(planPoints)}" fill="none" stroke="#315ee8" stroke-width="3"/><polyline points="${points(actualPoints)}" fill="none" stroke="#258367" stroke-width="3"/></svg>`;
}
async function initiativeForm(data,ticket){
 try{const port=annualFilters.portfolioId||data.portfolios[0]?.id;if(!port)return;const choices=await api('/api/v1/planning-options?portfolioId='+encodeURIComponent(port));if(ticket!==annualTicket||screen!=='annual')return;
 const select=(id,rows)=>`<select id="${id}">${rows.map(x=>`<option value="${escape(x.id)}">${escape(x.name)}</option>`).join('')}</select>`;
 $('initiative-form').innerHTML=`<div class="filter-grid"><label class="field">Портфель${select('initiative-port',data.portfolios)}</label><label class="field">Код<input id="initiative-code" maxlength="40"></label><label class="field">Название<input id="initiative-name" maxlength="120"></label><label class="field">Ключевой результат<input id="initiative-goal" maxlength="500"></label><label class="field">Руководитель${select('initiative-manager',choices.managers)}</label><label class="field">Начало<input type="date" id="initiative-start" value="${annualYear}-01-01"></label><label class="field">Окончание<input type="date" id="initiative-finish" value="${annualYear}-12-31"></label><label class="field">Специализация${select('initiative-role',choices.specialties)}</label><label class="field">Грейд${select('initiative-grade',choices.grades)}</label><label class="field">Оценка часов<input type="number" min="1" id="initiative-hours" value="40"></label><label class="field">Приоритет (1–100)<input type="number" min="1" max="100" id="initiative-priority" value="1"></label></div><button id="initiative-create">Создать инициативу</button>`;
 $('initiative-port').value=port;$('initiative-port').onchange=async()=>{try{const next=await api('/api/v1/planning-options?portfolioId='+encodeURIComponent($('initiative-port').value));$('initiative-manager').innerHTML=next.managers.map(x=>`<option value="${escape(x.id)}">${escape(x.name)}</option>`).join('')}catch(e){showProblem(e)}};
 $('initiative-create').onclick=async()=>{try{const result=await api('/api/v1/annual-plan/initiatives','POST',{portfolioId:$('initiative-port').value,code:$('initiative-code').value.trim(),name:$('initiative-name').value.trim(),goal:$('initiative-goal').value.trim(),managerSubject:$('initiative-manager').value,start:$('initiative-start').value,finish:$('initiative-finish').value,roleCode:$('initiative-role').value,gradeCode:$('initiative-grade').value,hours:Number($('initiative-hours').value),priority:Number($('initiative-priority').value)});toast('Создан черновик. Руководитель проекта может приступить к детализации.');void annualScreen()}catch(e){showProblem(e)}};
 }catch(e){if($('initiative-form'))$('initiative-form').textContent=e.message}
}
const assignmentsBeforeChanges=assignmentScreen;
assignmentScreen=async function(){
 await assignmentsBeforeChanges();if(screen!=='resources'||!editable())return;
 const pid=projectId;
 try{
  const [list,res]=await Promise.all([api('/api/v1/assignments?projectId='+pid),api('/api/v1/resource-options?projectId='+pid)]);
  if(screen!=='resources'||pid!==projectId)return;
  const rows=list.items.filter(x=>x.status!=='CANCELLED');if(!rows.length)return;
  const box=document.createElement('details');box.className='card';box.innerHTML=`<summary>Изменить распределение часов</summary><p>Изменение сотрудника, даты или часов снимает подтверждение только изменённого назначения. Для передачи остатка после начала работы прежняя задача и её факт остаются в TT.</p><div class="filter-grid"><label class="field">Назначение<select id="allocation-edit">${rows.map(x=>`<option value="${x.id}">${escape((x.workName||x.demandId)+' · '+x.employeeName+' · '+x.date)}</option>`).join('')}</select></label><label class="field">Сотрудник<select id="allocation-person">${res.employees.map(x=>`<option value="${escape(x.id)}">${escape(x.name)}</option>`).join('')}</select></label><label class="field">Дата<input type="date" id="allocation-day"></label><label class="field">Часы<input type="number" min="0.01" step="0.01" id="allocation-hours"></label></div><button id="allocation-save">Сохранить назначение</button>`;$('content').append(box);
  const fill=()=>{const x=rows.find(x=>x.id===$('allocation-edit').value);$('allocation-person').value=x.employeeId;$('allocation-day').value=x.date;$('allocation-hours').value=x.hours};$('allocation-edit').onchange=fill;fill();
  $('allocation-save').onclick=()=>void command(async()=>{const x=rows.find(x=>x.id===$('allocation-edit').value);await api('/api/v1/versions/'+res.versionId+'/assignments/'+x.id,'PATCH',{demandId:x.demandId,employeeId:$('allocation-person').value,date:$('allocation-day').value,hours:Number($('allocation-hours').value)},res.revision)});
 }catch(e){if(screen==='resources')toast(e.message)}
};
