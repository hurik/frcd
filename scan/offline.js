// Offline use of the card recognition, is loaded by the service worker of the app.
//
// All files of this folder have their own cache. If there is a connection, the server is always asked for a newer
// version. So a new model or a new version of the recognition works without a new VERSION in service-worker.js.

const SCAN_CACHE = 'card-recognition';
const SCAN_FOLDER = self.registration.scope + 'scan/';
// The model and the runtime are big, so they are saved when the page loads them and not during the installation
const SCAN_FILES = ['scan.js', 'recognition.js', 'deluxe.js', 'messages.js', 'storage.js', 'zip.js', 'scan.css']
  .map(name => SCAN_FOLDER + name);

async function fetchScanFile(e) {
  const request = e.request;
  const cache = await caches.open(SCAN_CACHE);
  try {
    const response = await fetch(request, { cache: 'no-cache' });
    if (!response.ok) {
      throw new Error(request.url + ': ' + response.status); // problem of the server, also use the saved file
    }
    e.waitUntil(cache.put(request, response.clone())); // do not wait, so the page can show the progress
    return response;
  } catch (error) {
    const saved = await cache.match(request);
    if (saved) {
      return saved;
    }
    throw error;
  }
}

// Models of older versions had other names and need a lot of space
async function deleteOldModels() {
  const cache = await caches.open(SCAN_CACHE);
  for (const request of await cache.keys()) {
    if (request.url.endsWith('.onnx') && request.url !== SCAN_FOLDER + 'model/cards.onnx') {
      await cache.delete(request);
    }
  }
}

// The address of the page contains the hand (index.html?hand=...), but it is saved without it
async function fetchPage(request) {
  return await caches.match(request, { ignoreSearch: true }) || fetch(request);
}

// The recognition may only use several processor cores if the page is sent with these headers.
// Some servers (for example GitHub Pages) cannot send them, so they are added here.
function addHeaders(response) {
  if (response.type === 'opaqueredirect') {
    return response; // the browser follows the redirect itself
  }
  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

// This listener is registered before the one of the app, so the app only gets the remaining requests
self.addEventListener('fetch', function (e) {
  if (e.request.url.startsWith(SCAN_FOLDER)) {
    e.respondWith(fetchScanFile(e).then(addHeaders));
  } else if (e.request.mode === 'navigate') {
    e.respondWith(fetchPage(e.request).then(addHeaders));
  }
});

self.addEventListener('install', function (e) {
  self.skipWaiting(); // use a new version immediately, not only after all tabs were closed
  e.waitUntil(caches.open(SCAN_CACHE).then(cache => cache.addAll(SCAN_FILES)));
});

// Also use the cache for pages that are already open
self.addEventListener('activate', function (e) {
  e.waitUntil(Promise.all([self.clients.claim(), deleteOldModels()]));
});
