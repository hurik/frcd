// Deluxe Edition: three cards have other rules than the original cards, everything else is the same.
//
// The app itself is not changed, its cards and their texts are extended here. They are only different while the switch is on.
// Used from the app: base and cursedHoard (cards of js/deck.js), jQuery.i18n

import { message } from './messages.js';

export let deluxeEdition = false; // is the switch on?

export function setDeluxeEdition(on) {
  deluxeEdition = on;
}

const { bonusScore } = base.FR48, { blanks } = base.FR16, { blankedIf } = base.FR45;

// World Tree: always the version of The Cursed Hoard with 70 points
base.FR48.bonusScore = hand => (deluxeEdition ? cursedHoard.CH21.bonusScore : bonusScore)(hand);

// Wildfire: does not blank Outsiders
base.FR16.blanks = (card, hand) => !(deluxeEdition && card.suit === 'outsider') && blanks(card, hand);

// War Dirigible: Rangers do not clear the word Army of its penalty. The Warship still does if the War Dirigible is a Flood
base.FR45.blankedIf = function (hand) {
  const isArmyNeeded = deluxeEdition && !(this.suit === 'flood' && hand.containsId('FR41', true));
  return blankedIf.call(this, hand) || isArmyNeeded && !hand.containsSuit('army');
};

const texts = {
  'FR48.bonus': text => text.replace('50', '70'),
  'FR16.penalty': text => text.replace(/<span class="artifact">.*?<\/span>/, '$&' + message('outsiders')),
  'FR25.bonus': addException,
  'CH19.bonus': addException // Rangers of The Cursed Hoard
};
const { prop } = jQuery.i18n;

jQuery.i18n.prop = function (key) {
  const text = prop.apply(this, arguments);
  return deluxeEdition && texts[key] ? texts[key](text) : text;
};

function addException(text) {
  return text.includes(prop('FR45.name')) ? text // the Italian text already has this exception
    : text.replace(/[.。]?$/, message('except-dirigible') + '$&');
}
