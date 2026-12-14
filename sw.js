/* Restos : garde l'app sur le téléphone pour qu'elle s'ouvre sans réseau.
   Réseau d'abord (les mises à jour arrivent seules), copie gardée sinon. */
var CACHE = 'restos-v4';
var FICHIERS = ['./', './index.html', './app.js', './sync.js', './pdf.js', './manifest.webmanifest', './icon-180.png', './icon-512.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FICHIERS); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  // Toujours demander au serveur s'il y a plus récent : sans cela, le téléphone garde l'ancienne version jusqu'à 10 min (14/12/2026)
  var reseau = fetch(e.request, { cache: 'no-cache' }).catch(function () { return fetch(e.request); });
  e.respondWith(
    reseau.then(function (r) {
      if (r && r.ok) { var copie = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copie); }); }
      return r;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true }).then(function (m) { return m || caches.match('./index.html'); });
    })
  );
});
