import { useState } from 'react';
import { request, requestResponse, saveDownload, withQuery } from '../api/client';
import type { components } from '../api/schema';
import { useLoad } from '../useLoad';
import { ErrorMessage } from './ErrorMessage';

type Attachment = components['schemas']['AttachmentMetadata'];
type Step = { stepId: string; position: number };

export function Attachments({ ownerKind, ownerId, editable, steps = [] }: {
  ownerKind: Attachment['ownerKind'];
  ownerId: string;
  editable: boolean;
  steps?: Step[];
}) {
  const files = useLoad(
    () => request<Attachment[]>('GET', withQuery('/attachments', { ownerKind, ownerId })),
    [ownerKind, ownerId],
  );
  const [stepId, setStepId] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const perform = async (action: () => Promise<unknown>) => {
    setPending(true);
    setError(null);
    try { await action(); } catch (failure) { setError(failure); } finally { setPending(false); }
  };

  return (
    <section className="panel" aria-label="Вложения">
      <h3>Вложения</h3>
      <ErrorMessage error={error ?? files.error} onRetry={files.error ? files.reload : undefined} />
      {files.data?.length === 0 && <p className="muted">Файлов нет</p>}
      {files.data && files.data.length > 0 && (
        <ul>{files.data.map((file) => (
          <li key={file.id}>
            {file.stepId && `Шаг ${steps.find((step) => step.stepId === file.stepId)?.position ?? '—'} · `}
            <button type="button" disabled={pending} onClick={() => perform(async () => {
              await saveDownload(await requestResponse('GET', `/attachments/${file.id}`), file.fileName);
            })}>{file.fileName}</button>
            {editable && file.canDelete && <button type="button" disabled={pending} aria-label={`Удалить ${file.fileName}`} onClick={() => perform(async () => {
              await request('DELETE', `/attachments/${file.id}`);
              files.reload();
            })}>Удалить</button>}
          </li>
        ))}</ul>
      )}
      {editable && <div className="bar">
        {steps.length > 0 && <label>Куда приложить <select value={stepId} onChange={(event) => setStepId(event.target.value)}>
          <option value="">Результат целиком</option>
          {steps.map((step) => <option key={step.stepId} value={step.stepId}>Шаг {step.position}</option>)}
        </select></label>}
        <label>Добавить файл <input type="file" disabled={pending} accept=".png,.jpg,.jpeg,.pdf,.txt,.log,.json" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          void perform(async () => {
            const body = new FormData();
            body.set('file', file);
            body.set('ownerKind', ownerKind);
            body.set('ownerId', ownerId);
            if (stepId) body.set('stepId', stepId);
            await request('POST', '/attachments', body);
            files.reload();
          });
        }} /></label>
      </div>}
    </section>
  );
}
