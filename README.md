# Image Inspector (English)

Image Inspector is a VS Code extension that opens images in a dedicated custom editor to inspect visual content and metadata side by side.

## Highlights

- Integrated image preview in a VS Code custom editor
- Key metadata: dimensions, file size, format, color space, channels, alpha, DPI
- Advanced zoom workflow: toolbar, keyboard shortcuts, wheel zoom, fit mode, selection zoom
- Rotation controls (clockwise/counterclockwise, 90-degree steps)
- Mirror controls (horizontal and vertical)
- Color picker tool with pixel loupe and live pixel info (position + color)
- Overview minimap with current viewport rectangle and click/drag recentering
- Before/after comparison mode with an interactive split divider
- Side-by-side comparison mode with visual difference detection overlays
- Advanced ICO support with internal variant gallery when available
- Automatic webview refresh when the source image file changes
- User customization options (toolbar position, accent color, loupe settings)
- Gallery view for browsing images in a folder

## Supported formats

Supported extensions:

- png
- jpg
- jpeg
- webp
- gif
- bmp
- tif
- tiff
- avif
- ico
- svg
- heic
- heif

Compatibility notes:

- tif/tiff/heic/heif files are converted to PNG for webview rendering.
- HEIC/HEIF decoding depends on native sharp support available on your environment.

## Installation

### From source

1. Clone the repository:

```sh
git clone https://github.com/PLuc360/ImageInspector.git
cd ImageInspector
```

2. Install dependencies:

```sh
npm install
```

3. Build the extension:

```sh
npm run compile
```

4. Press F5 in VS Code to start an Extension Development Host.

### From local VSIX package

Build a package with `npm run package` (see Development), then run "Extensions: Install from VSIX..." in VS Code.

## Usage

1. Open a supported image from the VS Code Explorer.
2. The Image Inspector custom editor opens by default.
3. Use the toolbar to zoom, enable the color picker, toggle the info panel, or compare with another image.

Main command:

- Image Inspector: Open with Details

## Available commands

- Image Inspector: Open with Details
- Image Inspector: Zoom +
- Image Inspector: Zoom -
- Image Inspector: Zoom 100%
- Image Inspector: Zoom Fit
- Image Inspector: Set Comparison Image

## Keyboard shortcuts

Active when the Image Inspector custom editor is focused:

- Ctrl/Cmd + = or Numpad Add: zoom in
- Ctrl/Cmd + - or Numpad Subtract: zoom out
- Ctrl/Cmd + 0: reset zoom to 100%

Webview shortcut:

- F: return to fit mode

## Detailed features

### Zoom and navigation

- Incremental zoom with + and - controls
- Press-and-hold on + and - for continuous zoom
- Panning when zoom exceeds visible area
- Rectangle-based zoom selection
- Fit / Reset 100%

### Editing tools

- Rotate left/right by 90 degrees from the toolbar
- Mirror image horizontally or vertically from the toolbar
- Optional persistence of rotate/mirror edits to the original file (`imageInspector.saveEditsToOriginalFile`)

### Info panel

- Draggable metadata panel
- Local persistence for panel visibility and position
- Overview minimap of visible image area

### Color picker

- Reads pixel color under cursor
- Magnified loupe around pointer
- Live display of coordinates (x, y) and picked color

### Before/after comparison

- Pick a comparison image from the toolbar or dedicated command
- Interactive split slider
- Vertical/horizontal split orientation
- Dedicated side-by-side mode in the toolbar
- Automatic difference region detection with visual bounding boxes
- Difference navigation controls (previous/next, one region at a time)
- Difference overlay target control (left image, right image, both)
- Optional auto-center on selected difference
- Safety check: comparison requires matching width and height

### ICO handling

- ICO entry parsing support
- Variant gallery when ICO internal entries are PNG payloads
- Variant selection updates the main preview

## Configuration

Available user settings:

- imageInspector.toolbarPosition
  - Values: top, bottom, left, right
  - Default: top
- imageInspector.themeAccentColor
  - Format: #RRGGBB
  - Default: #00C86E
- imageInspector.saveEditsToOriginalFile
  - Type: boolean
  - Default: true
  - When enabled, rotate/mirror actions overwrite the original file on disk
- imageInspector.pipetteLoupeDiameter
  - Default: 96
  - Min/Max: 48 / 256
- imageInspector.pipetteLoupeVirtualResolution
  - Default: 25
  - Min/Max: 5 / 101
- imageInspector.pipetteLoupeZoomAtMinImageZoom
  - Default: 6
- imageInspector.pipetteLoupeZoomAtMaxImageZoom
  - Default: 1

## Project architecture

- src/extension.ts
  - Extension activation, custom editor and command registration
- src/imageDetailsEditor.ts
  - Image Details editor, saved edits and navigation (history in src/editHistory.ts, file writes in src/fileWriting.ts)
- src/folderGalleryPanel.ts
  - Folder gallery panel (disk cache in src/galleryCache.ts, duplicate detection in src/duplicateScan.ts)
- src/imageDetails.ts, src/imageSources.ts
  - Metadata extraction via sharp, previews and thumbnails
- src/imageEditing.ts
  - Raster edits (rotate, mirror, crop) preserving quality and metadata
- src/webview/htmlBuilders.ts
  - Webview HTML builders
- media/imageDetails/
  - Image Details interactions, one script per feature. Scripts share their top-level declarations and are loaded in the order of `IMAGE_DETAILS_SCRIPTS` (src/webview/htmlBuilders.ts)
- media/imageGallery.js, media/duplicateResults.js
  - Gallery and duplicate results interactions
- media/imageDetails.css
  - Webview styles

## Development

Prerequisites:

- Node.js (version compatible with project dependencies)
- VS Code 1.90.0+

Scripts:

```sh
npm run compile
npm run watch
npm test
npm run lint
```

Recommended flow:

1. npm install
2. npm run compile
3. Press F5 in VS Code to start Extension Development Host

Build the VSIX packages (requires Node.js 22+):

```sh
npm run package
npm run package -- darwin-arm64 linux-x64
npm run package -- all
```

Without a target, the package is built for the current platform. Each `image-inspector-<target>-<version>.vsix` is generated at the project root and only contains the sharp binaries of its target. Available targets: `win32-x64`, `win32-arm64`, `darwin-x64`, `darwin-arm64`, `linux-x64`, `linux-arm64`.

Do not run `vsce package` directly: the package would contain the binaries of your machine without declaring its platform. VS Code does not block a local VSIX built for another platform, so check the target in the file name before installing.

`npm test` also requires Node.js 22+. Webview tests need Chrome, Edge or Chromium (or `CHROME_PATH`) and are skipped otherwise.


## License

This project is distributed under the MIT License. See LICENSE.

---

# Image Inspector

Image Inspector est une extension VS Code qui ouvre les images dans un éditeur personnalisé pour inspecter visuellement les fichiers et leurs métadonnées.


## Points forts

- Aperçu image intégré dans un custom editor VS Code
- Métadonnées principales: dimensions, taille, format, espace colorimétrique, canaux, alpha, DPI
- Zoom avancé: boutons, raccourcis clavier, molette, fit, zoom de sélection
- Contrôles de rotation (horaire/antihoraire, pas de 90°)
- Contrôles de miroir (horizontal et vertical)
- Outil pipette avec loupe pixel et informations en direct (coordonnées + couleur)
- Mini-carte (overview) avec rectangle de viewport et recentrage par clic/glisser
- Mode comparaison avant/après avec séparateur interactif
- Mode comparaison côte à côte avec détection visuelle des différences
- Support ICO avancé: galerie des variantes internes quand disponibles
- Rafraîchissement automatique du webview lors de la modification du fichier image
- Paramètres de personnalisation (position toolbar, couleur d'accent, réglages de loupe)
- Galerie de navigation pour les images d'un même dossier

## Formats supportés

Extensions prises en charge:

- png
- jpg
- jpeg
- webp
- gif
- bmp
- tif
- tiff
- avif
- ico
- svg
- heic
- heif

Notes de compatibilité:

- Les fichiers tif/tiff/heic/heif sont convertis en PNG pour l'aperçu webview.
- Le décodage HEIC/HEIF dépend des bibliothèques natives disponibles pour sharp selon l'environnement.

## Installation

### Depuis les sources

1. Cloner le dépôt:

```sh
git clone https://github.com/PLuc360/ImageInspector.git
cd ImageInspector
```

2. Installer les dépendances:

```sh
npm install
```

3. Compiler:

```sh
npm run compile
```

4. Lancer en mode développement dans VS Code avec F5.

### Depuis un package VSIX local

Générer un package avec `npm run package` (voir Développement), puis lancer « Extensions: Installer à partir de VSIX... » dans VS Code.

## Utilisation

1. Ouvrir une image supportée depuis l'explorateur VS Code.
2. L'éditeur personnalisé Image Inspector s'ouvre (priorité par défaut).
3. Utiliser la toolbar pour zoomer, activer la pipette, afficher/masquer le panneau info, ou comparer deux images.

Commande principale:

- Image Inspector: Open with Details

## Commandes disponibles

- Image Inspector: Open with Details
- Image Inspector: Zoom +
- Image Inspector: Zoom -
- Image Inspector: Zoom 100%
- Image Inspector: Zoom Fit
- Image Inspector: Set Comparison Image

## Raccourcis clavier

Actifs quand le custom editor Image Inspector est focus:

- Ctrl/Cmd + = ou Numpad Add: zoom avant
- Ctrl/Cmd + - ou Numpad Subtract: zoom arrière
- Ctrl/Cmd + 0: zoom 100%

Raccourcis dans le webview:

- F: retour en mode Fit

## Fonctionnalités détaillées

### Zoom et navigation

- Zoom progressif avec boutons + et -
- Press-and-hold sur + et - pour zoom continu
- Pan (déplacement) dans l'image quand le zoom dépasse la zone visible
- Zoom de sélection via rectangle
- Fit / Reset 100%

### Outils d'édition

- Rotation gauche/droite par pas de 90° depuis la toolbar
- Miroir horizontal ou vertical depuis la toolbar
- Persistance optionnelle des modifications rotation/miroir dans le fichier d'origine (`imageInspector.saveEditsToOriginalFile`)

### Panneau d'information

- Panneau draggable affichant les métadonnées
- Mémorisation locale de la visibilité et de la position du panneau
- Aperçu mini-carte de la zone visible (overview map)

### Pipette

- Lecture couleur pixel sous le curseur
- Loupe zoomée autour du curseur
- Affichage en direct de la position (x, y) et de la valeur couleur

### Comparaison avant/après

- Sélection d'une image de comparaison depuis la toolbar ou la commande dédiée
- Slider de séparation interactif
- Orientation verticale ou horizontale
- Mode côte à côte dédié dans la toolbar
- Détection automatique des zones de différences avec encadrement visuel
- Navigation des différences (précédente/suivante, une zone à la fois)
- Cible d'affichage des différences (image gauche, image droite, les deux)
- Option d'auto-centrage sur la différence sélectionnée
- Vérification de sécurité: dimensions identiques requises entre image principale et image de comparaison

### Gestion ICO

- Détection des entrées ICO
- Galerie des variantes quand les entrées internes sont en PNG
- Sélection de variante avec mise à jour de l'aperçu

## Configuration

Paramètres utilisateur disponibles:

- imageInspector.toolbarPosition
  - Valeurs: top, bottom, left, right
  - Défaut: top
- imageInspector.themeAccentColor
  - Format: #RRGGBB
  - Défaut: #00C86E
- imageInspector.saveEditsToOriginalFile
  - Type: booléen
  - Défaut: true
  - Quand activé, les actions rotation/miroir écrasent le fichier original sur disque
- imageInspector.pipetteLoupeDiameter
  - Défaut: 96
  - Min/Max: 48 / 256
- imageInspector.pipetteLoupeVirtualResolution
  - Défaut: 25
  - Min/Max: 5 / 101
- imageInspector.pipetteLoupeZoomAtMinImageZoom
  - Défaut: 6
- imageInspector.pipetteLoupeZoomAtMaxImageZoom
  - Défaut: 1

## Architecture du projet

- src/extension.ts
  - Activation de l'extension, enregistrement du custom editor et des commandes
- src/imageDetailsEditor.ts
  - Éditeur Image Details, éditions enregistrées et navigation (historique dans src/editHistory.ts, écriture des fichiers dans src/fileWriting.ts)
- src/folderGalleryPanel.ts
  - Panneau de galerie d'un dossier (cache disque dans src/galleryCache.ts, détection des doublons dans src/duplicateScan.ts)
- src/imageDetails.ts, src/imageSources.ts
  - Lecture des métadonnées via sharp, aperçus et miniatures
- src/imageEditing.ts
  - Éditions raster (rotation, miroir, recadrage) préservant qualité et métadonnées
- src/webview/htmlBuilders.ts
  - Construction HTML du webview
- media/imageDetails/
  - Interactions d'Image Details, un script par fonctionnalité. Les scripts partagent leurs déclarations globales et sont chargés dans l'ordre de `IMAGE_DETAILS_SCRIPTS` (src/webview/htmlBuilders.ts)
- media/imageGallery.js, media/duplicateResults.js
  - Interactions de la galerie et des résultats de doublons
- media/imageDetails.css
  - Styles du webview

## Développement

Prérequis:

- Node.js (version compatible avec les dépendances du projet)
- VS Code 1.90.0 ou plus

Scripts:

```sh
npm run compile
npm run watch
npm test
npm run lint
```

Cycle recommandé:

1. npm install
2. npm run compile
3. F5 dans VS Code pour ouvrir un Extension Development Host

Générer les packages VSIX (Node.js 22+ requis):

```sh
npm run package
npm run package -- darwin-arm64 linux-x64
npm run package -- all
```

Sans cible, le package est généré pour la plateforme courante. Chaque `image-inspector-<cible>-<version>.vsix` est généré à la racine du projet et ne contient que les binaires sharp de sa cible. Cibles disponibles: `win32-x64`, `win32-arm64`, `darwin-x64`, `darwin-arm64`, `linux-x64`, `linux-arm64`.

Ne pas lancer `vsce package` directement: le package contiendrait les binaires de votre machine sans déclarer sa plateforme. VS Code ne bloque pas un VSIX local prévu pour une autre plateforme: vérifier la cible dans le nom du fichier avant de l'installer.

`npm test` nécessite aussi Node.js 22+. Les tests des webviews utilisent Chrome, Edge ou Chromium (ou `CHROME_PATH`) et sont ignorés sinon.

## Licence

Ce projet est distribué sous licence MIT. Voir LICENSE.
