'use strict';
let accessMode='', inspectTable='records', inspectKind='', inspectPage=1, inspection=0;
function adminControls(){
 const enabled=!!state.identity?.superadmin;
 $('access-label').hidden=$('inspect').hidden=!enabled;
 const panel=$('db-panel');
 if(!enabled){
  inspection++;panel.hidden=true;$('db-list').replaceChildren();return;
 }
 const select=$('access');
 if(!select.options.length)for(const option of $('role').options){
  if(option.value!=='R-07')select.add(new Option(option.text.replace('Планировщик','Лид · планировщик'),option.value));
 }
 select.value=state.role;
 select.onchange=async()=>{
  if(pending){select.value=state.role;toast('Дождитесь сохранения изменений.');return}
  const prior=accessMode;
  select.disabled=true;accessMode=select.value;
  contextRequest++;overviewRequest++;memberId=null;selectedWork=null;
  screen='home';history.replaceState(null,'','#home');
  try{await refresh()}catch(e){accessMode=prior;select.value=state.role;showProblem(e)}
  finally{select.disabled=false}
 };
 $('inspect').onclick=()=>{panel.hidden=!panel.hidden;if(!panel.hidden)inspectRows()};
 $('db-close').onclick=()=>{panel.hidden=true;$('inspect').focus()};
 $('db-refresh').onclick=inspectRows;
 if(!panel.hidden)void inspectRows();
}
async function inspectRows(){
 const ticket=++inspection,box=$('db-list');
 const expanded=new Set([...box.querySelectorAll('details[open]')].map(x=>x.dataset.key));
 box.textContent='Загрузка…';
 try{
  const data=await api('/api/v1/inspector?'+new URLSearchParams({table:inspectTable,kind:inspectKind,page:inspectPage}));
  if(ticket!==inspection||!state.identity.superadmin)return;
  const choices=(xs,v)=>xs.map(x=>'<option '+(x===v?'selected':'')+'>'+escape(x)+'</option>').join('');
  box.innerHTML='<label>Таблица <select id="db-table">'+choices(data.tables,inspectTable)+'</select></label> '+
   (inspectTable==='records'?'<label>Тип <select id="db-kind"><option value="">Все</option>'+choices(data.kinds,inspectKind)+'</select></label>':'')+
   '<p>Записей '+data.total+' · Страница '+inspectPage+' · '+new Date().toLocaleTimeString('ru-RU')+'</p>'+
   '<div class="actions">'+(inspectPage>1?'<button id="db-prev">Назад</button>':'')+(data.total>inspectPage*20?'<button id="db-next">Далее</button>':'')+'</div>'+
   data.rows.map(r=>{
    const key=escape([inspectTable,r.kind,r.id||r.version].join('/'));
    return '<details data-key="'+key+'" '+(expanded.has([inspectTable,r.kind,r.id||r.version].join('/'))?'open':'')+'><summary>'+escape([r.kind||r.action||r.status||'Схема',r.data?.name||r.data?.date||r.occurred_at,r.id||r.version,r.revision?'ред. '+r.revision:''].filter(Boolean).join(' · '))+'</summary><pre>'+escape(JSON.stringify(r,null,2))+'</pre></details>'
   }).join('');
  $('db-table').onchange=e=>{inspectTable=e.target.value;inspectKind='';inspectPage=1;inspectRows()};
  if($('db-kind'))$('db-kind').onchange=e=>{inspectKind=e.target.value;inspectPage=1;inspectRows()};
  if($('db-next'))$('db-next').onclick=()=>{inspectPage++;inspectRows()};
  if($('db-prev'))$('db-prev').onclick=()=>{inspectPage--;inspectRows()};
 }catch(e){if(ticket===inspection)box.textContent=actionAdvice(e)}
}
