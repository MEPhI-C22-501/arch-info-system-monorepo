import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { TestCase, copyCases, listCases } from '../api/cases';
import { caseFilterFields, caseListQuery, toCaseFilter } from '../caseFilter';
import { request, requestResponse, saveDownload, withQuery } from '../api/client';
import type { components } from '../api/schema';
import { Column, DataTable } from '../components/DataTable';
import { ErrorMessage } from '../components/ErrorMessage';
import { FilterBar } from '../components/FilterBar';
import { Pagination } from '../components/Pagination';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/Toast';
import { canEditCase } from '../permissions';
import { useSession, sessionRoles } from '../session';
import { useListParams } from '../useListParams';
import { useLoad } from '../useLoad';
import { useClassifiers } from '../useReferenceData';

const COLUMNS: Column<TestCase>[] = [
  { header: 'Ключ', render: (row) => row.key },
  { header: 'Название', render: (row) => row.title },
  { header: 'Тип', render: (row) => row.type },
  { header: 'Серьёзность', render: (row) => <StatusBadge status={row.severity} /> },
  { header: 'Вид', render: (row) => (row.automated ? 'Авто' : 'Ручной') },
  { header: 'Версия', render: (row) => row.version },
  { header: 'Статус', render: (row) => <StatusBadge status={row.status} /> },
];

export function CasesList() {
  const role = sessionRoles(useSession());
  const navigate = useNavigate();
  const toast = useToast();
  const { values, page, setFilter, setPage, reset } = useListParams();
  const classifiers = useClassifiers();
  const cases = useLoad(() => listCases({ ...caseListQuery(values), page }), [values, page]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [copyError, setCopyError] = useState<unknown>(null);
  const [copying, setCopying] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [importReport, setImportReport] = useState<components['schemas']['ImportReport'] | null>(null);
  const [exchanging, setExchanging] = useState(false);
  const editable = canEditCase(role);

  const copy = async () => {
    setCopying(true);
    setCopyError(null);
    try {
      const copies = await copyCases([...selected]);
      toast(`Созданы копии: ${copies.items.map((item) => item.key).join(', ')}`);
      setSelected(new Set());
      cases.reload();
    } catch (error) {
      setCopyError(error);
    } finally {
      setCopying(false);
    }
  };

  const exchange = async (action: () => Promise<void>) => {
    setExchanging(true);
    setCopyError(null);
    try { await action(); } catch (failure) { setCopyError(failure); } finally { setExchanging(false); }
  };

  const exportCases = (format: 'csv' | 'xlsx') => exchange(async () => {
    const response = await requestResponse('POST', '/test-cases/export', { format, filter: toCaseFilter(values) });
    await saveDownload(response, `test-cases.${format}`);
  });

  const importCases = (apply: boolean) => exchange(async () => {
    if (!file) return;
    const body = new FormData();
    body.set('file', file);
    const report = await request<components['schemas']['ImportReport']>(
      'POST', withQuery('/test-cases/import', { apply }), body,
    );
    setImportReport(report);
    if (apply) {
      setFile(null);
      cases.reload();
    }
  });

  return (
    <>
      <h2>Тест-кейсы</h2>
      <FilterBar fields={caseFilterFields(classifiers.data, true)} values={values} onChange={setFilter} onReset={reset} />
      {editable && (
        <div className="bar">
          <Link className="btn primary" to="/test-cases/new">Создать кейс</Link>
          <button type="button" disabled={!selected.size || copying} onClick={copy}>Копировать выбранные ({selected.size})</button>
        </div>
      )}
      <div className="bar">
        <button type="button" disabled={exchanging} onClick={() => exportCases('csv')}>Выгрузить CSV</button>
        <button type="button" disabled={exchanging} onClick={() => exportCases('xlsx')}>Выгрузить Excel</button>
        {editable && <label>Файл для импорта <input type="file" accept=".csv,.xlsx" disabled={exchanging} onChange={(event) => {
          setFile(event.currentTarget.files?.[0] ?? null);
          event.currentTarget.value = '';
          setImportReport(null);
        }} /></label>}
        {file && <button type="button" disabled={exchanging} onClick={() => importCases(false)}>Проверить {file.name}</button>}
        {file && importReport && !importReport.rejected && (
          <button type="button" disabled={exchanging || !importReport.created} onClick={() => importCases(true)}>Импортировать</button>
        )}
      </div>
      {importReport && <div className="notice" role="status">
        {importReport.applied ? 'Создано' : 'Готово к импорту'} {importReport.created}, отклонено {importReport.rejected}.
        {importReport.errors.length > 0 && <ul>{importReport.errors.map((item, index) => (
          <li key={index}>Строка {item.row ?? '—'}, {item.field ?? 'файл'}. {item.reason}</li>
        ))}</ul>}
      </div>}
      <ErrorMessage error={copyError} />
      <div className="panel">
        <DataTable
          columns={COLUMNS}
          rows={cases.data?.items}
          rowKey={(row) => row.id}
          onOpen={(row) => navigate(`/test-cases/${row.id}`)}
          loading={cases.loading}
          error={cases.error}
          onRetry={cases.reload}
          emptyText="По фильтру кейсов нет"
          selection={editable ? { selected, onChange: setSelected } : undefined}
        />
        {cases.data && <p className="muted" style={{ margin: '8px 0 0' }}>На странице: {cases.data.items.length}</p>}
        {cases.data && <Pagination page={page} totalPages={cases.data.totalPages} onChange={setPage} />}
      </div>
    </>
  );
}
