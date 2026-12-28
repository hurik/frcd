// Keeps the photos of the current hand in the browser, so they are still there after the page was loaded again.
// Every tab has its own photos. Nothing is uploaded. This file knows nothing about the app.

const MAX_AGE = 24 * 60 * 60 * 1000; // older photos are deleted when the app is opened

let database; // promise of the opened database

function openDatabase() {
  database = database || new Promise(function (resolve, reject) {
    const request = indexedDB.open('card-recognition', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('photos');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  return database;
}

// action: gets the store and returns a request
async function useStore(action) {
  const store = (await openDatabase()).transaction('photos', 'readwrite').objectStore('photos');
  return new Promise(function (resolve, reject) {
    const request = action(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function savePhotos(tab, photos) {
  await useStore(store => store.put({ time: Date.now(), photos: photos }, tab));
}

export async function loadPhotos(tab) {
  const entry = await useStore(store => store.get(tab));
  return entry ? entry.photos : [];
}

export async function deletePhotos(tab) {
  await useStore(store => store.delete(tab));
}

// Deletes the photos of tabs that were closed some time ago
export async function deleteOldPhotos() {
  const store = (await openDatabase()).transaction('photos', 'readwrite').objectStore('photos');
  store.openCursor().onsuccess = function () {
    const entry = this.result;
    if (entry) {
      if (entry.value.time < Date.now() - MAX_AGE) {
        entry.delete();
      }
      entry.continue();
    }
  };
}
