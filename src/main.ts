import * as THREE from 'three';
import './ui/style.css';
import { EventBus } from './ecs/events';
import { World } from './ecs/world';
import { loadImage, loadMemories, type Memory } from './game/memories';
import { LEVELS, Rival, createRivals, standings, type Level } from './game/rivals';
import { Checkpoint, DriverInput, LapProgress, PreviousPose, RaceState, type GameEvents, type Mode } from './game/state';
import { VehicleState, placeOnTrack } from './physics/vehicle';
import { createCar } from './render/car';
import { RivalView } from './render/rivals';
import { Scenery, type PhotoGate } from './render/scenery';
import { Sky } from './render/sky';
import { TrackMesh } from './render/trackMesh';
import { MIRROR_LAYER } from './render/mirrors';
import { AudioSystem } from './systems/audio';
import { HapticSystem } from './systems/haptics';
import { InputSystem, TILT_RANGE, type TiltFeel } from './systems/input';
import { RivalSystem } from './systems/rivals';
import { FIXED_DT, RaceDirector, RaceRulesSystem, VehicleSystem } from './systems/simulation';
import { CAMERA_MODES, CameraSystem, CarViewSystem, ParticleSystem, RenderPose, type CameraMode } from './systems/view';
import { buildTrack } from './track/track';
import { formatTime } from './ui/format';
import { canFullscreen, enterFullscreen, exitFullscreen, inFullscreen, isApple, isInstalled, isTouch, onFullscreenChange } from './ui/fullscreen';
import { Fireworks } from './ui/fireworks';
import { $, HudSystem } from './ui/hud';
import { NotesSystem } from './ui/notes';
import { reveal } from './ui/reveal';

interface Settings {
  steer: 'tilt' | 'touch';
  gears: 'auto' | 'manual';
  assists: 'on' | 'off';
  feel: TiltFeel;
  notes: 'on' | 'off';
  level: Level;
  camera: CameraMode;
  sound: boolean;
  best: number | null;
}

const DEFAULTS: Settings = { steer: isTouch ? 'tilt' : 'touch', gears: 'auto', assists: 'on', feel: 'normale', notes: 'on', level: 'medi', camera: 'cockpit', sound: true, best: null };
const STORE = 'giro-lungo';

function loadSettings(): Settings {
  try {
    const s = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Settings>) };
    if (!(s.feel in TILT_RANGE)) s.feel = DEFAULTS.feel;
    if (!(s.level in LEVELS)) s.level = DEFAULTS.level;
    if (!CAMERA_MODES.includes(s.camera)) s.camera = DEFAULTS.camera;
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

const settings = loadSettings();
const save = (): void => {
  try {
    localStorage.setItem(STORE, JSON.stringify(settings));
  } catch {
    /* navigazione privata: si gioca lo stesso */
  }
};

/** Cartellone di un messaggio senza foto. */
function titleBoard(title: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 768;
  c.height = 448;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f2c417';
  g.fillRect(0, 0, 768, 448);
  g.fillStyle = '#15171c';
  g.font = '800 190px "Sofia Sans Extra Condensed Variable"';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(title, 384, 236, 690);
  return c;
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const track = buildTrack();
  const race = new RaceState();
  const events = new EventBus<GameEvents>();
  const world = new World();
  const carId = world.create(new VehicleState(), new DriverInput(), new PreviousPose(), new LapProgress(), new RenderPose());
  const car = world.get(carId, VehicleState);

  // ---------- Grafica ----------
  const canvas = $<HTMLCanvasElement>('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.4, 3200);
  const sky = new Sky(scene);
  const base = import.meta.env.BASE_URL;
  // I font servono ai disegni su canvas (volante, gomme, livrea): meglio averli prima.
  await Promise.race([Promise.all(['700', '800'].map((w) => document.fonts.load(`${w} 40px "Sofia Sans Extra Condensed Variable"`))), new Promise((r) => setTimeout(r, 2500))]);
  const loader = new THREE.TextureLoader();
  const texture = async (name: string, color = true): Promise<THREE.Texture> => {
    const t = await loader.loadAsync(`${base}textures/${name}.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const [model, rivalView, asphalt, asphaltNormal, grass, gravel, tiles, plaster] = await Promise.all([
    createCar(`${base}models/car.glb`), RivalView.load(`${base}models/rival.glb`, track, race, camera), texture('asphalt'), texture('asphalt_n', false), texture('grass', false), texture('gravel'), texture('tiles'), texture('plaster'),
  ]);
  const trackMesh = new TrackMesh(track, { asphalt, asphaltNormal, grass, gravel });
  const scenery = new Scenery(track, { grass, tiles, plaster });
  scenery.nearOnly(trackMesh.posts);

  // Riflessi: il cielo di quest'ora. Si rifanno durante le soste, quando nessuno nota il fotogramma perso.
  const glossy = [...trackMesh.glossy, ...scenery.glossy, ...rivalView.glossy];
  model.root.traverse((o) => {
    if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
      // Il carbonio satinato riflette poco; la vernice è lucida.
      o.material.envMapIntensity = o.material.color.getHSL({ h: 0, s: 0, l: 0 }).l < 0.05 ? 0.28 : 0.62;
      glossy.push(o.material);
    }
  });
  const pmrem = new THREE.PMREMGenerator(renderer);
  let reflections: THREE.WebGLRenderTarget | null = null;
  let reflectedAt = -1;
  const refreshReflections = (): void => {
    if (Math.abs(sky.progress - reflectedAt) < 0.02) return;
    reflectedAt = sky.progress;
    const old = reflections;
    reflections = sky.bakeEnvironment(pmrem);
    for (const mat of glossy) mat.envMap = reflections.texture;
    old?.dispose();
  };
  refreshReflections();
  scene.add(trackMesh.group, scenery.group, model.root, rivalView.group);
  for (const part of [sky.dome, sky.sun, sky.fill, trackMesh.group, scenery.group, rivalView.group]) part.traverse((o) => o.layers.enable(MIRROR_LAYER));

  // ---------- Sistemi ----------
  const director = new RaceDirector(world, carId, track, race, events);
  const input = new InputSystem(race, {
    steerZone: $('steer-zone'),
    steerKnob: $('steer-knob'),
    pedalZone: $('pedal-zone'),
    brake: $('brake'),
    gas: $('gas'),
  });
  const cameraRig = new CameraSystem(camera, track, race, sky, model);
  const particles = new ParticleSystem(race);
  const audio = new AudioSystem(race);
  scene.add(particles.points);
  cameraRig.mode = settings.camera;
  audio.muted = !settings.sound;
  audio.prepare();
  race.autopilot = params.has('auto');
  world.addSystem(new VehicleSystem(track, race, events));
  for (const rival of createRivals()) world.create(rival);
  world.addSystem(new RivalSystem(track, race));
  world.addSystem(rivalView);
  world.addSystem(new RaceRulesSystem(track, race, events, director));
  world.addSystem(director);
  world.addSystem(input);
  world.addSystem(new CarViewSystem(track, race, model, sky, trackMesh));
  world.addSystem(particles);
  world.addSystem(cameraRig);
  world.addSystem(new HudSystem(track, race));
  world.addSystem(audio);
  world.addSystem(new HapticSystem(race));

  // ---------- Ricordi ----------
  const { memories, finale } = await loadMemories(import.meta.env.BASE_URL);
  const marks = new Map<Memory, HTMLElement>();
  const photos = new Map<Memory, Promise<HTMLImageElement | null>>();
  const gates: PhotoGate[] = [];
  memories.forEach((memory, order) => {
    world.create(new Checkpoint(order, memory.at, memory));
    const gate = scenery.addPhotoGate(memory.at);
    gates.push(gate);
    if (!memory.file) return gate.setPhoto(titleBoard(memory.heading || 'Ciao!'));
    const photo = loadImage(memory.url);
    photos.set(memory, photo);
    void photo.then((img) => gate.setPhoto(img));
    void photo.then((img) => img?.decode().catch(() => undefined));
    marks.set(memory, $('route').appendChild(document.createElement('li')));
  });
  const notes = new NotesSystem(track, race, world);
  world.addSystem(notes);
  const km = (track.length / 1000).toFixed(0);
  const words = ['', 'un ricordo', 'due ricordi', 'tre ricordi', 'quattro ricordi', 'cinque ricordi', 'sei ricordi', 'sette ricordi', 'otto ricordi'];
  const many = words[photos.size] ?? `${photos.size} ricordi`;
  $('intro').textContent = `Un solo giro di ${km} chilometri, dall'alba al tramonto${photos.size ? `, con ${many} lungo la strada` : ''}.`;

  // ---------- Schermate ----------
  const screens = { memory: $('memory'), pause: $('pause'), finish: $('finish'), menu: $('menu'), settings: $('settings'), full: $('full'), result: $('result') };
  const show = (name: keyof typeof screens | null): void => {
    for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
    if (name && name !== 'menu') screens[name].querySelector<HTMLButtonElement>('.primary')?.focus({ preventScroll: true });
  };
  let toastTimer = 0;
  const toast = (text: string, ms = 2200): void => {
    $('toast').textContent = text;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => $('toast').classList.remove('show'), ms);
  };
  let bigTimer = 0;
  const big = (text: string, ms = 0): void => {
    $('big').textContent = text;
    clearTimeout(bigTimer);
    if (ms) bigTimer = window.setTimeout(() => ($('big').textContent = ''), ms);
  };
  const best = (): void => {
    $('best').hidden = !settings.best;
    $('best-time').textContent = settings.best ? `Il tuo record: ${formatTime(settings.best)}` : '';
    $('btn-forget').textContent = 'Azzera';
  };

  // Sensore assente o negato: si ripiega sul pollice senza toccare la preferenza salvata.
  let tiltFailed = false;
  const applySettings = (): void => {
    input.tilt = settings.steer === 'tilt' && !tiltFailed;
    notes.enabled = settings.notes === 'on';
    input.feel = settings.feel;
    race.assists = settings.assists === 'on';
    race.level = settings.level;
    car.manual = settings.gears === 'manual';
    document.body.classList.toggle('tilt', input.tilt);
    document.body.classList.toggle('manual', car.manual);
    $('btn-sound').textContent = settings.sound ? 'Togli il suono' : 'Attiva il suono';
    for (const key of ['steer', 'gears', 'assists', 'feel', 'notes', 'level'] as const) {
      const el = document.querySelector<HTMLInputElement>(`input[name="${key}"][value="${settings[key]}"]`);
      if (el) el.checked = true;
    }
  };
  document.querySelectorAll<HTMLInputElement>('.options input').forEach((el) =>
    el.addEventListener('change', () => {
      Object.assign(settings, { [el.name]: el.value });
      save();
      if (el.name === 'steer') tiltFailed = false;
      applySettings();
      // Scelto dalla pausa: il permesso va chiesto adesso, dentro il tocco.
      if (el.name === 'steer' && settings.steer === 'tilt' && race.phase !== 'menu')
        void input.enableTilt().then((ok) => {
          tiltFailed = !ok;
          applySettings();
        });
    }),
  );
  document.querySelectorAll('[data-settings]').forEach((b) => b.addEventListener('click', () => show('settings')));
  for (const id of ['btn-settings-done', 'btn-full-done']) $(id).addEventListener('click', () => show(race.phase === 'menu' ? 'menu' : 'pause'));
  applySettings();
  best();

  let photoRequest = 0;
  const openMemory = async (memory: Memory): Promise<void> => {
    const request = ++photoRequest;
    const img = $<HTMLImageElement>('memory-photo');
    const card = $('memory');
    card.classList.toggle('message', !memory.file);
    img.classList.add('broken');
    // Prima la foto si sviluppa, poi arrivano le parole, infine il pulsante.
    const photo = (await photos.get(memory)) ?? null;
    if (request !== photoRequest) return;
    if (photo) {
      img.src = photo.src;
      img.alt = memory.caption || memory.title;
      img.classList.remove('broken');
    }
    let at = photo ? 750 : 350;
    at = reveal($('memory-title'), memory.heading, { delay: at, step: 140 });
    at = reveal($('memory-caption'), memory.caption, { delay: at + (memory.heading ? 250 : 0), step: memory.file ? 110 : 85 });
    card.style.setProperty('--after', `${Math.round(at + 150)}ms`);
    show('memory');
  };

  // ---------- Eventi di gioco ----------
  const fireworks = new Fireworks($<HTMLCanvasElement>('fireworks'), (pan) => audio.boom(pan));
  let finaleTimer = 0;
  // Un pulsante che compare in ritardo prende il fuoco solo quando si vede.
  document.querySelectorAll<HTMLElement>('.late').forEach((b) => b.addEventListener('animationstart', () => b.focus({ preventScroll: true })));
  let wakeLock: WakeLockSentinel | null = null;
  const keepAwake = async (): Promise<void> => {
    try {
      if (!wakeLock || wakeLock.released) wakeLock = (await navigator.wakeLock?.request('screen')) ?? null;
    } catch {
      /* non disponibile o batteria scarica */
    }
  };
  events.on('phase', ({ to }) => {
    document.body.dataset.phase = to;
    cameraRig.resize(document.body.clientWidth, document.body.clientHeight);
    if (to === 'racing' || to === 'lights') void keepAwake();
    if (to === 'memory' || to === 'paused' || to === 'finished') input.reset();
    if (to === 'racing') show(null);
  });
  events.on('light', ({ on }) => {
    scenery.setLights(on);
    if (on > 0) audio.blip(440);
  });
  events.on('go', () => {
    input.checkOrientation();
    scenery.setLights(0, true);
    audio.blip(880, 0.4);
    big('Via!', 900);
  });
  events.on('checkpoint', ({ checkpoint }) => {
    const { memory } = checkpoint;
    marks.get(memory)?.classList.add('got');
    toast(memory.file ? `Ricordo ${[...marks.keys()].indexOf(memory) + 1} di ${marks.size}` : 'Un messaggio per te');
    audio.chime();
    navigator.vibrate?.(30);
  });
  events.on('memory', ({ checkpoint }) => {
    void openMemory(checkpoint.memory);
    audio.playMusic(checkpoint.order);
    refreshReflections();
  });
  events.on('countdown', ({ left }) => {
    show(null);
    big(left > 0 ? String(left) : '', 0);
    if (left <= 0) input.checkOrientation();
    audio.blip(left > 0 ? 440 : 880, 0.12, 0.12);
  });
  events.on('impact', ({ speed }) => {
    cameraRig.jolt(speed);
    audio.thud(speed);
    navigator.vibrate?.(Math.min(80, 20 + speed * 3));
  });
  const showFinale = (): void => {
    const waited = reveal($('finish-text'), finale.text, { delay: 500, step: 150 });
    const party = waited + (finale.text ? 600 : 0);
    const end = reveal($('finish-title'), finale.greeting, { delay: party, step: 55, letters: true });
    $('finish-title').setAttribute('aria-label', finale.greeting);
    $('finish').style.setProperty('--after', `${Math.round(end + 1500)}ms`);
    show('finish');
    finaleTimer = window.setTimeout(() => {
      fireworks.start();
      audio.playMusic('auguri');
    }, Math.max(0, party - 500));
  };
  /** Fine gara: posizione, classifica e, se si vince, i fuochi. */
  const showResult = (time: number): void => {
    const table = standings([...world.each(Rival)].map(([, r]) => r), time, track.length);
    const place = table.findIndex((s) => s.you) + 1;
    $('result-title').textContent = place === 1 ? 'Hai vinto!' : place <= 3 ? `${place}° sul podio` : `${place}° posto`;
    $('result-time').textContent = `Il tuo tempo: ${formatTime(time)}`;
    $('table').replaceChildren(
      ...table.map((s, i) => {
        const li = document.createElement('li');
        li.classList.toggle('you', s.you);
        const gap = s.time - table[0]!.time;
        for (const text of [String(i + 1), s.name, i ? `+${gap.toFixed(1).replace('.', ',')} s` : formatTime(s.time)]) li.appendChild(document.createElement('span')).textContent = text;
        return li;
      }),
    );
    finaleTimer = window.setTimeout(() => {
      show('result');
      if (place > 1) return;
      $('result').prepend($('fireworks'));
      fireworks.start();
    }, 1700);
  };
  events.on('finish', ({ time }) => {
    big('Traguardo!', 1500);
    audio.chime();
    if (race.mode === 'race') return showResult(time);
    const record = settings.best === null || time < settings.best;
    const before = settings.best;
    if (!race.autopilot && record) {
      settings.best = time;
      save();
    }
    $('finish-time').textContent = `Il tuo giro: ${formatTime(time)}${record && before ? ' (nuovo record)' : ''}`;
    $('finish').prepend($('fireworks'));
    finaleTimer = window.setTimeout(showFinale, 1700);
  });

  // ---------- Pulsanti ----------
  const syncFullscreen = (): void => {
    const on = inFullscreen();
    document.body.classList.toggle('apple-full', on && isApple);
    document.querySelectorAll<HTMLElement>('.secondary[data-full]').forEach((b) => (b.textContent = on ? 'Esci da schermo intero' : 'Schermo intero'));
    resize();
  };
  const goFullscreen = async (): Promise<void> => {
    if (isTouch && canFullscreen && !(isInstalled && isApple)) await enterFullscreen();
  };
  document.body.classList.toggle('installed', isInstalled);
  onFullscreenChange(syncFullscreen);
  document.querySelectorAll('[data-full]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (inFullscreen()) return exitFullscreen();
      if (await enterFullscreen()) return;
      if (race.phase !== 'menu') pause();
      show('full');
    }),
  );
  const start = async (mode: Mode): Promise<void> => {
    audio.unlock();
    race.mode = mode;
    const buttons = [$<HTMLButtonElement>('btn-start'), $<HTMLButtonElement>('btn-race')];
    if (settings.steer === 'tilt') {
      for (const b of buttons) b.style.pointerEvents = 'none';
      // Entrambe nel tocco dell'utente, prima di qualsiasi attesa: dopo, il browser le rifiuta.
      const permission = input.enableTilt();
      void goFullscreen();
      const ok = await permission;
      for (const b of buttons) b.style.pointerEvents = '';
      tiltFailed = !ok;
      applySettings();
      begin();
      if (!ok) toast(isTouch ? 'Sensore non disponibile: sterza col pollice' : 'Sterza con le frecce o col mouse', 4500);
    } else {
      void goFullscreen();
      begin();
    }
  };
  const calm = (): void => {
    clearTimeout(finaleTimer);
    fireworks.stop();
    audio.stopMusic();
  };
  const begin = (): void => {
    calm();
    document.body.classList.toggle('race', race.mode === 'race');
    for (const gate of gates) gate.show(race.mode === 'lap');
    sky.setProgress(0);
    refreshReflections();
    show(null);
    marks.forEach((m) => m.classList.remove('got'));
    input.reset();
    cameraRig.reset();
    director.start();
  };
  const resume = (): void => {
    audio.unlock();
    photoRequest++;
    audio.stopMusic();
    show(null);
    director.resume();
  };
  const pause = (note = ''): void => {
    director.pause();
    if (race.phase !== 'paused') return;
    big('');
    $('pause-note').textContent = note;
    show('pause');
  };
  for (const [id, mode] of [['btn-start', 'lap'], ['btn-again', 'lap'], ['btn-race', 'race'], ['btn-rematch', 'race']] as const) $(id).addEventListener('click', () => void start(mode));
  $('btn-resume').addEventListener('click', resume);
  $('btn-continue').addEventListener('click', resume);
  $('btn-pause').addEventListener('click', () => pause());
  $('btn-recover').addEventListener('click', () => {
    director.recover();
    cameraRig.reset();
  });
  $('btn-camera').addEventListener('click', () => {
    cameraRig.mode = CAMERA_MODES[(CAMERA_MODES.indexOf(cameraRig.mode) + 1) % CAMERA_MODES.length]!;
    settings.camera = cameraRig.mode;
    save();
    cameraRig.reset();
    toast({ cockpit: 'Prima persona', chase: "Sopra l'auto", onboard: 'Camera di bordo' }[cameraRig.mode], 1200);
  });
  $('btn-sound').addEventListener('click', () => {
    settings.sound = !settings.sound;
    audio.muted = !settings.sound;
    save();
    applySettings();
  });
  // Due tocchi, così non si perde il record per sbaglio.
  $('btn-forget').addEventListener('click', () => {
    if ($('btn-forget').textContent === 'Azzera') {
      $('btn-forget').textContent = 'Sicuro? Tocca ancora';
      return;
    }
    settings.best = null;
    save();
    best();
  });
  const toMenu = (): void => {
    calm();
    big('');
    race.mode = 'lap';
    document.body.classList.remove('race');
    for (const gate of gates) gate.show(true);
    director.toGrid();
    director.setPhase('menu');
    best();
    applySettings();
    show('menu');
  };
  document.querySelectorAll('[data-menu]').forEach((b) => b.addEventListener('click', toMenu));
  for (const [id, by] of [['shift-down', -1], ['shift-up', 1]] as const)
    $(id).addEventListener('pointerdown', (e) => {
      e.preventDefault();
      input.shift(by);
    });
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (!screens.settings.hidden || !screens.full.hidden) $('btn-settings-done').click();
      else if (race.phase === 'paused') resume();
      else pause();
    } else if (e.code === 'KeyC') $('btn-camera').click();
    else if (e.code === 'KeyR') $('btn-recover').click();
  });
  // iOS può sospendere l'audio (chiamate, altre app): qualsiasi tocco in gara lo riaccende.
  document.addEventListener('pointerdown', () => race.phase !== 'menu' && audio.unlock());
  for (const type of ['gesturestart', 'contextmenu', 'dblclick', 'touchmove'])
    document.addEventListener(type, (e) => e.cancelable && e.preventDefault(), { passive: false });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pause();
      audio.suspend();
    }
  });
  // Se lo schermo gira mentre si sterza, lo zero del volante cambia: meglio fermarsi un attimo.
  const rotated = (): void => {
    if (input.tilt && race.phase === 'racing') pause('Lo schermo si è girato. Rimetti il telefono com\'era e riparti. Su iPad e Android attiva il blocco rotazione e non succede più.');
  };
  if (screen.orientation) screen.orientation.addEventListener('change', rotated);
  else window.addEventListener('orientationchange', rotated);
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    pause('La grafica si è interrotta. Ricarica la pagina per continuare.');
  });

  // ---------- Risoluzione adattiva ----------
  /** L'immagine va ridisegnata anche se la scena è ferma. */
  let stale = true;
  // Conta il totale dei pixel, non il rapporto: un iPad a piena risoluzione ne avrebbe il quadruplo di un telefono.
  let budget = 1.7e6;
  let ratio = 1;
  const resize = (): void => {
    const w = document.body.clientWidth;
    const h = document.body.clientHeight;
    const full = Math.min(window.devicePixelRatio || 1, 2);
    ratio = params.has('dpr') ? Number(params.get('dpr')) : Math.min(full, Math.sqrt(budget / Math.max(1, w * h)));
    stale = true;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    cameraRig.resize(w, h);
  };
  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);
  resize();
  /** Un gradino di qualità in meno. Solo valori, mai materiali: ricompilarli in corsa blocca il gioco. */
  const degrade = (): void => {
    if (model.mirrors.enabled) model.mirrors.enabled = false;
    else if (budget > 0.75e6) {
      budget *= 0.75;
      resize();
    } else if (renderer.shadowMap.autoUpdate) {
      renderer.shadowMap.autoUpdate = false;
      sky.sun.shadow.intensity = 0;
    }
  };
  let slow = 0;
  const adapt = (dt: number): void => {
    // Si misura già dal menu, così in griglia la qualità è quella giusta per questo dispositivo.
    if (!['menu', 'lights', 'racing'].includes(race.phase) || params.has('dpr') || dt > 0.2) return;
    slow = Math.max(0, slow + (dt > 1 / 45 ? 1 : -0.6));
    if (slow < 24) return;
    slow = 0;
    degrade();
  };

  /**
   * Disegna una volta tutto quanto, compreso ciò che non si vede ancora: shader compilati, geometrie e
   * texture già sulla scheda grafica. Così in gara non resta niente da preparare.
   */
  const warmUp = async (): Promise<void> => {
    const changed: [THREE.Object3D, boolean, boolean][] = [];
    await renderer.compileAsync(scene, camera).catch(() => undefined);
    scene.traverse((o) => {
      changed.push([o, o.visible, o.frustumCulled]);
      o.visible = true;
      o.frustumCulled = false;
    });
    model.mirrors.warm(renderer, scene);
    renderer.render(scene, camera);
    for (const [o, visible, culled] of changed) {
      o.visible = visible;
      o.frustumCulled = culled;
    }
  };

  // ---------- Ciclo principale ----------
  director.toGrid();
  let last = performance.now();
  let acc = 0;
  const boost = Math.max(1, Number(params.get('auto')) || 1); // solo collaudo: ?auto=8
  const frame = (now: number): void => {
    const real = (now - last) / 1000;
    last = now;
    const dt = Math.min(0.1, Math.max(0, real));
    if (director.simulating) {
      acc += dt * race.timeScale * (race.autopilot ? boost : 1);
      while (acc >= FIXED_DT) {
        world.run('fixed', FIXED_DT);
        acc -= FIXED_DT;
        if (!director.simulating) acc = 0;
      }
      race.alpha = acc / FIXED_DT;
    }
    world.run('frame', dt);
    // Dietro un ricordo o la pausa la scena è ferma: basta l'ultimo fotogramma, e le animazioni scorrono lisce.
    const still = (race.phase === 'memory' || race.phase === 'paused') && race.phaseTime > 0.25;
    if (still && !stale) return;
    stale = false;
    scenery.updateDetail(camera.position);
    if (cameraRig.mode === 'cockpit' && race.phase !== 'menu' && race.phase !== 'finished') model.mirrors.render(renderer, scene);
    renderer.render(scene, camera);
    adapt(real);
  };
  // Le foto dei portali prima del riscaldamento, se arrivano in tempo.
  await Promise.race([Promise.all(photos.values()), new Promise((done) => setTimeout(done, 5000))]);
  world.run('frame', 0);
  await warmUp();
  last = performance.now();
  document.body.dataset.phase = 'menu';
  const startButton = $<HTMLButtonElement>('btn-start');
  startButton.disabled = false;
  startButton.textContent = photos.size ? 'Giro singolo con i ricordi' : 'Giro singolo';
  $<HTMLButtonElement>('btn-race').disabled = false;
  renderer.setAnimationLoop(frame);

  // Appiglio per i test end-to-end (solo con ?auto).
  if (race.autopilot) Object.assign(window, { __gift: { rivals: [...world.each(Rival)].map(([, r]) => r), race, car, world, track, renderer, director, audio, degrade, camera, placeOnTrack, lap: world.get(carId, LapProgress), input } });
}

boot().catch((err: unknown) => {
  console.error(err);
  const b = $<HTMLButtonElement>('btn-start');
  b.textContent = 'Grafica 3D non disponibile su questo browser';
});
