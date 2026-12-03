'use client';

/**
 * Integration states for API-backed views. Built on the existing design
 * primitives (LoadingState, EmptyState, ErrorState, InfoNotice), so API
 * mode looks like the rest of Grooveli. Every state comes from the shared
 * `viewState` classifier, which never turns a failure into "no results".
 */
import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import type { UseQueryResult } from '@tanstack/react-query';
import { viewState, type ViewStateKind } from '@grooveli/frontend-domain/api';
import { EmptyState, ErrorState, InfoNotice, LinkButton, LoadingState } from '@/components/ui/primitives';
import { useConnectivity } from '@/lib/api/hooks';
import { config } from '@/lib/config';
import { canRenderInMode, routeIntegration, type FeatureIntegration } from '@/lib/integration/registry';

const COPY: Record<Exclude<ViewStateKind, 'data' | 'loading' | 'empty'>, { title: string; body: string }> = {
  slow: { title: 'Waking up the Grooveli server', body: 'The first request after a quiet period can take up to a minute. Your data will appear as soon as it responds.' },
  unauthenticated: { title: 'Sign in required', body: 'Sign in to see this information.' },
  forbidden: { title: 'No access', body: 'Your role does not include access to this information. Ask an organisation admin if you need it.' },
  'plan-restricted': { title: 'Not included in your plan', body: "This module is not part of your organisation's subscription plan." },
  'not-found': { title: 'Not found', body: 'This item does not exist or is no longer available.' },
  unavailable: { title: 'Service temporarily unavailable', body: 'Grooveli could not complete this request right now. Please try again shortly.' },
  network: { title: 'Connection problem', body: 'We could not reach Grooveli. Check your connection and try again.' },
  unexpected: { title: 'Unexpected response', body: 'The server sent a response we could not read. Please try again; if it keeps happening, report it with the reference below.' },
  error: { title: 'Something needs attention', body: '' },
};

export interface ApiQueryViewProps<T> {
  query: Pick<UseQueryResult<T>, 'status' | 'data' | 'error' | 'isFetching' | 'refetch'>;
  children: (data: T) => ReactNode;
  isEmpty?: (data: T) => boolean;
  empty?: { title: string; body?: ReactNode; action?: ReactNode };
  loadingLabel?: string;
  loadingRows?: number;
}

/** Renders loading, slow, empty, error, restricted and data states for one query. */
export function ApiQueryView<T>({ query, children, isEmpty, empty, loadingLabel, loadingRows }: ApiQueryViewProps<T>) {
  const connectivity = useConnectivity();
  const state = viewState(query, { isEmpty, connectivity });
  const retry = state.canRetry ? () => void query.refetch() : undefined;

  switch (state.kind) {
    case 'loading':
      return <LoadingState label={loadingLabel} rows={loadingRows} />;
    case 'slow':
      return (
        <div className="stack" role="status" aria-live="polite">
          <InfoNotice>
            <strong>{COPY.slow.title}…</strong> {COPY.slow.body}
          </InfoNotice>
          <LoadingState label={loadingLabel} rows={loadingRows} />
        </div>
      );
    case 'empty':
      return (
        <EmptyState title={empty?.title ?? 'Nothing here yet'} action={empty?.action}>
          {empty?.body}
        </EmptyState>
      );
    case 'data':
      return (
        <>
          {state.refreshing ? (
            <p className="small muted" role="status" aria-live="polite">
              Updating…
            </p>
          ) : null}
          {children(state.data as T)}
        </>
      );
    case 'unauthenticated':
      return (
        <InfoNotice>
          <strong>{COPY.unauthenticated.title}.</strong> {COPY.unauthenticated.body}
        </InfoNotice>
      );
    case 'forbidden':
    case 'plan-restricted':
    case 'not-found':
      return (
        <InfoNotice>
          <strong>{COPY[state.kind].title}.</strong> {state.error?.message && state.kind !== 'not-found' ? state.error.message : COPY[state.kind].body}
        </InfoNotice>
      );
    default: {
      const copy = COPY[state.kind];
      return (
        <ErrorState title={copy.title} retry={retry}>
          <p className="small">{state.kind === 'error' && state.error ? state.error.message : copy.body}</p>
          {state.error?.requestId ? <p className="small muted">Reference: {state.error.requestId}</p> : null}
        </ErrorState>
      );
    }
  }
}

/** Shown in API mode for features whose integration stage has not shipped. */
export function IntegrationPending({ feature }: { feature: FeatureIntegration }) {
  const unavailable = feature.status === 'backend-unavailable';
  return (
    <div className="container section stack" style={{ maxWidth: 720 }}>
      <div className="empty" role="status">
        <p style={{ fontWeight: 600, color: 'var(--g-text)', fontSize: '1.1rem' }}>{feature.label}: {unavailable ? 'not available yet' : 'coming to live mode'}</p>
        <p className="small">
          {unavailable
            ? 'The Grooveli backend does not offer this capability yet.'
            : `This area is not yet connected to the Grooveli API${feature.stage ? ` (integration step ${feature.stage})` : ''}. To avoid showing demo records as if they were real, it is hidden in live mode.`}
        </p>
        <p className="small muted">Developers can explore it with synthetic data by running the app with NEXT_PUBLIC_DATA_MODE=mock.</p>
        <div style={{ marginTop: 12 }} className="row">
          <LinkButton href="/" size="sm">
            Home
          </LinkButton>
          <LinkButton href="/help" size="sm" variant="ghost">
            Help
          </LinkButton>
        </div>
      </div>
    </div>
  );
}

/**
 * Wraps route content. Mock mode renders everything; API mode renders only
 * integrated or frontend-only routes and shows IntegrationPending otherwise.
 * Layouts without their own header pass `chrome` so the pending page keeps
 * the site navigation.
 */
export function IntegrationRouteGate({ children, chrome }: { children: ReactNode; chrome?: ReactNode }) {
  const pathname = usePathname() ?? '/';
  const feature = routeIntegration(pathname);
  if (canRenderInMode(feature, config.dataMode)) return <>{children}</>;
  if (!chrome) return <IntegrationPending feature={feature} />;
  return (
    <>
      {chrome}
      <main id="main">
        <IntegrationPending feature={feature} />
      </main>
    </>
  );
}

/** Global API-mode status: identifies live mode and surfaces cold starts or outages. */
export function ApiModeBanner() {
  const c = useConnectivity();
  if (config.dataMode !== 'api') return null;
  if (c.status === 'waking') {
    return (
      <div className="banner banner-api-status" role="status" aria-live="polite">
        Waking up the Grooveli server… the first request after a quiet period can take up to a minute.
      </div>
    );
  }
  if (c.status === 'slow') {
    return (
      <div className="banner banner-api-status" role="status" aria-live="polite">
        Grooveli is responding slowly. Your request is still in progress.
      </div>
    );
  }
  if (c.status === 'unreachable') {
    return (
      <div className="banner banner-api-status banner-api-down" role="status" aria-live="polite">
        Grooveli is not reachable right now. Live data will load when the connection recovers.
      </div>
    );
  }
  return null;
}
