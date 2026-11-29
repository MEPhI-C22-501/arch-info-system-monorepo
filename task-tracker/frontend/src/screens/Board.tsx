import { CardLinks } from '../components/Links';
import { useState, useEffect, useMemo } from 'react';
import { overdue, date, hours, json, request, typeName } from '../api';
import type { Item, Iteration, Page } from '../api';
import { can, selectPerson } from '../context';
import type { Context } from '../context';
import { PriorityLabel } from '../components/PriorityLabel';
import { EpicLink } from '../components/EpicLink';
import { Icon } from '../components/Icon';
import { Empty } from '../components/Empty';
import { ErrorBanner } from '../components/ErrorBanner';
import { useApiResource } from '../hooks/useApiResource';
import { useCompletionConfetti } from '../hooks/useCompletionConfetti';

const getError = (e: unknown): string => (e instanceof Error ? e.message : 'Неизвестная ошибка');

function visibleColumnCenter(statusId: string) {
  const heading = document.getElementById(`board-column-${statusId}`);
  if (!heading) return;
  const rect = heading.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  if (heading.contains(document.elementFromPoint(x, y))) return { x, y };
}

function useBoardItems(query: string | null, revision: number) {
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (query === null) return;
    const controller = new AbortController();
    async function load() {
      const rows: Item[] = [];
      const params = new URLSearchParams(query ?? '');
      params.set('pageSize', '500');
      let page = 1;
      while (true) {
        params.set('page', String(page));
        const result = await request<Page<Item>>(`/work-items?${params}`, { signal: controller.signal });
        rows.push(...result.items);
        if (page >= result.totalPages) break;
        page++;
      }
      if (!controller.signal.aborted) { setItems(rows); setError(''); }
    }
    void load().catch(e => { if (!controller.signal.aborted) setError(getError(e)); });
    return () => controller.abort();
  }, [query, revision]);
  return { items, error };
}

export function Board({ context, revision, open, refresh }:
  { context: Context; revision: number; open: (id: string) => void; refresh: () => void }) {
  const [filters, setFilters] = useState({ assigneeId: '', priorityId: '', iterationId: '' });
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [moveError, setMoveError] = useState('');
  const { celebrate, confetti } = useCompletionConfetti(context.statuses);

  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
  const board = useBoardItems(query, revision);
  const epics = useBoardItems(query ? 'type=EPIC' : null, revision);
  const hierarchy = query ? epics.items : board.items;
  const epicByParent = useMemo(() => {
    const index = new Map<string, Item>();
    for (const epic of hierarchy) {
      if (epic.type !== 'EPIC') continue;
      index.set(epic.id, epic);
      for (const child of epic.children) index.set(child.id, epic);
    }
    return index;
  }, [hierarchy]);
  const { data: iterations } = useApiResource<Iteration[]>('/iterations', revision);
  const items = board.items.filter(item => ['TASK', 'BUG', 'SUBTASK'].includes(item.type));

  const canMove = can(context, 'item.status') && can(context, 'item.update');
  const move = async (id: string, statusId: string, anchor: HTMLElement, point?: { x: number; y: number }) => {
    const item = items.find(row => row.id === id);
    if (!canMove || !item || item.statusId === statusId) return;
    try {
      const saved = await request<Item>(`/work-items/${id}`, json('PATCH', { statusId, version: item.version }));
      setMoveError('');
      celebrate([item.statusId], saved.statusId, anchor, point ?? visibleColumnCenter(saved.statusId));
    } catch (e) { setMoveError(getError(e)); }
    refresh();
  };
  const columns = context.statuses.filter(status => status.active && status.boardVisible).sort((a, b) => a.boardOrder - b.boardOrder);

  return <section className="screen-content">
    {confetti}
    <div className="section-heading"><h1>Канбан-доска</h1></div>
    <ErrorBanner message={board.error || (query && epics.error) || moveError} clear={() => setMoveError('')} />
    <div className="filters compact">
      <select aria-label="Исполнитель" value={filters.assigneeId} onChange={e => setFilters(v => ({ ...v, assigneeId: e.target.value }))}>
        <option value="">Все исполнители</option>{context.users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
      </select>
      <select aria-label="Приоритет" value={filters.priorityId} onChange={e => setFilters(v => ({ ...v, priorityId: e.target.value }))}>
        <option value="">Все приоритеты</option>{context.priorities.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <select aria-label="Итерация" value={filters.iterationId} onChange={e => setFilters(v => ({ ...v, iterationId: e.target.value }))}>
        <option value="">Все итерации</option>{(iterations ?? []).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
      </select>
    </div>
    {columns.length ? <div className="board">
      {columns.map((status, index) => <div className={`board-column${dropTarget === status.id ? ' drop-target' : ''}`} data-category={status.category} key={status.id}
        onDragOver={e => {
          e.preventDefault();
          if (e.dataTransfer.types.includes('text/plain')) setDropTarget(status.id);
        }}
        onDragLeave={e => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDropTarget(null);
        }}
        onDrop={e => { setDropTarget(null); e.preventDefault(); const id = e.dataTransfer.getData('text/plain'); if (id) void move(id, status.id, e.currentTarget, { x: e.clientX, y: e.clientY }); }}>
        <div className="column-head" id={`board-column-${status.id}`}><strong>{status.name}</strong><span>{items.filter(item => item.statusId === status.id).length}</span></div>
        {items.filter(item => item.statusId === status.id).map(item => {
          const late = overdue(item, context.statuses);
          const epic = item.parentId ? epicByParent.get(item.parentId) : undefined;
          const assignee = item.assigneeId ? selectPerson(context.users, item.assigneeId) : 'Не назначен';
          const initials = assignee.trim().split(/\s+/).slice(0, 2).map(word => word.charAt(0)).join('');
          return <div key={item.id} className={`board-card${late ? ' overdue' : ''}`}
          draggable={canMove}
          onDragEnd={() => setDropTarget(null)}
          onDragStart={e => e.dataTransfer.setData('text/plain', item.id)}
          tabIndex={0} role="group" aria-labelledby={`title-${item.id}`}
          onKeyDown={e => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter') open(item.id);
            const next = e.key === 'ArrowRight' ? columns[index + 1] : e.key === 'ArrowLeft' ? columns[index - 1] : null;
            if (next && canMove) { e.preventDefault(); void move(item.id, next.id, e.currentTarget); }
          }}
          onClick={() => open(item.id)}>
          <h3 id={`title-${item.id}`}>{item.title}</h3>
          <div className="card-context"><span className="item-type">{typeName(item.type)}</span>{epic && <EpicLink epic={epic} open={open} />}</div>
          <CardLinks id={item.id} open={open} />
          <div className="card-assignment">
            <span className="card-person">
              <span className="person-mark" aria-hidden="true">{item.assigneeId ? initials : <Icon name="person" />}</span>
              <span>{assignee}</span>
            </span>
            <PriorityLabel priority={context.priorities.find(row => row.id === item.priorityId)} />
          </div>
          <div className="card-footer">
            <span className={`card-deadline${late ? ' late-date' : ''}`}>
              <Icon name="calendar" /><span>{late && <strong>Просрочено</strong>}
                {item.dueDate ? <time dateTime={item.dueDate}>{date(item.dueDate)}</time> : 'Без срока'}
              </span>
            </span>
            <span className={`card-hours${item.remainingHours < 0 ? ' negative' : ''}`} title="Остаток трудозатрат">
              <Icon name="clock" /><span className="visually-hidden">Остаток трудозатрат </span>{hours(item.remainingHours)}
            </span>
            {canMove && columns.length > 1 && <label className="card-move" title="Переместить в другую колонку" onClick={e => e.stopPropagation()}>
              <Icon name="move" />
              <select aria-label={`Переместить «${item.title}»`} value=""
              onChange={e => void move(item.id, e.target.value, e.currentTarget)}>
              <option value="" disabled>Переместить</option>
              {columns.filter(column => column.id !== status.id).map(column =>
                <option key={column.id} value={column.id}>{column.name}</option>)}
              </select>
            </label>}
          </div>
        </div>;
        })}
      </div>)}
    </div> : <Empty text="Активных колонок пока нет" />}
  </section>;
}
