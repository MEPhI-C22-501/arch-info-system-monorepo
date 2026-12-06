const C={ink:'#16263E',muted:'#50617A',blue:'#225CB5',bg:'#F7F9FC',line:'#D9E1EC',white:'#FFFFFF',amber:'#9C590D'};
function screenshot(s,path,{position,alt}){s.elements.push({type:'image',path,position,alt});}
const root='https://github.com/MEPhI-C22-501/arch-info-system-monorepo';
const src=p=>`${root}/blob/codex/planning-system-integration-followup/${p}`;
function text(s,value,x,y,w,h,size=26,color=C.ink,bold=false){
  s.elements.push({type:'text',value,x,y,w,h,size,color,bold});
}
function slide(p,title,source=''){
  const s={background:C.bg,elements:[]};p.slides.push(s);
  diagramHeader(s,title,source,p.slides.length);return s;
}
function table(s,headers,rows,opts={}){
  s.elements.push({type:'table',values:[headers,...rows],y:opts.y??175,h:opts.h??390,widths:opts.widths,size:opts.font??23});
}
function notes(s,body,paths=[]){s.notes={body,sources:paths.map(src)};}
export async function overview({presentation:p}){
let s=slide(p,'Назначение и пользователи','ТЗ и Vision Planning System, редакция 1.0');
text(s,'План проектов с учётом сроков, трудоёмкости и доступности',64,150,1152,90,30,C.blue,true);
table(s,['Пользователь','Основное решение'],[
['Руководитель портфеля','Приоритеты проектов, утверждение и активация плана'],
['Планировщик и руководитель проекта','Структура работ, календарь и перепланирование'],
['Ресурсный руководитель','Доступность сотрудников и подтверждение назначений'],
['Участник команды и администратор','Участник: свой календарь. Администратор: сопровождение']
],{y:270,h:330,widths:[420,732]});
notes(s,'Цель продукта — согласованный реализуемый план. Фактическое исполнение задач ведёт Task Tracker. В системе шесть бизнес-ролей, в таблице близкие обязанности сгруппированы. Администратор не получает право редактирования бизнес-плана автоматически.',['planning-system/docs/vision.md','planning-system/docs/technical-specification.md','planning-system/docs/070.role-matrix.md']);

s=slide(p,'Границы ответственности','ADR-017 и межсервисные адаптеры');
table(s,['Мастер данных','Что хранит и передаёт'],[
['Planning System','Проекты, плановая структура, сроки, назначения и версии'],
['Task Tracker','Операционные задачи, статусы, итерации и фактические часы'],
['Reference Manager','Сотрудники, кадровые назначения, отсутствия, роли и грейды'],
['Reports','Аналитические проекции и пакетные выгрузки'],
['Инфраструктура','Keycloak, PostgreSQL, Kafka и S3-совместимое хранилище']
],{h:400,widths:[355,797]});
text(s,'Календари, нормы и плановая доступность относятся к Planning System',64,590,1152,45,24,C.blue,true);
notes(s,'PS — мастер проекта и плановых эпиков. В TT эти объекты являются проекциями. Пользователь вводит факт в TT. RM не поставляет рабочий календарь и не задаёт доступность планировщика автоматически.',['planning-system/docs/145.architecture-decisions.md','planning-system/server/worker.py','planning-system/server/reference_manager.py']);

s=slide(p,'Архитектура исполняемой версии','ADR-015/016, server/, migrations/, compose.modules.yaml');
table(s,['Слой','Текущая реализация'],[
['Интерфейс','12 экранов на HTML, CSS и JavaScript'],
['API и бизнес-правила','Python, FastAPI, Uvicorn, SQLAlchemy'],
['Хранение','PostgreSQL: JSONB-снимки, редакции, аудит и идемпотентность'],
['Worker','Публикация планов, опрос факта TT, кадровый кэш и outbox'],
['Внешние границы','OIDC/JWT, REST, Kafka PlanActivated, S3 и ETL Reports']
],{h:390,widths:[340,812]});
text(s,'Нормализованная модель из 24 таблиц описывает целевой дизайн',64,585,1152,45,24,C.amber,true);
notes(s,'Не следует представлять концептуальную ER-модель как текущую физическую схему. Реальный MVP хранит контрактные snapshots в records, отдельно request_results, audit и schema_versions. Обмен фактом TT — REST polling каждые 30 секунд. Kafka в текущем worker публикует PlanActivated.',['planning-system/development.md','planning-system/docs/145.architecture-decisions.md','planning-system/migrations/001-schema.sql','planning-system/server/worker.py']);

s=slide(p,'Требования и состояние реализации','Функциональный объём учебного стенда');
table(s,['Требования','Состояние на 6 декабря'],[
['FR-01–07: проекты, работы, ресурсы, Гант','Основные сценарии реализованы'],
['FR-08–09: сценарии и неизменяемые версии','Реализованы копирование, согласование и активация'],
['FR-10: единый прогноз','Факт и ETC дают стоимость, подтверждённые слоты дают оценку даты'],
['FR-11–12: план и факт Task Tracker','REST-адаптеры и опрос факта включены в общем демо'],
['FR-13–15: файлы, уведомления, отчёты','Файлы и Reports есть. Внешняя доставка уведомлений не завершена']
],{h:440,widths:[535,617],font:22.7});
notes(s,'В ТЗ 15 функциональных требований. Эта таблица группирует их для доклада и не подменяет приёмочную матрицу. Значение 17 covered / 28 partial в документе 095 характеризует документальную трассировку 45 требований и не является процентом готовности приложения.',['planning-system/docs/technical-specification.md','planning-system/docs/095.requirements-check.md','planning-system/server/app.py','planning-system/server/worker.py']);

s=slide(p,'Что изменилось в Planning System','Самостоятельное демо и общий Compose проверяют разные сценарии');
text(s,'Руководитель проекта переносит сроки своего черновика',64,178,1152,55,33,C.blue,true);
text(s,'Проверки охватывают область проекта, ETag, потребности и назначения. Утверждённая версия сохраняется.',64,241,1152,83,27);
text(s,'Чистый HR-стенд принимает плановую доступность',64,358,1152,55,33,C.blue,true);
text(s,'Планировщик назначает сотрудника из RM, ресурсный руководитель подтверждает мощность.',64,421,1152,75,27);
text(s,'Отзыв проекций и связь итераций с релизом',64,528,1152,60,31,C.blue,true);
text(s,'Task Tracker сохраняет историю, QA проверяет конкретную пару.',64,591,1152,55,26);
notes(s,'Стенд отдельных снимков использует mock TT. Схема общего Compose использует Keycloak, кадровый источник, TT, QA, Reports и инфраструктуру.',['compose.demo.yaml','planning-system/docs/integration-demo.md']);

s=slide(p,'Основной пользовательский процесс','План проходит согласование. Сценарий сохраняет активную версию');
const steps=[['01','Проект и черновик','Код проекта, руководитель, горизонт и структура работ'],['02','Ресурсы и календарь','Потребность, назначения, доступность и конфликты'],['03','Согласование и baseline','Ресурсное решение, утверждение и активация'],['04','Исполнение и изменения','Публикация в TT, факт, прогноз и новый сценарий']];
steps.forEach((v,i)=>{const y=175+i*114;text(s,v[0],64,y,70,53,34,C.blue,true);text(s,v[1],160,y,1056,45,29,C.ink,true);text(s,v[2],160,y+48,1056,48,25,C.muted);});
notes(s,'Статусы версии: DRAFT, ON_REVIEW, APPROVED, ACTIVE, SUPERSEDED. После утверждения содержимое неизменно. Изменения выполняются через копию и новый цикл согласования. Только одна версия проекта активна.',['planning-system/docs/050.entities.md','planning-system/server/app.py','planning-system/server/domain.py']);
return {count:p.slides.length};
}
export {C,src,text,slide,table,notes};

function node(s,label,x,y,w,h,core=false){const n={type:'node',label,x,y,w,h,core};s.elements.push(n);return n;}
function edge(s,a,b,from='right',to='left',both=false,kind='straight'){
  const anchor=(n,side)=>({left:[n.x,n.y+n.h/2],right:[n.x+n.w,n.y+n.h/2],
    top:[n.x+n.w/2,n.y],bottom:[n.x+n.w/2,n.y+n.h]})[side];
  const [x1,y1]=anchor(a,from),[x2,y2]=anchor(b,to);
  let between=[];
  if(kind==='elbow'){
    if(from==='bottom')between=[[x1,y1+34],[x2,y2+34]];
    else {const x=(x1+x2)/2;between=[[x,y1],[x,y2]];}
  }
  s.elements.push({type:'edge',points:[[x1,y1],...between,[x2,y2]],arrow:true,both});
}
function segment(s,x1,y1,x2,y2,arrow=false){s.elements.push({type:'edge',points:[[x1,y1],[x2,y2]],arrow});}
function diagramHeader(s,title,footer,page){text(s,title,64,43,1152,100,44,C.ink,true);text(s,footer,64,655,1090,45,16,C.muted);text(s,String(page).padStart(2,'0'),1175,668,45,26,17,C.muted);}

export async function diagrams({presentation:p}){
let s=p.slides[2];s.elements=[];diagramHeader(s,'Схема связей между подсистемами','PS хранит мастер-проект. Соседние модули ведут свои данные',3);
const ps=node(s,'Planning System\nПроекты и версии плана',475,300,330,100,true);
const rm=node(s,'Reference Manager\nКадровые данные',64,185,295,95);
const tt=node(s,'Task Tracker\nЗадачи и исполнение',921,185,295,95);
const qa=node(s,'QA\nРамки тестирования',64,495,295,95);
const rep=node(s,'Reports\nАналитика и ETL',921,495,295,95);
edge(s,rm,ps,'right','left',false,'elbow');edge(s,ps,tt,'right','left',true,'elbow');edge(s,ps,qa,'left','right',false,'elbow');edge(s,ps,rep,'right','left',false,'elbow');
text(s,'HR и НСИ',370,198,200,40,22,C.blue);
text(s,'План и факт',720,198,200,40,22,C.blue);
text(s,'Релизы и итерации',370,557,280,40,22,C.blue);
text(s,'Версии и прогноз',670,530,270,40,22,C.blue);
text(s,'Keycloak обеспечивает единый вход. S3 хранит файлы. Kafka доставляет PlanActivated.',64,606,1152,42,22,C.muted);
notes(s,'Направления стрелок показывают данные. RM передаёт HR. PS публикует план в TT и получает факт. QA читает release-context, Reports читает проекции и пакетные выгрузки. Привязка итерации использует текущие проекции работ TT.',['planning-system/server/worker.py','compose.modules.yaml','planning-system/docs/145.architecture-decisions.md']);

s=p.slides[3];s.elements=[];diagramHeader(s,'Архитектура исполняемой версии','Физическое хранение. JSONB-снимки и технические таблицы',4);
const web=node(s,'Браузер\n12 экранов HTML / JS',64,195,280,108);
const api=node(s,'FastAPI\nПрава и бизнес-правила',500,195,280,108,true);
const db=node(s,'PostgreSQL\nСнимки, редакции, аудит',936,195,280,108);
const w=node(s,'Python worker\nПовторы, polling и outbox',500,467,280,108,true);
const ex=node(s,'Внешние сервисы\nTT, RM и Kafka',936,467,280,108);
const kc=node(s,'Keycloak\nOIDC / JWT',64,467,280,108);
edge(s,web,api);edge(s,api,db);segment(s,640,385,640,467,true);segment(s,640,385,1076,385);segment(s,1076,385,1076,303,true);edge(s,w,ex,'right','left',true);edge(s,kc,api,'right','left',false,'elbow');
text(s,'REST',359,200,138,40,21,C.blue);
text(s,'SQLAlchemy',786,205,150,40,21,C.blue);
text(s,'Вход и роли',137,356,200,46,22,C.blue);
text(s,'Публикации и факт',790,413,160,52,21,C.blue);
text(s,'API и worker работают с одной базой. Клиент не меняет данные напрямую.',64,600,1152,44,24,C.ink);
notes(s,'Схема текущего исполняемого приложения. Сервер — Python/FastAPI/Uvicorn, хранение snapshots SQLAlchemy/psycopg, отдельный Python worker. Keycloak выдаёт JWT, сервер проверяет подпись и роли. S3-операции инициируются серверным компонентом вложений.',['planning-system/server/app.py','planning-system/server/storage.py','planning-system/server/worker.py','planning-system/docs/145.architecture-decisions.md']);

s=p.slides[6];s.elements=[];diagramHeader(s,'Жизненный цикл плана','Утверждённое содержимое неизменно. Исправление создаёт новую версию',7);
const draft=node(s,'DRAFT\nРедактирование',64,210,220,100);
const review=node(s,'ON_REVIEW\nСогласование',374,210,220,100);
const approved=node(s,'APPROVED\nУтверждён',684,210,220,100);
const active=node(s,'ACTIVE\nДействующий план',994,210,220,100,true);
edge(s,draft,review);edge(s,review,approved);edge(s,approved,active);
text(s,'Отправить',282,151,145,44,22,C.blue);text(s,'Утвердить',592,151,150,44,22,C.blue);text(s,'Активировать',902,151,200,44,22,C.blue);
const scen=node(s,'Новый DRAFT\nСценарий-копия',994,465,220,100);
edge(s,active,scen,'bottom','top');text(s,'Создать копию\nACTIVE сохраняется',773,355,310,78,23,C.blue);
edge(s,review,draft,'bottom','bottom',false,'elbow');text(s,'Возврат с причиной',120,354,360,45,23,C.blue);
text(s,'Планировщик готовит черновик. Ресурсный руководитель подтверждает назначения.',64,475,850,84,25);
text(s,'Владелец портфеля утверждает и активирует. При новой активации прежняя версия становится SUPERSEDED.',64,568,1152,70,25);
notes(s,'У схемы два цикла: возврат review в DRAFT и сценарий от ACTIVE. Новый DRAFT проходит тот же маршрут. Сценарий не меняет активную версию до завершения нового согласования и активации.',['planning-system/server/app.py','planning-system/docs/050.entities.md']);
return {count:p.slides.length};
}

export async function demos({presentation:p,input}){
const dir=input.directory;
let s;
if(input.start===undefined || (input.start<=0 && 0<input.end)){
s=slide(p,'Демонстрация 1. Портфель и проект','Локальный dev-запуск текущего кода. Все данные синтетические');
text(s,'Карточка проекта показывает код, статус, горизонт и текущую версию плана',64,150,1152,75,29,C.blue,true);
await screenshot(s,dir+'/demo-project-detail.png',{position:{left:64,top:245,width:1152,height:340},fit:'contain',alt:'Карточка проекта ERP в работающем Planning System'});
text(s,'Поиск и фильтры применяются к списку и Excel-выгрузке с учётом прав',64,594,1152,48,25);
notes(s,'Открыть портфель, найти ERP, перейти в карточку/декомпозицию. В проверке также созданы два отдельных проекта и подтверждена изоляция работ. Выгрузки проектов и назначений формируются сервером.',['planning-system/server/ui_features.py','planning-system/scripts/check-workflows.mjs']);

}
if(input.start===undefined || (input.start<=1 && 1<input.end)){
s=slide(p,'Демонстрация 2. Структура работ','Проект ERP, DRAFT V1. Планировщик');
text(s,'Релиз, эпик, работа и веха формируют дерево с общими датами и оценками',64,145,1152,70,29,C.blue,true);
await screenshot(s,dir+'/demo-structure-detail.png',{position:{left:64,top:235,width:1152,height:390},fit:'contain',alt:'Редактируемая структура работ ERP в Planning System'});
notes(s,'Трудоёмкость назначается листовой работе. Родительская сумма не должна удваивать оценку. Проверяются горизонт, иерархия, FS-связи, циклы и нулевая трудоёмкость вехи.',['planning-system/server/domain.py','planning-system/server/hour_budget.py']);

}
if(input.start===undefined || (input.start<=2 && 2<input.end)){
s=slide(p,'Демонстрация 3. Ресурсный конфликт','Назначение и доступность показаны на одном демонстрационном дне');
text(s,'6 ч назначено',64,170,350,65,41,C.ink,true);text(s,'4 ч доступно',460,170,360,65,41,C.ink,true);text(s,'2 ч перегрузка',870,170,350,65,39,C.amber,true);
await screenshot(s,dir+'/demo-conflict-detail.png',{position:{left:64,top:278,width:1152,height:245},fit:'contain',alt:'Сообщение приложения: назначено 6 ч, доступно 4 ч, перегрузка 2 ч'});
text(s,'В учебном маршруте R-04 меняет доступность до 6 ч и подтверждает назначение',64,553,1152,67,26);
notes(s,'Это перегрузка сотрудника на 2 часа. Дефицит покрытия потребности в этом наборе равен нулю, потому что назначены все 6 часов. Увеличение доступности — явная учебная предпосылка, а не автоматическое устранение реального дефицита. Подтверждение и согласование проверяют мощность на сервере.',['planning-system/server/domain.py','planning-system/server/runtime.py']);

}
if(input.start===undefined || (input.start<=3 && 3<input.end)){
s=slide(p,'Демонстрация 4. Календарь и Гант','Роль R-03 перенесла веху собственного сценария на 12 октября');
await screenshot(s,dir+'/demo-gantt-detail.png',{position:{left:64,top:185,width:1152,height:295},fit:'contain',alt:'Диаграмма Ганта проекта ERP с реальными датами'});
text(s,'Перенос сдвигает зависимые работы, потребности и назначения',64,506,1152,52,27,C.blue,true);
text(s,'После переноса назначения требуют нового подтверждения',64,573,1152,52,26,C.amber,true);
notes(s,'На экране работает чистая роль R-03. Отдельный браузерный маршрут проверяет перетаскивание, изменение масштаба и FS-сдвиг. PostgreSQL-тест проверяет связанные записи и запреты.',['planning-system/server/scheduling.py','planning-system/scripts/check-workflows.mjs','planning-system/tests/test_scheduling.py']);

}
if(input.start===undefined || (input.start<=4 && 4<input.end)){
s=slide(p,'Демонстрация 5. Утверждение baseline','После активации версия V1 сохраняется при перезагрузке страницы');
await screenshot(s,dir+'/demo-active-detail.png',{position:{left:64,top:190,width:1152,height:365},fit:'contain',alt:'Согласованная активная версия V1, ресурсы подтверждены'});
text(s,'ACTIVE: перегрузка 0 ч, дефицит 0 ч, ресурсы подтверждены',64,573,1152,53,28,C.blue,true);
notes(s,'Планировщик отправляет на review. Владелец портфеля утверждает, затем активирует. Утверждённое содержимое не редактируется. Публикация в TT — отдельная операция, локальный mock receipt не подтверждает настоящий Task Tracker.',['planning-system/server/app.py','planning-system/migrations/002-baseline-guard.sql']);

}
if(input.start===undefined || (input.start<=5 && 5<input.end)){
s=slide(p,'Демонстрация 6. Сценарий перепланирования','Сценарий V2 хранится отдельно от действующей baseline V1');
text(s,'Baseline: 9 октября. Сценарий: 12 октября. Изменение требует нового согласования',64,150,1152,75,29,C.blue,true);
await screenshot(s,dir+'/demo-scenario-detail.png',{position:{left:64,top:260,width:1152,height:370},fit:'contain',alt:'Сравнение baseline с вехой 9 октября и сценария V2 с вехой 12 октября'});
notes(s,'Показано копирование активной версии, изменение даты, сохранение исходной baseline и возврат новой версии с согласования с причиной. До активации V2 действующей остаётся V1.',['planning-system/server/app.py','planning-system/server/scheduling.py']);

}
if(input.start===undefined || (input.start<=6 && 6<input.end)){
s=slide(p,'Демонстрация 7. План-факт и прогноз','Контрольный пример: 12 ч факта, 8 ч ETC и ставка 1 000 RUB/ч');
await screenshot(s,dir+'/demo-forecast-detail.png',{position:{left:64,top:168,width:880,height:422},fit:'contain',alt:'Фактические часы 12, остаток 8, прогноз стоимости 20000 RUB, качество PARTIAL'});
text(s,'20 000 RUB',970,190,245,65,34,C.blue,true);
text(s,'(12 + 8) × 1 000',970,267,245,70,25);
text(s,'PARTIAL',970,382,245,60,31,C.amber,true);
text(s,'Для даты не хватает будущих слотов',970,458,245,118,25);
text(s,'Факт и ставка в этом примере заданы синтетическим seed',64,594,1152,44,23,C.muted);
notes(s,'Сервер пересчитал синтетические 12 ч факта, 8 ч ETC и ставку. По прошлому расписанию даты нет. Для публичной демонстрации нового плана используется будущая подтверждённая мощность.',['planning-system/server/domain.py','planning-system/server/app.py','planning-system/server/seed.py']);
}
return {count:p.slides.length};
}

export async function closing({presentation:p,input}){
let s=slide(p,'Жизненный цикл обмена с Task Tracker','Task Tracker сохраняет фактические часы и историю карточки');
const active=node(s,'ACTIVE\nВерсия N',64,220,236,104,true);
const tt=node(s,'Task Tracker\nПроекции работ',522,220,236,104);
const retired=node(s,'Отозвана\nИстория доступна',980,220,236,104);
edge(s,active,tt);edge(s,tt,retired);
text(s,'PUT с receipt',325,222,180,60,24,C.blue);
text(s,'DELETE с версией',770,186,195,65,24,C.blue);
const facts=node(s,'Planning System\nФакт по ревизии TT',522,455,236,104,true);
edge(s,tt,facts,'bottom','top');
text(s,'Абсолютный факт\nкаждые 30 с',778,355,360,68,24,C.blue);
text(s,'Повторы сохраняют одну проекцию. Снятые работы остаются в истории TT.',64,587,1152,55,26);
notes(s,'У одного подтверждённого исполнителя assigneeId берётся из кадрового account subject. Исчезновение по нескольким страницам не считается удалением.',['planning-system/server/worker.py','planning-system/docs/integration-agreements.md']);

if(input.composeScreenshot){
 s=slide(p,'Гант нового проекта на общем стенде','Снимок общего Compose из задания infra / demo');
 await screenshot(s,input.directory+'/demo-compose-detail.png',{position:{left:64,top:170,width:1152,height:445},fit:'contain',alt:'Гант нового проекта на общем Compose'});
}
if(input.composeForecastScreenshot){
 s=slide(p,'Прогноз по факту нового проекта','Task Tracker передал 2 ч. Планировщик добавил 6 ч остатка по ставке 1 000 RUB/ч');
 await screenshot(s,input.directory+'/demo-compose-forecast-detail.png',{position:{left:64,top:175,width:1152,height:400},fit:'contain',alt:'Расчёт Planning на факте из Task Tracker'});
 text(s,'Бюджет 5 000 RUB. Дата рассчитана по подтверждённым слотам.',64,587,1152,55,26,C.blue,true);
}

s=slide(p,'Защита данных и корректность','Сервер применяет проверки к UI, прямым вызовам и выгрузкам');
const guards=[
 ['Роли и область проекта','Чистая R-03 переносит свой черновик. Чужой проект скрывается с 404.'],
 ['Редакции и неизменяемость','If-Match защищает от устаревшей записи. PostgreSQL защищает утверждённые версии.'],
 ['Повторы и фактические часы','Монотонная ревизия TT сохраняет корректировку. Полный ответ позволяет отметить исчезновение.'],
 ['Сбой кадрового источника','Кэш сохраняет данные и получает STALE. Новые назначения ждут актуального снимка.'],
];
guards.forEach((v,i)=>{const y=165+i*116;text(s,v[0],64,y,1152,48,29,C.blue,true);text(s,v[1],64,y+51,1152,60,25);});

s=slide(p,'Результаты проверки','Код '+input.commit.slice(0,12)+'     '+input.date);
table(s,['Проверка','Результат и среда'],[
 ['Planning API и PostgreSQL',input.tests],
 ['Штатные сценарии Chromium',input.browser],
 ['Reports HTTP',input.reports],
 ['Planning Actions',input.planning],
 ['Общий стенд из пяти модулей',input.infra],
 ['Task Tracker и QA',input.neighbors],
],{h:445,widths:[375,777],font:23});
notes(s,'Протоколы и время прогона хранятся в artifacts/current-verification.json. Статус skip указывается отдельно.');

s=slide(p,'Правила прогноза','Расчёт использует явные входы и фиксирует недостающие данные');
table(s,['Выход','Правило'],[
 ['Стоимость',( 'Факт TT и введённый ETC умножаются на одну явную ставку. Ставка относится к версии. ')],
 ['Корректировка бюджета','Из прогноза вычитается неизменяемый денежный бюджет версии в той же валюте.'],
 ['Оценка даты','Будущие подтверждённые слоты в будни покрывают ETC. Сохраняется крайняя плановая дата, включая вехи.'],
 ['Качество PARTIAL','Недостаток мощности, ставки, бюджета или факта отображается в missingInputs.'],
],{y:177,h:350,widths:[330,822],font:23});
text(s,'Такой расчёт воспроизводим без доступа к зарплатам. Валютные пересчёты и оптимизация очередности выходят за пределы метода.',64,550,1152,80,24,C.blue);

s=slide(p,'Уведомления и эксплуатационная приёмка','FR-14 и требования общего окружения');
table(s,['Область','Решение и критерий'],[
 ['Канал FR-14','Электронная почта через общий Notification Service. Получатели определяются по Keycloak subject.'],
 ['Квитанция','NotificationDelivered связывает принятие письма шлюзом с notificationId. Тайм-аут сохраняет неизвестный исход.'],
 ['Инфраструктура','Провайдер отсутствует в Compose. Внешняя доставка остаётся открытой.'],
 ['Эксплуатация','Нужны нагрузочный профиль для 3 с/10 с, восстановление общего стенда и испытания отказов.'],
],{h:435,widths:[335,817],font:23});

s=slide(p,'Приложение. Повтор демонстрации','Команды выполняются из корня монорепозитория');
text(s,'Общий Compose с пятью модулями',64,174,1152,50,31,C.blue,true);
text(s,'docker compose -f compose.demo.yaml --profile modules up -d --build --wait --wait-timeout 600',64,240,1152,92,25);
text(s,'Planning 8085   Task Tracker 3000   RM 8084   QA 8091   Reports 8095',64,332,1152,55,24,C.muted);
text(s,'Изолированное демо Planning',64,445,1152,50,31,C.blue,true);
text(s,'docker compose -f planning-system/compose.yaml up --build',64,505,1152,55,25);
text(s,'http://localhost:8080    Demo-вход, синтетические данные и mock TT',64,567,1152,60,24,C.muted);

s=slide(p,'Приложение. Сквозной сценарий','Воспроизводимый маршрут в infra/scripts/check-demo.mjs');
table(s,['Этап','Что наблюдаем'],[
 ['Проект и Гант','Создание нового проекта, дерева и зависимости FS.'],
 ['Доступность и назначение','6 ч работы при 4 ч доступности. Подтверждение после изменения входа до 6 ч.'],
 ['Согласование и сценарий','Версия ACTIVE, попытка переноса отклонена. Копия хранится отдельно.'],
 ['Факт, прогноз и архив','Публикация в TT, расчёт даты и стоимости, retire с сохранением часов и истории.'],
 ['QA и Reports','Итерация связана с релизом. R-06 меняется после записи факта, CSV сохранён в MinIO.'],
],{h:440,widths:[360,792],font:23});

s=slide(p,'Приложение. Среды проверки','Локальные снимки интерфейса и сквозные проверки имеют собственные протоколы');
text(s,'Снимки интерфейса',64,174,1152,50,30,C.blue,true);
text(s,input.conditions,64,237,1152,105,26);
text(s,'Общий стенд в GitHub Actions',64,384,1152,50,30,C.blue,true);
text(s,input.fullDemo,64,447,1152,104,26);
text(s,'Эксплуатационная проверка и внешний Notification Service требуют отдельной приёмки.',64,578,1152,68,22,C.amber,true);

s=slide(p,'Источники','Ссылки на код закреплены на протестированном SHA');
text(s,input.commit,64,160,1152,45,24,C.muted);
const links=['Сценарий приёмки и методика прогноза','Архитектурные решения и физическая модель',
 'Исполняемый код и межсервисные адаптеры','Сквозной сценарий пяти модулей',
 'Planning System checks','Общий CI и результаты Compose'];
links.forEach((name,i)=>text(s,name,64,230+i*64,1152,50,25,C.blue));
return {count:p.slides.length};
}
