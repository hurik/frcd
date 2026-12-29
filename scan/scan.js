// Card recognition for the App of Scoring: photo button, camera view and selection of the recognized cards.
//
// The app itself is not changed. index.html only loads this file, everything else is added from here:
// - addToPage() inserts the buttons, the camera view and the license notes
// - extendApp() extends functions of the app (js/app.js)
// Used from the app: hand, discard, deck, cursedHoard, cursedItems and the functions to update the page

import { SURE_SCORE, THREADS, drawPhoto, isModelSaved, loadModel, recognize } from './recognition.js';
import { message } from './messages.js';
import { deluxeEdition, setDeluxeEdition } from './deluxe.js';
import { deleteOldPhotos, deletePhotos, loadPhotos, savePhotos } from './storage.js';
import { createZip } from './zip.js';

const ITEMS_LABEL = 'label.cursed-hoard.items', SUITS_LABEL = 'label.cursed-hoard.suits'; // texts of the app
const DELUXE_NAME = 'Deluxe Edition'; // the same in all languages

let unsureCards = new Set(); // ids of the cards that should be checked by the player
let waitingCards = []; // found cards that are not possible at the moment, see addWaitingCards()
let ignoredCards = new Set(); // no messages for these cards until the next hand, ids of the new versions, see ignoreCards()
let photos = []; // all photos of the current hand, see addFoundCards()
let startNewHand = false; // does the next photo start a new hand? Otherwise its cards are added
let title; // first line of the result: { key, ids }, ids: new cards of the last photo

// Everything except the photos is kept in the session storage, so it is still there after the page was loaded again
const session = readSession();
const tab = session.tab || Math.random().toString(36).slice(2); // the photos are saved with this id
const loadedAddress = location.search; // contains the hand, the app removes cards from it if there are too many
let loading = {}; // state of the model, see showLoading()
let isStarted = false; // nothing is saved before everything was restored

// ---------------------------------------------------------------------------------------------------------------------
// Connection to the app
// ---------------------------------------------------------------------------------------------------------------------

const CAMERA_ICON = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
  <path d="M9 3 7.2
  5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3H9zm3
  5a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/></svg>`;
// Camera inside of a circular arrow: starts a new hand
const NEW_HAND_ICON = `<svg viewBox="0 0 32 32" width="32" height="32" fill="currentColor" aria-hidden="true">
  <path d="M27.5 10.5A13 13 0 1 0 29 16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>
  <path d="M30.5 4.5v8h-8z"/>
  <g transform="translate(7.6 7.6) scale(0.7)">${CAMERA_ICON}</g></svg>`;

function addToPage() {
  $('<link rel="stylesheet">').attr('href', new URL('scan.css', import.meta.url).href).appendTo('head');

  $('#clear').before(`<button id="scan-header" type="button" class="btn btn-primary scan-button">${NEW_HAND_ICON}</button>`);
  $('#settings').append(`
    <div id="scan-start">
      <button type="button" class="btn btn-primary btn-lg scan-button">${CAMERA_ICON} <span class="scan-label"></span></button>
      <button type="button" class="btn btn-link btn-sm scan-button scan-gallery"></button>
    </div>`);
  $('#right').prepend(`
    <input type="file" id="photo-camera" accept="image/*" capture="environment" hidden>
    <input type="file" id="photo-gallery" accept="image/*" hidden>
    <div id="scan-result" style="display: none;"></div>`);
  $('#settings').after(`
    <div id="scan-loading" style="display: none;">
      <span></span>
      <div class="progress"><div class="progress-bar"></div></div>
    </div>`);
  $('#hand').after('<div id="hand-options" style="display: none;"></div>');
  $('body').append(`
    <div id="camera" style="display: none;">
      <video autoplay playsinline muted></video>
      <button id="camera-cancel" type="button" class="btn btn-secondary"></button>
      <button id="camera-shutter" type="button"></button>
    </div>`);
  // The logo and the two switches of the app belong together, the other settings are below them
  $('#settings > img').add($('#ch_suits').parent().parent()).wrapAll('<div id="cursed-hoard">').parent().after(`
    <div class="custom-control custom-switch">
      <input type="checkbox" class="custom-control-input" id="deluxe">
      <label class="custom-control-label" for="deluxe">${DELUXE_NAME}</label>
    </div>`, playerCountField()); // updateLabels() adds the text
  // On GitHub Pages files without an extension are downloaded and not shown, so the licenses are opened on GitHub
  const files = 'https://github.com/hurik/frcd/blob/gh-pages/';
  $('#legal-text').append(`<br>
    App: <a href="https://github.com/hurik/frcd">Source code</a> (<a href="${files}scan/LICENSE">AGPL-3.0</a>),
    based on <a href="https://github.com/fantasy-realms/fantasy-realms.github.io">fantasy-realms.github.io</a>
    (<a href="${files}LICENSE">MIT</a>).
    Card recognition: <a href="https://github.com/ultralytics/ultralytics">Ultralytics YOLO26</a>
    (<a href="${files}scan/LICENSE">AGPL-3.0</a>, <a href="https://github.com/hurik/frcd-training">training code</a>),
    <a href="https://github.com/microsoft/onnxruntime">ONNX Runtime</a> (<a href="${files}scan/vendor/LICENSE">MIT</a>)`);

  $('#scan-header, #scan-start .btn-lg').click(() => takePhoto(true));
  $('.scan-gallery').click(function () { startNewHand = true; choosePhoto(); });
  $('#camera-cancel').click(closeCamera);
  $('#camera-shutter').click(shootPhoto);
  $('#photo-camera, #photo-gallery').change(function () {
    scanPhoto(this.files[0]);
  });
  // The switches of the app clear the hand, but the cards of the photos should stay
  window.toggleCursedHoardItems = () => changeExpansion('ch_items', !cursedHoardItems);
  window.toggleCursedHoardSuits = () => changeExpansion('ch_suits', !cursedHoardSuits);
  $('#deluxe').change(() => changeExpansion('deluxe', !deluxeEdition));
}

// Calls own functions each time before or after a function of the app is called
function extendApp(name, { before = () => {}, after = () => {} }) {
  const original = window[name];
  if (typeof original !== 'function') {
    console.error('Card recognition: the function ' + name + ' does not exist in the app anymore');
    return;
  }
  window[name] = function (...values) {
    before();
    const result = original.apply(this, values);
    after();
    return result;
  };
}

function updateLabels() {
  $('.scan-label').text(message('button'));
  $('.scan-gallery').text(message('gallery'));
  $('#scan-header').attr({ 'title': message('new-hand'), 'aria-label': message('new-hand') });
  $('#camera-shutter').attr('aria-label', message('button'));
  $('#camera-cancel').text(jQuery.i18n.prop('button.cancel'));
  $('#lbl_ch_items').text(expansionName(ITEMS_LABEL));
  $('#lbl_ch_suits').text(expansionName(SUITS_LABEL));
  updatePlayerCount();
  $('#hand-options').empty();
  if (isStarted) {
    showHints(); // creates the switches again with the new texts
  }
  updateLoading();
  restoreResult(); // the texts are loaded now
}

// Loads the model. If it was not saved yet, the player sees the progress, because the app only works offline afterwards
async function prepareModel() {
  const isSaved = () => isModelSaved().catch(() => false); // there is no cache in some private windows
  const isNew = !await isSaved();
  let isFinished = false; // after an error, the other file is still loading
  if (isNew) {
    showLoading('loading', 0);
  }
  try {
    await loadModel(percentage => isNew && !isFinished && showLoading('loading', percentage));
    isFinished = true;
    if (isNew) {
      showLoading(await isSaved() ? 'ready' : undefined);
      setTimeout(() => showLoading(), 8000);
    }
  } catch (error) {
    isFinished = true;
    console.error(error);
    if (isNew) {
      showLoading('not-loaded');
    }
  }
}

function showLoading(key, percentage) {
  loading = { key: key, percentage: percentage };
  updateLoading();
}

function updateLoading() {
  $('#scan-loading').toggle(loading.key !== undefined).toggleClass('scan-warning', loading.key === 'not-loaded');
  $('#scan-loading span').text(loading.key ? message(loading.key, loading.percentage) : '');
  $('#scan-loading .progress').toggle(loading.key === 'loading');
  $('#scan-loading .progress-bar').css('width', loading.percentage + '%');
}

function clearResult() {
  unsureCards.clear();
  waitingCards = [];
  ignoredCards.clear();
  title = undefined;
  if (photos.length) {
    photos = [];
    deletePhotos(tab).catch(console.error);
  }
  $('#scan-result').hide().empty();
}

function handViewUpdated() {
  if (addWaitingCards().length) {
    updateHandView(); // calls this function again
    return;
  }
  markUnsureCards();
  showHints();
  saveSession();
}

function discardAreaViewUpdated() {
  markUnsureCards();
  photoButton('discard').insertAfter('#discard-header'); // the app creates the whole view again after each change
  showHints();
  saveSession();
}

// Button for a photo that adds cards
function photoButton(text) {
  return $('<button type="button" class="btn btn-sm btn-primary scan-button scan-add">').text(message(text))
    .click(function () { takePhoto(false); });
}

function cardName(id) {
  return $('<i>').html(jQuery.i18n.prop(id + '.name')).text(); // some names contain HTML codes
}

// ---------------------------------------------------------------------------------------------------------------------
// Expansions and Deluxe Edition
// ---------------------------------------------------------------------------------------------------------------------

// Some cards of the base game are replaced by new versions if the new suits are used: { FR03: 'CH16', ... }
function replacedCards() {
  const replaced = {};
  for (const id in cursedHoard) {
    if (cursedHoard[id].replaces) {
      replaced[cursedHoard[id].replaces] = id;
    }
  }
  return replaced;
}

// Changes the ids of the replaced cards in a text to the new versions (on) or to the old versions
function changeVersions(text, on) {
  const versions = {};
  for (const [oldId, newId] of Object.entries(replacedCards())) {
    versions[on ? oldId : newId] = on ? newId : oldId;
  }
  return text.replace(/(FR|CH)\d+P?/g, id => versions[id] || id);
}

// Best score of a card on all photos of this hand, 0 if it was not found
function bestScore(id) {
  return Math.max(0, ...photos.flatMap(photo => photo.cards).filter(card => card.id === id
    || card.isDeluxe && isSameCard(card.id, id)).map(card => card.score));
}

// Is it the same card, maybe in another version?
function isSameCard(id, otherId) {
  return changeVersions(id, true) === changeVersions(otherId, true);
}

// The Deluxe Edition has other artworks. The model knows them as own cards with a D at the end, but for the app CH28D is
// the same as CH28. There is only one version of the replaced cards, so FR08D is FR08 and also CH18.
// Similar artworks share the score of a card, so it is added up again
function mergeEditions(card) {
  const merged = [];
  for (const { id, score } of [card, ...card.others]) {
    const candidate = { id: id.replace(/D$/, ''), isDeluxe: id.endsWith('D'), score: score };
    const same = merged.find(other => other.id === candidate.id
      || (other.isDeluxe || candidate.isDeluxe) && isSameCard(other.id, candidate.id));
    if (same) {
      same.score = Math.min(1, same.score + score);
    } else {
      merged.push(candidate);
    }
  }
  const [best, ...others] = merged.sort((a, b) => b.score - a.score);
  return { ...card, ...best, others: others };
}

function handAndDiscardIds() {
  return hand.cards().concat(discard.cards()).map(card => card.id);
}

// Which cards of the hand, the discard area and the waiting cards only exist without the new suits (old) or with them (new)?
// The photos decide which version of a replaced card it is. Cards that were added by the player fit to both
function findOldAndNewCards() {
  const oldIds = [], newIds = [];
  for (const id of new Set(handAndDiscardIds().concat(waitingCards.map(card => card.id)))) {
    const card = cursedHoard[changeVersions(id, true)];
    if (!card || cursedItems[id] || isIgnored(id)) {
      continue; // exists in both games or was ignored by the player
    }
    const newScore = bestScore(changeVersions(id, true)), oldScore = card.replaces ? bestScore(card.replaces) : 0;
    if (oldScore > newScore) {
      oldIds.push(id);
    } else if (!card.replaces || newScore > oldScore) {
      newIds.push(id);
    }
  }
  return { oldIds, newIds };
}

// Do the photos show the Deluxe Edition? All cards of a game are from the same edition, so one wrong card does not matter.
// undefined if there are no recognized cards. Cards that were removed by the player do not count
function isDeluxeRecognized() {
  const ids = Object.keys(hand.cursedItems).concat(handAndDiscardIds(), waitingCards.map(card => card.id));
  const cards = photos.flatMap(photo => photo.cards).filter(card => ids.some(id => isSameCard(id, card.id)));
  const sum = cards.reduce((sum, card) => sum + (card.isDeluxe ? card.score : -card.score), 0);
  return cards.length ? sum > 0 : undefined;
}

function setExpansionState(name, on) {
  if (name === 'ch_suits') {
    cursedHoardSuits = on;
    on ? deck.enableCursedHoardSuits() : deck.disableCursedHoardSuits();
  } else if (name === 'ch_items') {
    cursedHoardItems = on;
    on ? deck.enableCursedHoardItems() : deck.disableCursedHoardItems();
  } else {
    setDeluxeEdition(on);
  }
  $('#' + name + ', #scan_' + name).prop('checked', on);
}

// Switches an expansion on or off, but keeps the hand and the discard area (the normal switch clears both)
function switchExpansion(name, on) {
  const newVersions = text => name === 'ch_suits' ? changeVersions(text, on) : text;
  const [handIds, actions] = newVersions(hand.toString()).split('+').map(part => part.split(',').filter(Boolean));
  const discardIds = discard.cards().map(card => newVersions(card.id));
  waitingCards.forEach(card => { card.id = newVersions(card.id); });

  setExpansionState(name, on);
  localStorage.setItem(name, on);

  // Cards that do not exist without the expansion wait until it is switched on again
  const exists = id => deck.getCardById(id);
  const toWaitingCard = target => id => ({ id, target });
  handIds.concat(discardIds).filter(id => !exists(id)).forEach(id => ignoredCards.delete(id)); // the player wants them
  waitingCards.push(...handIds.filter(id => !exists(id)).map(toWaitingCard(hand)),
    ...discardIds.filter(id => !exists(id)).map(toWaitingCard(discard)));

  loadHand(handIds.filter(exists),
    actions.map(action => action.split(':')).filter(([id, target]) => exists(id) && exists(target)));
  discard.clear();
  discardIds.filter(exists).forEach(id => discard.addCard(deck.getCardById(id)));
  updateUnsureCards();
}

// Does not check the size of the hand, so no card is lost if there are too many
function loadHand(ids, actions) {
  hand._canAdd = () => true;
  hand.loadFromArrays(ids, actions);
  delete hand._canAdd;
}

// Switches an expansion while the hand is shown
function changeExpansion(name, on) {
  click.play();
  switchExpansion(name, on);
  addWaitingCards();
  updatePage();
}

// Works like the switch of the settings, but is shown together with the hand
function expansionSwitch(name, text) {
  const input = $('<input type="checkbox" class="custom-control-input">')
    .attr('id', 'scan_' + name)
    .prop('checked', $('#' + name).prop('checked'))
    .change(function () { changeExpansion(name, this.checked); });
  return $('<div class="custom-control custom-switch">').append(input,
    $('<label class="custom-control-label">').attr('for', 'scan_' + name).text(text));
}

function expansionSwitches() {
  return $('<div id="scan-switches">').append(expansionSwitch('ch_items', expansionName(ITEMS_LABEL)),
    expansionSwitch('ch_suits', expansionName(SUITS_LABEL)), expansionSwitch('deluxe', DELUXE_NAME), playerCountField());
}

// Only needed for the Genie and the Spyglass, but it can be set once before the game. The app saves it
function playerCountField() {
  const select = $('<select class="custom-select custom-select-sm">')
    .append([2, 3, 4, 5, 6].map(count => new Option(count, count)))
    .change(function () { setPlayerCount(Number(this.value)); });
  return $('<label class="player-count">').append(select, $('<span>'));
}

// There is one field on the start page and one below the cards
function updatePlayerCount() {
  const [text, textFrom5 = text] = message('players').split('|');
  $('.player-count select').val(playerCount);
  $('.player-count span').text(playerCount < 5 ? text : textFrom5);
}

// Allows a line break after each slash of "Buildings/Outsiders/Undead"
function expansionName(label) {
  return jQuery.i18n.prop(label).replace(/\//g, '/\u200b');
}

// ---------------------------------------------------------------------------------------------------------------------
// Photo button and result
// ---------------------------------------------------------------------------------------------------------------------

// newHand: the cards replace the current hand, but not before the photo was taken and cards were found
function takePhoto(newHand) {
  startNewHand = newHand;
  prepareModel(); // try again if it did not work before
  // Firefox on Android always asks "camera or files", so it gets its own camera view
  if (/Android.*Firefox/.test(navigator.userAgent) && navigator.mediaDevices) {
    openCamera();
  } else {
    $('#photo-camera').val('').click();
  }
}

async function openCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 2560 }, height: { ideal: 1440 } }
    });
    closeCamera(); // after a double tap there already is another stream
    $('#camera video')[0].srcObject = stream;
    $('#camera').show();
    fitCamera();
    window.visualViewport.onresize = window.visualViewport.onscroll = fitCamera;
  } catch (error) {
    console.error(error); // no permission or no camera
    $('#scan-result').empty().show().append($('<div>').text(message('no-camera')),
      $('<button type="button" class="btn btn-sm btn-primary">').text(message('gallery')).click(choosePhoto));
    window.scrollTo(0, 0);
  }
}

// If the page is zoomed, the camera view would be bigger than the screen and the buttons could be outside
function fitCamera() {
  const { offsetLeft, offsetTop, scale } = window.visualViewport;
  $('#camera').css('transform', `translate(${offsetLeft}px, ${offsetTop}px) scale(${1 / scale})`);
}

function closeCamera() {
  const video = $('#camera video')[0];
  if (video.srcObject) {
    video.srcObject.getTracks().forEach(track => track.stop());
    video.srcObject = null;
  }
  $('#camera').hide();
}

function shootPhoto() {
  const video = $('#camera video')[0];
  if (!video.videoWidth) {
    return; // the camera is still starting
  }
  const photo = document.createElement('canvas');
  photo.width = video.videoWidth;
  photo.height = video.videoHeight;
  photo.getContext('2d').drawImage(video, 0, 0);
  closeCamera();
  photo.toBlob(scanPhoto, 'image/jpeg', 0.95);
}

function choosePhoto() {
  prepareModel();
  $('#photo-gallery').val('').click();
}

async function scanPhoto(file) {
  if (!file) {
    return;
  }
  const buttons = $('.scan-button').prop('disabled', true);
  $('#scan-result').html($('<div class="scan-busy">').text(message('running'))).show();
  window.scrollTo(0, 0);
  try {
    // Keep an own copy, because the browser may delete the file of the camera
    const original = new Blob([await file.arrayBuffer()], { type: file.type });
    const result = await recognize(original);
    if (startNewHand && result.cards.length) {
      reset(); // also deletes the old photos
    }
    addFoundCards(result, original);
  } catch (error) {
    console.error(error);
    const isUnreadable = error.name === 'InvalidStateError'; // the browser can not open it, like HEIC in Chrome
    $('#scan-result').html($('<div>').text(message(isUnreadable ? 'unreadable' : 'error')));
  } finally {
    buttons.prop('disabled', false);
  }
}

// result: see recognize(), original: the picture file
export function addFoundCards({ size, modelName, seconds, canvas, cards }, original) {
  const found = cards.map(mergeEditions);
  photos.push({
    isDiscard: inputDiscardArea, size: size, modelName: modelName, seconds: seconds, cards: found,
    canvas: drawFoundCards(canvas, found), original: original, name: photoName()
  });
  // The canvas can not be saved, it is drawn again. If saving is not allowed or there is no space, the photos are only
  // lost if the page is loaded again
  savePhotos(tab, photos.map(photo => ({ ...photo, canvas: undefined }))).catch(console.error);

  // Add the new cards. The photo may show the version of a card that is not used
  const ids = new Set(found.map(card => changeVersions(card.id, cursedHoardSuits)));
  const unknownIds = [...ids].filter(id => !isKnown(id) && !(inputDiscardArea && cursedItems[id]));
  const newIds = unknownIds.filter(id => !isIgnored(id));
  newIds.filter(id => !waitingCards.some(card => card.id === id))
    .forEach(id => waitingCards.push({ id: id, target: inputDiscardArea ? discard : hand }));
  addWaitingCards();
  updateUnsureCards(); // the new photo may show a card better than the one before

  title = { key: !found.length ? 'none' : unknownIds.length ? 'found' : 'known', ids: newIds };
  showResult();
  updatePage();
  click.play();
}

function updatePage() {
  actionId = NONE; // an action that was started before would use the next card
  if (inputDiscardArea) {
    showCards(allSuits());
    updateDiscardAreaView();
  } else {
    showCards();
    updateHandView();
  }
}

function showResult() {
  $('#scan-result').empty().show().append(
    $('<div class="scan-title">'),
    photoButton('more').toggleClass('btn-primary btn-outline-primary'),
    $('<details>').append($('<summary>').text(message('show')), photos.map(showPhoto), reportButton()));
}

function isKnown(id) {
  return hand.getCardById(id) !== undefined || discard.containsId(id);
}

function isIgnored(id) {
  return ignoredCards.has(changeVersions(id, true));
}

// The player says that these cards are wrong or that the message does not matter. Cards of the hand are not removed
function ignoreCards(ids) {
  click.play();
  ids.forEach(id => ignoredCards.add(changeVersions(id, true)));
  if (title) {
    title.ids = title.ids.filter(id => !waitingCards.some(card => isIgnored(id) && card.id === id));
  }
  waitingCards = waitingCards.filter(card => !isIgnored(card.id));
  updateUnsureCards();
  updatePage();
}

// Adds the waiting cards that are possible now. They had to wait because the hand was full or the expansion was off
function addWaitingCards() {
  const added = [];
  let before;
  do { // some cards increase the size of the hand, so try the remaining cards again until nothing changes
    before = waitingCards.length;
    waitingCards = waitingCards.filter(function ({ id, target }) {
      if (isKnown(id)) {
        return false; // was added by the player
      }
      const card = deck.getCardById(id);
      if (card && target.addCard(card)) {
        added.push(id);
        return false;
      }
      return true;
    });
  } while (waitingCards.length < before);
  added.filter(isUnsure).forEach(id => unsureCards.add(id));
  return added;
}

// Compares the cards with the expansions and the size of the hand. Returns the warnings:
// { texts, ids: cards (or 'deluxe') that can be ignored, expansion: is switched by a button of the warning, on }
function findWarnings() {
  const warnings = [];
  const names = ids => ids.map(nameToCheck).join(', ');
  const suits = expansionName(SUITS_LABEL);
  const waiting = waitingCards.map(card => card.id);
  const items = waiting.filter(id => cursedItems[id] && !deck.getCardById(id)); // the expansion is off
  const full = waiting.filter(id => deck.getCardById(id)); // the hand is full
  const { oldIds, newIds } = findOldAndNewCards();

  if (items.length) {
    warnings.push({ texts: [message('belongs', names(items), expansionName(ITEMS_LABEL))], ids: items,
      expansion: 'ch_items', on: true });
  }
  if (oldIds.length && newIds.length) {
    warnings.push({ texts: [message('mixed', names(oldIds), suits, names(newIds))], ids: oldIds.concat(newIds) });
  } else if (oldIds.length && cursedHoardSuits) {
    warnings.push({ texts: [message('old-version', names(oldIds), suits)], ids: oldIds, expansion: 'ch_suits', on: false });
  } else if (newIds.length && !cursedHoardSuits) {
    warnings.push({ texts: [message('belongs', names(newIds), suits)], ids: newIds, expansion: 'ch_suits', on: true });
  }

  if (full.length || hand.size() > hand.limit()) {
    if (!cursedHoardSuits && !oldIds.length && !newIds.length && !items.length) {
      warnings.push({ texts: [message('too-many', suits)], ids: full, expansion: 'ch_suits', on: true });
    } else if (!items.length && (cursedHoardSuits || !newIds.length)) {
      // The Necromancer only allows one more card for some suits, so the hand may be full before the limit
      const limit = full.length ? Math.min(hand.size(), hand.limit()) : hand.limit();
      warnings.push({ texts: [message('too-many-cards', hand.size() + full.length, limit)], ids: full });
    } // otherwise there already is a warning, and the cards may fit after the expansion was switched on
    if (full.length) {
      warnings[warnings.length - 1].texts.push(message('full', full.map(cardName).join(', ')));
    }
  }

  const isDeluxe = isDeluxeRecognized();
  if (isDeluxe !== undefined && isDeluxe !== deluxeEdition && !isIgnored('deluxe')) {
    warnings.push({ texts: [message(isDeluxe ? 'deluxe' : 'not-deluxe')], ids: ['deluxe'], expansion: 'deluxe', on: isDeluxe });
  }
  return warnings;
}

// The player decides what to do, the app never switches an expansion by itself
function createWarning({ texts, ids, expansion, on }) {
  const warning = $('<div class="scan-warning">').append(texts.map(text => $('<div>').text(text)));
  if (expansion) {
    $('<button type="button" class="btn btn-sm btn-primary">').text(message(on ? 'switch-on' : 'switch-off'))
      .click(function () { changeExpansion(expansion, on); }).appendTo(warning);
  }
  if (ids.length) {
    $('<button type="button" class="btn btn-sm btn-outline-secondary scan-ignore">').text(message('ignore'))
      .click(function () { ignoreCards(ids); }).appendTo(warning);
  }
  return warning;
}

// Messages that depend on the hand, so they are created again after each change
function showHints() {
  // The switches are below the cards. The messages above the cards already have buttons for them
  if (!$('#scan-switches').length) {
    $('#hand-options').append(expansionSwitches());
    updatePlayerCount();
  }
  const resultTitle = $('#scan-result .scan-title'), hasResult = resultTitle.length > 0;

  const warnings = findWarnings();
  const hints = warnings.map(createWarning);
  const unsure = [...unsureCards].filter(id => !warnings.some(warning => warning.ids.includes(id)));
  if (unsure.length) {
    hints.push($('<div>').text(message('unsure', unsure.map(nameToCheck).join(', '))));
  }

  // Maybe a card was not found. But if cards are waiting, there already is a message
  const isComplete = hand.size() === 0 || hand.size() >= hand.limit() || waitingCards.some(card => card.target === hand);
  if (!inputDiscardArea && !isComplete && photos.some(photo => !photo.isDiscard)) {
    hints.push($('<div>').text(message('too-few', hand.size(), hand.limit())));
  }

  // The discard area is only needed for a few cards
  if (hasResult && !inputDiscardArea && discard.size() === 0 && hand.cards().some(card => card.referencesDiscardArea)) {
    hints.push($('<div>').text(message('discard-needed')),
      photoButton('discard').off('click').click(function () { switchToDiscardArea(); takePhoto(false); }));
  }
  if (title) {
    const added = title.ids.filter(id => !waitingCards.some(card => isSameCard(card.id, id)));
    resultTitle.text(message(title.key, added.length));
  }
  $('.scan-hint').remove();
  hints.forEach(hint => hint.addClass('scan-hint'));
  if (hasResult) {
    resultTitle.after(hints);
  } else {
    $('#scan-switches').before(hints);
  }

  // The discard area has its own photo button. Without a hand, the switches of the app are visible
  $('#scan-result .scan-button').toggle(!inputDiscardArea);
  $('#scan-switches').toggle(!inputDiscardArea && !hand.empty());
  $('#hand-options').toggle(!inputDiscardArea && (!hand.empty() || !hasResult && hints.length > 0));
}

function showPhoto(photo) {
  return $('<div class="scan-photo">').append(
    $('<div>').text(photo.isDiscard ? jQuery.i18n.prop('label.discard-area') : message('hand')),
    photo.canvas,
    $('<details>').append($('<summary>').text(message('details')), showDetails(photo)));
}

// What did the model recognize?
function showDetails(photo) {
  const details = $('<div class="scan-details">');
  $('<div class="scan-model">').appendTo(details)
    .text([message('model', photo.modelName || photo.size), photo.seconds.toFixed(1) + ' s', 'CPU: ' + THREADS].join(' · '));
  for (const card of photo.cards) {
    const others = card.others.map(other => withScore(other)).join(', ');
    $('<div>').toggleClass('scan-unsure', card.score < SURE_SCORE)
      .text(withScore(card) + (others && ' ' + message('or', others))).appendTo(details);
  }
  return details;
}

function withScore(card) {
  return card.id + (card.isDeluxe ? 'D' : '') + ' ' + cardName(card.id) + ' ' + Math.round(card.score * 100) + '\u00a0%'; // no line break before %
}

// Should the player check a card of the hand? The recognition was not sure, or the photo shows the other version of the card
function isUnsure(id) {
  const otherVersion = changeVersions(id, !cursedHoardSuits);
  return !isIgnored(id) && bestScore(id) < SURE_SCORE && Math.max(bestScore(id), bestScore(otherVersion)) > 0;
}

function updateUnsureCards() {
  unsureCards = new Set(Object.keys(hand.cursedItems).concat(handAndDiscardIds()).filter(isUnsure));
}

// Name of a card that should be checked, with the most likely other card. Cards that were found elsewhere are not possible
function nameToCheck(id) {
  const replaced = cursedHoardSuits ? replacedCards() : {}; // these cards are not possible
  for (const { cards } of photos) {
    const card = cards.find(card => changeVersions(card.id, cursedHoardSuits) === id);
    const other = card && (card.others || []).find(other => (!replaced[other.id] || other.isDeluxe)
      && cardName(other.id) !== cardName(id) && !cards.some(foundCard => foundCard.id === other.id));
    if (other) {
      return cardName(id) + ' ' + message('or', cardName(other.id));
    }
  }
  return cardName(id);
}

// File name for the report, like hand_2026-12-31_20-15-30.jpg
function photoName() {
  return (inputDiscardArea ? 'discard' : 'hand') + '_' + currentTime() + '.jpg';
}

// Local time for file names, like 2026-12-31_20-15-30
function currentTime() {
  const now = new Date();
  return new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
}

// Draws the found cards into the photo, to see which cards are missing
function drawFoundCards(canvas, found) {
  const context = canvas.getContext('2d');
  context.lineWidth = canvas.width / 256;
  context.font = 'bold ' + Math.round(canvas.width / 46) + 'px sans-serif';
  context.textAlign = 'center';
  for (const card of found) {
    context.save();
    context.translate(card.x, card.y);
    context.rotate(card.angle);
    context.strokeStyle = card.score < SURE_SCORE ? '#ff9800' : '#00c853';
    context.strokeRect(-card.width / 2, -card.height / 2, card.width, card.height);
    context.restore();
    const text = cardName(card.id) + ' ' + Math.round(card.score * 100) + ' %';
    context.strokeStyle = 'black';
    context.strokeText(text, card.x, card.y);
    context.fillStyle = 'white';
    context.fillText(text, card.x, card.y);
  }
  return canvas;
}

function markUnsureCards() {
  for (const id of unsureCards) {
    if (!isKnown(id)) {
      unsureCards.delete(id); // was removed by the player
    }
    $('#card-' + id + ', #discard-' + id).addClass('unsure').find('.badge').first().before('<span class="unsure-mark">?</span> ');
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Load the page again: the app keeps the hand in the address of the page, everything else is restored here
// ---------------------------------------------------------------------------------------------------------------------

// The app uses the last expansions if there are none in the address. But without them, its cards are from the base game
function correctExpansions() {
  const address = new URLSearchParams(location.search);
  const isInAddress = ['expansions', 'hand', 'discard'].some(name => address.has(name));
  for (const name of ['ch_items', 'ch_suits', 'deluxe']) {
    const isLast = localStorage.getItem(name) === 'true';
    setExpansionState(name, isInAddress ? (address.get('expansions') || '').includes(name) : isLast);
  }
}

// The app only knows its own expansions. With the Deluxe Edition in the address, a link always shows the same points
function addDeluxeToAddress() {
  if (deluxeEdition) {
    const address = location.search.includes('expansions=') ? location.search.replace('expansions=', 'expansions=deluxe,')
      : '?expansions=deluxe' + location.search.replace('?', '&');
    history.replaceState(null, null, 'index.html' + address);
  }
}

// The app stops with an error if a link contains a card that does not exist, so ignore these cards
function ignoreUnknownCards() {
  const existingIds = text => changeVersions(text, cursedHoardSuits).split(',').filter(id => deck.getCardById(id));
  hand.loadFromString = function (text) {
    const [ids, actions = ''] = text.split('+');
    hand.loadFromArrays(existingIds(ids), []);
    const possibleActions = changeVersions(actions, cursedHoardSuits).split(',').map(action => action.split(':'))
      .filter(([id, target]) => hand.getCardById(id) && deck.getCardById(target));
    hand.loadFromArrays(existingIds(ids), possibleActions);
  };
  discard.loadFromString = text => discard.loadFromArray(existingIds(text));
}

function readSession() {
  try {
    return JSON.parse(sessionStorage.getItem('card-recognition')) || {};
  } catch (error) {
    console.error(error);
    return {};
  }
}

function saveSession() {
  if (!isStarted) {
    return;
  }
  const waiting = waitingCards.map(({ id, target }) => ({ id, isDiscard: target === discard }));
  try {
    sessionStorage.setItem('card-recognition', JSON.stringify({
      tab, title, waiting, ignored: [...ignoredCards], address: location.search, hand: hand.toString()
    }));
  } catch (error) {
    console.error(error);
  }
}

async function restoreResult() {
  if (isStarted) {
    return; // only the language was changed
  }
  // If the address is different, for example because of a link, the photos do not belong to this hand
  const address = location.search;
  const isUnchanged = () => address === location.search && !photos.length; // the player may be faster
  try {
    if (session.address === loadedAddress) {
      const hasPhotos = session.title && session.title.ids;
      const saved = await Promise.all((hasPhotos ? await loadPhotos(tab) : []).map(async function (photo) {
        return { ...photo, canvas: drawFoundCards(await drawPhoto(photo.original, photo.size), photo.cards) };
      }));
      if ((saved.length || !hasPhotos) && isUnchanged()) {
        photos = saved;
        title = session.title;
        ignoredCards = new Set(session.ignored);
        waitingCards = session.waiting.map(({ id, isDiscard }) => ({ id, target: isDiscard ? discard : hand }));
        if (hand.toString() !== session.hand) {
          const [ids, actions] = session.hand.split('+').map(part => part.split(',').filter(Boolean));
          loadHand(ids, actions.map(action => action.split(':')));
        }
        updateUnsureCards();
        if (photos.length) {
          showResult();
        }
      }
    }
  } catch (error) {
    console.error(error);
  }
  isStarted = true;
  updateHandView();
}

// ---------------------------------------------------------------------------------------------------------------------
// Report: ZIP file with all photos and a text, to find out why a card was not recognized. It is only saved on the device
// ---------------------------------------------------------------------------------------------------------------------

function reportButton() {
  return $('<div class="scan-report">').append($('<div>').text(message('report-hint')),
    $('<button type="button" class="btn btn-sm btn-outline-secondary">').text(message('report')).click(downloadReport));
}

async function downloadReport() {
  const files = [{ name: 'report.txt', content: createReport() }];
  for (const photo of photos) {
    files.push({ name: photo.name, content: await copyPhoto(photo.original) });
  }
  const zip = await createZip(files);
  const url = URL.createObjectURL(zip);
  $('<a>').attr({ href: url, download: 'fantasy-realms_' + currentTime() + '.zip' })[0].click();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // the browser needs some time to save the file
}

// Draws the photo again, because the original can contain hidden data like the GPS position. 2048 pixels are enough
async function copyPhoto(original) {
  const photo = await createImageBitmap(original, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 2048 / Math.max(photo.width, photo.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(photo.width * scale);
  canvas.height = Math.round(photo.height * scale);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  photo.close();
  return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
}

function createReport() {
  const nameOf = id => id + ' ' + cardName(id);
  const list = ids => ids.length ? ids.map(id => '  ' + nameOf(id)) : ['  none'];
  const switchState = name => $('#' + name).prop('checked') ? 'on' : 'off';
  const handIds = Object.keys(hand.cursedItems).concat(hand.cards().map(card => card.id));
  const discardIds = discard.cards().map(card => card.id);
  const corrections = findCorrections('Hand', false, handIds, discardIds)
    .concat(findCorrections('Discard area', true, discardIds, handIds));

  return [
    'Fantasy Realms - card recognition report',
    '',
    'Time:     ' + currentTime(),
    'Browser:  ' + navigator.userAgent,
    'Language: ' + (localStorage.getItem('language') || 'en'),
    'Link:     ' + location.href,
    '',
    'CORRECTIONS BY THE PLAYER',
    ...(corrections.length ? corrections : ['  none']),
    '',
    'HAND NOW: ' + $('#hand-info').text().replace(/\s+/g, ' ').trim() + ' points',
    ...list(handIds),
    '',
    'DISCARD AREA NOW',
    ...list(discardIds),
    '',
    'NOT ADDED (hand is full or expansion is off)',
    ...list(waitingCards.map(card => card.id)),
    '',
    'IGNORED BY THE PLAYER',
    ...list([...ignoredCards].filter(id => id !== 'deluxe')),
    '',
    'EXPANSIONS',
    '  Cursed items: ' + switchState('ch_items'),
    '  Buildings/Outsiders/Undead: ' + switchState('ch_suits'),
    '  Deluxe Edition: ' + switchState('deluxe'),
    '  Player count: ' + playerCount,
    '',
    'MESSAGES',
    ...$('#scan-result').children('.scan-title, div.scan-hint').get()
      .map(line => '  ' + $(line).clone().find('button').remove().end().text()),
    ...photos.flatMap(photo => ['', 'PHOTO ' + photo.name,
      '  Model ' + (photo.modelName || photo.size) + ', ' + photo.seconds.toFixed(1) + ' s, CPU: ' + THREADS,
      ...photo.cards.map(card => '    ' + withScore(card)
        + (card.others.length ? ' (or ' + card.others.map(withScore).join(', ') + ')' : ''))
    ])
  ].join('\r\n').replace(/\u00a0/g, ' ').replace(/\u200b/g, '');
}

// Compares the cards on the photos of an area (hand or discard area) with the cards that are there now
function findCorrections(title, isDiscard, ids, otherIds) {
  const recognized = area => new Set(photos.filter(photo => photo.isDiscard === area).flatMap(photo => photo.cards)
    .map(card => changeVersions(card.id, cursedHoardSuits)));
  const here = recognized(isDiscard), there = recognized(!isDiscard);
  // Not removed by the player: cards that could not be added or that were found on photos of both areas
  const isNotRemoved = id => waitingCards.some(card => card.id === id) || isDiscard && cursedItems[id]
    || otherIds.includes(id) && there.has(id);
  const score = id => Math.round(100 * Math.max(bestScore(id), bestScore(changeVersions(id, !cursedHoardSuits))));
  return [...here].filter(id => !ids.includes(id) && !isNotRemoved(id))
    .map(id => '  ' + title + ', removed: ' + id + ' ' + cardName(id) + ' (recognized with ' + score(id) + ' %)')
    .concat(ids.filter(id => !here.has(id))
      .map(id => '  ' + title + ', added:   ' + id + ' ' + cardName(id) + ' (not recognized)'));
}

// ---------------------------------------------------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------------------------------------------------

addToPage();
ignoreUnknownCards();
deleteOldPhotos().catch(console.error);

// Always load the model after the page, so an app on the home screen also works offline. Try again after a lost connection
for (const event of ['load', 'online']) {
  window.addEventListener(event, prepareModel);
}
extendApp('configureSelectedExpansions', { after: correctExpansions });
extendApp('updateLabels', { after: updateLabels });
extendApp('configureSelectedPlayerCount', {
  after: function () {
    playerCount = Number(playerCount); // for the Spyglass
    updatePlayerCount();
  }
});
extendApp('setPlayerCount', { after: updatePlayerCount }); // also after the buttons of a card
extendApp('updateUrl', { after: addDeluxeToAddress });
extendApp('updateHandView', { after: handViewUpdated });
extendApp('updateDiscardAreaView', { after: discardAreaViewUpdated });
extendApp('reset', { before: clearResult });
