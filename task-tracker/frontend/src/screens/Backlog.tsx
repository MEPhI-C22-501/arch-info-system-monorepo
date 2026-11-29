import { useSearchParams } from 'react-router-dom';
import { BulkActions } from '../BulkActions';
import { SavedViews } from '../SavedViews';
import { useState } from 'react';
import { date, hours, json, request, typeName } from '../api';
import type { Item, Iteration, Json, Page } from '../api';
import { can, selectName, selectPerson } from '../context';
import type { Context } from '../context';
import { PriorityLabel } from '../components/PriorityLabel';
import { Badge } from '../components/Badge';
import { Icon } from '../components/Icon';
import { Empty } from '../components/Empty';
import { ErrorBanner } from '../components/ErrorBanner';
import { useApiResource } from '../hooks/useApiResource';
import { CreateItem } from './ItemDialog/CreateItem';

const getError = (e: unknown): string => (e instanceof Error ? e.message : 'Неизвестная ошибка');
const emptyFilters = { search: '', type: '', statusId: '', priorityId: '', assigneeId: '', iterationId: '' };
const defaultFilters = { ...emptyFilters, sort: 'dueDate' };
type FilterKey = keyof typeof defaultFilters;
const filterKeys = Object.keys(defaultFilters) as FilterKey[];

export function Backlog({ context, revision, open, refresh }:
  { context: Context; revision: number; open: (id: string) => void; refresh: () => void }) {
  const [params, setParams] = useSearchParams();
  const filters = { ...defaultFilters };
  for (const key of filterKeys) filters[key] = params.get(key) ?? defaultFilters[key];
  const pageNumber = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);
  const [selected,setSelected] = useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const setFilters = (next: Partial<typeof defaultFilters>) => {
    const updated = new URLSearchParams(params);
    for (const key of filterKeys) {
      const value = next[key] ?? defaultFilters[key];
      if (value) updated.set(key, value);
      else updated.delete(key);
    }
    updated.set('page', '1');
    setSelected([]);
    setParams(updated);
  };
  const setPageNumber = (number: number) => {
    const updated = new URLSearchParams(params);
    updated.set('page', String(number));
    setSelected([]);
    setParams(updated);
  };

  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  query.set('page', String(pageNumber));
  const pageSize = params.get('pageSize');
  if (pageSize) query.set('pageSize', pageSize);
  const { data: page, loading, error } = useApiResource<Page<Item>>(`/work-items?${query}`, revision);
  const { data: iterations } = useApiResource<Iteration[]>('/iterations', revision);

  const change = (key: FilterKey, value: string) => setFilters({ ...filters, [key]: value });
  const activeFilterCount = Object.entries(emptyFilters).filter(([key]) => filters[key as keyof typeof emptyFilters]).length;

  const exportFile = async () => {
    try {
      const blob = await request<Blob>('/exports/work-items', json('POST', {}));
      const url = URL.createObjectURL(blob); const a = document.createElement('a');
      a.href = url; a.download = 'task-tracker.xlsx'; a.click(); URL.revokeObjectURL(url);
    } catch (e) { setUploadError(getError(e)); }
  };
  const importFile = async (file: File) => {
    try {
      const form = new FormData(); form.append('file', file);
      const result = await request<{ created: number; updated: number; rejected: number; errors: Json[] }>('/imports/work-items', { method: 'POST', body: form });
      alert(`Создано: ${result.created}, обновлено: ${result.updated}, отклонено: ${result.rejected}`);
      refresh();
    } catch (e) { setUploadError(getError(e)); }
  };

  return <section className="screen-content">
    <div className="section-heading">
      <div className="page-title"><h1>Бэклог</h1>{page && <span className="count" aria-label={`Всего элементов: ${page.total}`}>{page.total}</span>}</div>
      <div className="actions">
        {can(context, 'excel.export') && <button className="button secondary" onClick={() => void exportFile()}>↓ Экспорт .xlsx</button>}
        {can(context, 'excel.import') && <label className="button secondary file-button">↑ Импорт .xlsx
          <input type="file" accept=".xlsx" onChange={e => { const file = e.target.files?.[0]; if (file) void importFile(file); e.target.value = ''; }} /></label>}
        {can(context, 'item.create') && <button className="button primary" onClick={() => setCreating(true)}>＋ Создать элемент</button>}
      </div>
    </div>
    <ErrorBanner message={error || uploadError} clear={() => setUploadError('')} />
    <div className="filter-panel">
      <div className="backlog-toolbar">
        <label className="search-field"><Icon name="search" /><input aria-label="Поиск" placeholder="Поиск по названию" value={filters.search} onChange={e => change('search', e.target.value)} /></label>
        <button className="button secondary" type="button" aria-expanded={filtersOpen} aria-controls="backlog-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
          <Icon name="filter" />Фильтры{activeFilterCount > 0 && <span className="count">{activeFilterCount}</span>}
        </button>
        <select aria-label="Сортировка" value={filters.sort} onChange={e => change('sort', e.target.value)}>
          <option value="dueDate">По сроку</option><option value="priority">По приоритету</option><option value="status">По статусу</option><option value="type">По типу</option><option value="assignee">По исполнителю</option><option value="iteration">По итерации</option><option value="createdAt">Сначала новые</option>
        </select>
        <button className="button secondary views-toggle" type="button" aria-expanded={viewsOpen} aria-controls="backlog-views" onClick={() => setViewsOpen(!viewsOpen)}>
          <Icon name="bookmark" />Представления
        </button>
      </div>
      <div id="backlog-filters" hidden={!filtersOpen}>
        <div className="filters backlog-filters">
          <select aria-label="Тип" value={filters.type} onChange={e => change('type', e.target.value)}>
            <option value="">Все типы</option>{context.types.map(row => <option key={row.type} value={row.type}>{typeName(row.type)}</option>)}
          </select>
          <select aria-label="Статус" value={filters.statusId} onChange={e => change('statusId', e.target.value)}>
            <option value="">Все статусы</option>{context.statuses.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
          <select aria-label="Приоритет" value={filters.priorityId} onChange={e => change('priorityId', e.target.value)}>
            <option value="">Все приоритеты</option>{context.priorities.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
          <select aria-label="Исполнитель" value={filters.assigneeId} onChange={e => change('assigneeId', e.target.value)}>
            <option value="">Все исполнители</option>{context.users.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
          <select aria-label="Итерация" value={filters.iterationId} onChange={e => change('iterationId', e.target.value)}>
            <option value="">Все итерации</option>{(iterations ?? []).map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
          {activeFilterCount > 0 && <button type="button" className="button secondary filter-reset" onClick={() => setFilters({ ...emptyFilters, sort: filters.sort })}>
            Сбросить фильтры ({activeFilterCount})
          </button>}
        </div>
      </div>
      <div id="backlog-views" hidden={!viewsOpen}>
        <SavedViews userId={context.userId} filters={filters} apply={setFilters} />
      </div>
    </div>
    {can(context,'item.update') && <BulkActions items={(page?.items || []).filter(i=>selected.includes(i.id))} context={context} iterations={iterations || []} refresh={refresh} completed={ids=>setSelected(current=>current.filter(id=>!ids.includes(id)))} />}
    <div className="panel table-panel">
      {loading ? <p className="loading">Загрузка элементов…</p> : page?.items.length
        ? <div className="table-scroll"><table>
            <thead><tr><th>Выбор</th><th>Элемент</th><th>Тип</th><th>Статус</th><th>Приоритет</th><th>Исполнитель</th><th>Срок</th><th>План / Факт / Остаток</th></tr></thead>
            <tbody>{page.items.map(item => <tr key={item.id} onClick={() => open(item.id)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') open(item.id); }}>
              <td onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}><input type="checkbox" aria-label={`Выбрать ${item.title}`} checked={selected.includes(item.id)} onChange={e=>setSelected(current=>e.target.checked?[...current,item.id]:current.filter(id=>id!==item.id))} /></td><td><strong>{item.title}</strong><small>{item.id.slice(0, 8)}</small></td>
              <td data-label="Тип">{typeName(item.type)}</td>
              <td data-label="Статус"><Badge tone={context.statuses.find(row => row.id === item.statusId)?.category === 'COMPLETED' ? 'green' : ''}>{selectName(context.statuses, item.statusId)}</Badge></td>
              <td data-label="Приоритет"><PriorityLabel priority={context.priorities.find(row => row.id === item.priorityId)} /></td>
              <td data-label="Исполнитель">{selectPerson(context.users, item.assigneeId)}</td>
              <td data-label="Срок">{item.dueDate ? date(item.dueDate) : '—'}</td>
              <td data-label="План / Факт / Остаток" className={item.remainingHours < 0 ? 'negative' : ''}>{hours(item.plannedHours)} / {hours(item.actualHours)} / {hours(item.remainingHours)}</td>
            </tr>)}</tbody>
          </table></div>
        : <Empty text="По выбранным фильтрам рабочих элементов нет" />}
    </div>
    {creating && <CreateItem context={context} close={() => setCreating(false)} created={id => { setCreating(false); refresh(); open(id); }} />}
    <div className="pagination">
      <span className="list-foot">{page && `Всего элементов: ${page.total}`}</span>
      <div className="actions">
        <button className="button secondary" disabled={pageNumber === 1} onClick={() => setPageNumber(pageNumber - 1)}>Назад</button>
        <span>Страница {pageNumber} из {page?.totalPages || 1}</span>
        <button className="button secondary" disabled={!page || pageNumber >= page.totalPages} onClick={() => setPageNumber(pageNumber + 1)}>Далее</button>
      </div>
    </div>
  </section>;
}
