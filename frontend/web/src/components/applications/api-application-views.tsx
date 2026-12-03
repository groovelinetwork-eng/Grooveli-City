'use client';

/**
 * Candidate application journey in API mode: apply from the signed-in job
 * detail, application history and tracking, withdraw, candidate-visible
 * interviews and the dashboard summary. Everything shown comes from the
 * backend; nothing is simulated here. Mock mode keeps its own pages.
 */
import Link from 'next/link';
import { useState } from 'react';
import { formatDate, formatDateTime, SUITABLE_MATCH_THRESHOLD, type Job, type MatchResult } from '@grooveli/frontend-domain';
import { profileCompletion, canWithdraw, isApiError, isUncertainWrite, type CandidateApplication, type CandidateInterview } from '@grooveli/frontend-domain/api';
import { STATUS_TONE, PIPELINE_STAGES as PIPELINE } from '@/lib/labels';
import { Badge, Button, Card, InfoNotice, LinkButton, PageHeader, ProgressBar } from '@/components/ui/primitives';
import { TextArea } from '@/components/ui/form';
import { Dialog } from '@/components/ui/widgets';
import { ApiQueryView } from '@/components/integration/states';
import { EnterCityButton } from '@/components/enter-city-button';
import { usePublicJob, usePublicOrganization } from '@/lib/api/hooks';
import { useAuth } from '@/lib/auth/api-auth';
import { useApiProfile } from '@/lib/profile-source';
import { useApplicationForJob, useApplications, useApplyToJob, useCv, useInterviews, useProgress, useWithdrawApplication } from '@/lib/api/application-hooks';

const COVER_MIN = 20;
const COVER_MAX = 5000;
const PAGE_SIZE = 20;

/** Plain-language messages for application writes. An unknown outcome is never reported as a failure. */
export function applicationErrorMessage(e: unknown, action: 'apply' | 'withdraw'): string {
  if (!isApiError(e)) return 'Something went wrong. Please try again.';
  if (isUncertainWrite(e)) {
    return action === 'apply'
      ? "We couldn't confirm whether your application was received. Check its status before trying again."
      : "We couldn't confirm the withdrawal. Refresh your applications to see the current status.";
  }
  switch (e.category) {
    case 'unauthenticated':
      return 'Your session has ended. Please sign in again.';
    case 'conflict':
      return "You've already applied to this job.";
    case 'invalid-state':
      return action === 'apply' ? 'This job is no longer accepting applications.' : 'This application can no longer be withdrawn.';
    case 'validation':
      return `Please check your cover note (${COVER_MIN}–${COVER_MAX.toLocaleString()} characters).`;
    case 'rate-limited':
      return "You've reached today's application limit. Please try again tomorrow.";
    case 'not-found':
      return action === 'apply' ? "This job isn't available any more." : "This application wasn't found.";
    case 'forbidden':
      return "Your account can't do this.";
    default:
      return action === 'apply' ? 'Submitting failed. Please try again.' : 'Withdrawing failed. Please try again.';
  }
}

export function isJobOpen(job: Job, now = Date.now()): boolean {
  return job.status === 'published' && (!job.closesOn || new Date(`${job.closesOn.slice(0, 10)}T23:59:59Z`).getTime() >= now);
}

/** Header action on the signed-in job detail: Apply, or the existing application's status. */
export function ApplyAction({ job, orgName, match }: { job: Job; orgName?: string; match?: MatchResult }) {
  const existing = useApplicationForJob(job.id);
  const [open, setOpen] = useState(false);
  const openForApplications = isJobOpen(job);
  const action = existing.isPending ? (
    <Button variant="primary" disabled>
      Checking…
    </Button>
  ) : existing.data && existing.data.status !== 'withdrawn' ? (
    <LinkButton href="/app/applications" variant="primary">
      Applied · {existing.data.status}
    </LinkButton>
  ) : (
    <Button variant="primary" onClick={() => setOpen(true)} disabled={!openForApplications || existing.isError} title={openForApplications ? undefined : 'This job is closed'}>
      {existing.data?.status === 'withdrawn' ? 'Apply again' : 'Apply'}
    </Button>
  );
  return (
    <>
      {action}
      {/* Stays mounted after the cache shows the new application, so the confirmation is visible. */}
      {open ? <ApplyDialog job={job} orgName={orgName} match={match} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function ApplyDialog({ job, orgName, match, onClose }: { job: Job; orgName?: string; match?: MatchResult; onClose: () => void }) {
  const auth = useAuth();
  const cv = useCv();
  const apply = useApplyToJob(job.id);
  const existing = useApplicationForJob(job.id);
  const [draftStep, setStep] = useState<'compose' | 'confirm'>('compose');
  const step = apply.isSuccess ? 'done' : draftStep;
  const [draft, setLetter] = useState<string | null>(null);
  // Follows the organisation name until the candidate edits it.
  const letter = draft ?? `Dear ${orgName ?? 'hiring'} team,\n\nI'd like to apply for the ${job.title} role.\n\nKind regards,\n${auth.session?.user.displayName ?? ''}`;
  const length = letter.trim().length;
  const unknown = isUncertainWrite(apply.error);
  const close = () => {
    if (!apply.isPending) onClose();
  };

  return (
    <Dialog
      open
      onClose={close}
      title={step === 'compose' ? `Apply: ${job.title}` : step === 'confirm' ? 'Confirm submission' : 'Application sent'}
      actions={
        step === 'compose' ? (
          <>
            <Button onClick={close}>Cancel</Button>
            <Button variant="primary" onClick={() => setStep('confirm')} disabled={length < COVER_MIN || length > COVER_MAX}>
              Review
            </Button>
          </>
        ) : step === 'confirm' ? (
          <>
            <Button onClick={() => setStep('compose')} disabled={apply.isPending}>
              Back
            </Button>
            {unknown ? (
              <Button pending={existing.isFetching} onClick={() => void existing.refetch()}>
                Check status
              </Button>
            ) : null}
            <Button
              variant="primary"
              pending={apply.isPending}
              onClick={() => {
                apply.submit(letter.trim());
              }}
            >
              {unknown ? 'Submit again' : 'Confirm & submit'}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={onClose}>Close</Button>
            <LinkButton href="/app/applications" variant="primary">
              View applications
            </LinkButton>
          </>
        )
      }
    >
      {step === 'compose' ? (
        <div className="stack">
          <TextArea
            label="Cover note"
            value={letter}
            onChange={(e) => setLetter(e.target.value)}
            rows={8}
            maxLength={COVER_MAX}
            hint={`${COVER_MIN}–${COVER_MAX.toLocaleString()} characters (${length}).`}
          />
          {match && match.score < SUITABLE_MATCH_THRESHOLD ? (
            <InfoNotice>
              This role is a {match.band} fit ({match.score}%). You can still apply, but it won&apos;t earn XP — Grooveli rewards suitable applications, not volume.
            </InfoNotice>
          ) : null}
        </div>
      ) : step === 'confirm' ? (
        <div className="stack">
          <p>
            You&apos;re about to apply to {orgName ? <strong>{orgName}</strong> : 'this employer'} for <strong>{job.title}</strong> with your Grooveli profile.
          </p>
          <p className="small muted">
            {cv.data ? `CV on file: ${cv.data.name} (${cv.data.sizeKb} KB, added ${formatDate(cv.data.addedAt)}).` : cv.isSuccess ? 'No CV on file. A CV is not required to apply.' : null}
          </p>
          <p className="small muted">The employer receives this application. Please confirm.</p>
          {apply.error ? <InfoNotice tone="error">{applicationErrorMessage(apply.error, 'apply')}</InfoNotice> : null}
          {unknown && existing.data && existing.data.status !== 'withdrawn' ? (
            <InfoNotice>
              Your application was received (status: {existing.data.status}). <Link href="/app/applications">View applications</Link>
            </InfoNotice>
          ) : null}
        </div>
      ) : (
        <div className="stack">
          <p>
            {apply.data?.outcome === 'already-applied' ? 'You had already applied to this job.' : 'Your application was submitted.'} Status:{' '}
            <Badge tone={STATUS_TONE[apply.data?.application.status ?? 'submitted']}>{apply.data?.application.status ?? 'submitted'}</Badge>
          </p>
          {apply.data?.outcome === 'submitted' && apply.data.xpAward > 0 ? <p className="small">+{apply.data.xpAward} XP for a suitable application.</p> : null}
        </div>
      )}
    </Dialog>
  );
}

function ApplicationCard({ a, onWithdraw }: { a: CandidateApplication; onWithdraw: (a: CandidateApplication) => void }) {
  const job = usePublicJob(a.jobId);
  const org = usePublicOrganization(job.data?.organizationId);
  const stageIndex = PIPELINE.indexOf(a.status);
  return (
    <Card
      as="article"
      title={
        <div>
          <h2 style={{ fontSize: '1.05rem' }}>
            <Link href={`/app/jobs/${a.jobId}`}>{job.data?.title ?? (job.isError ? 'Job no longer listed' : 'Loading job…')}</Link>
          </h2>
          <p className="small muted">
            {org.data?.profile.name ? `${org.data.profile.name} · ` : ''}applied {formatDateTime(a.submittedAt)} · fit {a.fitScore}%
          </p>
        </div>
      }
      actions={
        <>
          <Badge tone={STATUS_TONE[a.status]}>{a.status}</Badge>
          {canWithdraw(a.status) ? (
            <Button size="sm" variant="danger" onClick={() => onWithdraw(a)}>
              Withdraw
            </Button>
          ) : null}
        </>
      }
    >
      {stageIndex >= 0 ? (
        <ol className="steps" aria-label="Application progress">
          {PIPELINE.map((s, i) => (
            <li key={s} aria-current={i === stageIndex ? 'step' : undefined} data-done={i < stageIndex}>
              {i < stageIndex ? '✓ ' : ''}
              {s}
            </li>
          ))}
        </ol>
      ) : null}
      <details>
        <summary className="small" style={{ cursor: 'pointer' }}>
          History ({a.history.length})
        </summary>
        <ul className="small" style={{ paddingLeft: 20, marginTop: 6 }}>
          {a.history.map((h, i) => (
            <li key={i}>
              {formatDateTime(h.at)} — {h.status}
              {h.note ? ` (${h.note})` : ''}
            </li>
          ))}
        </ul>
        {a.coverLetter ? <p className="small muted" style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{a.coverLetter}</p> : null}
      </details>
    </Card>
  );
}

export function ApiApplications() {
  const [page, setPage] = useState(1);
  const apps = useApplications({ page, pageSize: PAGE_SIZE });
  const withdraw = useWithdrawApplication();
  const [target, setTarget] = useState<CandidateApplication | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Applications" description="Track every application from submission to offer." />
      <div className="stack">
        {notice ? <InfoNotice>{notice}</InfoNotice> : null}
        <ApiQueryView
          query={apps}
          loadingLabel="Loading applications"
          isEmpty={(p) => p.items.length === 0}
          empty={{ title: 'No applications yet', body: "When you apply, you'll track progress here.", action: <LinkButton href="/app/jobs" variant="primary">Find jobs</LinkButton> }}
        >
          {(p) => (
            <>
              {p.items.map((a) => (
                <ApplicationCard key={a.id} a={a} onWithdraw={setTarget} />
              ))}
              {p.total > PAGE_SIZE ? (
                <div className="row-between">
                  <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                    ← Previous
                  </Button>
                  <span className="small muted">
                    Page {page} of {Math.ceil(p.total / PAGE_SIZE)}
                  </span>
                  <Button size="sm" disabled={!p.hasNextPage} onClick={() => setPage(page + 1)}>
                    Next →
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </ApiQueryView>
      </div>
      <Dialog
        open={!!target}
        onClose={() => !withdraw.isPending && setTarget(null)}
        title="Withdraw application?"
        actions={
          <>
            <Button onClick={() => setTarget(null)} disabled={withdraw.isPending}>
              Keep application
            </Button>
            <Button
              variant="danger"
              pending={withdraw.isPending}
              onClick={() => {
                if (!target || withdraw.isPending) return;
                withdraw.mutate(target.id, {
                  onSuccess: () => {
                    setNotice('Application withdrawn.');
                    setTarget(null);
                  },
                });
              }}
            >
              Withdraw
            </Button>
          </>
        }
      >
        <p>The employer will see that you withdrew. You can apply again later if the role is still open.</p>
        {withdraw.error ? <InfoNotice tone="error">{applicationErrorMessage(withdraw.error, 'withdraw')}</InfoNotice> : null}
      </Dialog>
    </>
  );
}

function InterviewCard({ i }: { i: CandidateInterview }) {
  const job = usePublicJob(i.jobId);
  const org = usePublicOrganization(job.data?.organizationId);
  return (
    <Card
      as="article"
      title={
        <div>
          <h2 style={{ fontSize: '1.05rem' }}>
            <Link href={`/app/jobs/${i.jobId}`}>{job.data?.title ?? (job.isError ? 'Job no longer listed' : 'Loading job…')}</Link>
            {org.data?.profile.name ? ` · ${org.data.profile.name}` : ''}
          </h2>
          <p className="small muted">
            {formatDateTime(i.scheduledAt)} · {i.durationMin} min · {i.format}
            {i.interviewers.length ? ` · with ${i.interviewers.join(', ')}` : ''}
          </p>
        </div>
      }
      actions={<Badge tone={i.status === 'scheduled' ? 'warning' : 'default'}>{i.status}</Badge>}
    >
      {i.format === 'virtual-hq' && job.data ? (
        <div className="row">
          <span className="small">This interview takes place at the company&apos;s virtual HQ.</span>
          <EnterCityButton district={job.data.district} organizationId={job.data.organizationId} label="Go to HQ" />
        </div>
      ) : (
        <p className="small muted">Joining details come from the employer.</p>
      )}
    </Card>
  );
}

export function ApiInterviews() {
  const interviews = useInterviews();
  return (
    <>
      <PageHeader title="Interviews" description="Interviews employers have scheduled with you." />
      <div className="stack">
        <ApiQueryView
          query={interviews}
          loadingLabel="Loading interviews"
          isEmpty={(list) => list.length === 0}
          empty={{ title: 'No interviews yet', body: 'When an employer schedules an interview with you, it appears here.' }}
        >
          {(list) => (
            <>
              {[...list]
                .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
                .map((i) => (
                  <InterviewCard key={i.id} i={i} />
                ))}
            </>
          )}
        </ApiQueryView>
      </div>
    </>
  );
}

/** Dashboard cards from real candidate data (no invented stats). */
export function CandidateSummaryCards() {
  const apps = useApplications({ page: 1, pageSize: 5 });
  const interviews = useInterviews();
  const progress = useProgress();
  const profile = useApiProfile();
  return (
    <>
      <Card title="Profile">
        <ApiQueryView query={profile} loadingRows={2} loadingLabel="Loading profile">
          {(p) => {
            const c = profileCompletion(p);
            return (
              <>
                <ProgressBar value={c.percent} label="Profile completion" />
                <p className="small muted" style={{ marginTop: 6 }}>
                  {c.percent}% complete{c.missing.length ? ` · add ${c.missing.slice(0, 3).join(', ')}` : ''}
                </p>
                <div className="row" style={{ marginTop: 12 }}>
                  <LinkButton href="/app/profile" size="sm">
                    Edit profile
                  </LinkButton>
                  <LinkButton href="/app/cv" size="sm">
                    {p.cvFile ? 'Manage CV' : 'Upload CV'}
                  </LinkButton>
                </div>
              </>
            );
          }}
        </ApiQueryView>
      </Card>
      <Card title="Applications">
        <ApiQueryView query={apps} loadingRows={2} loadingLabel="Loading applications" isEmpty={(p) => p.items.length === 0} empty={{ title: 'No applications yet', action: <LinkButton href="/app/jobs" size="sm">Find jobs</LinkButton> }}>
          {(p) => (
            <>
              <p className="small muted">{p.total} in total</p>
              <ul className="small stack" style={{ ['--gap' as string]: '6px', marginTop: 8 }}>
                {p.items.map((a) => (
                  <li key={a.id} className="row-between">
                    <JobTitle jobId={a.jobId} /> <Badge tone={STATUS_TONE[a.status]}>{a.status}</Badge>
                  </li>
                ))}
              </ul>
              <div style={{ marginTop: 12 }}>
                <LinkButton href="/app/applications" size="sm">
                  All applications
                </LinkButton>
              </div>
            </>
          )}
        </ApiQueryView>
      </Card>
      <Card title="Upcoming interviews">
        <ApiQueryView
          query={interviews}
          loadingRows={2}
          loadingLabel="Loading interviews"
          isEmpty={(list) => !list.some((i) => i.status === 'scheduled' && i.scheduledAt >= new Date().toISOString())}
          empty={{ title: 'No upcoming interviews' }}
        >
          {(list) => (
            <ul className="small stack" style={{ ['--gap' as string]: '6px' }}>
              {list
                .filter((i) => i.status === 'scheduled' && i.scheduledAt >= new Date().toISOString())
                .slice(0, 3)
                .map((i) => (
                  <li key={i.id}>
                    {formatDateTime(i.scheduledAt)} · <JobTitle jobId={i.jobId} />
                  </li>
                ))}
              <li>
                <Link href="/app/interviews">All interviews</Link>
              </li>
            </ul>
          )}
        </ApiQueryView>
      </Card>
      <Card title="Career progress">
        <ApiQueryView query={progress} loadingRows={2} loadingLabel="Loading progress">
          {({ progress: p }) => (
            <dl className="small stack" style={{ ['--gap' as string]: '6px' }}>
              <div>
                <dt className="muted">Level</dt>
                <dd>
                  {p.level} · {p.xpIntoLevel}/{p.xpForNextLevel} XP to next level
                </dd>
              </div>
              <div>
                <dt className="muted">Total XP · Reputation</dt>
                <dd>
                  {p.xp} · {p.reputation}
                </dd>
              </div>
            </dl>
          )}
        </ApiQueryView>
      </Card>
    </>
  );
}

function JobTitle({ jobId }: { jobId: string }) {
  const job = usePublicJob(jobId);
  return <Link href={`/app/jobs/${jobId}`}>{job.data?.title ?? (job.isError ? 'Job no longer listed' : '…')}</Link>;
}
