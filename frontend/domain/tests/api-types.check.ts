/**
 * Compile-time assertions for the typed client (checked by `tsc`, not run).
 * Each @ts-expect-error must stay an error; if inference regresses to `any`,
 * typecheck fails here.
 */
import { createApiClient, type ResponseFor } from '../src/api';

const client = createApiClient({ baseUrl: '/api/v1' });

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>() => undefined as unknown as T;

export async function typeChecks() {
  // Enveloped response resolves to `data`.
  const jobs = await client.get('/jobs', { params: { query: { q: 'design', page: 1 } } });
  assert<Equals<typeof jobs.total, number>>();
  jobs.items[0]?.salaryMin.toFixed();

  // Bare response (/games) resolves to the body itself.
  const games = await client.get('/games');
  games.games[0]?.availability.toUpperCase();
  assert<Equals<ResponseFor<'/games', 'get'>, typeof games>>();

  // Path params are required when the template has them.
  await client.get('/jobs/{jobId}', { params: { path: { jobId: 'x' } } });
  // @ts-expect-error missing required options with path params
  await client.get('/jobs/{jobId}');
  // @ts-expect-error wrong path param name
  await client.get('/jobs/{jobId}', { params: { path: { id: 'x' } } });

  // Undocumented paths and methods are rejected.
  // @ts-expect-error not a documented path
  await client.get('/jobs/search-all');
  // @ts-expect-error /jobs has no DELETE
  await client.delete('/jobs');

  // Query params are typed.
  // @ts-expect-error unknown query param type
  await client.get('/jobs', { params: { query: { page: 'one' } } });

  // Request bodies are typed (login requires email + password).
  // @ts-expect-error body missing
  await client.post('/auth/login');
  // @ts-expect-error GET has no body
  await client.get('/city/world', { body: { x: 1 } });
}
