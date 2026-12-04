'use client';

import { DEFAULT_TIER_MODULES, MODULE_LABELS, type OrgModule, type SubscriptionTier } from '@grooveli/frontend-domain';
import { useDemoStore } from '@/lib/store/store';
import { useActiveOrg } from '@/lib/store/selectors';
import { getService } from '@/lib/services';
import { useAction } from '@/lib/hooks/use-action';
import { OrgGate } from '@/components/shell/org-guard';
import { Badge, Button, Card, MockNotice, PageHeader } from '@/components/ui/primitives';
import { Checkbox } from '@/components/ui/form';
import { useState } from 'react';
import { Dialog } from '@/components/ui/widgets';
import { ApiQueryView } from '@/components/integration/states';
import { config } from '@/lib/config';
import { useApiSubscription, useOrgSource } from '@/lib/org-source';

const TIERS: SubscriptionTier[] = ['starter', 'growth', 'enterprise'];
const MODULES = Object.keys(MODULE_LABELS) as OrgModule[];

function Subscription() {
  const { organization, workspace } = useActiveOrg();
  const overrides = useDemoStore((s) => s.tierModules);
  const setTier = useAction((t: SubscriptionTier) => getService().organizations.setTier(organization!.id, t), { success: 'Plan changed (mock — no billing)' });
  const setModules = useAction((t: SubscriptionTier, m: OrgModule[]) => getService().organizations.setTierModules(t, m), { success: 'Plan configuration updated' });
  return (
    <>
      <PageHeader title="Plan & modules" description="Module access by subscription tier." />
      <div className="stack">
        <MockNotice title="Configurable mock">Tiers, pricing and module bundles are not defined by the business yet. Changes here only toggle the demo gates — no billing.</MockNotice>
        <div className="grid-3">
          {TIERS.map((t) => {
            const modules = overrides[t] ?? DEFAULT_TIER_MODULES[t];
            const current = workspace?.tier === t;
            return (
              <Card key={t} title={<h2 style={{ textTransform: 'capitalize' }}>{t}</h2>} actions={current ? <Badge tone="success">Current</Badge> : null}>
                <div className="stack" style={{ ['--gap' as string]: '6px' }}>
                  {MODULES.map((m) => (
                    <Checkbox
                      key={m}
                      label={MODULE_LABELS[m]}
                      checked={modules.includes(m)}
                      onChange={(e) => setModules.run(t, e.target.checked ? [...modules, m] : modules.filter((x) => x !== m))}
                    />
                  ))}
                </div>
                <div className="row" style={{ marginTop: 12 }}>
                  {!current ? (
                    <Button size="sm" variant="primary" onClick={() => setTier.run(t)} pending={setTier.pending}>
                      Switch to {t}
                    </Button>
                  ) : null}
                  {overrides[t] ? (
                    <Button size="sm" variant="ghost" onClick={() => setModules.run(t, DEFAULT_TIER_MODULES[t])}>
                      Restore defaults
                    </Button>
                  ) : null}
                </div>
              </Card>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** API mode: the backend's current plan and enabled modules. Other plans' bundles and pricing are not exposed, so they are not shown. */
function ApiSubscription() {
  const src = useOrgSource();
  const sub = useApiSubscription();
  const [target, setTarget] = useState<SubscriptionTier | null>(null);
  const canChange = src.roles.includes('org-admin');
  const change = useAction((t: SubscriptionTier) => src.ops.setTier(t), { success: 'Plan changed' });
  return (
    <>
      <PageHeader title="Plan & modules" description="Your organisation's plan and the modules it includes." />
      <div className="stack">
        <ApiQueryView query={sub} loadingLabel="Loading your plan">
          {(s) => (
            <div className="grid-3">
              {TIERS.map((t) => {
                const current = s.tier === t;
                return (
                  <Card key={t} title={<h2 style={{ textTransform: 'capitalize' }}>{t}</h2>} actions={current ? <Badge tone="success">Current</Badge> : null}>
                    {current ? (
                      <ul className="small stack" style={{ ['--gap' as string]: '4px', listStyle: 'none', padding: 0 }}>
                        {MODULES.map((m) => (
                          <li key={m}>{s.modules.includes(m) ? '✅' : '—'} {MODULE_LABELS[m]}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="small muted">Module details for this plan are confirmed when you switch.</p>
                    )}
                    {!current && canChange ? (
                      <div className="row" style={{ marginTop: 12 }}>
                        <Button size="sm" variant="primary" disabled={change.pending} onClick={() => setTarget(t)}>
                          Switch to {t}
                        </Button>
                      </div>
                    ) : null}
                  </Card>
                );
              })}
            </div>
          )}
        </ApiQueryView>
        <p className="small muted">Billing, invoices and payment methods aren&apos;t available in Grooveli yet.{canChange ? '' : ' Only an organisation admin can change the plan.'}</p>
      </div>
      <Dialog
        open={!!target}
        onClose={() => setTarget(null)}
        title={`Switch to the ${target ?? ''} plan?`}
        actions={
          <>
            <Button onClick={() => setTarget(null)}>Cancel</Button>
            <Button variant="primary" pending={change.pending} onClick={async () => { if (target && (await change.run(target))) setTarget(null); }}>
              Switch plan
            </Button>
          </>
        }
      >
        <p>Modules not included in the new plan become unavailable to everyone in this organisation.</p>
      </Dialog>
    </>
  );
}

export default function SubscriptionPage() {
  return (
    <OrgGate permission="org.billing.view">
      {config.dataMode === 'api' ? <ApiSubscription /> : <Subscription />}
    </OrgGate>
  );
}
