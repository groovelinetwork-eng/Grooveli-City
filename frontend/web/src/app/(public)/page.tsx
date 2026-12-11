import Image, { getImageProps } from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { APP_NAME } from '@grooveli/shared';
import { DISTRICTS, JOBS, ORGANIZATIONS, CITY_EVENTS } from '@grooveli/frontend-domain';
import { EnterCityButton } from '@/components/enter-city-button';
import { salaryRange } from '@/lib/job-format';
import { DemoBadge, HomeLatest, HomeStats, type HomeMockData } from '@/components/home/home-live';
import { HeroVideo } from '@/components/landing/hero-video';
import './landing.css';

/*
 * Landing page (G06.2). Server-rendered; the only client pieces are the hero video controller,
 * the city links (they carry the demo avatar in mock mode) and the live API figures/lists.
 * Every image here is a capture of the implemented city (the owner's screen recordings of the
 * demo build, and the Assignment 10.1 screenshot); nothing is concept art. Three.js is never
 * loaded on this page.
 */

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {d}
  </svg>
);
const ICONS = {
  careers: icon(
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 12h18" />
    </>,
  ),
  companies: icon(
    <>
      <rect x="4" y="3" width="16" height="18" rx="1.5" />
      <path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21v-3h4v3" />
    </>,
  ),
  community: icon(
    <>
      <circle cx="9" cy="8" r="3" />
      <circle cx="17" cy="9" r="2.4" />
      <path d="M3 19c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M15 14.2c3 0 6 1.6 6 4.8" />
    </>,
  ),
  games: icon(
    <>
      <path d="M6.5 8h11a4 4 0 0 1 3.9 4.9l-.9 4a2.6 2.6 0 0 1-4.4 1.2L14 16h-4l-2.1 2.1a2.6 2.6 0 0 1-4.4-1.2l-.9-4A4 4 0 0 1 6.5 8z" />
      <path d="M8 11v3M6.5 12.5h3M15.5 12h.01M17.5 13.5h.01" />
    </>,
  ),
  career: icon(<path d="M5 19l5-5M14 5l5 5-8 8-5-5zM14 5l2-2 5 5-2 2" />),
  workplace: icon(
    <>
      <rect x="3" y="8" width="18" height="12" rx="2" />
      <path d="M7 8V5h10v3M3 13h18" />
    </>,
  ),
  city: icon(
    <>
      <path d="M3 21h18M5 21V9l5-3v15M10 21V4l9 4v13" />
      <path d="M13 10h3M13 14h3M7 12h1M7 16h1" />
    </>,
  ),
};
const Arrow = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

const EXPERIENCES = [
  {
    key: 'careers',
    title: 'Careers & opportunities',
    body: 'Discover roles, develop your skills and take the next step in your career.',
    href: '/opportunities',
    image: '/images/landing/card-careers-v1.webp',
  },
  {
    key: 'companies',
    title: 'Companies & businesses',
    body: 'Connect with organisations and explore what they offer.',
    href: '/companies',
    image: '/images/landing/card-companies-v1.webp',
  },
  {
    key: 'community',
    title: 'Community & events',
    body: 'Meet new people, join events and be part of a supportive community.',
    href: '/social',
    image: '/images/landing/card-community-v1.webp',
  },
  {
    key: 'games',
    title: 'Games & entertainment',
    body: 'Relax, challenge friends and play classic games in the Grooveli Games Arena.',
    href: '/games',
    image: '/images/landing/card-games-v1.webp',
  },
] as const;

const ECOSYSTEMS = [
  {
    key: 'career',
    title: 'Career',
    body: 'Build a professional identity, find jobs that fit, grow skills through missions and get guidance from a career assistant.',
    href: '/opportunities',
    cta: 'Browse opportunities',
  },
  {
    key: 'workplace',
    title: 'Workplace',
    body: 'Organisations recruit, onboard and manage people: HR operations, payroll previews, engagement and workforce intelligence.',
    href: '/signup?type=organization',
    cta: 'Set up an organisation',
  },
  {
    key: 'city',
    title: 'Social & city',
    body: 'Explore a living city of districts, company headquarters, events and communities — a friendlier way into the same opportunities.',
    href: '/social',
    cta: 'See events & communities',
  },
] as const;

/** Art-directed poster: the wide video frame from 768px, a closer portrait crop on phones. Served as-is (pre-encoded WebP). */
function HeroPoster() {
  const common = { alt: '', unoptimized: true, priority: true } as const;
  const wide = getImageProps({ ...common, src: '/images/landing/hero-poster-v1.webp', width: 1280, height: 576 }).props;
  const narrow = getImageProps({ ...common, src: '/images/landing/hero-poster-mobile-v1.webp', width: 560, height: 660 }).props;
  return (
    <picture className="landing-hero-poster">
      <source media="(min-width: 768px)" srcSet={wide.srcSet ?? wide.src} width={1280} height={576} />
      {/* The poster is the hero's largest paint: decode it with the first frame and fetch it first
          (getImageProps does not carry `priority` through to these attributes). */}
      <img {...narrow} alt="" decoding="sync" fetchPriority="high" loading="eager" />
    </picture>
  );
}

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
    <div className="landing">
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="container landing-hero-content">
          <DemoBadge />
          <p className="landing-eyebrow">Welcome to</p>
          <h1 id="landing-title">{APP_NAME}</h1>
          <p className="landing-hero-tagline">A virtual city of opportunities, connections and entertainment.</p>
          <p className="landing-hero-lead">Build your career. Grow your network. Explore, learn, collaborate and play — all in one immersive world.</p>
          <div className="landing-hero-actions">
            <EnterCityButton className="btn landing-btn landing-btn-primary" label="Enter the city" icon={ICONS.city} trailing={<Arrow />} />
            <Link className="btn landing-btn landing-btn-secondary" href="/opportunities">
              Browse opportunities
            </Link>
          </div>
          <p className="landing-hero-note">
            New to Grooveli? <Link href="/signup">Start your journey</Link>
          </p>
          <div className="landing-hero-stats">
            <HomeStats mock={mock} />
          </div>
        </div>
        {/* After the copy in the DOM (keyboard order); the media layer is absolutely positioned behind it. */}
        <HeroVideo poster={<HeroPoster />} />
      </section>

      <section className="landing-section landing-explore" aria-labelledby="explore-title">
        <div className="container">
          <div className="landing-section-head">
            <p className="landing-eyebrow landing-eyebrow-ruled">Explore your world</p>
            <h2 id="explore-title">More than a destination.</h2>
          </div>
          <ul className="landing-experiences">
            {EXPERIENCES.map((x) => (
              <li key={x.key} className={`landing-experience landing-experience--${x.key}`}>
                <Image className="landing-experience-image" src={x.image} alt="" width={560} height={280} unoptimized sizes="(min-width: 1100px) 280px, (min-width: 640px) 45vw, 40vw" />
                <div className="landing-experience-body">
                  <span className="landing-experience-icon">{ICONS[x.key]}</span>
                  <div className="landing-experience-text">
                    <h3>
                      <Link href={x.href} className="landing-experience-link">
                        {x.title}
                      </Link>
                    </h3>
                    <p>{x.body}</p>
                  </div>
                  <svg className="landing-experience-chevron" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false">
                    <path d="M9 5l7 7-7 7" />
                  </svg>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="landing-section landing-city" aria-labelledby="city-title">
        <div className="container landing-city-grid">
          {/* A screenshot of the implemented city (Assignment 10.1), not a 3D scene. */}
          <figure className="landing-city-shot">
            <Image
              src="/images/grooveli-city-day.webp"
              width={1240}
              height={930}
              sizes="(min-width: 960px) 540px, calc(100vw - 32px)"
              alt="Grooveli City by day: the central plaza surrounded by district buildings, company billboards and a jobs board."
            />
            <figcaption>Grooveli City, captured from the demo build.</figcaption>
          </figure>
          <div className="landing-city-copy">
            <p className="landing-eyebrow">The city</p>
            <h2 id="city-title">A career platform you can walk around in.</h2>
            <p className="landing-lead">
              {APP_NAME} connects people, organisations and opportunities through a living virtual city. Every game mechanic points to a real career outcome:
              discovery, skills, applications, interviews and hires.
            </p>
            <h3 className="landing-districts-title">Explore the districts</h3>
            <ul className="landing-districts">
              {DISTRICTS.map((d) => (
                <li key={d.id} style={{ ['--district' as string]: d.color }}>
                  <span className="landing-district-name">{d.name}</span>
                  <span className="landing-district-tagline">{d.tagline}</span>
                </li>
              ))}
            </ul>
            <div className="landing-city-actions">
              <EnterCityButton className="btn landing-btn landing-btn-secondary" label="Enter the city" icon={ICONS.city} />
              <Link href="/city-directory">Accessible city directory →</Link>
            </div>
          </div>
        </div>
      </section>

      <section className="landing-section landing-how" aria-labelledby="eco">
        <div className="container">
          <div className="landing-section-head">
            <p className="landing-eyebrow landing-eyebrow-ruled">How it works</p>
            <h2 id="eco">Three connected ecosystems</h2>
          </div>
          <div className="landing-ecosystems">
            {ECOSYSTEMS.map((e) => (
              <article key={e.key} className="landing-ecosystem">
                <span className="landing-experience-icon">{ICONS[e.key]}</span>
                <h3>{e.title}</h3>
                <p>{e.body}</p>
                <Link href={e.href}>{e.cta} →</Link>
              </article>
            ))}
          </div>
          <p className="landing-how-more">
            <Link href="/about">Learn more about how Grooveli works →</Link>
          </p>
        </div>
      </section>

      <HomeLatest mock={mock} />

      <section className="landing-cta" aria-labelledby="cta-title">
        <div className="container">
          <div className="landing-cta-panel">
            <Image className="landing-cta-image" src="/images/landing/cta-city-v1.webp" alt="" width={1280} height={360} unoptimized sizes="(min-width: 1212px) 1180px, 100vw" />
            <h2 id="cta-title">Your city. Your next chapter.</h2>
            <EnterCityButton className="btn landing-btn landing-btn-primary" label="Enter Grooveli City" icon={null} trailing={<Arrow />} />
          </div>
        </div>
      </section>
    </div>
  );
}
