'use client';

/**
 * Career development in API mode, with the same layout as the demo pages.
 * Scores, XP, levels, claims, course completion and unlocks come only from
 * the backend; nothing is computed or awarded locally.
 */
import Link from 'next/link';
import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { formatDateTime, getDistrict, parseDistrict, type SkillRating, type XpEvent } from '@grooveli/frontend-domain';
import { isApiError, missionClaimable, type CareerChallenge, type ChallengeResult } from '@grooveli/frontend-domain/api';
import { Badge, Button, Card, InfoNotice, PageHeader, ProgressBar, Stat } from '@/components/ui/primitives';
import { ChoiceChips, Checkbox } from '@/components/ui/form';
import { BarChart, Dialog, Tabs } from '@/components/ui/widgets';
import { ApiQueryView } from '@/components/integration/states';
import { useToast } from '@/components/ui/toast';
import { SkillsEditor } from '@/components/profile/editors';
import { InterviewSimulation } from './interview-simulation';
import { ProfileSourceState } from '@/components/profile/profile-source-state';
import { useAchievements, useAssessment, useCareerWrite, useChallenges, useCourses, useMissions } from '@/lib/api/career-hooks';
import { useApplications, useInterviews, useProgress } from '@/lib/api/application-hooks';
import { useJobMatches } from '@/lib/api/candidate-hooks';
import { getCareerService } from '@/lib/api/runtime';
import { useApiProfile, useProfileSource } from '@/lib/profile-source';
import { useAction } from '@/lib/hooks/use-action';

const svc = () => getCareerService();

export function careerErrorMessage(e: unknown): string {
  if (!isApiError(e)) return 'Something went wrong. Please try again.';
  if (e.outcomeUnknown) return "We couldn't confirm this. Refresh to see the current state before trying again.";
  switch (e.category) {
    case 'conflict':
      return 'Already done — the reward was claimed before.';
    case 'invalid-state':
      return 'Complete every objective first.';
    case 'rate-limited':
      return 'Too many attempts. Please try again later.';
    case 'validation':
      return 'Please answer every question.';
    case 'not-found':
      return "This item isn't available any more.";
    case 'unauthenticated':
      return 'Your session has ended. Please sign in again.';
    default:
      return 'That didn’t work. Please try again.';
  }
}

const eventsFor = (events: XpEvent[] | undefined, reason: XpEvent['reason']) => (events ?? []).filter((e) => e.reason === reason);
const xpToast = (award: number, done: string, reason?: string) => (award > 0 ? `${done} · +${award} XP` : reason || done);

// ── Missions page ──────────────────────────────────────────────────────────
function ApiQuizRunner({ challenge, onClose }: { challenge: CareerChallenge; onClose: () => void }) {
  const toast = useToast();
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<ChallengeResult | null>(null);
  const attempt = useCareerWrite((a: number[]) => svc().attemptChallenge(challenge.id, a), ['career-missions']);
  const review = new Map(result?.review.map((r) => [r.questionId, r]) ?? []);
  return (
    <div className="stack">
      {challenge.questions.map((q, i) => {
        const r = review.get(q.id);
        return (
          <fieldset key={q.id} className="field">
            <legend>
              {i + 1}. {q.prompt}
            </legend>
            <div className="stack" style={{ ['--gap' as string]: '4px', marginTop: 6 }}>
              {q.options.map((o, oi) => (
                <label key={o} className="check">
                  <input type="radio" name={q.id} checked={answers[q.id] === oi} disabled={!!result || attempt.isPending} onChange={() => setAnswers((a) => ({ ...a, [q.id]: oi }))} />
                  <span>
                    {o}
                    {r && oi === r.answer ? ' ✅' : ''}
                    {r && answers[q.id] === oi && !r.correct ? ' ❌' : ''}
                  </span>
                </label>
              ))}
            </div>
            {r?.explanation ? <p className="small muted">{r.explanation}</p> : null}
          </fieldset>
        );
      })}
      {attempt.error ? <InfoNotice tone="error">{careerErrorMessage(attempt.error)}</InfoNotice> : null}
      {result ? (
        <div className="row-between">
          <strong role="status">
            Score: {result.score}/{result.total}
          </strong>
          <Button onClick={onClose}>Close</Button>
        </div>
      ) : (
        <Button
          variant="primary"
          disabled={Object.keys(answers).length < challenge.questions.length}
          pending={attempt.isPending}
          onClick={async () => {
            const r = await attempt.run(challenge.questions.map((q) => answers[q.id]!));
            if (r) {
              setResult(r); // the server scores the attempt
              toast.push({ tone: 'success', message: xpToast(r.xp.award, 'Challenge complete', r.xp.reason) });
            }
          }}
        >
          Submit answers
        </Button>
      )}
    </div>
  );
}

function ApiAssessment({ done }: { done: boolean }) {
  const toast = useToast();
  const questions = useAssessment();
  const [a, setA] = useState<Record<string, string>>({});
  const submit = useCareerWrite((answers: Record<string, string>) => svc().submitAssessment(answers), ['career-missions']);
  return (
    <ApiQueryView query={questions} loadingLabel="Loading the assessment" isEmpty={(q) => q.length === 0} empty={{ title: 'No assessment available' }}>
      {(qs) => (
        <div className="stack">
          {done ? <Badge tone="success">Completed</Badge> : null}
          {qs.map((q) => (
            <ChoiceChips key={q.id} legend={q.prompt} value={a[q.id] ?? null} onChange={(v) => setA((x) => ({ ...x, [q.id]: v as string }))} options={q.options.map((o) => ({ value: o, label: o }))} />
          ))}
          <p className="small muted">Your answers guide mission suggestions. They are not shared with employers.</p>
          {submit.error ? <InfoNotice tone="error">{careerErrorMessage(submit.error)}</InfoNotice> : null}
          <div>
            <Button
              variant="primary"
              pending={submit.isPending}
              disabled={qs.some((q) => !a[q.id])}
              onClick={async () => {
                const r = await submit.run(a);
                if (r) toast.push({ tone: 'success', message: xpToast(r.award, done ? 'Assessment updated' : 'Assessment complete') });
              }}
            >
              {done ? 'Update assessment' : 'Complete assessment'}
            </Button>
          </div>
        </div>
      )}
    </ApiQueryView>
  );
}

function ApiMissions() {
  const params = useSearchParams();
  const district = parseDistrict(params.get('district'));
  const toast = useToast();
  const progress = useProgress();
  const missions = useMissions();
  const challenges = useChallenges();
  const profile = useApiProfile();
  const [quiz, setQuiz] = useState<CareerChallenge | null>(null);
  const [claiming, setClaiming] = useState<string | null>(null);
  const claim = useCareerWrite((id: string) => svc().claimMission(id), ['career-missions']);
  const record = useCareerWrite(({ role, score }: { role: string; score: number }) => svc().recordInterviewSimulation(role, score), ['career-missions']);
  const events = progress.data?.events;
  const completedChallenges = new Set(eventsFor(events, 'skill-challenge').map((e) => e.ref));
  const sorted = useMemo(() => [...(challenges.data ?? [])].sort((a, b) => (a.district === district ? -1 : 0) - (b.district === district ? -1 : 0)), [challenges.data, district]);

  return (
    <>
      <PageHeader
        title="Missions & XP"
        description="Structured career activities that build real skills. XP rewards meaningful progress — never application spam."
        badge={progress.data ? <Badge tone="primary">Level {progress.data.progress.level} · {progress.data.progress.xp} XP</Badge> : undefined}
      />
      {district ? <InfoNotice>Showing {getDistrict(district).name} challenges first (you arrived from the city).</InfoNotice> : null}
      <Tabs
        label="Missions sections"
        tabs={[
          {
            id: 'missions',
            label: 'Missions',
            content: (
              <ApiQueryView query={missions} loadingLabel="Loading missions" isEmpty={(m) => m.length === 0} empty={{ title: 'No missions for your profile yet', body: 'Missions match your professional orientation.' }}>
                {(list) => (
                  <div className="stack">
                    {claim.error ? <InfoNotice tone="error">{careerErrorMessage(claim.error)}</InfoNotice> : null}
                    <div className="grid" style={{ ['--min' as string]: '300px' }}>
                      {list.map((m) => {
                        const doneCount = m.objectives.filter((o) => o.done).length;
                        return (
                          <Card key={m.id} as="article" title={<h2 style={{ fontSize: '1.05rem' }}>{m.title}</h2>} actions={<Badge tone="primary">+{m.rewardXp} XP</Badge>}>
                            <p className="small muted">{m.description}</p>
                            <ProgressBar value={doneCount} max={m.objectives.length} label={`${m.title} progress`} />
                            <ul className="stack" style={{ listStyle: 'none', padding: 0, marginTop: 8, ['--gap' as string]: '4px' }}>
                              {m.objectives.map((o) => (
                                <li key={o.id} className="small">
                                  <span aria-hidden="true">{o.done ? '✅' : '⬜'}</span> {o.label}
                                  <span className="sr-only">{o.done ? ' (done)' : ' (to do)'}</span>
                                </li>
                              ))}
                            </ul>
                            <div style={{ marginTop: 10 }}>
                              {m.claimed ? (
                                <Badge tone="success">Claimed</Badge>
                              ) : (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={!missionClaimable(m) || claim.isPending}
                                  pending={claim.isPending && claiming === m.id}
                                  onClick={async () => {
                                    setClaiming(m.id);
                                    const r = await claim.run(m.id);
                                    if (r) toast.push({ tone: 'success', message: `Mission claimed · +${r.award} XP` });
                                  }}
                                >
                                  Claim reward
                                </Button>
                              )}
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  </div>
                )}
              </ApiQueryView>
            ),
          },
          {
            id: 'challenges',
            label: 'Skill challenges',
            content: (
              <ApiQueryView query={challenges} loadingLabel="Loading challenges" isEmpty={(c) => c.length === 0} empty={{ title: 'No challenges available' }}>
                {() => (
                  <div className="grid" style={{ ['--min' as string]: '240px' }}>
                    {sorted.map((c) => (
                      <Card key={c.id} as="article" title={<h2 style={{ fontSize: '1rem' }}>{c.title}</h2>} actions={<Badge>{getDistrict(c.district).name}</Badge>}>
                        <p className="small muted">
                          {c.skill} · {c.questions.length} questions · +{c.xp} XP (score ≥ 50%, once)
                        </p>
                        <div className="row" style={{ marginTop: 8 }}>
                          <Button size="sm" variant="primary" onClick={() => setQuiz(c)}>
                            {completedChallenges.has(c.id) ? 'Retry' : 'Start'}
                          </Button>
                          {completedChallenges.has(c.id) ? <Badge tone="success">XP earned</Badge> : null}
                        </div>
                      </Card>
                    ))}
                  </div>
                )}
              </ApiQueryView>
            ),
          },
          { id: 'assessment', label: 'Career assessment', content: <Card><ApiAssessment done={eventsFor(events, 'career-assessment').length > 0} /></Card> },
          {
            id: 'interview',
            label: 'Interview simulation',
            content: (
              <Card title="Interview simulation" actions={<Badge tone="mock">Rule-based feedback</Badge>}>
                <div id="interview-sim">
                  <InterviewSimulation
                    roles={profile.data?.preferences.desiredRoles ?? []}
                    onRecord={async (role, score) => {
                      const r = await record.run({ role, score });
                      if (!r) throw new Error(careerErrorMessage(record.error));
                      return { xp: r };
                    }}
                  />
                </div>
              </Card>
            ),
          },
          {
            id: 'xp',
            label: 'XP ledger',
            content: (
              <div className="grid-2">
                <Card title="How XP works">
                  <ul className="small" style={{ paddingLeft: 20 }}>
                    <li>Missions: reward shown on each mission, claimed once.</li>
                    <li>Skill challenges: XP once per challenge, for a score of at least 50%.</li>
                    <li>Courses, the career assessment, your profile and CV earn XP once.</li>
                    <li>Applications earn XP only when the role is a suitable match.</li>
                  </ul>
                  <p className="small muted" style={{ marginTop: 8 }}>
                    XP and levels are calculated by Grooveli&apos;s servers.
                  </p>
                </Card>
                <Card title="Recent XP">
                  <ApiQueryView query={progress} loadingRows={3} loadingLabel="Loading XP" isEmpty={(p) => p.events.length === 0} empty={{ title: 'No XP yet' }}>
                    {(p) => (
                      <ul className="small" style={{ paddingLeft: 20 }}>
                        {[...p.events]
                          .sort((a, b) => b.at.localeCompare(a.at))
                          .slice(0, 20)
                          .map((e) => (
                            <li key={e.id}>
                              +{e.amount} · {e.reason.replace(/-/g, ' ')} · {formatDateTime(e.at)}
                            </li>
                          ))}
                      </ul>
                    )}
                  </ApiQueryView>
                </Card>
              </div>
            ),
          },
        ]}
      />
      <Dialog open={!!quiz} onClose={() => setQuiz(null)} title={quiz?.title ?? ''}>
        {quiz ? <ApiQuizRunner key={quiz.id} challenge={quiz} onClose={() => setQuiz(null)} /> : null}
      </Dialog>
    </>
  );
}

export function ApiMissionsPage() {
  return (
    <Suspense fallback={null}>
      <ApiMissions />
    </Suspense>
  );
}

// ── Learning ───────────────────────────────────────────────────────────────
/** Skills missing from the candidate's best-fit jobs (from the backend's explainable matches). */
function useGapSkills() {
  const matches = useJobMatches({ page: 1, pageSize: 12 });
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of matches.data?.items ?? []) for (const s of m.match.missingSkills) counts.set(s, (counts.get(s) ?? 0) + 1);
    return counts;
  }, [matches.data]);
}

export function ApiLearningPage() {
  const toast = useToast();
  const courses = useCourses();
  const gaps = useGapSkills();
  const toggle = useCareerWrite(({ courseId, i, done }: { courseId: string; i: number; done: boolean }) => svc().setCourseModule(courseId, i, done), ['career-courses', 'career-missions']);
  return (
    <>
      <PageHeader title="Learning paths" description="Courses recommended from the skill gaps in jobs that fit you." />
      {toggle.error ? <InfoNotice tone="error">{careerErrorMessage(toggle.error)}</InfoNotice> : null}
      <ApiQueryView query={courses} loadingLabel="Loading courses" isEmpty={(c) => c.length === 0} empty={{ title: 'No courses yet' }}>
        {(list) => (
          <div className="grid" style={{ ['--min' as string]: '300px' }}>
            {[...list]
              .sort((a, b) => Number(gaps.has(b.skill)) - Number(gaps.has(a.skill)))
              .map((c) => {
                const done = c.completedModules;
                return (
                  <Card key={c.id} as="article" title={<h2 style={{ fontSize: '1.05rem' }}>{c.title}</h2>} actions={gaps.has(c.skill) ? <Badge tone="warning">Closes a gap</Badge> : <Badge>{c.skill}</Badge>}>
                    <p className="small muted">
                      {c.provider} · {c.hours}h · +{c.xp} XP on completion
                    </p>
                    <ProgressBar value={done.length} max={c.modules.length} label={`${c.title} progress`} />
                    <ul className="stack" style={{ listStyle: 'none', padding: 0, marginTop: 10, ['--gap' as string]: '4px' }}>
                      {c.modules.map((m, i) => (
                        <li key={m}>
                          <Checkbox
                            label={m}
                            checked={done.includes(i)}
                            disabled={toggle.isPending}
                            onChange={async () => {
                              const r = await toggle.run({ courseId: c.id, i, done: !done.includes(i) });
                              if (r?.completed && r.xp?.award) toast.push({ tone: 'success', message: `Course complete · +${r.xp.award} XP` });
                            }}
                          />
                        </li>
                      ))}
                    </ul>
                    {c.modules.length > 0 && done.length === c.modules.length ? (
                      <div style={{ marginTop: 8 }}>
                        <Badge tone="success">Completed</Badge>
                      </div>
                    ) : null}
                  </Card>
                );
              })}
          </div>
        )}
      </ApiQueryView>
    </>
  );
}

// ── Skills ─────────────────────────────────────────────────────────────────
export function ApiSkillsPage() {
  const src = useProfileSource();
  const progress = useProgress();
  const courses = useCourses();
  const challenges = useChallenges();
  const gaps = useGapSkills();
  const [draft, setDraft] = useState<SkillRating[] | null>(null);
  const save = useAction((s: SkillRating[]) => src.updateProfile({ skills: s }), { success: 'Skills saved' });
  if (!src.profile) return <ProfileSourceState src={src} />;
  const saved = src.profile.skills;
  const skills = draft ?? saved;
  const demand = [...gaps.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const results = eventsFor(progress.data?.events, 'skill-challenge');
  return (
    <>
      <PageHeader title="Skills" description="Self-rated skills drive job fit." />
      <div className="grid-2">
        <Card
          title="Your skills"
          actions={
            <Button variant="primary" size="sm" disabled={JSON.stringify(skills) === JSON.stringify(saved)} pending={save.pending} onClick={async () => (await save.run(skills)) && setDraft(null)}>
              Save
            </Button>
          }
        >
          <SkillsEditor value={skills} onChange={setDraft} />
        </Card>
        <div className="stack">
          <Card title="Skill levels">
            <BarChart horizontal title="Self-rated skill levels" data={saved.map((s) => ({ label: s.name, value: s.level }))} />
          </Card>
          <Card title="In demand for roles that fit you">
            {demand.length === 0 ? (
              <p className="muted small">No skill gaps found in your best-fit roles.</p>
            ) : (
              <ul className="stack" style={{ listStyle: 'none', padding: 0, ['--gap' as string]: '6px' }}>
                {demand.map(([skill, n]) => {
                  const course = courses.data?.some((c) => c.skill === skill);
                  const challenge = challenges.data?.some((c) => c.skill === skill);
                  return (
                    <li key={skill} className="row-between">
                      <span>
                        <strong>{skill}</strong> <span className="small muted">· asked by {n} roles</span>
                      </span>
                      <span className="small">
                        {course ? <Link href="/app/learning">Course</Link> : null}
                        {course && challenge ? ' · ' : null}
                        {challenge ? <Link href="/app/missions">Challenge</Link> : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <Card title="Challenge XP">
            {results.length === 0 ? (
              <p className="muted small">No challenge XP earned yet.</p>
            ) : (
              <ul className="small" style={{ paddingLeft: 20 }}>
                {results.map((r) => (
                  <li key={r.id}>
                    {challenges.data?.find((c) => c.id === r.ref)?.title ?? 'Skill challenge'}: +{r.amount} XP · {formatDateTime(r.at)}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

// ── Achievements ───────────────────────────────────────────────────────────
export function ApiAchievementsPage() {
  const achievements = useAchievements();
  const progress = useProgress();
  const missions = useMissions();
  const profile = useApiProfile();
  const apps = useApplications({ page: 1, pageSize: 1 });
  const offers = useApplications({ page: 1, pageSize: 1, status: 'offer' });
  const hired = useApplications({ page: 1, pageSize: 1, status: 'hired' });
  const interviews = useInterviews();
  const v = (n: number | undefined) => (n === undefined ? '—' : n);
  return (
    <>
      <PageHeader title="Achievements & career stats" description="Your trophy shelf." />
      <div className="grid" style={{ ['--min' as string]: '150px', marginBottom: 20 }}>
        <Stat label="Career level" value={v(progress.data?.progress.level)} />
        <Stat label="Missions completed" value={v(missions.data?.filter((m) => m.claimed).length)} />
        <Stat label="Certifications" value={v(profile.data?.certifications.length)} />
        <Stat label="Applications" value={v(apps.data?.total)} />
        <Stat label="Interviews" value={v(interviews.data?.length)} />
        <Stat label="Offers" value={offers.data && hired.data ? offers.data.total + hired.data.total : '—'} />
      </div>
      <ApiQueryView query={achievements} loadingLabel="Loading achievements" isEmpty={(a) => a.length === 0} empty={{ title: 'No achievements yet' }}>
        {(list) => (
          <Card title={`Achievements (${list.filter((a) => a.unlocked).length}/${list.length})`}>
            <ul className="grid" style={{ ['--min' as string]: '200px', listStyle: 'none', padding: 0 }}>
              {list.map((a) => (
                <li key={a.id} className="card stack" style={{ opacity: a.unlocked ? 1 : 0.55, boxShadow: 'none', ['--gap' as string]: '4px' }}>
                  <span style={{ fontSize: 32 }} aria-hidden="true">
                    {a.unlocked ? a.icon : '🔒'}
                  </span>
                  <strong>{a.title}</strong>
                  <span className="small muted">{a.description}</span>
                  <span>{a.unlocked ? <Badge tone="success">Unlocked</Badge> : <Badge>Locked</Badge>}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </ApiQueryView>
    </>
  );
}

// ── Dashboard ──────────────────────────────────────────────────────────────
export function CareerSummaryCard() {
  const missions = useMissions();
  const courses = useCourses();
  const achievements = useAchievements();
  return (
    <Card title="Career development">
      <ApiQueryView query={missions} loadingRows={2} loadingLabel="Loading missions">
        {(m) => {
          const ready = m.filter(missionClaimable).length;
          const inProgress = courses.data?.filter((c) => c.completedModules.length > 0 && c.completedModules.length < c.modules.length).length;
          const unlocked = achievements.data?.filter((a) => a.unlocked).length;
          return (
            <>
              <ul className="small stack" style={{ ['--gap' as string]: '6px' }}>
                <li>{ready ? <strong>{ready} mission reward{ready === 1 ? '' : 's'} ready to claim</strong> : `${m.filter((x) => x.claimed).length} of ${m.length} missions claimed`}</li>
                {inProgress !== undefined ? <li>{inProgress} course{inProgress === 1 ? '' : 's'} in progress</li> : null}
                {unlocked !== undefined && achievements.data ? <li>{unlocked} of {achievements.data.length} achievements unlocked</li> : null}
              </ul>
              <div className="row" style={{ marginTop: 12 }}>
                <Link className="btn btn-sm" href="/app/missions">
                  Missions
                </Link>
                <Link className="btn btn-sm" href="/app/learning">
                  Learning
                </Link>
              </div>
            </>
          );
        }}
      </ApiQueryView>
    </Card>
  );
}
