// Recognizes cards on a photo. This file knows nothing about the game or the page, it only returns the ids of the cards.
// Everything runs in the browser, the photo is never uploaded.

const MODEL = 'model/cards.onnx';
const RUNTIME = 'vendor/ort-wasm-simd-threaded.wasm';
const DOWNLOAD_SIZE = 25200000; // unpacked size of both files in bytes, only for the progress

const MIN_SCORE = 0.25; // cards below this score are ignored
const MIN_OTHER_SCORE = 0.05; // other cards that are possible at the same position are ignored below this score
export const SURE_SCORE = 0.6; // the player should check cards below this score

// Number of processor cores that are used. Several are only allowed with the headers that offline.js adds
export const THREADS = window.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

// Finds the cards on a photo. Returns the photo in the size of the model and the cards, best score first:
// { size, modelName, seconds, canvas, cards: [{ id, score, others, x, y, width, height, angle }] }
export async function recognize(file) {
  const model = await loadModel();
  const start = performance.now();
  const canvas = await drawPhoto(file, model.size);
  const cards = await findCards(canvas, model);
  const seconds = (performance.now() - start) / 1000;
  return { size: model.size, modelName: model.modelName, seconds: seconds, canvas: canvas, cards: cards };
}

// ---------------------------------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------------------------------

let loadedModel; // promise of the loaded model

// The model is loaded when the app is opened, so the first photo is fast and also works offline
// showProgress: is called with the percentage
export function loadModel(showProgress = () => {}) {
  if (!loadedModel) {
    // Firefox stops the service worker one minute after its last event, but a slow download takes longer
    const keepAlive = setInterval(() => navigator.serviceWorker?.controller?.postMessage('loading'), 20000);
    loadedModel = loadFiles(showProgress).finally(() => clearInterval(keepAlive));
    loadedModel.catch(function () { loadedModel = undefined; }); // try again with the next photo
  }
  return loadedModel;
}

// Is everything saved by offline.js, so it also works without a connection?
export async function isModelSaved() {
  const files = await Promise.all([MODEL, RUNTIME].map(name => caches.match(fileUrl(name))));
  return files.every(file => file !== undefined);
}

async function loadFiles(showProgress) {
  await loadRuntime();
  let loadedSize = 0;
  const download = async function (name) {
    const response = await fetchOk(fileUrl(name));
    const parts = [];
    for (const reader = response.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) {
        return new Uint8Array(await new Blob(parts).arrayBuffer());
      }
      parts.push(value);
      loadedSize += value.length;
      showProgress(Math.min(99, Math.floor(100 * loadedSize / DOWNLOAD_SIZE)));
    }
  };
  const [model, runtime] = await Promise.all([MODEL, RUNTIME].map(download));
  ort.env.wasm.wasmBinary = runtime; // otherwise it is downloaded again
  const { names, exportDate } = readInformation(model); // before the model is handed over
  const session = await ort.InferenceSession.create(model);
  const size = session.inputMetadata[0].shape[2];
  return { names: names, session: session, size: size, modelName: [size, exportDate].filter(Boolean).join('-') };
}

// Ids of the cards ({0: 'CH01', 1: 'CH01D', ...}) and day of the export (2026-12-31), they are at the end of the file
function readInformation(model) {
  const information = new TextDecoder('latin1').decode(model.slice(-20000));
  const names = [...information.matchAll(/\d+: '(\w+)'/g)].map(match => match[1]);
  const date = information.match(/date\x12.(\d{4})-(\d\d)-(\d\d)T/);
  return { names: names, exportDate: date ? date.slice(1).join('') : '' };
}

// Checked when the page is opened, because the service worker may already be running when the model is loaded
const isFirstVisit = navigator.serviceWorker && !navigator.serviceWorker.controller;

async function loadRuntime() {
  if (isFirstVisit) {
    // The service worker saves the model for offline use, so give it some time to start
    await new Promise(function (resolve) {
      navigator.serviceWorker.addEventListener('controllerchange', resolve);
      setTimeout(resolve, navigator.serviceWorker.controller ? 0 : 10000);
    });
    const hasTapped = navigator.userActivation?.hasBeenActive; // maybe on the camera, a reload would lose this photo
    if (!hasTapped && navigator.serviceWorker.controller && !window.crossOriginIsolated) {
      location.reload(); // now the service worker adds the headers for several processor cores
      await new Promise(() => {});
    }
  }
  const [runtimeUrl, moduleUrl] =
    await Promise.all(['vendor/ort.wasm.min.js', 'vendor/ort-wasm-simd-threaded.mjs'].map(createBlobUrl));
  await new Promise(function (resolve, reject) {
    const script = document.createElement('script');
    script.src = runtimeUrl;
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });
  ort.env.wasm.wasmPaths = { mjs: moduleUrl };
  ort.env.wasm.proxy = true; // calculate in the background, so the page does not freeze
  ort.env.wasm.numThreads = THREADS;
}

// Address of a file in the folder of this script
function fileUrl(name) {
  return new URL(name, import.meta.url).href;
}

// The runtime starts background processes from its own files. With a normal address, Safari can block them while a new
// version of the service worker takes over, and the recognition would never finish
async function createBlobUrl(name) {
  const response = await fetchOk(fileUrl(name));
  return URL.createObjectURL(await response.blob());
}

async function fetchOk(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(url + ': ' + response.status);
  }
  return response;
}

// ---------------------------------------------------------------------------------------------------------------------
// Recognition
// ---------------------------------------------------------------------------------------------------------------------

// Draws the photo centered on a gray square, like it was done in the training
export async function drawPhoto(file, size) {
  const photo = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = size / Math.max(photo.width, photo.height);
  const width = Math.round(photo.width * scale), height = Math.round(photo.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = 'rgb(114, 114, 114)';
  context.fillRect(0, 0, size, size);
  context.imageSmoothingQuality = 'high';
  context.drawImage(photo, Math.round((size - width) / 2), Math.round((size - height) / 2), width, height);
  return canvas;
}

async function findCards(canvas, { names, session, size }) {
  const pixels = canvas.getContext('2d').getImageData(0, 0, size, size).data;
  const count = size * size;
  const input = new Float32Array(3 * count); // first all red, then all green, then all blue values
  for (let i = 0; i < count; i++) {
    input[i] = pixels[4 * i] / 255;
    input[i + count] = pixels[4 * i + 1] / 255;
    input[i + 2 * count] = pixels[4 * i + 2] / 255;
  }
  const tensor = new ort.Tensor('float32', input, [1, 3, size, size]);
  const output = (await session.run({ [session.inputNames[0]]: tensor }))[session.outputNames[0]];

  // Output: one column for each candidate with x, y, width, height, the score of every card and the angle
  const [, rows, columns] = output.dims;
  if (rows !== names.length + 5) {
    throw new Error('The model does not contain the ids of the cards');
  }
  const value = (row, column) => output.data[row * columns + column];
  const candidates = [];
  for (let column = 0; column < columns; column++) {
    let best = 0;
    for (let card = 1; card < names.length; card++) {
      if (value(4 + card, column) > value(4 + best, column)) {
        best = card;
      }
    }
    const score = value(4 + best, column);
    if (score >= MIN_SCORE) {
      candidates.push({
        id: names[best], score: score, column: column, x: value(0, column), y: value(1, column),
        width: value(2, column), height: value(3, column), angle: value(rows - 1, column)
      });
    }
  }

  // The same card is found several times: only keep the best candidate at each position and of each card
  candidates.sort((a, b) => b.score - a.score);
  const found = [];
  for (const candidate of candidates) {
    const shortSide = Math.min(candidate.width, candidate.height);
    if (!found.some(card => card.id === candidate.id
      || Math.hypot(card.x - candidate.x, card.y - candidate.y) < Math.min(shortSide, card.width, card.height) / 2)) {
      found.push(candidate);
    }
  }

  // Which other cards are possible at the same position?
  for (const card of found) {
    card.others = names.map((id, i) => ({ id: id, score: value(4 + i, card.column) }))
      .filter(other => other.id !== card.id && other.score >= MIN_OTHER_SCORE)
      .sort((a, b) => b.score - a.score);
  }
  return found;
}
