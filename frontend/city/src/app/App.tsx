import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { DISTRICTS, getDistrict, type DistrictId, type PresenceProjection } from '@grooveli/frontend-domain/public';
import { parseGameInviteLink } from '@grooveli/frontend-domain/api';
import { canUseWebGL } from './webgl';
import { cityConfig } from './config';
import { CITY_API_MODE } from './liveData';
import { isNight, loadSettings, saveSettings, webHref, type CitySettings } from './settings';
import type { InteriorKind, Station } from './interiors';
import { citySignInHref, parseLaunchParams, readBridge, resolveIdentity } from '../services/identity';
import { CityQueryProvider, useCityIdentity, useCityWorldQuery, useGamesCatalogueQuery } from './query';
import { buildingsForWorld, buildWorldData, pendingWorldData, worldDataFromSnapshot, type WorldData } from '../services/world-data';
import { SimulatedPresenceAdapter } from '../services/presence';
import { livePresenceText, useLivePresence } from './livePresence';
import { createMarketsAdapter, marketsBoardModel } from '../services/markets';
import { useMarketFeed } from '../services/useMarketFeed';
import { QUALITY } from '../world/ambient';
import { DECOR_PLACED, districtAt, districtKiosk, interactablesFor, spawnPoint, type CityFeatureId, type Interactable, type PlacedBuilding, type Vec2 } from '../world/layout';
import { nearestInteractable } from '../world/movement';
import { CAMERA, createCityView } from '../scene/camera';
import type { InputState, PlayerState } from '../scene/Player';
import { playerUsesModel } from '../scene/characters/flags';
import { Directory } from '../ui/Directory';
import { DistrictPill, IdentityChip, PinIcon, PresenceChip, RoundButton } from '../ui/Hud';
import { TouchControls } from '../ui/TouchControls';
import { useTouchControls } from './touchControls';
import { enterInfo, leaveInfo, useSceneTransition } from './sceneTransition';
import { preloadTargetAt } from './preloadTarget';
import { SceneTransition } from '../ui/SceneTransition';
import { GamePanel, GamesHubPanel, gamesZoneSummary } from '../ui/GamesPanels';
import { MOCK_GAME_LISTINGS } from './useGames';
import type { GameListing } from '../services/games';
import type { GameId, GameStationId } from '../world/gamesZone';
import { CityMap } from '../ui/CityMap';
import { BuildingPanel, DistrictPanel, HelpPanel, MarketsPanel, MenuPanel, NotificationsPanel, PeoplePanel, PlacesPanel, SettingsPanel, StationList, StationPanel, hqFor } from '../ui/panels';
import { ApiBuildingPanel, ApiOrganizationPanel, ApiStationPanel } from '../ui/ApiPanels';
import { Panel, SimTag } from '../ui/Panel';

const CityCanvas = lazy(() => import('../scene/CityCanvas'));

class SceneBoundary extends Component<{ onError: (e: Error) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error, _info: ErrorInfo) {
    this.props.onError(error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

type Overlay =
  | { kind: 'place'; target: Interactable }
  | { kind: 'organization'; organizationId: string }
  | { kind: 'places' }
  | { kind: 'people' }
  | { kind: 'settings' }
  | { kind: 'help' }
  | { kind: 'menu' }
  | { kind: 'notifications' }
  | { kind: 'station'; station: Station }
  | { kind: 'markets' }
  | { kind: 'map' }
  | { kind: 'game'; id: GameId }
  | { kind: 'games-hub' }
  | null;

interface InteriorState {
  kind: InteriorKind;
  buildingId: string;
  organizationId?: string;
}

const MOVE_KEYS: Record<string, [number, number]> = {
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

interface CityAppProps {
  search?: string;
  webgl?: boolean;
}

/**
 * Game invitation notifications link to /city?gameSession=…&invite=… . They are
 * answered on the web (explicit Accept/Decline there), so the city forwards
 * the validated ids straight away and never loads the 3D scene, fetches the
 * session or joins anything. The web app also redirects these links itself;
 * this covers the city opened directly (e.g. standalone on :3001).
 */
function GameInviteForward({ link }: { link: { sessionId: string; inviteId: string | null } }) {
  const href = webHref({ type: 'openGameInvitations', sessionId: link.sessionId, inviteId: link.inviteId });
  useEffect(() => {
    window.location.replace(href);
  }, [href]);
  return (
    <main className="city-forward" role="status">
      <p>Opening your game invitation on Grooveli web…</p>
      <p>
        <a href={href}>Continue to the invitation</a>
      </p>
    </main>
  );
}

/** Each data mode owns a separate provider boundary. */
export function App(props: CityAppProps) {
  const [inviteLink] = useState(() => parseGameInviteLink(props.search ?? window.location.search));
  if (inviteLink) return <GameInviteForward link={inviteLink} />;
  return CITY_API_MODE ? (
    <CityQueryProvider>
      <ApiCityApp {...props} />
    </CityQueryProvider>
  ) : (
    <MockCityApp {...props} />
  );
}

function useLaunchContext({ search: searchProp, webgl: webglProp }: CityAppProps) {
  // Evaluated once per mount (never per render): the WebGL probe must not leak contexts.
  const [search] = useState(() => searchProp ?? window.location.search);
  const [webgl] = useState(() => webglProp ?? canUseWebGL());
  const launch = useMemo(() => parseLaunchParams(search), [search]);
  return { search, webgl, launch };
}

/** Mock mode has no API provider and never calls API services. */
function MockCityApp(props: CityAppProps) {
  const { search, webgl, launch } = useLaunchContext(props);
  const bridge = useMemo(() => readBridge(typeof localStorage !== 'undefined' ? localStorage : null), []);
  const identity = useMemo(() => resolveIdentity(search, bridge), [search, bridge]);
  const data = useMemo(() => buildWorldData(bridge), [bridge]);
  return <CityExperience search={search} webgl={webgl} launch={launch} identity={identity} data={data} games={{ listings: MOCK_GAME_LISTINGS, status: 'mock' }} />;
}

/** API mode uses only domain queries; failures remain visible and never fall back to fixtures. */
function ApiCityApp(props: CityAppProps) {
  const { search, webgl, launch } = useLaunchContext(props);
  const world = useCityWorldQuery();
  const identity = useCityIdentity();
  const gamesQuery = useGamesCatalogueQuery();
  const data = useMemo(
    () => (world.data ? worldDataFromSnapshot(world.data) : pendingWorldData(world.isError ? 'error' : 'loading')),
    [world.data, world.isError],
  );
  const listings = useMemo<GameListing[]>(
    () => (gamesQuery.data ?? []).map(({ id, availability, message }) => ({ id, availability, ...(message === undefined ? {} : { message }) })),
    [gamesQuery.data],
  );
  const games = { listings, status: gamesQuery.isError ? 'error' as const : gamesQuery.isPending ? 'loading' as const : 'ready' as const };
  return <CityExperience search={search} webgl={webgl} launch={launch} identity={identity} data={data} games={games} />;
}

/** The shared city shell. API and mock data are supplied by separate parents. */
function CityExperience({
  search,
  webgl,
  launch,
  identity,
  data,
  games,
}: {
  search: string;
  webgl: boolean;
  launch: ReturnType<typeof parseLaunchParams>;
  identity: ReturnType<typeof resolveIdentity>;
  data: WorldData;
  games: { listings: GameListing[]; status: 'loading' | 'error' | 'ready' | 'mock' };
}) {
  const placedBuildings = useMemo(() => buildingsForWorld(data), [data]);
  const cityBuildings = useMemo(() => [...placedBuildings, ...DECOR_PLACED], [placedBuildings]);
  const interactables = useMemo(() => interactablesFor(placedBuildings), [placedBuildings]);
  const [settings, setSettingsState] = useState<CitySettings>(loadSettings);
  const [fallback, setFallback] = useState<string | null>(
    !webgl ? 'WebGL is not available on this device, so you are seeing the accessible directory view.' : launch.forceDirectory ? 'Directory view (2D) selected.' : null,
  );
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [interior, setInterior] = useState<InteriorState | null>(null);
  const [nearby, setNearby] = useState<Interactable | null>(null);
  const [nearStation, setNearStation] = useState<Station | null>(null);
  const [pos, setPos] = useState<Vec2>(() => spawnPoint(launch));
  const [people, setPeople] = useState<PresenceProjection[]>([]);
  const [zoom, setZoom] = useState<number>(CAMERA.baseZoom);
  const [announcement, setAnnouncement] = useState('');
  const player = useRef<PlayerState>({ pos: spawnPoint(launch), target: null, heading: Math.PI });
  const input = useRef<InputState>({ x: 0, y: 0 });
  const keys = useRef(new Set<string>());
  const view = useRef(createCityView());
  const [assistName, setAssistName] = useState<string | null>(null);
  const [featurePulse, setFeaturePulse] = useState(0);
  const touch = useTouchControls(settings.touchControls);
  const sceneTx = useSceneTransition(settings.reducedMotion);
  const marketsAdapter = useMemo(() => createMarketsAdapter(cityConfig.marketsFeedUrl, cityConfig.dataMode), []);
  const gameListings = games.listings;
  const marketFeed = useMarketFeed(marketsAdapter, cityConfig.marketsRefreshMs, !fallback);
  const marketsModel = useMemo(() => (marketFeed.snapshot ? marketsBoardModel(marketFeed.snapshot, { fallback: marketFeed.status === 'fallback' }) : null), [marketFeed]);
  const [opened, setOpened] = useState<string | null>(null);

  const setSettings = (s: CitySettings) => {
    setSettingsState(s);
    saveSettings(s);
  };
  const quality = QUALITY[settings.quality];
  const night = isNight(settings);
  const district = districtAt(pos);
  const eventDistricts = useMemo(() => [...new Set(data.events.map((e) => e.district))], [data]);
  const hq = interior ? hqFor(data, interior.organizationId) : null;
  // Prepare the nearest company HQ in the background while the player walks up to it.
  const preloadBuilding = useMemo(() => (interior ? null : preloadTargetAt(pos)), [interior, pos]);
  const preloadOrgId = preloadBuilding?.organizationId ?? preloadBuilding?.id ?? null;
  const preload = useMemo(
    () => {
      if (!preloadBuilding || !preloadOrgId) return null;
      const projection = hqFor(data, preloadBuilding.organizationId);
      if (CITY_API_MODE && !projection) return null;
      return { key: preloadOrgId, hq: projection };
    },
    [preloadBuilding, preloadOrgId, data],
  );
  // Public-safe visitor summary for AI Center displays: real bridged level only.
  const visitor = useMemo(
    () => ({ name: identity.displayName, level: identity.level, levelProgress: identity.levelProgress, guest: identity.source === 'guest' || identity.source === 'url' }),
    [identity],
  );
  // "Today's Top Jobs" rooftop screen: real public vacancy counts grouped by title.
  const topJobs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const h of data.hqs) for (const v of h.vacancies) counts.set(v.title, (counts.get(v.title) ?? 0) + 1);
    return [...counts.entries()].map(([title, count]) => ({ title, count })).sort((a, b) => b.count - a.count || a.title.localeCompare(b.title)).slice(0, 3);
  }, [data]);

  const openOrganization = useCallback(
    (organizationId: string) => {
      const target = interactables.find((item) => item.kind === 'building' && item.building.organizationId === organizationId);
      if (target) {
        setOverlay({ kind: 'place', target });
        return;
      }
      const organization = data.hqs.find((item) => item.organization.id === organizationId);
      if (!organization) return;
      const kiosk = districtKiosk(organization.organization.district);
      player.current = { ...player.current, pos: { x: kiosk.x, z: kiosk.z + 1.5 }, target: null };
      setInterior(null);
      setPos(player.current.pos);
      setOverlay({ kind: 'organization', organizationId });
    },
    [data.hqs, interactables],
  );

  // Mock mode: named presence is synthetic (SIM-tagged). API mode: live players from the backend presence channel.
  useEffect(() => {
    if (fallback || CITY_API_MODE) return;
    const adapter = new SimulatedPresenceAdapter(settings.reducedMotion ? 0.25 : 1);
    return adapter.subscribe(setPeople);
  }, [fallback, settings.reducedMotion]);
  const presence = useLivePresence({ enabled: CITY_API_MODE, running: !fallback, signedIn: identity.source === 'session', player, inside: !!interior, onPeople: setPeople });

  // Open an ID-matched HQ or district panel for deep links.
  useEffect(() => {
    if (fallback) return;
    if (launch.organizationId) {
      const t = interactables.find((i) => i.kind === 'building' && i.building.organizationId === launch.organizationId);
      if (t) setOverlay({ kind: 'place', target: t });
      else {
        const organization = data.hqs.find((item) => item.organization.id === launch.organizationId);
        if (organization) openOrganization(launch.organizationId);
      }
    } else if (launch.district) {
      const t = interactables.find((i) => i.kind === 'district' && i.district === launch.district);
      if (t) setOverlay({ kind: 'place', target: t });
    }
  }, [launch, fallback, interactables, data.hqs, openOrganization]);

  const onAssist = useCallback((name: string | null) => {
    setAssistName(name);
    if (name) setAnnouncement(`Camera turned to show the ${name} entrance.`);
  }, []);
  /** Global Markets billboard: open the configured external charts page safely, or explain that none is configured. */
  const activateFeature = useCallback((id: CityFeatureId) => {
    if (id !== 'markets-board') return;
    setFeaturePulse((n) => n + 1);
    const url = cityConfig.marketsUrl;
    if (!url) {
      setOverlay({ kind: 'markets' });
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    setOpened(url);
    setAnnouncement('Opened market charts in a new tab.');
  }, []);
  useEffect(() => {
    if (!opened) return;
    const t = window.setTimeout(() => setOpened(null), 7000);
    return () => window.clearTimeout(t);
  }, [opened]);

  /** Map → existing building panel (details + Enter); no new movement rules. */
  const openBuildingFromMap = useCallback((b: PlacedBuilding) => {
    const target = interactables.find((i) => i.kind === 'building' && i.id === b.id);
    if (target) setOverlay({ kind: 'place', target });
  }, [interactables]);

  const rotateView = useCallback((dir: 1 | -1 | 0) => {
    if (dir === 0) view.current.reset = true;
    else view.current.turn += dir;
  }, []);

  const onMoved = useCallback((p: Vec2) => {
    setPos((prev) => (prev.x === p.x && prev.z === p.z ? prev : { ...p }));
    const n = nearestInteractable(p, interactables);
    setNearby((prev) => {
      if (prev?.id === n?.id) return prev;
      if (n) setAnnouncement(`Near ${n.label}. Press E to interact.`);
      else if (prev) setAnnouncement('');
      return n ?? null;
    });
  }, [interactables]);

  const travel = useCallback((d: DistrictId) => {
    const k = districtKiosk(d);
    player.current = { ...player.current, pos: { x: k.x, z: k.z + 1.5 }, target: null };
    setInterior(null);
    setPos(player.current.pos);
    const t = interactables.find((i) => i.kind === 'district' && i.district === d)!;
    setOverlay({ kind: 'place', target: t });
    setAnnouncement(`Travelled to ${getDistrict(d).name}.`);
  }, [interactables]);

  const startTransition = sceneTx.start;
  const enterBuilding = useCallback(
    (buildingId: string) => {
      const b = placedBuildings.find((x) => x.id === buildingId);
      if (!b || !b.enterable || b.decor) return;
      const kind: InteriorKind = b.district === 'apartment' ? 'apartment' : b.district === 'ai-center' ? 'ai-center' : 'hq';
      const org = hqFor(data, b.organizationId)?.organization ?? null;
      setOverlay(null);
      keys.current.clear();
      input.current = { x: 0, y: 0 };
      setAnnouncement(`Entering ${b.name}…`);
      // The room is built behind closed doors (see app/sceneTransition.ts).
      startTransition(enterInfo(b.name, kind, org), () => {
        if (b.entrance) player.current = { ...player.current, pos: { x: b.entrance.x, z: b.entrance.z + 1 }, target: null };
        setInterior({ kind, buildingId, organizationId: b.organizationId });
        setAnnouncement(`Entered ${b.name}. Use the list of things in this room, or press Escape to leave.`);
      });
    },
    [data, placedBuildings, startTransition],
  );

  const leaveBuilding = useCallback(() => {
    const here = interior ? districtAt(player.current.pos) : null;
    setOverlay(null);
    keys.current.clear();
    input.current = { x: 0, y: 0 };
    startTransition(leaveInfo(here ? getDistrict(here).name : 'Grooveli City'), () => {
      setInterior(null);
      setAnnouncement('Back on the street.');
    });
  }, [interior, startTransition]);

  /** Games Zone stations open information panels (games are not playable yet). */
  const openGame = useCallback((id: GameStationId) => {
    setOverlay(id === 'games-hub' ? { kind: 'games-hub' } : { kind: 'game', id });
  }, []);

  const interact = useCallback(() => {
    if (interior) {
      if (nearStation) setOverlay({ kind: 'station', station: nearStation });
      return;
    }
    const n = nearestInteractable(player.current.pos, interactables);
    if (n?.kind === 'feature') activateFeature(n.id);
    else if (n?.kind === 'game') openGame(n.id);
    else if (n) setOverlay({ kind: 'place', target: n });
  }, [interior, nearStation, activateFeature, openGame, interactables]);

  const onBuildingClick = useCallback((b: PlacedBuilding) => {
    const target = interactables.find((i) => i.kind === 'building' && i.id === b.id);
    if (!target) {
      // Non-enterable: walk toward its district kiosk instead.
      player.current.target = districtKiosk(b.district);
      return;
    }
    const d = Math.hypot(target.position.x - player.current.pos.x, target.position.z - player.current.pos.z);
    if (d < 4) setOverlay({ kind: 'place', target });
    else player.current.target = { ...target.position };
  }, [interactables]);

  // Keyboard controls. Movement is ignored while typing in form controls.
  useEffect(() => {
    if (fallback) return;
    const recompute = () => {
      let x = 0;
      let y = 0;
      keys.current.forEach((k) => {
        const v = MOVE_KEYS[k];
        if (v) {
          x += v[0];
          y += v[1];
        }
      });
      input.current = { x, y };
    };
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (typing(e) || sceneTx.blocking) return; // no input while the doors are shut
      if (e.code === 'Escape') {
        if (overlay) setOverlay(null);
        else if (interior) leaveBuilding();
        return;
      }
      if (e.code === 'KeyE' && !overlay) {
        e.preventDefault();
        interact();
        return;
      }
      if (e.code === 'KeyP') setOverlay((o) => (o?.kind === 'places' ? null : { kind: 'places' }));
      if (!interior && !overlay && (e.code === 'KeyQ' || e.code === 'KeyR')) rotateView(e.code === 'KeyQ' ? -1 : 1);
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(CAMERA.maxZoom, z + 3));
      if (e.key === '-') setZoom((z) => Math.max(CAMERA.minZoom, z - 3));
      if (MOVE_KEYS[e.code]) {
        // Arrow keys move the avatar only when focus isn't on an interactive control.
        const t = e.target as HTMLElement | null;
        if (e.code.startsWith('Arrow') && t && t !== document.body && t.closest('button, a, [role="button"], [role="dialog"]')) return;
        e.preventDefault();
        keys.current.add(e.code);
        recompute();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (keys.current.delete(e.code)) recompute();
    };
    const blur = () => {
      keys.current.clear();
      recompute();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [fallback, overlay, interior, interact, leaveBuilding, rotateView, sceneTx.blocking]);

  if (fallback) {
    return (
      <Directory
        identity={identity}
        data={data}
        gameData={games}
        buildings={cityBuildings}
        reason={fallback}
        initialDistrict={launch.district}
        initialOrganizationId={launch.organizationId}
        onTry3d={webgl ? () => setFallback(null) : undefined}
      />
    );
  }

  const homeHref = identity.source === 'guest' || identity.source === 'unavailable'
    ? cityConfig.dataMode === 'api'
      ? citySignInHref(cityConfig.webUrl, search)
      : webHref({ type: 'signIn' }, district)
    : webHref({ type: 'openDashboard' }, district);
  const privateExperience = identity.source === 'session' || (identity.source === 'bridge' && cityConfig.dataMode === 'mock');

  return (
    <div className={`city-root${night ? ' is-night' : ''}`}>
      <a className="skip-link" href="#city-hud">
        Skip to city controls
      </a>
      <div className="canvas-wrap" aria-hidden="true">
        <SceneBoundary onError={(e) => setFallback(`The 3D city couldn't start (${e.message}). Showing the directory view instead.`)}>
          <Suspense fallback={<div className="loading" role="status">Loading Grooveli City…</div>}>
            <CityCanvas
              avatar={identity.avatar}
              playerModel={playerUsesModel(identity.source)}
              quality={quality}
              night={night}
              labels={settings.labels}
              reducedMotion={settings.reducedMotion}
              zoom={zoom}
              player={player}
              input={input}
              people={people}
              eventDistricts={eventDistricts}
              currentDistrict={district}
              nearbyId={nearby?.kind === 'building' || nearby?.kind === 'feature' || nearby?.kind === 'game' ? nearby.id : null}
              buildings={cityBuildings}
              topJobs={topJobs}
              topJobsStatus={data.status}
              interior={interior ? { kind: interior.kind, brand: hq ? { color: hq.organization.logoColor, name: hq.organization.name } : undefined, hq } : null}
              onMoved={onMoved}
              onGround={(p) => (player.current.target = p)}
              onBuilding={onBuildingClick}
              onStation={(s) => setOverlay({ kind: 'station', station: s })}
              onNearStation={setNearStation}
              onContextLost={() => setFallback('The graphics context was lost. Showing the directory view instead.')}
              visitor={visitor}
              view={view}
              cameraAssist={settings.cameraAssist}
              onAssist={onAssist}
              // the full map covers the scene; so do the closing doors (frees the main thread for the swap)
              paused={overlay?.kind === 'map' || sceneTx.state?.phase === 'closing'}
              featurePulse={featurePulse}
              onFeature={activateFeature}
              onGame={openGame}
              markets={marketsModel}
              onSceneReady={sceneTx.sceneReady}
              preload={sceneTx.active ? null : preload}
            />
          </Suspense>
        </SceneBoundary>
      </div>

      <div id="city-hud" className={`hud${touch.show ? ` has-touch-ui touch-${touch.layout} touch-${touch.orientation}` : ''}`} role="region" aria-label="City controls">
        <div className="hud-top-left">
          <IdentityChip identity={identity} webHref={homeHref} />
          {data.status === 'loading' ? <span className="hud-chip warn">Loading public city data…</span> : null}
          {data.status === 'error' ? <span className="hud-chip warn">Public city data unavailable</span> : null}
          {data.unsupportedItems > 0 ? <span className="hud-chip warn">Some unsupported city items were hidden</span> : null}
        </div>
        {!interior ? <DistrictPill name={district ? getDistrict(district).name : 'Street'} event={!!district && eventDistricts.includes(district)} /> : null}
        <div className="hud-top-right">
          {CITY_API_MODE ? (
            presence === 'open' ? (
              <PresenceChip count={people.length} live onClick={() => setOverlay({ kind: 'people' })} />
            ) : (
              <button type="button" className="hud-chip" onClick={() => setOverlay({ kind: 'people' })} data-testid="presence-status">
                {livePresenceText(presence, people.length)}
              </button>
            )
          ) : (
            <PresenceChip count={people.length} onClick={() => setOverlay({ kind: 'people' })} />
          )}
          <RoundButton label={`Notifications (${data.events.length} upcoming events)`} icon="bell" dot={data.events.length > 0} onClick={() => setOverlay({ kind: 'notifications' })} />
          <RoundButton label="Menu" icon="menu" onClick={() => setOverlay((o) => (o?.kind === 'menu' ? null : { kind: 'menu' }))} />
        </div>

        <div className="hud-location" aria-live="polite">
          <span className="dot" aria-hidden="true" />
          <PinIcon />
          {interior ? <span>Inside {cityBuildings.find((b) => b.id === interior.buildingId)?.name}</span> : <span>{district ? getDistrict(district).name : 'Street'}</span>}
          {interior && interior.kind !== 'apartment' ? <SimTag>people simulated</SimTag> : null}
        </div>

        {interior ? (
          <div className="interior-bar">
            {nearStation && !overlay ? (
              <button type="button" className="prompt prompt-inline" onClick={interact}>
                <span>
                  {nearStation.icon} {nearStation.label}
                </span>{' '}
                <kbd>E</kbd>
              </button>
            ) : null}
            <StationList kind={interior.kind} onPick={(s) => setOverlay({ kind: 'station', station: s })} />
            <button type="button" className="city-btn" onClick={leaveBuilding}>
              ⎋ Leave building (Esc)
            </button>
          </div>
        ) : nearby && !overlay ? (
          <button type="button" className="prompt" onClick={interact}>
            <span>{nearby.label}</span> <kbd>E</kbd>
          </button>
        ) : null}

        {opened && !interior ? (
          <div className="hud-assist hud-opened" role="status">
            Opened market charts in a new tab ·{' '}
            <a href={opened} target="_blank" rel="noopener noreferrer">
              open again ↗
            </a>
          </div>
        ) : null}
        {assistName && !interior && !overlay ? (
          <div className="hud-assist">
            <span aria-hidden="true">↻</span> View turned to show the <strong>{assistName}</strong> entrance · <kbd>Q</kbd>/<kbd>R</kbd> rotate
          </div>
        ) : null}

        <div className="hud-legend" aria-hidden="true">
          <span className="keys">
            <kbd>W</kbd>
            <kbd>A</kbd>
            <kbd>S</kbd>
            <kbd>D</kbd>
          </span>{' '}
          move <kbd>E</kbd> interact <kbd>Esc</kbd> close
        </div>

        {touch.show ? (
          <TouchControls
            input={input}
            view={view}
            layout={touch.layout}
            orientation={touch.orientation}
            canRotate={!interior}
            canZoom={!interior || interior.kind !== 'apartment'}
            interactLabel={overlay ? null : interior ? nearStation?.label ?? null : nearby?.label ?? null}
            onInteract={interact}
            onZoom={(dir) => setZoom((z) => (dir > 0 ? Math.min(CAMERA.maxZoom, z + 3) : Math.max(CAMERA.minZoom, z - 3)))}
          />
        ) : null}

        <p className="sr-only" aria-live="polite">
          {announcement}
        </p>

        {overlay?.kind === 'place' && overlay.target.kind === 'district' ? (
          <DistrictPanel
            district={overlay.target.district}
            data={data}
            buildings={placedBuildings}
            onClose={() => setOverlay(null)}
            onEnter={enterBuilding}
            onOpenOrganization={openOrganization}
          />
        ) : null}
        {overlay?.kind === 'place' && overlay.target.kind === 'building' ? (
          CITY_API_MODE ? (
            <ApiBuildingPanel target={overlay.target} worldHq={hqFor(data, overlay.target.building.organizationId)} onClose={() => setOverlay(null)} onEnter={() => enterBuilding(overlay.target.id)} />
          ) : (
            <BuildingPanel target={overlay.target} hq={hqFor(data, overlay.target.building.organizationId)} onClose={() => setOverlay(null)} onEnter={() => enterBuilding(overlay.target.id)} />
          )
        ) : null}
        {overlay?.kind === 'station' && interior ? (
          CITY_API_MODE ? (
            <ApiStationPanel kind={interior.kind} station={overlay.station} organizationId={interior.organizationId ?? null} worldHq={hq} identity={identity} data={data} onClose={() => setOverlay(null)} />
          ) : (
            <StationPanel kind={interior.kind} station={overlay.station} hq={hq} identity={identity} data={data} onClose={() => setOverlay(null)} />
          )
        ) : null}
        {overlay?.kind === 'organization' ? (
          CITY_API_MODE ? (
            <ApiOrganizationPanel organizationId={overlay.organizationId} worldHq={data.hqs.find((item) => item.organization.id === overlay.organizationId) ?? null} onClose={() => setOverlay(null)} />
          ) : null
        ) : null}
        {overlay?.kind === 'places' ? <PlacesPanel onClose={() => setOverlay(null)} onTravel={travel} onGames={() => openGame('games-hub')} /> : null}
        {overlay?.kind === 'games-hub' ? <GamesHubPanel listings={gameListings} status={games.status} onSelect={(id) => openGame(id)} onClose={() => setOverlay(null)} /> : null}
        {overlay?.kind === 'game' ? (
          <GamePanel id={overlay.id} listing={gameListings.find((l) => l.id === overlay.id)} status={games.status} onClose={() => setOverlay(null)} onAllGames={() => openGame('games-hub')} />
        ) : null}
        {overlay?.kind === 'people' ? <PeoplePanel people={people} presence={presence} signInHref={citySignInHref(cityConfig.webUrl, search)} onClose={() => setOverlay(null)} /> : null}
        {overlay?.kind === 'settings' ? (
          <SettingsPanel settings={settings} onChange={setSettings} onClose={() => setOverlay(null)} onDirectory={() => setFallback('Directory view (2D) selected.')} />
        ) : null}
        {overlay?.kind === 'help' ? <HelpPanel onClose={() => setOverlay(null)} /> : null}
        {overlay?.kind === 'map' && !interior ? (
          <Panel title="City map" subtitle={district ? `You are in ${getDistrict(district).name}` : 'Grooveli City'} onClose={() => setOverlay(null)} wide>
            <CityMap variant="full" pos={pos} currentDistrict={district} buildings={cityBuildings} onTravel={travel} onOpenBuilding={openBuildingFromMap} onOpenGames={() => openGame('games-hub')} gamesStatus={gamesZoneSummary(gameListings, games.status)} />
          </Panel>
        ) : null}
        {overlay?.kind === 'markets' ? <MarketsPanel feed={marketFeed} onClose={() => setOverlay(null)} /> : null}
        {overlay?.kind === 'notifications' ? <NotificationsPanel data={data} onClose={() => setOverlay(null)} /> : null}
        {overlay?.kind === 'menu' ? (
          <MenuPanel
            onClose={() => setOverlay(null)}
            onPlaces={() => setOverlay({ kind: 'places' })}
            onSettings={() => setOverlay({ kind: 'settings' })}
            onHelp={() => setOverlay({ kind: 'help' })}
            onRotate={interior ? undefined : rotateView}
            onZoom={(dir) => setZoom((z) => (dir > 0 ? Math.min(CAMERA.maxZoom, z + 3) : Math.max(CAMERA.minZoom, z - 3)))}
            homeHref={homeHref}
            notificationsHref={privateExperience ? webHref({ type: 'openNotifications' }, district) : undefined}
            messagesHref={privateExperience ? webHref({ type: 'openMessages' }, district) : undefined}
            accountHref={privateExperience ? webHref({ type: 'openAccount' }, district) : undefined}
            map={
              interior ? (
                <p className="small muted">Leave the building to use the map.</p>
              ) : (
                <CityMap pos={pos} currentDistrict={district} buildings={cityBuildings} onTravel={travel} onOpenBuilding={openBuildingFromMap} onOpenGames={() => openGame('games-hub')} gamesStatus={gamesZoneSummary(gameListings, games.status)} onExpand={() => setOverlay({ kind: 'map' })} />
              )
            }
          />
        ) : null}

        <div className="hud-footer small">
          {data.source === 'api' ? (
            <>Public city data · backend-authoritative jobs and events · {DISTRICTS.length} places</>
          ) : data.source === 'pending' ? (
            <>Public city data is {data.status === 'error' ? 'unavailable' : 'loading'} · static city remains available · {DISTRICTS.length} places</>
          ) : (
            <>
              Demo city · synthetic data · people are <SimTag>simulated</SimTag> · {DISTRICTS.length} places
            </>
          )}
        </div>
      </div>
      {sceneTx.state ? <SceneTransition t={sceneTx.state} reducedMotion={settings.reducedMotion} /> : null}
    </div>
  );
}
