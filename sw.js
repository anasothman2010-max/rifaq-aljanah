// رفاق الجنة — Service Worker
// ارفع رقم النسخة (v63 → v64...) مع كل نشر جديد.
const CACHE_NAME = 'rifaq-jannah-pwa-v63';
const AUDIO_CACHE = 'rifaq-jannah-audio-v1';
const AUDIO_CACHE_MAX = 60; // أقصى عدد ملفات صوت محفوظة
const ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png'];
const SCHEDULE_CACHE_KEY = './_prayer_schedule.json';

// مواقع ما بتتكاشش أبداً: البث، تسجيل الدخول، السحابة، والبيانات الشخصية/اللحظية
const NO_CACHE_HOSTS = [
  'stream.radiojar.com', 'live.kwikmotion.com', 'qurango.net',
  'accounts.google.com', 'apis.google.com', 'www.googleapis.com', 'googleapis.com',
  'facebook.com', 'graph.facebook.com', 'firebaseio.com', 'firebaseapp.com',
  'firebaseinstallations.googleapis.com', 'identitytoolkit.googleapis.com', 'securetoken.googleapis.com',
  'ipwho.is', 'ipapi.co', 'get.geojs.io', 'data-asg.goldprice.org', 'api.gold-api.com',
  'open.er-api.com', 'overpass-api.de', 'overpass.kumi.systems', 'www.youtube.com'
];
const hostBlocked = (h) => NO_CACHE_HOSTS.some((x) => h === x || h.endsWith('.' + x));

self.addEventListener('install', (e) => {
  // add لكل ملف لوحده عشان ملف ناقص ما يكسرش التثبيت كله
  e.waitUntil(
    caches.open(CACHE_NAME).then((c) => Promise.all(ASSETS.map((a) => c.add(a).catch(() => {}))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== AUDIO_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') { self.skipWaiting(); return; }
  if (e.data && e.data.type === 'SYNC_PRAYERS' && e.data.payload) {
    e.waitUntil(
      caches.open(CACHE_NAME).then((c) =>
        c.put(SCHEDULE_CACHE_KEY, new Response(JSON.stringify(e.data.payload), {
          headers: { 'Content-Type': 'application/json' }
        }))
      ).catch(() => {})
    );
  }
});

async function checkBackgroundPrayers() {
  try {
    const c = await caches.open(CACHE_NAME);
    const res = await c.match(SCHEDULE_CACHE_KEY);
    if (!res) return;
    const data = await res.json();
    if (!data || !data.prayerTimes) return;
    const nowParts = new Intl.DateTimeFormat('en-GB', {
      timeZone: data.tz || 'Asia/Dubai',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date()).split(':').map(Number);
    const nowMin = (nowParts[0] || 0) * 60 + (nowParts[1] || 0);
    const names = { Fajr: 'الفجر', Dhuhr: 'الظهر', Asr: 'العصر', Maghrib: 'المغرب', Isha: 'العشاء' };
    for (const [k, ar] of Object.entries(names)) {
      const [hh, mm] = (data.prayerTimes[k] || '00:00').split(':').map(Number);
      const diff = hh * 60 + mm - nowMin;
      if (diff >= -5 && diff <= 10) {
        const msg = diff <= 0 ? `حان الآن موعد أذان ${ar}` : `اقترب أذان ${ar} (بعد ${diff} دقائق)`;
        await self.registration.showNotification(msg, {
          body: 'رفاق الجنة — حي على الصلاة 🕌',
          icon: './icon-512.png',
          badge: './icon-512.png',
          tag: `bg_prayer_${k}_${new Date().toISOString().slice(0, 10)}`,
          dir: 'rtl',
          lang: 'ar',
          vibrate: [200, 100, 200],
          data: { view: 'home' }
        });
      }
    }
  } catch (e) {}
}

self.addEventListener('periodicsync', (e) => {
  if (e.tag === 'rifaq-prayer-check') {
    e.waitUntil(checkBackgroundPrayers());
  }
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const view = (e.notification.data && e.notification.data.view) ? e.notification.data.view : 'home';
  const targetUrl = './?view=' + encodeURIComponent(view);
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});

async function trimAudioCache() {
  const c = await caches.open(AUDIO_CACHE);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - AUDIO_CACHE_MAX; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  let u;
  try { u = new URL(e.request.url); } catch (err) { return; }
  if (!/^https?:$/.test(u.protocol)) return;
  const url = e.request.url;
  if (hostBlocked(u.hostname) || url.includes('.m3u8')) return; // الشبكة مباشرة

  // نص السور: Cache-First (ثابت)
  if (url.includes('api.alquran.cloud/v1/surah')) {
    e.respondWith(
      caches.match(e.request).then((cached) => {
        if (cached) return cached;
        return fetch(e.request).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(e.request, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  // الصوت: لو متخزن نقدمه، وغير كده الشبكة مباشرة. ونحفظ بحد أقصى للعدد (طلبات Range ما بتتخزنش)
  if (url.includes('everyayah.com/data/') || /\.(mp3|m4a|ogg)(\?|$)/i.test(u.pathname)) {
    e.respondWith(
      caches.open(AUDIO_CACHE).then((c) => c.match(e.request).then((cached) => {
        if (cached) return cached;
        return fetch(e.request).then((res) => {
          if (res && res.status === 200 && !e.request.headers.has('range')) {
            c.put(e.request, res.clone()).then(trimAudioCache).catch(() => {});
          }
          return res;
        });
      }))
    );
    return;
  }

  // الباقي: الشبكة أولاً ثم الكاش أوفلاين
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(e.request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || (e.request.mode === 'navigate' ? caches.match('./index.html') : Response.error())))
  );
});
