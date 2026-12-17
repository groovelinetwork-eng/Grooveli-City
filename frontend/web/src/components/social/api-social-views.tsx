'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DISTRICTS, formatDateTime, getDistrict, type DistrictId } from '@grooveli/frontend-domain';
import { validateMessageText, validateOtherPerson, validatePostText, type ApiCommunityPost, type EventSearch } from '@grooveli/frontend-domain/api';
import { Badge, Button, Card, InfoNotice, PageHeader } from '@/components/ui/primitives';
import { TextArea } from '@/components/ui/form';
import { ReportDialog } from '@/components/privacy-settings';
import { ApiQueryView } from '@/components/integration/states';
import { useAuth } from '@/lib/auth/api-auth';
import { getSocialService } from '@/lib/api/runtime';
import { useEvents } from '@/lib/api/hooks';
import { connectionPerson, invalidateSocialQueries, messageSubmissionKey, useSocialCommunity, useSocialCommunities, useSocialConnections, useSocialConversations, useSocialEvent, useSocialInvitations, useSocialMessages, useSocialPeople, type PendingMessageSubmission } from '@/lib/social-source';

export function ApiSocialNav() {
  return (
    <nav aria-label="Social" className="row" style={{ marginBottom: 16 }}>
      <Link className="btn btn-sm" href="/social">Discover</Link>
      <Link className="btn btn-sm" href="/social/people">People &amp; connections</Link>
      <Link className="btn btn-sm" href="/social/invitations">Invitations</Link>
      <Link className="btn btn-sm" href="/social/messages">Messages</Link>
      <Link className="btn btn-sm" href="/app/settings">Privacy &amp; safety</Link>
    </nav>
  );
}

export function ApiSocialPage() {
  const [eventDistrict, setEventDistrict] = useState<DistrictId | ''>('');
  const [eventKind, setEventKind] = useState<EventSearch['kind'] | ''>('');
  const [eventPage, setEventPage] = useState(1);
  const [communityQuery, setCommunityQuery] = useState('');
  const [communityDistrict, setCommunityDistrict] = useState<DistrictId | ''>('');
  const [communityPage, setCommunityPage] = useState(1);
  const events = useEvents({ page: eventPage, pageSize: 12, from: new Date().toISOString().slice(0, 10), district: eventDistrict || undefined, kind: eventKind || undefined });
  const communities = useSocialCommunities({ q: communityQuery, district: communityDistrict || undefined, page: communityPage, pageSize: 12 });
  return <div className="container section"><PageHeader title="Events & communities" description="Discover public events and professional communities across Grooveli City." /><ApiSocialNav /><div className="stack">
    <ApiQueryView query={events} isEmpty={(p) => p.items.length === 0} empty={{ title: 'No public events match those filters' }}>{(p) => <section className="stack"><div className="row-between"><h2>Upcoming events</h2><div className="row"><label>District<select value={eventDistrict} onChange={(e) => { setEventDistrict(e.target.value as DistrictId | ''); setEventPage(1); }}><option value="">All districts</option>{DISTRICTS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label><label>Type<select value={eventKind} onChange={(e) => { setEventKind(e.target.value as EventSearch['kind'] | ''); setEventPage(1); }}><option value="">All types</option>{['career-fair', 'meetup', 'workshop', 'social', 'conference'].map((kind) => <option key={kind} value={kind}>{kind.replace('-', ' ')}</option>)}</select></label></div></div><div className="grid" style={{ ['--min' as string]: '280px' }}>{p.items.map((e) => <article key={e.id} className="card stack"><Badge tone="primary">{e.kind.replace('-', ' ')}</Badge><h3><Link href={`/social/events/${e.id}`}>{e.title}</Link></h3><p className="small muted">{formatDateTime(e.start)} · {e.venue} · {getDistrict(e.district).name}</p><p className="small">{e.description}</p><p className="small muted">{e.attendeeCount}/{e.capacity} attending · hosted by {e.host}</p></article>)}</div><div className="row"><Button size="sm" disabled={eventPage <= 1} onClick={() => setEventPage((n) => Math.max(1, n - 1))}>Previous</Button><span className="small muted">Page {p.page}</span><Button size="sm" disabled={!p.hasNextPage} onClick={() => setEventPage((n) => n + 1)}>Next</Button></div></section>}</ApiQueryView>
    <section className="stack"><div className="row-between"><h2>Communities</h2><div className="row"><label>Search<input value={communityQuery} onChange={(e) => { setCommunityQuery(e.target.value); setCommunityPage(1); }} maxLength={100} /></label><label>District<select value={communityDistrict} onChange={(e) => { setCommunityDistrict(e.target.value as DistrictId | ''); setCommunityPage(1); }}><option value="">All districts</option>{DISTRICTS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label></div></div><ApiQueryView query={communities} isEmpty={(p) => p.items.length === 0} empty={{ title: 'No communities match those filters' }}>{(p) => <><div className="grid" style={{ ['--min' as string]: '280px' }}>{p.items.map((c) => <article key={c.id} className="card stack"><div className="row"><Badge>{c.topic}</Badge>{c.joinedByMe ? <Badge tone="success">Member</Badge> : null}</div><h3><Link href={`/social/communities/${c.id}`}>{c.name}</Link></h3><p className="small">{c.description}</p><p className="small muted">{c.members.toLocaleString()} members · {getDistrict(c.district).name}</p></article>)}</div><div className="row"><Button size="sm" disabled={communityPage <= 1} onClick={() => setCommunityPage((n) => Math.max(1, n - 1))}>Previous</Button><span className="small muted">Page {p.page}</span><Button size="sm" disabled={!p.hasNextPage} onClick={() => setCommunityPage((n) => n + 1)}>Next</Button></div></>}</ApiQueryView></section>
  </div></div>;
}

export function ApiPeoplePage() {
  const [q, setQ] = useState('');
  const [district, setDistrict] = useState<DistrictId | ''>('');
  const [page, setPage] = useState(1);
  const [reportId, setReportId] = useState<string | null>(null);
  const people = useSocialPeople({ q, district: district || undefined, page, pageSize: 24 });
  const connections = useSocialConnections();
  // Names for connection requests (the connections list carries only ids).
  const directory = useSocialPeople({ pageSize: 100 });
  const auth = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  const startChat = useMutation({ mutationFn: (id: string) => getSocialService().startConversation(id), onSuccess: async (conversation) => { await invalidateSocialQueries(qc, auth.session?.user.id ?? ''); router.push(`/social/messages?conversationId=${encodeURIComponent(conversation.id)}`); } });
  const mutate = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'connect' | 'remove' | 'accept' | 'block' }) => {
      const error = validateOtherPerson(id, auth.session?.user.id);
      if (error) throw new Error(error);
      if (action === 'connect' || action === 'accept') return getSocialService().requestConnection(id);
      if (action === 'remove') return getSocialService().removeConnection(id);
      return getSocialService().block(id);
    },
    onSuccess: () => invalidateSocialQueries(qc, auth.session?.user.id ?? ''),
  });
  const map = new Map((connections.data ?? []).map((c) => [c.profileId, c]));
  return <div className="container section"><PageHeader title="People & connections" description="Find people using their public professional profile." /><ApiSocialNav /><div className="stack">
    <div className="row"><label>Search people<input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} maxLength={100} placeholder="Name, headline or interest" /></label><label>District<select value={district} onChange={(e) => { setDistrict(e.target.value as DistrictId | ''); setPage(1); }}><option value="">All districts</option>{DISTRICTS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label></div>
    <ApiQueryView query={people} isEmpty={(p) => p.items.length === 0} empty={{ title: 'No people found' }}>
      {(p) => <ul className="grid" style={{ ['--min' as string]: '260px', listStyle: 'none', padding: 0 }}>{p.items.map((person) => {
        const c = map.get(person.id);
        return <li key={person.id} className="card stack"><strong>{person.name}</strong><p className="small muted">{person.headline} · {getDistrict(person.district).name}</p><div className="row">{person.interests.map((i) => <Badge key={i}>{i}</Badge>)}</div><div className="row">{!c ? <Button size="sm" variant="primary" pending={mutate.isPending} onClick={() => mutate.mutate({ id: person.id, action: 'connect' })}>Connect</Button> : c.status === 'pending' ? <>{c.direction === 'received' ? <Button size="sm" variant="primary" pending={mutate.isPending} onClick={() => mutate.mutate({ id: person.id, action: 'accept' })}>Accept request</Button> : null}<Button size="sm" pending={mutate.isPending} onClick={() => mutate.mutate({ id: person.id, action: 'remove' })}>{c.direction === 'received' ? 'Decline request' : 'Withdraw request'}</Button></> : <><Badge tone="success">Connected</Badge><Button size="sm" onClick={() => mutate.mutate({ id: person.id, action: 'remove' })}>Remove</Button></>}<Button size="sm" variant="primary" pending={startChat.isPending} onClick={() => startChat.mutate(person.id)}>Message</Button><Button size="sm" variant="ghost" onClick={() => mutate.mutate({ id: person.id, action: 'block' })}>Block</Button><Button size="sm" variant="ghost" onClick={() => setReportId(person.id)}>Report</Button></div></li>;
      })}</ul>}
    </ApiQueryView>
    {people.data ? <div className="row"><Button size="sm" disabled={page <= 1} onClick={() => setPage((n) => Math.max(1, n - 1))}>Previous</Button><span className="small muted">Page {people.data.page}</span><Button size="sm" disabled={!people.data.hasNextPage} onClick={() => setPage((n) => n + 1)}>Next</Button></div> : null}
    <section className="stack"><h2>Connection requests</h2><ApiQueryView query={connections} isEmpty={(items) => !items.some((connection) => connection.status === 'pending')} empty={{ title: 'No pending requests' }}>{(items) => <ul className="stack">{items.filter((connection) => connection.status === 'pending').map((connection) => <li key={connection.profileId} className="row-between" data-testid="connection-request">{(() => { const who = connectionPerson(connection.profileId, people.data?.items, directory.data?.items); return <span className="stack" style={{ ['--gap' as string]: '2px' }}><span><strong>{who.name}</strong>{who.headline ? <span className="muted"> · {who.headline}</span> : null}</span><span className="small muted">{connection.direction === 'received' ? 'Incoming request' : connection.direction === 'sent' ? 'Outgoing request' : 'Pending connection'}{who.known ? '' : ' · this profile is not public'}</span></span>; })()}<span className="row">{connection.direction === 'received' ? <Button size="sm" variant="primary" pending={mutate.isPending} onClick={() => mutate.mutate({ id: connection.profileId, action: 'accept' })}>Accept</Button> : null}<Button size="sm" pending={mutate.isPending} onClick={() => mutate.mutate({ id: connection.profileId, action: 'remove' })}>{connection.direction === 'received' ? 'Decline' : 'Withdraw'}</Button></span></li>)}</ul>}</ApiQueryView></section>
    <ReportDialog open={!!reportId} onClose={() => setReportId(null)} targetName="profile" targetId={reportId ?? undefined} />
  </div></div>;
}

export function ApiCommunityPage({ communityId }: { communityId: string }) {
  const community = useSocialCommunity(communityId);
  const auth = useAuth();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const mutation = useMutation({
    mutationFn: async ({ join, post }: { join?: boolean; post?: string }) => {
      if (post !== undefined) {
        const error = validatePostText(post);
        if (error) throw new Error(error);
        return getSocialService().createPost(communityId, post);
      }
      return getSocialService().setMembership(communityId, !!join);
    },
    onSuccess: (_result, variables) => {
      if (variables.post !== undefined) setText('');
      return invalidateSocialQueries(qc, auth.session?.user.id ?? '');
    },
  });
  return <div className="container section"><ApiSocialNav /><ApiQueryView query={community} empty={{ title: 'Community not found' }}>{(c) => <div className="stack"><h1>{c.name}</h1><p className="muted">{c.description} · {c.members.toLocaleString()} members · {getDistrict(c.district).name}</p><Button pending={mutation.isPending} onClick={() => mutation.mutate({ join: !c.joinedByMe })}>{c.joinedByMe ? 'Leave community' : 'Join community'}</Button><Card title="Discussion"><p className="small muted">Posts are moderated by the backend and displayed as plain text. Author-specific deletion is unavailable because the API does not provide authoritative author IDs.</p>{c.joinedByMe ? <form onSubmit={(e) => { e.preventDefault(); if (!mutation.isPending) mutation.mutate({ post: text }); }}><TextArea label="Share something" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} /><Button type="submit" pending={mutation.isPending} disabled={!text.trim()}>Post</Button></form> : <p className="small muted">Join to post.</p>}{mutation.error ? <InfoNotice tone="error">{mutation.error.message}</InfoNotice> : null}<Posts posts={c.posts} /></Card></div>}</ApiQueryView></div>;
}

function Posts({ posts }: { posts: ApiCommunityPost[] }) {
  return <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>{posts.length ? posts.map((p) => <li key={p.id} className="card"><strong>{p.author}</strong><p className="small">{p.text}</p><span className="small muted">{formatDateTime(p.at)}</span></li>) : <li className="small muted">No posts yet.</li>}</ul>;
}

export function ApiEventPage({ eventId }: { eventId: string }) {
  const event = useSocialEvent(eventId);
  const connections = useSocialConnections();
  const people = useSocialPeople({});
  const auth = useAuth();
  const qc = useQueryClient();
  const [invitee, setInvitee] = useState('');
  const rsvp = useMutation({ mutationFn: (attending: boolean) => getSocialService().setRsvp(eventId, attending), onSuccess: () => invalidateSocialQueries(qc, auth.session?.user.id ?? '') });
  const invite = useMutation({ mutationFn: (profileId: string) => getSocialService().inviteToEvent(eventId, profileId), onSuccess: () => invalidateSocialQueries(qc, auth.session?.user.id ?? '') });
  const connectionsById = new Set((connections.data ?? []).filter((c) => c.status === 'connected').map((c) => c.profileId));
  const invitable = (people.data?.items ?? []).filter((person) => connectionsById.has(person.id));
  return <div className="container section"><ApiSocialNav /><ApiQueryView query={event} empty={{ title: 'Event not found' }}>{(e) => <div className="stack"><h1>{e.title}</h1><p className="muted">{formatDateTime(e.start)} – {formatDateTime(e.end)} · {e.venue}, {getDistrict(e.district).name}</p><Card title="About"><p>{e.description}</p><p className="small muted">Hosted by {e.host} · {e.attendeeCount}/{e.capacity} attending</p><Button pending={rsvp.isPending} onClick={() => rsvp.mutate(!e.attendingByMe)}>{e.attendingByMe ? 'Cancel RSVP' : 'RSVP'}</Button></Card><Card title="Invite a connection">{!auth.session ? <InfoNotice>Sign in to invite connections.</InfoNotice> : invitable.length ? <form className="row" onSubmit={(e) => { e.preventDefault(); if (invitee && !invite.isPending) invite.mutate(invitee); }}><label>Connection<select value={invitee} onChange={(e) => setInvitee(e.target.value)}><option value="">Choose…</option>{invitable.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><Button type="submit" pending={invite.isPending} disabled={!invitee}>Send invitation</Button></form> : <p className="small muted">No connections available to invite.</p>}{invite.error ? <InfoNotice tone="error">{invite.error.message}</InfoNotice> : null}</Card>{e.attendees.length ? <Card title="Visible attendees"><ul>{e.attendees.map((a) => <li key={a.id}>{a.name}</li>)}</ul></Card> : null}</div>}</ApiQueryView></div>;
}

export function ApiInvitationsPage() {
  const invitations = useSocialInvitations();
  const auth = useAuth();
  const qc = useQueryClient();
  const respond = useMutation({ mutationFn: ({ id, accept }: { id: string; accept: boolean }) => getSocialService().respondToInvitation(id, accept), onSuccess: () => invalidateSocialQueries(qc, auth.session?.user.id ?? '') });
  return <div className="container section"><PageHeader title="Invitations" description="Event invitations from and to your connections." /><ApiSocialNav /><ApiQueryView query={invitations} isEmpty={(x) => x.length === 0} empty={{ title: 'No invitations' }}>{(items) => <ul className="stack">{items.map((i) => <li key={i.id} className="row-between"><span>{i.direction === 'received' ? `${i.fromName} invited you` : `You invited ${i.toName}`} to <Link href={`/social/events/${i.eventId}`}>an event</Link></span>{i.direction === 'received' && i.status === 'pending' ? <span className="row"><Button size="sm" pending={respond.isPending} onClick={() => respond.mutate({ id: i.id, accept: true })}>Accept</Button><Button size="sm" onClick={() => respond.mutate({ id: i.id, accept: false })}>Decline</Button></span> : <Badge>{i.status}</Badge>}</li>)}</ul>}</ApiQueryView></div>;
}

export function ApiMessagesPage() {
  const auth = useAuth();
  const userId = auth.session?.user.id ?? '';
  const params = useSearchParams();
  const [conversationPage, setConversationPage] = useState(1);
  const conversations = useSocialConversations(conversationPage);
  const [selected, setSelected] = useState('');
  const messages = useSocialMessages(selected);
  const [draft, setDraft] = useState('');
  const qc = useQueryClient();
  const pendingSubmission = useRef<PendingMessageSubmission | null>(null);
  const submitLock = useRef(false);
  const lastMarkedRead = useRef('');
  const previousUser = useRef(userId);
  const [readError, setReadError] = useState<string | null>(null);

  useEffect(() => {
    if (previousUser.current !== userId) {
      previousUser.current = userId;
      setDraft('');
      pendingSubmission.current = null;
      lastMarkedRead.current = '';
      setReadError(null);
    }
    if (!userId) {
      setSelected('');
      return;
    }
    const requestedConversation = params.get('conversationId') ?? '';
    setSelected(requestedConversation);
  }, [params, userId]);

  const send = useMutation({
    retry: false,
    mutationFn: (submission: { conversationId: string; text: string; key: string; userId: string }) =>
      getSocialService().sendMessage(submission.conversationId, submission.text, { idempotencyKey: submission.key }),
    onSuccess: async (_message, vars) => {
      if (vars.userId !== userId) return;
      if (selected === vars.conversationId && draft === vars.text) setDraft('');
      if (pendingSubmission.current?.key === vars.key) pendingSubmission.current = null;
      await invalidateSocialQueries(qc, vars.userId);
    },
    onSettled: () => {
      submitLock.current = false;
    },
  });
  const markRead = useMutation({
    retry: false,
    mutationFn: ({ conversationId, userId: submittedUser }: { conversationId: string; userId: string }) => {
      if (auth.session?.user.id !== submittedUser) throw new Error('Your session changed. Reopen this conversation.');
      return getSocialService().markRead(conversationId);
    },
    onSuccess: async (_result, variables) => variables.userId === userId ? invalidateSocialQueries(qc, variables.userId) : undefined,
    onError: (error, variables) => {
      if (variables.userId === userId) setReadError(error instanceof Error ? error.message : 'Could not confirm the read status.');
    },
  });
  const { mutate: acknowledgeConversation, isPending: isAcknowledging } = markRead;

  const selectedConversation = conversations.data?.items.find((conversation) => conversation.id === selected);
  useEffect(() => {
    if (!userId || !selected || !messages.data || !selectedConversation || selectedConversation.unread <= 0 || isAcknowledging) return;
    const acknowledgement = `${userId}:${selected}`;
    if (lastMarkedRead.current === acknowledgement) return;
    lastMarkedRead.current = `${userId}:${selected}`;
    setReadError(null);
    acknowledgeConversation({ conversationId: selected, userId });
  }, [acknowledgeConversation, isAcknowledging, messages.data, selected, selectedConversation, userId]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected || submitLock.current || send.isPending) return;
    const text = draft;
    const error = validateMessageText(text);
    if (error) return;
    const previous = pendingSubmission.current;
    const key = messageSubmissionKey(previous, selected, text);
    pendingSubmission.current = { conversationId: selected, text, key };
    submitLock.current = true;
    send.mutate({ conversationId: selected, text, key, userId });
  };

  const displayedMessages = messages.data?.pages.flatMap((page) => page.items).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) ?? [];
  return <div className="container section">
    <PageHeader title="Messages" description="Private REST conversations. There is no realtime presence or typing indicator." />
    <ApiSocialNav />
    <div className="grid-2">
      <Card title="Conversations">
        <ApiQueryView query={conversations} empty={{ title: 'No conversations yet' }}>
          {(page) => <>
            <ul>{page.items.map((conversation) => <li key={conversation.id}><Button variant={selected === conversation.id ? 'primary' : 'ghost'} onClick={() => { setSelected(conversation.id); setDraft(''); pendingSubmission.current = null; }}>{conversation.with.name} {conversation.unread ? `(${conversation.unread})` : ''}</Button></li>)}</ul>
            <div className="row">
              <Button size="sm" disabled={conversationPage <= 1} onClick={() => setConversationPage((n) => Math.max(1, n - 1))}>Previous</Button>
              <span className="small muted">Page {page.page}</span>
              <Button size="sm" disabled={!page.hasNextPage} onClick={() => setConversationPage((n) => n + 1)}>Next</Button>
            </div>
          </>}
        </ApiQueryView>
      </Card>
      <Card title={selected ? 'Conversation' : 'Select a conversation'}>
        {selected ? <ApiQueryView query={messages} empty={{ title: 'No messages yet' }}>
          {() => <div className="stack">
            {messages.hasNextPage ? <Button size="sm" pending={messages.isFetchingNextPage} onClick={() => void messages.fetchNextPage()}>Load older messages</Button> : null}
            <ul aria-live="polite">{displayedMessages.map((message) => <li key={message.id} className={message.fromMe ? 'text-right' : ''}><span>{message.text}</span><small className="muted"> · {formatDateTime(message.at)}{message.readAt ? ' · read' : ''}</small></li>)}</ul>
            {readError ? <InfoNotice tone="error">{readError}</InfoNotice> : null}
            {send.error ? <InfoNotice tone="error">{send.error.message}</InfoNotice> : null}
            <form onSubmit={submit}>
              <TextArea label="Message" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={4000} />
              <Button type="submit" pending={send.isPending} disabled={!draft.trim()}>Send</Button>
            </form>
          </div>}
        </ApiQueryView> : <InfoNotice>Choose a conversation to view messages.</InfoNotice>}
      </Card>
    </div>
  </div>;
}
