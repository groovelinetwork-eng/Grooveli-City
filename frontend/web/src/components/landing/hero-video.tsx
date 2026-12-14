'use client';

/**
 * Background video for the landing hero (G06.2).
 *
 * The poster (server-rendered by the page) is always the first layer, so the hero and its copy
 * render without waiting for the video. The <video> element and its sources are only created
 * when the policy below allows playback, so nothing is downloaded otherwise (hiding a video with
 * CSS would still download it):
 *
 *   - narrow screens (< 768px)             → static poster, no control (the approved mobile design)
 *   - prefers-reduced-motion: reduce        → poster + "Play video" control; nothing is requested
 *   - data saver (Save-Data / reduced data) → poster + "Play video" control; nothing is requested
 *   - the visitor paused it before          → poster + "Play video" control (remembered locally)
 *   - autoplay blocked by the browser       → poster + "Play video" control
 *   - the video fails to load or decode     → poster only; the element is removed, no control
 *
 * WebM (VP9) is listed first and MP4 (H.264) second: a browser fetches only the first source it
 * can play. Playback also pauses while the hero is scrolled out of view or the tab is hidden.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

export const HERO_VIDEO_SOURCES = [
  { src: '/media/landing/grooveli-city-hero-v1.webm', type: 'video/webm' },
  { src: '/media/landing/grooveli-city-hero-v1.mp4', type: 'video/mp4' },
] as const;

/** localStorage key: 'off' after the visitor pauses the video; removed when they play it again. */
export const HERO_VIDEO_PREF_KEY = 'grooveli.landing.heroVideo';
/** Below this width the hero is a static poster (mobile static-fallback policy). */
export const HERO_VIDEO_MIN_WIDTH_QUERY = '(min-width: 768px)';

export type HeroVideoOffReason = 'reduced-motion' | 'save-data' | 'paused-before' | 'autoplay-blocked';
export type HeroVideoDecision = { kind: 'static' } | { kind: 'off'; reason: HeroVideoOffReason } | { kind: 'autoplay' };

export interface HeroVideoEnvironment {
  wide: boolean;
  reducedMotion: boolean;
  saveData: boolean;
  pausedBefore: boolean;
}

/** Pure policy: whether the hero may download and autoplay its video. */
export function decideHeroVideo(env: HeroVideoEnvironment): HeroVideoDecision {
  if (!env.wide) return { kind: 'static' };
  if (env.reducedMotion) return { kind: 'off', reason: 'reduced-motion' };
  if (env.saveData) return { kind: 'off', reason: 'save-data' };
  if (env.pausedBefore) return { kind: 'off', reason: 'paused-before' };
  return { kind: 'autoplay' };
}

type NetworkInformationLike = { saveData?: boolean };

function readEnvironment(): HeroVideoEnvironment {
  const mq = (q: string) => typeof window.matchMedia === 'function' && window.matchMedia(q).matches;
  // navigator.connection.saveData exists in Chromium-based browsers only; prefers-reduced-data is
  // not shipped by any stable browser yet. Elsewhere data saver cannot be detected (documented).
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  let pausedBefore = false;
  try {
    pausedBefore = window.localStorage.getItem(HERO_VIDEO_PREF_KEY) === 'off';
  } catch {
    /* storage unavailable: no remembered preference */
  }
  return {
    wide: mq(HERO_VIDEO_MIN_WIDTH_QUERY),
    reducedMotion: mq('(prefers-reduced-motion: reduce)'),
    saveData: connection?.saveData === true || mq('(prefers-reduced-data: reduce)'),
    pausedBefore,
  };
}

function remember(paused: boolean) {
  try {
    if (paused) window.localStorage.setItem(HERO_VIDEO_PREF_KEY, 'off');
    else window.localStorage.removeItem(HERO_VIDEO_PREF_KEY);
  } catch {
    /* storage unavailable: the choice lasts for this page view only */
  }
}

/** checking: before the first effect (and on the server) — poster only, nothing requested. */
type Mode = 'checking' | 'static' | 'off' | 'loading' | 'playing' | 'paused' | 'failed';

export function HeroVideo({ poster }: { poster: ReactNode }) {
  const [mode, setMode] = useState<Mode>('checking');
  const [attached, setAttached] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
  /** The visitor (or the autoplay policy) wants the video running; off-screen pauses don't change it. */
  const wanted = useRef(false);
  const inView = useRef(true);

  const fail = useCallback(() => {
    wanted.current = false;
    setAttached(false); // removes the element: the browser stops any download
    setMode('failed');
  }, []);

  const start = useCallback(() => {
    const v = videoRef.current;
    if (!v || !wanted.current || !inView.current || document.hidden) return;
    v.muted = true; // muted autoplay is allowed by every current browser
    v.play().catch((err: unknown) => {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'AbortError') return; // a pause() interrupted the request; not an error
      if (name === 'NotAllowedError') {
        wanted.current = false;
        setMode('off');
        return;
      }
      fail();
    });
  }, [fail]);

  // Decide once on mount.
  useEffect(() => {
    const decision = decideHeroVideo(readEnvironment());
    if (decision.kind === 'static') setMode('static');
    else if (decision.kind === 'off') setMode('off');
    else {
      wanted.current = true;
      setAttached(true);
      setMode('loading');
    }
  }, []);

  // Once the element exists, ask it to play.
  useEffect(() => {
    if (attached) start();
  }, [attached, start]);

  // Pause while the hero is off-screen or the tab is hidden; resume if the video is still wanted.
  useEffect(() => {
    if (!attached) return;
    const v = videoRef.current;
    const media = mediaRef.current;
    const onVisibility = () => (document.hidden ? v?.pause() : start());
    document.addEventListener('visibilitychange', onVisibility);
    let io: IntersectionObserver | null = null;
    if (media && typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver(([entry]) => {
        inView.current = !!entry?.isIntersecting;
        if (inView.current) start();
        else v?.pause();
      });
      io.observe(media);
    }
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      io?.disconnect();
    };
  }, [attached, start]);

  const toggle = () => {
    if (mode === 'playing' || mode === 'loading') {
      wanted.current = false;
      videoRef.current?.pause();
      remember(true);
      setMode('paused');
      return;
    }
    wanted.current = true;
    remember(false);
    if (!attached) {
      setAttached(true); // first play after reduced motion / data saver / an earlier pause
      setMode('loading');
    } else {
      setMode('loading');
      start();
    }
  };

  const running = mode === 'playing' || mode === 'loading';
  const showControl = mode === 'off' || mode === 'paused' || running;

  return (
    <>
      <div ref={mediaRef} className="landing-hero-media" data-video={mode} aria-hidden="true">
        {poster}
        {attached ? (
          <video
            ref={videoRef}
            className="landing-hero-video"
            muted
            loop
            playsInline
            preload="auto"
            disablePictureInPicture
            tabIndex={-1}
            onPlaying={() => wanted.current && setMode('playing')}
            onError={fail}
          >
            {HERO_VIDEO_SOURCES.map((s, i) => (
              // A <source> that fails fires its own error event; the last one failing means no source could play.
              <source key={s.src} src={s.src} type={s.type} onError={i === HERO_VIDEO_SOURCES.length - 1 ? fail : undefined} />
            ))}
          </video>
        ) : null}
      </div>
      {showControl ? (
        <button type="button" className="landing-hero-video-toggle" onClick={toggle} aria-label={running ? 'Pause background video' : 'Play background video'}>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
            {running ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" /> : <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />}
          </svg>
          <span aria-hidden="true">{running ? 'Pause video' : 'Play video'}</span>
        </button>
      ) : null}
    </>
  );
}
