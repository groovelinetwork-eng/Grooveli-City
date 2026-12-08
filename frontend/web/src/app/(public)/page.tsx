import Image from 'next/image';
import Link from 'next/link';
import { APP_NAME } from '@grooveli/shared';
import { DISTRICTS, JOBS, ORGANIZATIONS, CITY_EVENTS } from '@grooveli/frontend-domain';
import { EnterCityButton } from '@/components/enter-city-button';
import { salaryRange } from '@/lib/job-format';
import { DemoBadge, HomeLatest, HomeStats, type HomeMockData } from '@/components/home/home-live';

const ECOSYSTEMS = [
  {
    title: 'Career',
    icon: '🚀',
    body: 'Build a professional identity, find jobs that fit, grow skills through missions and get guidance from a career assistant.',
    href: '/opportunities',
    cta: 'Browse opportunities',
  },
  {
    title: 'Workplace',
    icon: '🏢',
    body: 'Organisations recruit, onboard and manage people: HR operations, payroll previews, engagement and workforce intelligence.',
    href: '/signup?type=organization',
    cta: 'Set up an organisation',
  },
  {
    title: 'Social & city',
    icon: '🏙️',
    body: 'Explore a living city of districts, company headquarters, events and communities — a friendlier way into the same opportunities.',
    href: '/social',
    cta: 'See events & communities',
  },
];

export default function HomePage() {
  // Mock-mode values (fixtures); API mode replaces them on the client (components/home/home-live.tsx).
  const recent = [...JOBS].sort((a, b) => b.postedOn.localeCompare(a.postedOn)).slice(0, 4);
  const upcoming = [...CITY_EVENTS].sort((a, b) => a.start.localeCompare(b.start)).slice(0, 3);
  const mock: HomeMockData = {
    jobs: JOBS.length,
    orgs: ORGANIZATIONS.length,
    districts: DISTRICTS.length,
    recent: recent.map((j) => ({ id: j.id, title: j.title, org: ORGANIZATIONS.find((o) => o.id === j.organizationId)?.name ?? '', salary: salaryRange(j) })),
    upcoming: upcoming.map((e) => ({ id: e.id, title: e.title, start: e.start })),
  };
  return (
    <>
      <section className="hero">
        <div className="container hero-layout">
          <div className="stack" style={{ ['--gap' as string]: '20px' }}>
            <DemoBadge />
            <h1>
              A career platform
              <br />
              you can walk around in.
            </h1>
            <p>
              {APP_NAME} connects people, organisations and opportunities through a living virtual city. Every game mechanic points to a real career
              outcome: discovery, skills, applications, interviews and hires.
            </p>
            <div className="row">
              <Link className="btn btn-primary" href="/signup">
                Start your journey
              </Link>
              <EnterCityButton />
              <Link className="btn btn-ghost" href="/opportunities" style={{ color: '#fff' }}>
                Browse jobs without the city →
              </Link>
            </div>
            <HomeStats mock={mock} />
          </div>
          {/* A screenshot of the implemented city (Assignment 10.1), not a 3D scene: Three.js is never
              loaded on this page. Priority: it is the largest above-the-fold image on desktop. */}
          <figure className="hero-visual">
            <Image
              src="/images/grooveli-city-day.webp"
              width={1240}
              height={930}
              priority
              sizes="(min-width: 960px) 540px, (min-width: 600px) 560px, calc(100vw - 32px)"
              alt="Grooveli City by day: the central plaza surrounded by district buildings, company billboards and a jobs board."
            />
            <figcaption>Grooveli City, captured from the demo build.</figcaption>
          </figure>
        </div>
      </section>

      <section className="section container" aria-labelledby="eco">
        <h2 id="eco">Three connected ecosystems</h2>
        <div className="grid-3" style={{ marginTop: 16 }}>
          {ECOSYSTEMS.map((e) => (
            <article key={e.title} className="card stack">
              <span style={{ fontSize: 28 }} aria-hidden="true">
                {e.icon}
              </span>
              <h3>{e.title}</h3>
              <p className="muted">{e.body}</p>
              <Link href={e.href}>{e.cta} →</Link>
            </article>
          ))}
        </div>
      </section>

      <section className="section container" aria-labelledby="districts">
        <div className="row-between">
          <h2 id="districts">Explore the districts</h2>
          <Link href="/city-directory">Accessible city directory →</Link>
        </div>
        <ul className="grid" style={{ ['--min' as string]: '220px', listStyle: 'none', padding: 0, marginTop: 16 }}>
          {DISTRICTS.map((d) => (
            <li key={d.id} className="card" style={{ borderTop: `4px solid ${d.color}` }}>
              <h3>{d.name}</h3>
              <p className="small muted">{d.tagline}</p>
            </li>
          ))}
        </ul>
      </section>

      <HomeLatest mock={mock} />
    </>
  );
}
