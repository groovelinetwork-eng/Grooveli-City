'use client';

/**
 * Employee documents in API mode: metadata from the backend, validated
 * multipart upload (effective limit from config), download links fetched on
 * click only (never stored), and confirmed removal.
 */
import { useState } from 'react';
import { formatDate, type EmployeeRecord } from '@grooveli/frontend-domain';
import { Button, Card, InfoNotice } from '@/components/ui/primitives';
import { SelectField, TextField } from '@/components/ui/form';
import { DataTable } from '@/components/ui/widgets';
import { ApiQueryView } from '@/components/integration/states';
import { useAction } from '@/lib/hooks/use-action';
import { config } from '@/lib/config';
import { useEmployeeDocuments, useHrOps } from '@/lib/hr-source';
import { validateHrDocument } from '@grooveli/frontend-domain/api';

type Kind = EmployeeRecord['documents'][number]['kind'];
const KINDS: Kind[] = ['contract', 'id', 'certificate', 'policy-ack', 'other'];

export function ApiEmployeeDocuments({ employee }: { employee: EmployeeRecord }) {
  const docs = useEmployeeDocuments(employee.id);
  const ops = useHrOps();
  const [kind, setKind] = useState<Kind>('contract');
  const [name, setName] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const upload = useAction((f: File) => ops.uploadDocument(employee.id, f, { name: name.trim() || f.name, kind }), { success: 'Document uploaded' });
  const remove = useAction((id: string) => ops.deleteDocument!(employee.id, id), { success: 'Document removed' });
  const limitMb = (config.hrDocumentUploadMaxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
  const open = async (documentId: string) => {
    setLinkError(null);
    const tab = window.open('', '_blank');
    try {
      const url = await ops.documentLink!(employee.id, documentId);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else window.location.assign(url);
    } catch (e) {
      tab?.close();
      setLinkError(e instanceof Error ? e.message : 'The document could not be opened.');
    }
  };
  return (
    <Card>
      <ApiQueryView query={docs} loadingLabel="Loading documents" isEmpty={(d) => d.length === 0} empty={{ title: 'No documents yet' }}>
        {(list) => (
          <DataTable
            caption="Documents"
            rows={list}
            rowKey={(d) => d.id}
            columns={[
              { key: 'n', header: 'Document', render: (d) => `📄 ${d.name}` },
              { key: 'k', header: 'Type', render: (d) => d.kind },
              { key: 'a', header: 'Added', render: (d) => formatDate(d.addedOn) },
              { key: 's', header: 'Size', numeric: true, render: (d) => `${d.sizeKb} KB` },
              {
                key: 'x',
                header: '',
                render: (d) => (
                  <span className="row">
                    <Button size="sm" onClick={() => void open(d.id)}>
                      Open
                    </Button>
                    <Button size="sm" variant="danger" disabled={remove.pending} onClick={() => window.confirm(`Remove "${d.name}"? This cannot be undone.`) && remove.run(d.id)}>
                      Remove
                    </Button>
                  </span>
                ),
              },
            ]}
          />
        )}
      </ApiQueryView>
      {linkError ? <InfoNotice tone="error">{linkError}</InfoNotice> : null}
      <div className="grid-2" style={{ marginTop: 12 }}>
        <SelectField label="Document type" value={kind} onChange={(e) => setKind(e.target.value as Kind)} options={KINDS.map((k) => ({ value: k, label: k }))} />
        <TextField label="Display name (optional)" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      </div>
      <div className="field" style={{ marginTop: 10 }}>
        <label htmlFor="doc-up">Upload document</label>
        <input
          id="doc-up"
          type="file"
          accept=".pdf,.docx,.png,.jpg,.jpeg"
          disabled={upload.pending}
          onChange={(e) => {
            const input = e.target;
            const f = input.files?.[0];
            setFileError(null);
            if (!f) return;
            const problem = validateHrDocument(f, config.hrDocumentUploadMaxBytes);
            if (problem) {
              input.value = '';
              return setFileError(problem);
            }
            void upload.run(f).then((ok) => {
              input.value = '';
              if (ok) setName('');
            });
          }}
        />
        <span className="hint">PDF, Word (.docx), PNG or JPEG, up to {limitMb} MB.</span>
        {fileError ? <span className="error" role="alert">{fileError}</span> : null}
        {upload.pending ? <span className="small muted" role="status">Uploading…</span> : null}
      </div>
    </Card>
  );
}
