/* Shadda Scores service worker: offline support after the first visit. */
'use strict';

var CACHE = 'shadda-v1';
var CORE = [
  './',
  'index.html',
  'css/style.css',
  'js/logic.js',
  'js/app.js',
  'manifest.webmanifest',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/fonts/IBMPlexSansArabic-400-arabic.woff2',
  'assets/fonts/IBMPlexSansArabic-400-latin.woff2',
  'assets/fonts/IBMPlexSansArabic-500-arabic.woff2',
  'assets/fonts/IBMPlexSansArabic-500-latin.woff2',
  'assets/fonts/IBMPlexSansArabic-600-arabic.woff2',
  'assets/fonts/IBMPlexSansArabic-600-latin.woff2',
  'assets/fonts/IBMPlexSansArabic-700-arabic.woff2',
  'assets/fonts/IBMPlexSansArabic-700-latin.woff2',
  'assets/fonts/Lalezar-400-arabic.woff2',
  'assets/fonts/Lalezar-400-latin.woff2'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) { return cache.addAll(CORE); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (key) { return key !== CACHE; }).map(function (key) {
          return caches.delete(key);
        }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(function (response) {
          var copy = response.clone();
          caches.open(CACHE).then(function (cache) { cache.put('index.html', copy); });
          return response;
        })
        .catch(function () {
          return caches.match('index.html').then(function (cached) {
            return cached || caches.match('./');
          });
        })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(function (cached) {
      if (cached) return cached;
      return fetch(request).then(function (response) {
        if (response && response.ok) {
          var copy = response.clone();
          caches.open(CACHE).then(function (cache) { cache.put(request, copy); });
        }
        return response;
      });
    })
  );
});
