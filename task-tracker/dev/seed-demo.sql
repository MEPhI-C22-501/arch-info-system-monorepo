-- Локальные демо-данные. Запуск из task-tracker/:
-- docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U task_tracker -d task_tracker < dev/seed-demo.sql
-- Стабильные ID предотвращают дубли при повторном запуске; существующие записи не перезаписываются.
BEGIN;
CREATE FUNCTION pg_temp.demo_id(kind text, n integer) RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$ SELECT md5('task-tracker-demo-v1:' || kind || ':' || n)::uuid $$;
CREATE FUNCTION pg_temp.demo_user(name text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE name WHEN 'member' THEN '11111111-1111-1111-1111-111111111111' WHEN 'lead' THEN '22222222-2222-2222-2222-222222222222' END $$;
CREATE TEMP TABLE demo_items(n integer, type text, title text, parent integer, status integer, priority integer, assignee text, hours numeric, start_offset integer, due_offset integer, description text) ON COMMIT DROP;
INSERT INTO demo_items VALUES
('1','PROJECT','Командный портал — демо',NULL,'102','202','lead',NULL,'-28','21','Демонстрационные данные. Цель: единый портал для планирования работы команды. Показываем бэклог, канбан, декомпозицию, обсуждения и план-факт.'),
('2','EPIC','Авторизация и доступ','1','104','202','lead',NULL,'-28','-14','Демонстрационные данные. Объединяет работы одного направления. Оценка и затраты рассчитываются по дочерним задачам.'),
('3','EPIC','Задачи и командная работа','1','102','202','lead',NULL,'-13','0','Демонстрационные данные. Объединяет работы одного направления. Оценка и затраты рассчитываются по дочерним задачам.'),
('4','EPIC','Отчётность и интеграции','1','101','203','lead',NULL,'1','21','Демонстрационные данные. Объединяет работы одного направления. Оценка и затраты рассчитываются по дочерним задачам.'),
('5','TASK','Настроить вход через Keycloak','2','104','202','member','8','-28','-21','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('6','TASK','Добавить роли и проверку прав','2','104','202','lead','12','-27','-18','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('7','BUG','Исправить выход при истечении сессии','2','104','201','member','4','-21','-15','Демонстрационные данные. Шаги: открыть портал, выполнить сценарий и обновить страницу. Ожидается сохранение состояния. Исправление проверить в Chromium и Firefox.'),
('8','TASK','Подготовить инструкцию для команды','2','104','204','lead','4','-20','-14','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('9','TASK','Карточка задачи и редактирование','3','102','202','member',NULL,'-13','0','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('10','SUBTASK','Форма редактирования и валидация дат','9','104','202','member','6','-13','-7','Демонстрационные данные. Часть реализации карточки задачи. После проверки результата перевести в статус «Завершена».'),
('11','SUBTASK','Комментарии и история изменений','9','103','203','member','8','-10','-1','Демонстрационные данные. Часть реализации карточки задачи. После проверки результата перевести в статус «Завершена».'),
('12','SUBTASK','Загрузка вложений в карточку','9','102','203','member','6','-7','0','Демонстрационные данные. Часть реализации карточки задачи. После проверки результата перевести в статус «Завершена».'),
('13','TASK','Канбан-доска с фильтрами','3','102','202','lead','12','-10','0','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('14','BUG','Фильтр исполнителя сбрасывается после обновления','3','102','202','member','4','-5','-2','Демонстрационные данные. Шаги: открыть портал, выполнить сценарий и обновить страницу. Ожидается сохранение состояния. Исправление проверить в Chromium и Firefox.'),
('15','TASK','Поиск по названию и описанию','3','103','203','member','8','-9','-1','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('16','TASK','Уведомления о назначении задач','3','101','203','member','8','-4','0','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('17','TASK','Адаптировать доску для мобильного экрана','3','101','204',NULL,NULL,'-2','7','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('18','TASK','Экспорт списка задач в Excel','4','101','202','member','10','1','7','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('19','TASK','Импорт задач с проверкой ошибок','4','101','202','lead','16','1','10','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('20','TASK','Отчёт по загрузке участников','4','101','203','lead','12','3','12','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('21','TASK','Интеграция с системой планирования','4','101','203',NULL,NULL,'7','21','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('22','BUG','Длинные названия обрезаются в Excel','4','101','204','member','3','1','5','Демонстрационные данные. Шаги: открыть портал, выполнить сценарий и обновить страницу. Ожидается сохранение состояния. Исправление проверить в Chromium и Firefox.'),
('23','TASK','Согласовать критерии приёмки демо','3','104','202','lead','3','-10','-6','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('24','TASK','Проверить доступность интерфейса','3','101','204','member','6','1','9','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.'),
('25','TASK','Архивный вариант приветственного экрана','2','105','204','member','2','-28','-20','Демонстрационные данные. Критерии приёмки: сценарий доступен пользователю, ошибки показаны понятным текстом, результат проверен на демо-стенде.');
INSERT INTO work_item(id,type,title,description,status_id,priority_id,assignee_external_id,start_date,due_date,planned_hours,parent_id,severity,environment,created_at,updated_at)
SELECT pg_temp.demo_id('item',n),type,title,description,
 ('00000000-0000-0000-0000-' || lpad(status::text,12,'0'))::uuid,
 ('00000000-0000-0000-0000-' || lpad(priority::text,12,'0'))::uuid,
 pg_temp.demo_user(assignee),current_date+start_offset,current_date+due_offset,hours,
 CASE WHEN parent IS NOT NULL THEN pg_temp.demo_id('item',parent) END,
 CASE WHEN type='BUG' THEN CASE WHEN priority=201 THEN 'critical' WHEN priority=202 THEN 'high' ELSE 'low' END END,
 CASE WHEN type='BUG' THEN 'Локальный демо-стенд, Chromium / Firefox' END,
 (current_date+start_offset)::timestamptz + interval '9 hours', now()
FROM demo_items ORDER BY n ON CONFLICT(id) DO NOTHING;

INSERT INTO iteration(id,name,description,start_date,end_date,state,created_at) VALUES
(pg_temp.demo_id('iteration',1),'Демо • Спринт 1 — Авторизация','Завершённая итерация для демонстрации плана и факта.',current_date-28,current_date-14,'COMPLETED',now()-interval '29 days'),
(pg_temp.demo_id('iteration',2),'Демо • Спринт 2 — Командная работа','Текущая итерация: карточки, канбан, поиск и уведомления.',current_date-13,current_date,'ACTIVE',now()-interval '14 days'),
(pg_temp.demo_id('iteration',3),'Демо • Спринт 3 — Отчётность','План следующей итерации: Excel и загрузка команды.',current_date+1,current_date+14,'PLANNED',now())
ON CONFLICT(id) DO NOTHING;
CREATE TEMP TABLE demo_members(iter integer,n integer) ON COMMIT DROP;
INSERT INTO demo_members VALUES (1,5),(1,6),(1,7),(1,8),(2,10),(2,11),(2,12),(2,13),(2,14),(2,15),(2,16),(2,23),(3,18),(3,19),(3,20),(3,22),(3,24);
INSERT INTO work_item_iteration(id,iteration_id,work_item_id,added_at)
SELECT pg_temp.demo_id('membership',n),pg_temp.demo_id('iteration',iter),pg_temp.demo_id('item',n),now()-interval '14 days' FROM demo_members
ON CONFLICT(id) DO NOTHING;
INSERT INTO capacity_entry(iteration_id,external_user_id,available_hours)
SELECT pg_temp.demo_id('iteration',i),pg_temp.demo_user(u),h FROM (VALUES (1,'member',40),(1,'lead',24),(2,'member',36),(2,'lead',24),(3,'member',32),(3,'lead',40)) AS c(i,u,h)
ON CONFLICT DO NOTHING;
CREATE TEMP TABLE demo_logs(n integer,item integer,hours numeric,day_offset integer,note text) ON COMMIT DROP;
INSERT INTO demo_logs VALUES
(1,5,5,-25,'Настройка realm и клиента'),(2,5,3,-22,'Проверка входа и выхода'),
(3,6,8,-23,'Проверки ролей на API'),(4,6,6,-19,'Проверка негативных сценариев'),
(5,7,3,-16,'Обработка истёкшей сессии'),(6,8,4,-15,'Инструкция и скриншоты'),
(7,10,6,-8,'Форма и валидация готовы'),(8,11,5,-4,'Комментарии и история реализованы'),
(9,11,2,-2,'Проверка прав и редактирования'),(10,12,2,-1,'Выбор файла и отправка'),
(11,13,5,-6,'Колонки и карточки доски'),(12,13,4,-2,'Фильтры по статусам'),
(13,14,2,-1,'Воспроизведение и локализация ошибки'),(14,15,7,-2,'Поиск и проверка пустого результата'),
(15,23,3,-7,'Согласован сценарий показа');
INSERT INTO time_log_entry(id,work_item_id,external_user_id,logged_date,hours,comment,created_at)
SELECT pg_temp.demo_id('time',l.n),pg_temp.demo_id('item',l.item),pg_temp.demo_user(d.assignee),current_date+l.day_offset,l.hours,l.note,(current_date+l.day_offset)::timestamptz+interval '17 hours'
FROM demo_logs l JOIN demo_items d ON d.n=l.item ON CONFLICT(id) DO NOTHING;
INSERT INTO comment(id,work_item_id,author_external_id,body,created_at)
SELECT pg_temp.demo_id('comment',c.n),pg_temp.demo_id('item',c.item),pg_temp.demo_user(c.author),c.body,now()-c.days*interval '1 day'
FROM (VALUES
(1,11,'lead','На демо покажем создание комментария и историю изменений в одной карточке.',3),
(2,11,'member','Реализация готова, передал на проверку. Добавил проверку пустого комментария.',2),
(3,12,'member','Выбор файла готов. Дорабатываю сообщения об ошибках загрузки.',1),
(4,12,'lead','Проверить ограничения размера и скачивание вложения после перезагрузки.',1),
(5,14,'member','Ошибка воспроизводится при обновлении страницы с выбранным исполнителем.',2),
(6,14,'lead','Высокий приоритет: исправление нужно до показа заказчику.',1),
(7,13,'lead','На доске должны быть видны все четыре рабочих статуса.',4),
(8,15,'member','Поиск проверен на кириллице и пустом результате. Готово к приёмке.',1),
(9,19,'lead','При ошибках импорта показываем номер строки и причину отклонения.',0),
(10,5,'member','Вход через Keycloak проверен для всех трёх демо-ролей.',21)
) AS c(n,item,author,body,days) ON CONFLICT(id) DO NOTHING;

-- История: создание, перевод в работу, затем текущее состояние.
INSERT INTO audit_entry(id,work_item_id,actor_external_id,occurred_at,changed_fields,old_values,new_values)
SELECT pg_temp.demo_id('created',d.n),w.id,pg_temp.demo_user('lead'),w.created_at,
 '["type","title","statusId"]'::jsonb,'{}'::jsonb,jsonb_build_object('type',w.type,'title',w.title,'statusId','00000000-0000-0000-0000-000000000101')
FROM demo_items d JOIN work_item w ON w.id=pg_temp.demo_id('item',d.n) ON CONFLICT(id) DO NOTHING;
INSERT INTO audit_entry(id,work_item_id,actor_external_id,occurred_at,changed_fields,old_values,new_values)
SELECT pg_temp.demo_id('status',d.n),w.id,pg_temp.demo_user(coalesce(d.assignee,'lead')),greatest(w.created_at,now()-interval '1 day'),
 '["statusId"]'::jsonb,jsonb_build_object('statusId','00000000-0000-0000-0000-000000000101'),jsonb_build_object('statusId',w.status_id)
FROM demo_items d JOIN work_item w ON w.id=pg_temp.demo_id('item',d.n) WHERE d.status<>101 ON CONFLICT(id) DO NOTHING;
INSERT INTO audit_entry(id,work_item_id,actor_external_id,occurred_at,changed_fields,old_values,new_values)
SELECT pg_temp.demo_id('comment-audit',c.n),pg_temp.demo_id('item',c.item),pg_temp.demo_user('lead'),now(),'["comment"]'::jsonb,'{}'::jsonb,jsonb_build_object('commentAdded',true)
FROM (VALUES (1,11),(2,12),(3,14)) c(n,item) ON CONFLICT(id) DO NOTHING;
INSERT INTO notification(id,recipient_external_id,work_item_id,work_item_public_id,work_item_title,message,actor,created_at)
SELECT pg_temp.demo_id('notification',n),pg_temp.demo_user('member'),pg_temp.demo_id('item',n),pg_temp.demo_id('item',n)::text,title,
 'Вам назначена задача: '||title,pg_temp.demo_user('lead'),now()-interval '1 hour'
FROM demo_items WHERE n IN (11,12,14,18) ON CONFLICT(id) DO NOTHING;

-- В итерации включены только листья: оценки и трудозатраты не дублируются.
CREATE TEMP VIEW demo_views AS
SELECT m.iter,w.id,w.title,w.type,w.status_id,w.assignee_external_id,
 jsonb_build_object('id',w.id,'title',w.title,'type',w.type,'statusId',w.status_id,'priorityId',w.priority_id,'assigneeId',w.assignee_external_id,'plannedHours',w.planned_hours,'actualHours',coalesce(t.hours,0),'remainingHours',w.planned_hours-coalesce(t.hours,0)) AS item,
 w.planned_hours,coalesce(t.hours,0) AS actual_hours
FROM demo_members m JOIN work_item w ON w.id=pg_temp.demo_id('item',m.n)
LEFT JOIN (SELECT work_item_id,sum(hours) hours FROM time_log_entry GROUP BY work_item_id) t ON t.work_item_id=w.id;
CREATE TEMP VIEW demo_metrics AS
SELECT i.id,jsonb_build_object(
 'items',(SELECT jsonb_agg(v.item ORDER BY v.title) FROM demo_views v WHERE pg_temp.demo_id('iteration',v.iter)=i.id),
 'plannedHours',(SELECT sum(v.planned_hours) FROM demo_views v WHERE pg_temp.demo_id('iteration',v.iter)=i.id),
 'actualHours',(SELECT sum(v.actual_hours) FROM demo_views v WHERE pg_temp.demo_id('iteration',v.iter)=i.id),
 'capacity',(SELECT jsonb_agg(jsonb_build_object('userId',c.external_user_id,'availableHours',c.available_hours,'plannedHours',coalesce(l.planned,0),'actualHours',coalesce(l.actual,0),'reserveHours',c.available_hours-coalesce(l.planned,0),'overloaded',coalesce(l.planned,0)>c.available_hours)) FROM capacity_entry c LEFT JOIN (SELECT pg_temp.demo_id('iteration',iter) iter_id,assignee_external_id,sum(planned_hours) planned,sum(actual_hours) actual FROM demo_views GROUP BY iter,assignee_external_id) l ON l.iter_id=c.iteration_id AND l.assignee_external_id=c.external_user_id WHERE c.iteration_id=i.id),
 'remainingHours',(SELECT sum(v.planned_hours-v.actual_hours) FROM demo_views v WHERE pg_temp.demo_id('iteration',v.iter)=i.id),
 'teamCapacityHours',(SELECT sum(available_hours) FROM capacity_entry WHERE iteration_id=i.id),
 'teamReserveHours',(SELECT sum(available_hours) FROM capacity_entry WHERE iteration_id=i.id)-(SELECT sum(planned_hours) FROM demo_views WHERE pg_temp.demo_id('iteration',iter)=i.id),
 'completedCount',(SELECT count(*) FROM demo_views WHERE pg_temp.demo_id('iteration',iter)=i.id AND status_id='00000000-0000-0000-0000-000000000104'),
 'completionFraction',(SELECT avg((status_id='00000000-0000-0000-0000-000000000104')::integer) FROM demo_views WHERE pg_temp.demo_id('iteration',iter)=i.id),
 'statusCounts',(SELECT jsonb_object_agg(name,n) FROM (SELECT s.name,count(*) n FROM demo_views v JOIN status s ON s.id=v.status_id WHERE pg_temp.demo_id('iteration',v.iter)=i.id GROUP BY s.name) counts),
 'warnings','[]'::jsonb
) AS metrics FROM iteration i WHERE i.id IN (pg_temp.demo_id('iteration',1),pg_temp.demo_id('iteration',2));
UPDATE iteration i SET baseline_snapshot=jsonb_set(jsonb_set(m.metrics,'{actualHours}','0'),'{items}',(SELECT jsonb_agg(jsonb_set(jsonb_set(v.item,'{actualHours}','0'),'{statusId}','"00000000-0000-0000-0000-000000000101"')) FROM demo_views v WHERE pg_temp.demo_id('iteration',v.iter)=i.id))
FROM demo_metrics m WHERE i.id=m.id AND i.baseline_snapshot IS NULL;
UPDATE iteration i SET result_snapshot=jsonb_build_object('baseline',i.baseline_snapshot,'actual',m.metrics,'deviationHours',(m.metrics->>'actualHours')::numeric-(i.baseline_snapshot->>'plannedHours')::numeric)
FROM demo_metrics m WHERE i.id=m.id AND i.state='COMPLETED' AND i.result_snapshot IS NULL;
INSERT INTO attachment(id,work_item_id,file_name,size_bytes,content_type,content,uploaded_by_external_id,uploaded_at)
SELECT pg_temp.demo_id('attachment',1),pg_temp.demo_id('item',11),'demo-acceptance.txt',octet_length(convert_to(body,'UTF8')),'text/plain',convert_to(body,'UTF8'),pg_temp.demo_user('lead'),now()
FROM (VALUES ('Демо: комментарии и история изменений. Критерии приёмки: создать комментарий, обновить страницу, проверить автора и запись в истории.')) document(body)
ON CONFLICT(id) DO NOTHING;
COMMIT;
