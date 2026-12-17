'use client';

import { useInfiniteQuery, useQuery, type QueryClient } from '@tanstack/react-query';
import { socialQueries, type ApiMessage, type CommunitySearch, type Paginated, type PeopleSearch } from '@grooveli/frontend-domain/api';
import { useAuth } from '@/lib/auth/api-auth';
import { getSocialService } from '@/lib/api/runtime';
import { queryKeys } from '@grooveli/frontend-domain/api';

const SOCIAL_REFRESH_RESOURCES = [
  'social-people',
  'social-connections',
  'social-invitations',
  'social-communities',
  'social-community',
  'social-posts',
  'social-event',
  'conversations',
  'messages',
  'privacy',
  'notifications',
] as const;

export interface PendingMessageSubmission {
  conversationId: string;
  text: string;
  key: string;
}

export function messageSubmissionKey(
  previous: PendingMessageSubmission | null,
  conversationId: string,
  text: string,
  createKey: () => string = () => crypto.randomUUID(),
): string {
  return previous?.conversationId === conversationId && previous.text === text ? previous.key : createKey();
}

export async function invalidateSocialQueries(client: QueryClient, userId: string) {
  await Promise.all(
    SOCIAL_REFRESH_RESOURCES.map((resource) => client.invalidateQueries({ queryKey: queryKeys.user('api', userId, resource) })),
  );
}

function useSocialQuery<T>(factory: (userId: string) => { queryKey: readonly unknown[]; queryFn: (context: { signal: AbortSignal }) => Promise<T>; staleTime: number }) {
  const auth = useAuth();
  const userId = auth.session?.user.id ?? '';
  const query = factory(userId);
  return useQuery({ ...query, queryKey: [...query.queryKey], queryFn: auth.epoch.guard(query.queryFn), enabled: !!userId });
}

export function useSocialPeople(search: PeopleSearch) {
  return useSocialQuery((userId) => socialQueries.people(getSocialService(), userId, search));
}

/**
 * Name and headline for a connection, looked up in the people directory
 * (`GET /social/people`; there is no get-profile-by-id endpoint). People who
 * are not discoverable, or are beyond the lookup page, fall back to a neutral
 * label instead of showing an internal id.
 */
export function connectionPerson(profileId: string, ...directories: readonly (readonly { id: string; name: string; headline: string }[] | undefined)[]): { name: string; headline: string | null; known: boolean } {
  for (const list of directories) {
    const hit = list?.find((p) => p.id === profileId);
    if (hit) return { name: hit.name.trim() || 'Grooveli member', headline: hit.headline.trim() || null, known: true };
  }
  return { name: 'Grooveli member', headline: null, known: false };
}

export function useSocialConnections() {
  return useSocialQuery((userId) => socialQueries.connections(getSocialService(), userId));
}

export function useSocialInvitations() {
  return useSocialQuery((userId) => socialQueries.invitations(getSocialService(), userId));
}

export function useSocialCommunities(search: CommunitySearch) {
  const auth = useAuth();
  const viewer = auth.session?.user.id ?? null;
  const query = socialQueries.communities(getSocialService(), viewer, search);
  return useQuery({ ...query, queryKey: [...query.queryKey], queryFn: auth.epoch.guard(query.queryFn), enabled: auth.status === 'authenticated' || auth.status === 'anonymous' });
}

export function useSocialCommunity(communityId: string) {
  const auth = useAuth();
  const viewer = auth.session?.user.id ?? null;
  const query = socialQueries.community(getSocialService(), viewer, communityId);
  return useQuery({ ...query, queryKey: [...query.queryKey], queryFn: auth.epoch.guard(query.queryFn), enabled: !!communityId && (auth.status === 'authenticated' || auth.status === 'anonymous') });
}

export function useSocialEvent(eventId: string) {
  const auth = useAuth();
  const viewer = auth.session?.user.id ?? null;
  const query = socialQueries.event(getSocialService(), viewer, eventId);
  return useQuery({ ...query, queryKey: [...query.queryKey], queryFn: auth.epoch.guard(query.queryFn), enabled: !!eventId && (auth.status === 'authenticated' || auth.status === 'anonymous') });
}

export function useSocialConversations(page = 1) {
  return useSocialQuery((userId) => socialQueries.conversations(getSocialService(), userId, page));
}

export function useSocialMessages(conversationId: string) {
  const auth = useAuth();
  const userId = auth.session?.user.id ?? '';
  const svc = getSocialService();
  return useInfiniteQuery({
    queryKey: queryKeys.user('api', userId, 'messages', { conversationId }),
    queryFn: auth.epoch.guard(({ signal, pageParam }: { signal: AbortSignal; pageParam: string | undefined }): Promise<Paginated<ApiMessage>> => svc.listMessages(conversationId, { before: pageParam }, { signal })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: Paginated<ApiMessage>) => {
      if (!lastPage.hasNextPage || lastPage.items.length === 0) return undefined;
      return lastPage.items.reduce((earliest, message) => Date.parse(message.at) < Date.parse(earliest) ? message.at : earliest, lastPage.items[0]!.at);
    },
    staleTime: 30_000,
    enabled: !!userId && !!conversationId,
  });
}
