'use client';

import { use } from 'react';
import { useRouter } from 'next/navigation';
import { useOrgSource } from '@/lib/org-source';
import { useRecruitmentSource } from '@/lib/recruitment-source';
import { RecruitmentReady } from '@/components/recruitment/recruitment-state';
import { OrgGate } from '@/components/shell/org-guard';
import { EmptyState, LinkButton, PageHeader } from '@/components/ui/primitives';
import { VacancyEditor, blankVacancy } from '@/components/recruitment/recruitment-components';

/** Handles both /vacancies/new and /vacancies/[jobId]. */
export default function VacancyEditorPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = use(params);
  const router = useRouter();
  const { organization } = useOrgSource();
  const rec = useRecruitmentSource();
  const existing = rec.jobs.find((j) => j.id === jobId);
  const isNew = jobId === 'new';
  return (
    <OrgGate permission="recruitment.manage" module="recruitment">
      <RecruitmentReady rec={rec}>
      {organization ? (
        isNew || (existing && existing.organizationId === organization.id) ? (
          <>
            <PageHeader title={isNew ? 'New vacancy' : `Edit: ${existing!.title}`} description="Vacancies are synthetic in demo mode; publishing makes them visible on the public board and your HQ." />
            <VacancyEditor
              key={jobId}
              initial={isNew ? blankVacancy(organization.id, organization.district, rec.today) : existing!}
              onSaved={() => router.push('/org/recruitment')}
            />
          </>
        ) : (
          <EmptyState title="Vacancy not found in this organisation" action={<LinkButton href="/org/recruitment">Back to vacancies</LinkButton>} />
        )
      ) : null}
      </RecruitmentReady>
    </OrgGate>
  );
}
