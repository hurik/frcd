# Fantasy Realms: App of Scoring with card recognition

**App: https://hurik.github.io/frcd/**

Take a photo of your hand and the app selects the cards. The recognition runs completely in the browser, the photo is
never uploaded.

Based on https://github.com/fantasy-realms/fantasy-realms.github.io (MIT, see `LICENSE`). The card recognition and this
version as a whole are licensed under AGPL-3.0 (see `scan/LICENSE`), because the model was trained with Ultralytics
YOLO26.

The card recognition was developed with the help of [Claude](https://claude.ai), an AI assistant by Anthropic.

## Settings
The settings are on the start page and below the cards. The app saves them until you change them:

- **Cursed Items, Buildings/Outsiders/Undead:** the two parts of The Cursed Hoard
- **Deluxe Edition:** rules of the Deluxe Edition, see [below](#deluxe-edition)
- **Number of players:** only needed for the Genie and the Spyglass, so set it once before the game

If the cards on a photo do not match the settings, the app shows a message with a button to change them.

## Report an error
1. Correct the cards in the app.
2. Open "Show photos" and tap on "Download report" at the end.
3. Create an [issue](https://github.com/hurik/frcd/issues) and attach the ZIP file. You need a GitHub account.

The ZIP file contains the photos and `report.txt` with the recognized cards, the corrections and the current hand. The app
does not upload it, but everybody can see the files of an issue.

## Deluxe Edition
The app recognizes the original cards, The Cursed Hoard and the Deluxe Edition. Three cards have different rules in the
Deluxe Edition. The app uses them while the switch "Deluxe Edition" is on:

| Card | Original cards | Deluxe Edition |
|---|---|---|
| World Tree | +50, or +70 with The Cursed Hoard | always +70 |
| Wildfire | blanks Outsiders | does not blank Outsiders |
| Rangers | clear the word Army from all penalties | but not from the penalty of the War Dirigible |

## Structure
Everything for the card recognition is in the folder `scan/`:

| File | Content |
|---|---|
| `recognition.js` | finds the cards on a photo, knows nothing about the game |
| `scan.js` | buttons, camera, adds the cards and warns if they do not match the expansions |
| `deluxe.js` | rules and card texts of the Deluxe Edition |
| `messages.js` | texts |
| `storage.js` | keeps the photos in the browser if the page is loaded again |
| `zip.js` | creates the ZIP file of the report |
| `scan.css` | design |
| `offline.js` | offline use and several processor cores, this is why the page is loaded twice on the very first visit |
| `model/` | trained model |
| `vendor/` | ONNX Runtime Web (MIT) |

Changes to the original app:
- `index.html`: loads `scan/scan.js`, relative path of the service worker
- `service-worker.js`: new `VERSION`, loads `scan/offline.js`, relative path of the start page, does not use partly
  loaded sounds of the browser cache (otherwise the installation fails on GitHub Pages)
- new: `README.md`

After a change of an original file or of `scan/offline.js`, `VERSION` in `service-worker.js` has to be increased.
Otherwise returning visitors still get the old file.

## Model
The model is a YOLO26 nano with oriented bounding boxes. It was trained only with synthetic photos of the cards. The
scripts and a guide are in a separate project: https://github.com/hurik/frcd-training

To use a new model, replace `scan/model/cards.onnx`. The app reads the image size and the ids of the cards from it.

The name of the model is created automatically from the image size and the day of the export, for example `1024-20261227`.
It is shown in the details below a photo and in the report, so it is clear which model was used.
