import { useDialogFocus } from '../../hooks/useDialogFocus';
import { useCompletionConfetti } from '../../hooks/useCompletionConfetti';
import { validateItem } from '../../validation';
import { Links } from '../../components/Links';
import { EpicLink } from '../../components/EpicLink';
import { useApiResource } from '../../hooks/useApiResource';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { date, dateTime, hours, json, request, typeName } from '../../api';
import type { Item, Iteration, Json } from '../../api';
import { AttachmentFrame } from '../../AttachmentFrame';
import { Empty } from '../../components/Empty';
import { ErrorBanner } from '../../components/ErrorBanner';
import { WorkItemPicker } from '../../components/WorkItemPicker';
import { CreateItem } from './CreateItem';
import { timeCredit } from './timeCredit';
import { ItemHistory } from './ItemHistory';
import type { HistoryEntry } from './historyDiff';
import { can, selectPerson } from '../../context';
import type { Context } from '../../context';

const iso = (value: unknown) => (value ? String(value).slice(0, 10) : '');
const getError = (e: unknown): string => (e instanceof Error ? e.message : 'Неизвестная ошибка');
const qaStatusNames: Record<string, string> = {
  NEW: 'Новый', READY_FOR_TEST: 'Готов к проверке', CLOSED: 'Закрыт', REOPENED: 'Открыт повторно',
};
const tabs = [['details', 'Основное'], ['discussion', 'Комментарии'], ['time', 'Трудозатраты'], ['files', 'Вложения'], ['history', 'История']] as const;
type ItemTab = typeof tabs[number][0];

export function ItemDialog({ id, context, close, open, refresh }:
  { id: string; context: Context; close: () => void; open: (id: string) => void; refresh: () => void }) {
  const dialogRef=useDialogFocus(close);
  const { celebrate, confetti } = useCompletionConfetti(context.statuses);
  const [item, setItem] = useState<Item | null>(null);
  const [edits, setEdits] = useState<Json>(() => {
    const draft = localStorage.getItem(`description:${id}`);
    return draft === null ? {} : { description: draft };
  });
  const [comments, setComments] = useState<Array<Json>>([]);
  const [logs, setLogs] = useState<Array<Json>>([]);
  const [attachments, setAttachments] = useState<Array<Json>>([]);
  const [preview, setPreview] = useState<{ name: string; url: string; type: string } | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [tab, setTab] = useState<ItemTab>('details');
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (panel.current) panel.current.scrollTop = 0; }, [tab]);
  const [error, setError] = useState('');
  const [comment, setComment] = useState('');
  const [creditChoice, setCreditChoice] = useState<string | null>(null);
  const [savingTime, setSavingTime] = useState(false);
  const credit = timeCredit(context, item?.assigneeId ?? null, creditChoice);
  const [logHours, setLogHours] = useState('');
  const [logDate, setLogDate] = useState(new Date().toISOString().slice(0, 10));
  const [childForm, setChildForm] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const bump = () => setReloadToken(value => value + 1);

  useEffect(() => {
    let active = true;
    Promise.all([
      request<Item>(`/work-items/${id}`), request<Array<Json>>(`/work-items/${id}/comments`),
      request<Array<Json>>(`/work-items/${id}/time-logs`), request<Array<Json>>(`/work-items/${id}/attachments`),
      request<HistoryEntry[]>(`/work-items/${id}/history`),
    ]).then(([data, discussion, time, files, audit]) => {
      if (!active) return;
      setItem(data); setComments(discussion); setLogs(time); setAttachments(files); setHistory(audit);
    }).catch(e => { if (active) setError(getError(e)); });
    return () => { active = false; };
  }, [id, reloadToken]);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  const form: Json = item ? {
    title: item.title, description: item.description, statusId: item.statusId, priorityId: item.priorityId,
    assigneeId: item.assigneeId || '', startDate: iso(item.startDate), dueDate: iso(item.dueDate),
    plannedHours: String(item.directPlannedHours ?? ''),
    parentId: item.parentId || '', ...edits,
  } : {};
  const set = (key: string, value: unknown) => {
    setEdits(current => ({ ...current, [key]: value }));
    if (key === 'description') localStorage.setItem(`description:${id}`, String(value));
  };
  const save = async (button: HTMLButtonElement) => {
    const invalid = validateItem(form);
    if (canChangeParent && !form.parentId) invalid.parentId = 'Выберите родительский элемент';
    if (Object.keys(invalid).length) { setError(Object.values(invalid).join('; ')); return; }
    if (!item) return;
    try {
      const values = item.planningManaged
        ? {
            ...(!planningFrame && { description: form.description }),
            statusId: form.statusId, priorityId: form.priorityId, assigneeId: form.assigneeId || null,
            plannedHours: form.plannedHours || null, version: item.version,
          }
        : { ...form, assigneeId: form.assigneeId || null, parentId: form.parentId || null, startDate: form.startDate || null, dueDate: form.dueDate || null, plannedHours: form.plannedHours || null, version: item.version };
      const updated = await request<Item>(`/work-items/${id}`, json('PATCH', values));
      celebrate([item.statusId], updated.statusId, button);
      setItem(updated);
      setEdits(current => Object.fromEntries(Object.entries(current).filter(([key, value]) => value !== edits[key])));
      if (localStorage.getItem(`description:${id}`) === form.description) localStorage.removeItem(`description:${id}`);
      bump(); refresh();
    } catch (e) { setError(getError(e)); }
  };
  const remove = async () => {
    if (!item) return;
    if (item.children.length > 0) { alert(`Нельзя удалить: сначала перенесите или удалите ${item.children.length} дочерних элементов.`); return; }
    if (!confirm(`Безвозвратно удалить «${item.title}»?`)) return;
    try { await request(`/work-items/${id}`, { method: 'DELETE', headers: { 'X-Confirm-Hard-Delete': id } }); close(); refresh(); }
    catch (e) { setError(getError(e)); }
  };
  const exportItem = async () => {
    try {
      const blob = await request<Blob>('/exports/work-items', json('POST', { ids: [id] }));
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `task-${id.slice(0, 8)}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(getError(e)); }
  };
  const sendComment = async () => {
    if (!comment.trim()) return;
    try { await request(`/work-items/${id}/comments`, json('POST', { body: comment })); setComment(''); bump(); refresh(); }
    catch (e) { setError(getError(e)); }
  };
  const sendTime = async () => {
    if (savingTime || !credit.employeeId) return;
    setSavingTime(true);
    setError('');
    try {
      await request(`/work-items/${id}/time-logs`, json('POST', {
        hours: logHours, loggedDate: logDate, userId: credit.employeeId,
      }));
      setLogHours(''); setCreditChoice(null); bump(); refresh();
    } catch (e) { setError(getError(e)); }
    finally { setSavingTime(false); }
  };
  const upload = async (file: File) => {
    setError('');
    try { const data = new FormData(); data.append('file', file); await request(`/work-items/${id}/attachments`, { method: 'POST', body: data }); bump(); refresh(); }
    catch (e) { setError(getError(e)); }
  };
  const download = async (a: Json) => {
    setError('');
    try {
      const blob = await request<Blob>(`/work-items/${id}/attachments/${a.id}`, {}, 'blob');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = String(a.fileName); link.click(); URL.revokeObjectURL(url);
    } catch (e) { setError(getError(e)); }
  };
  const showPreview = async (a: Json) => {
    setError('');
    setPreview(null);
    try {
      const blob = await request<Blob>(`/work-items/${id}/attachments/${a.id}`, {}, 'blob');
      const type = String(a.contentType);
      const content = blob.slice(0, blob.size, type.startsWith('text/') ? 'text/plain' : type);
      setPreview({ name: String(a.fileName), type, url: URL.createObjectURL(content) });
    } catch (e) { setError(getError(e)); }
  };
  const removeAttachment = async (a: Json) => {
    if (!confirm('Удалить вложение?')) return;
    try { await request(`/work-items/${id}/attachments/${a.id}`, { method: 'DELETE' }); bump(); refresh(); }
    catch (e) { setError(getError(e)); }
  };
  const removeComment = async (c: Json) => {
    if (!confirm('Удалить комментарий?')) return;
    try { await request(`/work-items/${id}/comments/${c.id}`, { method: 'DELETE' }); bump(); refresh(); }
    catch (e) { setError(getError(e)); }
  };
  const editComment = async (c: Json) => {
    const value = prompt('Изменить комментарий', String(c.body));
    if (value === null) return;
    try { await request(`/work-items/${id}/comments/${c.id}`, json('PATCH', { body: value })); bump(); refresh(); }
    catch (e) { setError(getError(e)); }
  };
  const planningFrame = Boolean(item?.planningManaged && ['PROJECT', 'EPIC'].includes(item.type));
  const parentLink = item?.parentLink;
  const { data: parent } = useApiResource<Item>(item?.type === 'SUBTASK' && parentLink ? `/work-items/${parentLink.id}` : null, reloadToken);
  const epic = item?.type === 'SUBTASK' ? (parent?.id === item.parentId ? parent.parentLink : undefined)
    : item?.type === 'TASK' || item?.type === 'BUG' ? parentLink : undefined;
  const { data: iteration } = useApiResource<Pick<Iteration, 'id' | 'name'>>(
    item?.iterationId && can(context, 'iteration.read') ? `/iterations/${item.iterationId}` : null,
  );
  const canChangeParent = item && item.type !== 'PROJECT' && !item.planningManaged
    && can(context, 'item.update') && (!item.parentId || parentLink);
  const allowedChild = item?.type === 'PROJECT' ? 'EPIC' : item?.type === 'EPIC' ? 'TASK' : ['TASK', 'BUG'].includes(item?.type || '') ? 'SUBTASK' : null;

  return <div className="overlay" onMouseDown={close}>
    {confetti}
    <div className="item-dialog" ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Карточка рабочего элемента" onMouseDown={e => e.stopPropagation()}>
      <div className="dialog-title">
        <h2>{item?.title || 'Рабочий элемент'}</h2>
        <button onClick={close} aria-label="Закрыть">×</button>
        {item && <div className="item-context">
          <span className="item-type">{typeName(item.type)}</span>
          {epic && <EpicLink epic={epic} open={open} />}
          <span className="item-reference">{id.slice(0, 8)} · Версия {item.version}</span>
        </div>}
      </div>
      {item && <div className="tabs item-tabs" role="tablist" aria-label="Разделы рабочего элемента">
        {tabs.map(([key, label], index) => <button key={key} id={`tab-${key}`} type="button" role="tab" aria-selected={tab === key}
          aria-controls="item-panel" tabIndex={tab === key ? 0 : -1} className={tab === key ? 'active' : ''}
          onClick={() => setTab(key)} onKeyDown={event => {
            const next = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            setTab(tabs[next][0]);
            event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
          }}>{label}</button>)}
      </div>}
      <ErrorBanner message={error} clear={() => setError('')} />
      {item && <div className="dialog-scroll" ref={panel} role="tabpanel" id="item-panel" aria-labelledby={`tab-${tab}`} tabIndex={0}>
        <div hidden={tab !== 'details'}>
          {item.planningManaged && <p className="field-note">Название и даты задаются в Planning. Очистите оценку, чтобы использовать сумму дочерних оценок.</p>}
          <div className="item-details-layout">
            <div className="item-writing">
              <div className="form-grid writing-fields">
                <label>Название<input value={String(form.title ?? '')} onChange={e => set('title', e.target.value)} disabled={item.planningManaged || !can(context, 'item.update')} /></label>
                <label>Описание (Markdown)<textarea rows={4} value={String(form.description ?? '')} onChange={e => set('description', e.target.value)} disabled={planningFrame || !can(context, 'item.update')} />
                  <small>Черновик сохраняется в этом браузере до нажатия «Сохранить»</small></label>
              </div>
              <dl className="summary-strip" aria-label="Трудозатраты">
                <div><dt>План</dt><dd>{hours(item.plannedHours)}</dd></div>
                <div><dt>Факт</dt><dd>{hours(item.actualHours)}</dd></div>
                <div><dt>Остаток</dt><dd className={item.remainingHours < 0 ? 'negative' : undefined}>{hours(item.remainingHours)}</dd></div>
              </dl>
            </div>
            <aside className="item-properties" aria-label="Свойства задачи">
              <h3>Свойства</h3>
              <div className="form-grid property-fields">
                {item.externalDefectId && <div>Статус тестирования <strong>{item.qaStatus ? qaStatusNames[item.qaStatus] || item.qaStatus : 'Ещё не получен'}</strong></div>}
                <label>{item.externalDefectId ? "Статус разработки" : "Статус"}<select value={String(form.statusId ?? '')} onChange={e => set('statusId', e.target.value)} disabled={!can(context, 'item.update') || !can(context, 'item.status')}>
                  {context.statuses.filter(s => s.active || s.id === item.statusId).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select></label>
                <label>Исполнитель<select value={String(form.assigneeId ?? '')} onChange={e => set('assigneeId', e.target.value)} disabled={!can(context, 'item.update')}>
                  <option value="">Не назначен</option>
                  {context.users.filter(u => u.active || u.id === item.assigneeId).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select></label>
                <label>Приоритет<select value={String(form.priorityId ?? '')} onChange={e => set('priorityId', e.target.value)} disabled={!can(context, 'item.update')}>
                  {context.priorities.filter(p => p.active || p.id === item.priorityId).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select></label>
              </div>
              <h3>Планирование</h3>
              <div className="form-grid property-fields">
                <label>Дата начала<input type="date" value={String(form.startDate ?? '')} onChange={e => set('startDate', e.target.value)} disabled={item.planningManaged || !can(context, 'item.update')} /></label>
                <label>Срок<input type="date" value={String(form.dueDate ?? '')} onChange={e => set('dueDate', e.target.value)} disabled={item.planningManaged || !can(context, 'item.update')} /></label>
                <label>Плановая оценка, ч<input type="number" step="0.01" min="0" value={String(form.plannedHours ?? '')} onChange={e => set('plannedHours', e.target.value)}
                  placeholder={item.children.length ? String(item.plannedHours) : undefined}
                  disabled={!can(context, 'item.update') || (!item.planningManaged && (item.children.length > 0 || ['PROJECT', 'EPIC'].includes(item.type)))} /></label>
              </div>
              <dl className="iteration-property"><dt>Итерация</dt><dd>{(iteration?.id === item.iterationId && iteration.name) || item.iterationId || 'Не назначена'}</dd></dl>
              {item.unestimatedLeaves > 0 && <p className="field-note warning">Есть элементы без оценки · {item.unestimatedLeaves}</p>}
            </aside>
            <div className="item-relations">
              <div className="hierarchy">
                <div className="mini-head"><h3>Иерархия</h3>{allowedChild && can(context, 'item.create') && <button className="text-button" onClick={() => setChildForm(true)}>＋ Дочерний элемент</button>}</div>
                {canChangeParent && <div className="form-grid parent-editor">
                  <label>Родительский элемент
                    <WorkItemPicker childType={item.type} value={String(form.parentId ?? '')} knownItem={parentLink} onChange={value => set('parentId', value)} excludeId={id} placeholder="Начните вводить название…" />
                  </label>
                </div>}
                {parentLink
                  ? <button className="link-row" aria-label={`Открыть родительский элемент «${parentLink.title}»`} onClick={() => open(parentLink.id)}>
                      {canChangeParent && form.parentId === parentLink.id ? 'Открыть родительский элемент' : `Родительский элемент · ${parentLink.title}`}
                    </button>
                  : <p className="muted">{item.parentId ? 'Родительский элемент недоступен' : 'Нет родительского элемента'}</p>}
                {item.children.length ? item.children.map(child => <button className="link-row" key={child.id} onClick={() => open(child.id)}>↳ {typeName(child.type)} · {child.title}</button>) : <p className="muted">Дочерних элементов нет</p>}
              </div>
              {['TASK','BUG','SUBTASK'].includes(item.type) && <Links id={id} context={context} open={open} />}
            </div>
          </div>
        </div>
        {tab === 'discussion' && <div className="tab-body"><div className="stack">
          {comments.length ? comments.map(c => <div className="activity" key={String(c.id)}>
            <div className="activity-meta"><strong>{selectPerson(context.users, String(c.authorId))}</strong><small>{c.source === "QA" && "Из QA · "}{dateTime(c.createdAt)}</small></div>
            <p>{String(c.body)}</p>
            {c.source !== "QA" && (c.authorId === context.userId || can(context, 'comment.manage')) && <div className="inline-actions"><button onClick={() => void editComment(c)}>Изменить</button><button onClick={() => void removeComment(c)}>Удалить</button></div>}
          </div>) : <Empty text="Комментариев пока нет" />}
        </div>{can(context, 'comment.create') && <div className="composer"><textarea placeholder="Написать комментарий" value={comment} onChange={e => setComment(e.target.value)} /><button className="button primary" onClick={() => void sendComment()}>Отправить</button></div>}</div>}
        {tab === 'time' && <div className="tab-body"><div className="stack">
          {logs.length ? logs.map(log => <div className="activity" key={String(log.id)}>
            <div>
              <strong>{hours(log.hours)}</strong> · {date(log.loggedDate)} · {selectPerson(context.users, String(log.userId))}
            </div>
            {Boolean(log.authorId && log.authorId !== log.userId) &&
              <small>Автор записи — {selectPerson(context.users, String(log.authorId))}</small>}
            {Boolean(log.comment) && <p>{String(log.comment)}</p>}
          </div>) : <Empty text="Записей времени пока нет" />}
        </div>{can(context, 'time.create') && item.children.length === 0 && !['PROJECT', 'EPIC'].includes(item.type) &&
          <form className="composer time-entry" onSubmit={event => { event.preventDefault(); void sendTime(); }}>
            {credit.canChoose ? <label>Кому зачесть часы
              <select value={credit.employeeId} required disabled={savingTime} onChange={e => setCreditChoice(e.target.value)}>
                {!credit.employeeId && <option value="" disabled>Выберите активного сотрудника</option>}
                <option value={context.userId}>{selectPerson(context.users, context.userId)} (я)</option>
                {credit.alternatives.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}
              </select>
            </label> : <span>Часы будут зачтены вам</span>}
            <label>Дата<input type="date" required disabled={savingTime} value={logDate} onChange={e => setLogDate(e.target.value)} /></label>
            <label>Часы<input type="number" min="0.01" step="0.01" required disabled={savingTime} placeholder="Часы" value={logHours} onChange={e => setLogHours(e.target.value)} /></label>
            <button type="submit" className="button primary" disabled={savingTime || !credit.employeeId}>Добавить время</button>
          </form>}</div>}
        {tab === 'files' && <div className="tab-body"><div className="stack">
          {attachments.length ? attachments.map(a => <div className="file-row" key={String(a.id)}>
            <div><strong>{String(a.fileName)}</strong><small>{Math.round(Number(a.sizeBytes) / 1024)} КБ · {dateTime(a.uploadedAt)}</small></div>
            <div className="inline-actions">{(/^(image\/|text\/|application\/pdf$)/).test(String(a.contentType)) && <button onClick={() => void showPreview(a)}>Просмотр</button>}<button onClick={() => void download(a)}>Скачать</button>{can(context, 'attachment.delete') && <button onClick={() => void removeAttachment(a)}>Удалить</button>}</div>
          </div>) : <Empty text="Вложений пока нет" />}
        </div>{can(context, 'attachment.create') && <label className="button secondary file-button">＋ Прикрепить файл<input type="file" onChange={e => { const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = ''; }} /></label>}
          {preview && <div className="attachment-preview"><div className="mini-head"><strong>{preview.name}</strong><button onClick={() => setPreview(null)}>Закрыть</button></div>{preview.type.startsWith('image/') ? <img src={preview.url} alt={preview.name} /> : <AttachmentFrame name={preview.name} url={preview.url} />}</div>}</div>}
        {tab === 'history' && <div className="tab-body">
          <ItemHistory history={history} context={context} attachments={attachments} logs={logs} />
        </div>}
        {tab === 'details' && <div className="dialog-actions sticky">
          {can(context, 'excel.export') && <button className="button secondary" onClick={() => void exportItem()}>Экспорт задачи .xlsx</button>}
          {!item.planningManaged && can(context, 'item.delete') && <button className="button danger" onClick={() => void remove()}>Безвозвратно удалить</button>}
          <button className="button secondary" onClick={close}>Закрыть</button>
          {can(context, 'item.update') && <button className="button primary" onClick={e => void save(e.currentTarget)}>Сохранить изменения</button>}
        </div>}
      </div>}
      {childForm && allowedChild && <CreateItem context={context} parentId={id} suggestedType={allowedChild} close={() => setChildForm(false)} created={childId => { setChildForm(false); refresh(); open(childId); }} />}
    </div>
  </div>;
}
