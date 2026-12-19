// Платформенный адаптер. Обычный веб (GitHub Pages и т.п.) работает как раньше;
// на хостинге Яндекс Игр подгружается /sdk.js — SDK обязателен для модерации:
// LoadingAPI.ready(), прогресс игрока через player.setData/getData,
// язык из ysdk.environment.i18n. Локальная проверка ветки: ?mockysdk=1.
// Пикабу Игры: игра остаётся на нашем хостинге, SDK подгружается с games.pikabu.ru
// (тег в index.html), облачные сохранения через sdk.storage, готовность —
// sdk.gameStarted(), реклама — sdk.ads (preloader / fullscreen / rewarded).
// Подсказка на Пикабу выдаётся за rewarded-рекламу, см. main.js.
// Проверка ветки: ?mockpksdk=1 (и ?adskip=1 — имитация недосмотренной рекламы).
// VK Мини Игры: игра остаётся на нашем хостинге, VK Bridge вендорится локально
// (js/vendor/vk-bridge.min.js), сохранения через VKWebAppStorage с шардированием
// (см. vkBackend), язык из vk_language. Проверка ветки: ?mockvk=1.
import { localBackend, normalize } from './storage.js';

const KEY = 'alchemy.save.v1';

const isYandexHost = () => /yandex/.test(location.hostname);

// Пикабу встраивает игру со своего сайта (iframe) или открывает по ссылке —
// наш origin при этом не меняется, поэтому ориентируемся на окружение,
// а не на hostname. Прямые визиты (поделились ссылкой) остаются веб-веткой.
function looksLikePikabu() {
  try {
    if (/pikabu/.test(location.hostname)) return true;
    if (/pikabu\.ru/.test(document.referrer)) return true;
    const ao = location.ancestorOrigins;
    for (let i = 0; ao && i < ao.length; i++) {
      if (/pikabu\.ru/.test(ao.item(i))) return true;
    }
  } catch { /* ок */ }
  return false;
}

// VK встраивает игру в iframe и добавляет в URL параметры vk_app_id/vk_user_id —
// наш origin при этом не меняется, поэтому ориентируемся на окружение.
function looksLikeVK() {
  try {
    if (/[?&]vk_(app_id|user_id)=/.test(location.search)) return true;
    if (/(^|\.)vk\.(com|ru)$/.test(new URL(document.referrer).hostname)) return true;
    const ao = location.ancestorOrigins;
    for (let i = 0; ao && i < ao.length; i++) {
      if (/(^|\.)vk\.(com|ru)$/.test(ao.item(i))) return true;
    }
  } catch { /* ок */ }
  return false;
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
  ]);
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Не удалось загрузить ${src}`));
    document.head.append(s);
  });
}

// Пикабу встраивает игру в iframe. Кросс-доменный доступ к window.top бросает
// исключение — это тоже верный признак фрейма. Прямые визиты по ссылке не в iframe.
function isEmbedded() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

// Скрипт SDK Пикабу подключён в index.html (требование платформы), но мог ещё
// не догрузиться — ждём его, а если тега нет (старый кэш страницы), грузим сами.
async function ensurePkbSdk() {
  if (!window.PkbSDK?.init && window.__pkbSdkReady) {
    try { await withTimeout(window.__pkbSdkReady, 4000); } catch { /* не дождались — пробуем сами */ }
  }
  if (!window.PkbSDK?.init) {
    await withTimeout(loadScript('https://games.pikabu.ru/sdk/sdk.js'), 5000);
  }
  if (!window.PkbSDK?.init) throw new Error('PkbSDK не загрузился');
  return window.PkbSDK;
}

// Минимальный мок SDK с тем же контрактом; данные — в отдельном localStorage-ключе.
function makeMockSdk() {
  const PKEY = 'alchemy.mockysdk.player';
  const read = () => { try { return JSON.parse(localStorage.getItem(PKEY) || '{}'); } catch { return {}; } };
  const player = {
    getMode: () => 'lite',
    getData: async () => read(),
    setData: async (data) => { localStorage.setItem(PKEY, JSON.stringify(data)); }
  };
  return {
    environment: { i18n: { lang: 'ru' } },
    features: {
      LoadingAPI: { ready: () => console.info('[alchemy] mock: LoadingAPI.ready()') },
      GameplayAPI: { start: () => {}, stop: () => {} }
    },
    getPlayer: async () => player
  };
}

// Мок SDK Пикабу: та же форма sdk.storage (get/set/remove/getAll/replaceAll/clear/flush)
// и sdk.ads (isSupported/canShow/show). ?adskip=1 — имитация закрытой раньше времени
// rewarded-рекламы (reward: false), чтобы проверить, что награда не выдаётся.
function makeMockPkbSdk() {
  const SKEY = 'alchemy.mockpksdk.storage';
  const read = () => { try { return JSON.parse(localStorage.getItem(SKEY) || '{}'); } catch { return {}; } };
  const write = (obj) => { try { localStorage.setItem(SKEY, JSON.stringify(obj)); } catch { /* ок */ } };
  const skipRewarded = new URLSearchParams(location.search).has('adskip');
  const makeAd = (withReward) => ({
    isSupported: true,
    canShow: async () => true,
    show: async () => {
      console.info('[alchemy] mock: показ рекламы');
      await new Promise((r) => setTimeout(r, 400));
      return withReward && !skipRewarded ? { rendered: true, reward: true } : { rendered: true, reward: false };
    }
  });
  console.info('[alchemy] mock PkbSDK');
  return {
    ads: {
      preloader: makeAd(false),
      fullscreen: makeAd(false),
      rewarded: makeAd(true)
    },
    player: { id: 'mock', name: 'Tester', avatar: '', isAuthorized: false },
    auth: { openAuthDialog: async () => {} },
    storage: {
      get: (key) => read()[key],
      set: (key, value) => { const o = read(); o[key] = value; write(o); },
      remove: (key) => { const o = read(); delete o[key]; write(o); },
      getAll: () => ({ ...read() }),
      replaceAll: (data) => write({ ...data }),
      clear: () => write({}),
      flush: async () => ({ ok: true })
    },
    gameStarted: () => console.info('[alchemy] mock: gameStarted()')
  };
}

// Мок VK Bridge: send('VKWebApp*') поверх localStorage.
function makeMockVKBridge() {
  const SKEY = 'alchemy.mockvkbridge.storage';
  const read = () => { try { return JSON.parse(localStorage.getItem(SKEY) || '{}'); } catch { return {}; } };
  const write = (obj) => { try { localStorage.setItem(SKEY, JSON.stringify(obj)); } catch { /* ок */ } };
  console.info('[alchemy] mock VK Bridge');
  return {
    supports: (method) => method.startsWith('VKWebApp'),
    send: async (method, params = {}) => {
      switch (method) {
        case 'VKWebAppInit':
          return {};
        case 'VKWebAppStorageSet': {
          const o = read();
          o[params.key] = params.value;
          write(o);
          return { result: true };
        }
        case 'VKWebAppStorageGet':
          return { keys: params.keys.map((k) => ({ key: k, value: read()[k] ?? '' })) };
        case 'VKWebAppStorageGetKeys': {
          const keys = Object.keys(read());
          const count = params.count ?? 100;
          const offset = params.offset ?? 0;
          return { keys: keys.slice(offset, offset + count) };
        }
        default:
          throw new Error(`mock VK Bridge: ${method} не поддерживается`);
      }
    }
  };
}

// Предел ожидания показа рекламы: если платформа не ответила, игра не должна
// остаться на паузе (требование «не оставлять игру на паузе, если реклама не открылась»).
const AD_SHOW_TIMEOUT_MS = 30_000;

export const platform = {
  name: 'web',
  shareAllowed: true,   // на Яндексе и Пикабу кнопку скрываем: внешние ссылки запрещены модерацией
  lang: null,           // язык платформы ('ru'/'en') для новых игроков
  ysdk: null,
  pk: null,
  backend: null,
  // Что из рекламных форматов доступно в текущем окружении (см. SDK Пикабу).
  adsSupported: { preloader: false, fullscreen: false, rewarded: false },
  hasRewarded: false,
  _adHooks: null,

  // Игра отдаёт сюда паузу/возобновление звука: реклама не должна идти поверх музыки.
  setAdHooks(hooks) {
    this._adHooks = hooks && typeof hooks.pause === 'function' ? hooks : null;
  },

  _adApi(type) {
    return this.pk?.ads?.[type] ?? null;
  },

  // Проверка «доступно ли прямо сейчас»: isSupported статичен, canShow() — динамичен,
  // его нужно спрашивать перед каждым показом.
  async _adReady(type) {
    const api = this._adApi(type);
    if (!api || !api.isSupported) return { api: null, reason: 'NOT_SUPPORTED' };
    let can = false;
    try {
      can = await withTimeout(Promise.resolve(api.canShow()), 5000);
    } catch (err) {
      console.warn('[alchemy] canShow() не ответил:', err?.message || err);
      return { api: null, reason: 'TIMEOUT' };
    }
    if (!can) return { api: null, reason: 'COOLDOWN_ACTIVE' };
    return { api, reason: null };
  },

  async _showAd(type) {
    const { api, reason } = await this._adReady(type);
    if (!api) return { shown: false, reward: false, reason };
    try { this._adHooks?.pause?.(); } catch { /* пауза необязательна */ }
    let result;
    try {
      result = await withTimeout(Promise.resolve(api.show()), AD_SHOW_TIMEOUT_MS);
    } catch (err) {
      console.warn(`[alchemy] Реклама ${type} не показана:`, err?.message || err);
      return { shown: false, reward: false, reason: 'UNKNOWN' };
    } finally {
      try { this._adHooks?.resume?.(); } catch { /* ок */ }
    }
    if (!result || result.rendered !== true) {
      console.info(`[alchemy] Реклама ${type} не отрисована:`, result?.reason || 'UNKNOWN');
      return { shown: false, reward: false, reason: result?.reason || 'UNKNOWN' };
    }
    return { shown: true, reward: result.reward === true, reason: null };
  },

  showPreloaderAd() { return this._showAd('preloader'); },
  showFullscreenAd() { return this._showAd('fullscreen'); },
  showRewardedAd() { return this._showAd('rewarded'); },

  signalReady() {
    try {
      this.ysdk?.features?.LoadingAPI?.ready();
      if (this.name === 'pikabu') {
        console.info('[alchemy] gameStarted() для Пикабу');
        this.pk?.gameStarted?.();
      }
      this.ysdk?.features?.GameplayAPI?.start();
    } catch (err) {
      console.warn('[alchemy] Не удалось сообщить платформе о готовности:', err);
    }
  },

  gameplayStop() {
    try { this.ysdk?.features?.GameplayAPI?.stop(); } catch { /* необязательна */ }
  },

  gameplayStart() {
    try { this.ysdk?.features?.GameplayAPI?.start(); } catch { /* необязательна */ }
  }
};

// Прогресс живёт в player.setData (до 200 КБ на игрока); localStorage — зеркало
// на случай недоступности SDK (в iframe платформы он может быть заблокирован).
function yandexBackend(ysdk) {
  let playerPromise = null;
  const getPlayer = () => {
    playerPromise ??= ysdk.getPlayer();
    return playerPromise;
  };
  const mirror = (state) => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* сторонний iframe — ок */ }
  };
  const push = async (state, flush) => {
    mirror(state);
    try {
      const player = await getPlayer();
      await player.setData(state, flush);
    } catch (err) {
      console.warn('[alchemy] Прогресс не сохранён на платформе, остался в локальной копии:', err);
    }
  };
  let timer = null;
  let pending = null;
  return {
    async load() {
      try {
        const player = await getPlayer();
        const data = await player.getData();
        if (data && Object.keys(data).length) return normalize(data);
        // Новый игрок: стартовый язык — из окружения платформы.
        const seed = platform.lang ? { settings: { lang: platform.lang } } : {};
        return normalize(seed);
      } catch (err) {
        console.warn('[alchemy] Данные платформы недоступны, читаю локальную копию:', err);
        return localBackend.load();
      }
    },
    save(state) {
      pending = state;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        push(pending, false);
      }, 250);
    },
    saveNow(state) {
      if (timer) { clearTimeout(timer); timer = null; }
      push(state, true);
    },
    async clear() {
      try { localStorage.removeItem(KEY); } catch { /* ок */ }
      try {
        const player = await getPlayer();
        await player.setData({}, true);
      } catch { /* ок */ }
    }
  };
}

// Облачные сохранения Пикабу: sdk.storage (квота 200 КБ, лимит 100 сохранений
// на сервер за 5 минут). set() применяет изменения локально сразу, на сервер они
// уходят с задержкой или через flush() — поэтому flush делаем только в saveNow
// (уход со вкладки), а рутинные записи идут дебаунсом без форсирования.
function pikabuBackend(sdk) {
  let timer = null;
  let pending = null;
  const mirror = (state) => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* сторонний iframe — ок */ }
  };
  const push = (state) => {
    mirror(state);
    try {
      sdk.storage.set(KEY, state);
    } catch (err) {
      console.warn('[alchemy] Прогресс не сохранён в облаке Пикабу, остался в локальной копии:', err);
    }
  };
  return {
    async load() {
      try {
        const data = sdk.storage.get(KEY);
        if (data && Object.keys(data).length) return normalize(data);
        return normalize({});
      } catch (err) {
        console.warn('[alchemy] Облако Пикабу недоступно, читаю локальную копию:', err);
        return localBackend.load();
      }
    },
    save(state) {
      pending = state;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        push(pending);
      }, 250);
    },
    saveNow(state) {
      if (timer) { clearTimeout(timer); timer = null; }
      push(state);
      try { sdk.storage.flush()?.catch?.(() => { /* лимит сохранений — ок */ }); } catch { /* ок */ }
    },
    async clear() {
      try { localStorage.removeItem(KEY); } catch { /* ок */ }
      try { sdk.storage.remove(KEY); } catch { /* ок */ }
    }
  };
}

// Облачные сохранения VK через VKWebAppStorage (значения — только строки).
// Документация обещает 4096 байт на значение, но клиенты усекали длинные строки
// (VKCOM/vk-bridge#226) — сейв режется на куски по 2000 UTF-8 байт: мета-ключ
// с числом кусков + c0…c7 (до 16 КБ). localStorage остаётся зеркалом: если
// облако недоступно, игра читает локальную копию.
function vkBackend(bridge) {
  const META = 'alchemy_save_v1_m';
  const chunkKey = (i) => `alchemy_save_v1_c${i}`;
  const MAX_CHUNKS = 8;
  const CHUNK_BYTES = 2000;
  let timer = null;
  let pending = null;
  let lastChunks = 0;
  const mirror = (state) => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* сторонний iframe — ок */ }
  };
  // Нарезка по символам с учётом размера UTF-8: граница куска не может попасть
  // внутрь двухбайтовой кириллической буквы.
  const utf8Len = (ch) => {
    const c = ch.codePointAt(0);
    return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  };
  const splitChunks = (json) => {
    const chunks = [];
    let cur = '';
    let size = 0;
    for (const ch of json) {
      const l = utf8Len(ch);
      if (size + l > CHUNK_BYTES) {
        chunks.push(cur);
        cur = '';
        size = 0;
      }
      cur += ch;
      size += l;
    }
    if (cur) chunks.push(cur);
    return chunks;
  };
  const set = (key, value) => bridge.send('VKWebAppStorageSet', { key, value });
  const push = async (state) => {
    mirror(state);
    try {
      const chunks = splitChunks(JSON.stringify(state));
      if (chunks.length > MAX_CHUNKS) {
        console.warn(`[alchemy] Сейв не помещается в облако VK (${chunks.length} кусков), остался в локальной копии`);
        return;
      }
      const jobs = [set(META, JSON.stringify({ v: 1, chunks: chunks.length }))];
      chunks.forEach((c, i) => jobs.push(set(chunkKey(i), c)));
      for (let i = chunks.length; i < lastChunks; i++) jobs.push(set(chunkKey(i), ''));
      lastChunks = chunks.length;
      await Promise.allSettled(jobs);
    } catch (err) {
      console.warn('[alchemy] Прогресс не сохранён в облаке VK, остался в локальной копии:', err);
    }
  };
  return {
    async load() {
      try {
        const keys = [META];
        for (let i = 0; i < MAX_CHUNKS; i++) keys.push(chunkKey(i));
        const res = await bridge.send('VKWebAppStorageGet', { keys });
        const map = {};
        for (const { key, value } of res.keys) map[key] = value;
        const meta = JSON.parse(map[META] || 'null');
        if (!meta || !meta.chunks) {
          // Новый игрок: стартовый язык — из окружения платформы.
          return normalize(platform.lang ? { settings: { lang: platform.lang } } : {});
        }
        const parts = [];
        for (let i = 0; i < meta.chunks; i++) {
          if (!map[chunkKey(i)]) throw new Error(`кусок ${i} отсутствует`);
          parts.push(map[chunkKey(i)]);
        }
        return normalize(JSON.parse(parts.join('')));
      } catch (err) {
        console.warn('[alchemy] Облако VK недоступно, читаю локальную копию:', err);
        return localBackend.load();
      }
    },
    save(state) {
      pending = state;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        push(pending);
      }, 250);
    },
    saveNow(state) {
      if (timer) { clearTimeout(timer); timer = null; }
      push(state);
    },
    async clear() {
      try { localStorage.removeItem(KEY); } catch { /* ок */ }
      try {
        const jobs = [set(META, JSON.stringify({ v: 1, chunks: 0 }))];
        for (let i = 0; i < MAX_CHUNKS; i++) jobs.push(set(chunkKey(i), ''));
        await Promise.allSettled(jobs);
      } catch { /* ок */ }
    }
  };
}

export async function initPlatform() {
  const params = new URLSearchParams(location.search);
  const mockYandex = params.has('mockysdk');
  const mockPikabu = params.has('mockpksdk');
  const mockVK = params.has('mockvk');
  const wantYandex = mockYandex || isYandexHost();
  const wantVK = mockVK || (!wantYandex && looksLikeVK());
  // Пикабу всегда открывает игру во фрейме, а SDK сам находит родителя через
  // postMessage-хендшейк. Поэтому «мы внутри фрейма» — уже достаточный повод
  // попробовать инициализацию; если родитель не ответил, остаёмся веб-версией.
  const wantPikabu = mockPikabu
    || (!wantYandex && !wantVK && (looksLikePikabu() || isEmbedded()));
  if (!wantYandex && !wantVK && !wantPikabu) return platform;

  try {
    if (wantYandex) {
      if (mockYandex) {
        window.YaGames ??= { init: async () => makeMockSdk() };
      } else {
        await withTimeout(loadScript('/sdk.js'), 5000);
      }
      const ysdk = await withTimeout(window.YaGames.init(), 5000);
      platform.name = 'yandex';
      platform.ysdk = ysdk;
      platform.lang = ysdk?.environment?.i18n?.lang === 'ru' ? 'ru' : 'en';
      platform.shareAllowed = false;
      platform.backend = yandexBackend(ysdk);
    } else if (wantPikabu) {
      let sdk;
      if (mockPikabu) {
        // Реальный SDK из index.html уже мог занять window.PkbSDK, поэтому
        // мок берём напрямую, а не через подмену глобала.
        sdk = await withTimeout(makeMockPkbSdk(), 5000);
      } else {
        const pkb = await ensurePkbSdk();
        sdk = await withTimeout(pkb.init(), 6000);
      }
      platform.name = 'pikabu';
      platform.pk = sdk;
      platform.shareAllowed = false;
      platform.backend = pikabuBackend(sdk);
      const supported = (type) => !!sdk?.ads?.[type]?.isSupported;
      platform.adsSupported = {
        preloader: supported('preloader'),
        fullscreen: supported('fullscreen'),
        rewarded: supported('rewarded')
      };
      platform.hasRewarded = platform.adsSupported.rewarded;
      console.info('[alchemy] PkbSDK подключён. Форматы рекламы:', platform.adsSupported);
    } else {
      if (mockVK) {
        window.vkBridge ??= makeMockVKBridge();
      } else {
        await withTimeout(loadScript('js/vendor/vk-bridge.min.js'), 5000);
        if (!window.vkBridge?.send) throw new Error('vkBridge недоступен');
      }
      await withTimeout(window.vkBridge.send('VKWebAppInit'), 5000);
      const vkLang = (params.get('vk_language') || '').toLowerCase();
      platform.name = 'vk';
      platform.shareAllowed = false;
      platform.lang = vkLang === 'ru' ? 'ru' : 'en';
      platform.backend = vkBackend(window.vkBridge);
    }
  } catch (err) {
    console.warn('[alchemy] SDK платформы недоступен, работаем в веб-режиме:', err);
  }
  return platform;
}
