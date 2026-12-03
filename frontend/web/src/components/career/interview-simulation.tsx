'use client';

import { useState } from 'react';
import { useAction } from '@/lib/hooks/use-action';
import { Button, ProgressBar } from '@/components/ui/primitives';
import { SelectField, TextArea } from '@/components/ui/form';

const STAR_QUESTIONS = [
  'Tell me about a time you handled a difficult stakeholder.',
  'Describe a project where you improved a process. What was the measurable result?',
  'Why do you want this role, and what will you achieve in your first 90 days?',
];
const STAR_CHECKS = ['Situation set clearly', 'Task / your responsibility explained', 'Specific actions you took', 'Measurable result'];

/** STAR practice with a rule-based readiness score; the caller records it (the backend decides any XP). */
export function InterviewSimulation({ roles, onRecord }: { roles: string[]; onRecord: (role: string, score: number) => Promise<{ xp: { award: number } }> }) {
  const [role, setRole] = useState(roles[0] ?? 'General');
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const [checks, setChecks] = useState<boolean[][]>(STAR_QUESTIONS.map(() => STAR_CHECKS.map(() => false)));
  const [finished, setFinished] = useState<number | null>(null);
  const record = useAction((score: number) => onRecord(role, score), {
    success: (r) => (r.xp.award ? `Simulation complete · +${r.xp.award} XP` : 'Simulation recorded'),
  });
  const finish = async () => {
    const lengthScore = answers.reduce((a, t) => a + Math.min(1, t.trim().split(/\s+/).length / 60), 0) / answers.length;
    const starScore = checks.flat().filter(Boolean).length / (STAR_QUESTIONS.length * STAR_CHECKS.length);
    const score = Math.round((lengthScore * 0.4 + starScore * 0.6) * 100);
    if (await record.run(score)) setFinished(score); // shown only once recorded
  };
  if (finished !== null) {
    return (
      <div className="stack">
        <p role="status">
          <strong>Readiness: {finished}%</strong> — based on answer depth and your STAR self-check (rule-based, not an AI assessment).
        </p>
        <ul style={{ paddingLeft: 20 }}>
          {checks.map((c, qi) =>
            c.some((x) => !x) ? (
              <li key={qi}>
                Q{qi + 1}: strengthen {STAR_CHECKS.filter((_, ci) => !c[ci]).join(', ').toLowerCase()}.
              </li>
            ) : null,
          )}
        </ul>
        <div>
          <Button
            onClick={() => {
              setFinished(null);
              setI(0);
              setAnswers(['', '', '']);
              setChecks(STAR_QUESTIONS.map(() => STAR_CHECKS.map(() => false)));
            }}
          >
            Practise again
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="stack">
      <SelectField label="Role you're practising for" value={role} onChange={(e) => setRole(e.target.value)} options={(roles.length ? roles : ['General']).map((r) => ({ value: r, label: r }))} />
      <ProgressBar value={i + 1} max={STAR_QUESTIONS.length} label="Interview simulation progress" />
      <TextArea label={`Question ${i + 1}: ${STAR_QUESTIONS[i]}`} value={answers[i]} onChange={(e) => setAnswers((a) => a.map((x, j) => (j === i ? e.target.value : x)))} rows={6} />
      <fieldset className="field">
        <legend>Self-check: did your answer include…</legend>
        <div className="chips">
          {STAR_CHECKS.map((c, ci) => (
            <label key={c} className="check">
              <input type="checkbox" checked={checks[i]![ci]} onChange={(e) => setChecks((all) => all.map((row, qi) => (qi === i ? row.map((v, k) => (k === ci ? e.target.checked : v)) : row)))} />
              <span>{c}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="row-between">
        <Button onClick={() => setI((x) => Math.max(0, x - 1))} disabled={i === 0}>
          Previous
        </Button>
        {i < STAR_QUESTIONS.length - 1 ? (
          <Button variant="primary" onClick={() => setI((x) => x + 1)} disabled={answers[i]!.trim().length < 20}>
            Next question
          </Button>
        ) : (
          <Button variant="primary" onClick={finish} disabled={answers[i]!.trim().length < 20} pending={record.pending}>
            Finish simulation
          </Button>
        )}
      </div>
    </div>
  );
}
