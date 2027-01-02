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
- Difference mode showing only what changed between two images
- Advanced ICO support with internal variant gallery when available
- Automatic refresh of Image Details when the source image file changes
- Automatic refresh of folder galleries when images are added, modified, renamed or removed
- User customization options (toolbar position, accent color, loupe settings)
- Gallery view for browsing images in a folder and its subfolders, with an adjustable depth
- Search for identical or similar images in a folder, with cleanup of the copies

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
- Edits cannot be saved to ICO files, nor crops to SVG files: the matching buttons are disabled, unless `imageInspector.saveEditsToOriginalFile` is off.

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
- Ctrl/Cmd + 0 or Numpad 0: reset zoom to 100%

Webview shortcuts:

- F: return to fit mode
- \+, - and 0: zoom in, zoom out and reset zoom to 100%
- Ctrl/Cmd + wheel, or pinch on a touchpad: zoom around the pointer
- Double-click: switch between fit mode and 100% on the clicked point
- Middle mouse button: move the image
- Left/Right arrows: previous/next image of the gallery, also selected in the gallery
- N and P: next and previous difference while comparing
- X (held): exchange the compared images
- Delete (Cmd + Backspace on macOS), or the trash button in the toolbar: move the displayed image to the trash and show the next one

Gallery shortcuts:

- Arrows, Page Up/Down, Home and End: move the selection. Hold Shift to extend it
- Enter: open the selected image
- Ctrl/Cmd + A: select all the displayed images. Escape: clear the selection
- F2: rename the selected image
- Delete: move the selected images to the trash
- Ctrl/Cmd + wheel: change the thumbnail size

## Detailed features

### Zoom and navigation

- Proportional zoom around the pointer, or around the center of the view with the + and - controls
- Zoom level list in the toolbar, 100% being one image pixel on one screen pixel
- Press-and-hold on + and - for continuous zoom
- Panning when zoom exceeds visible area
- Rectangle-based zoom selection
- Fit / Reset 100%
- Anti-aliasing toggle, remembered from one image to the next

### Gallery

- Images of the subfolders, each displayed with its folder. The Subfolders list of the toolbar sets how many levels are included: none, 1 to 5, or all. The choice is remembered for each folder, and new galleries start with 1 level (`imageInspector.gallerySubfolderDepth`). Hidden folders and `node_modules` are ignored
- Sort by name, type, size, dimensions or date, and by folder when subfolders are displayed
- Search by name, or with filters such as `type:png`, `width>1000`, `size<50000` (in bytes) or `folder:icons`
- Thumbnail size slider

### Context menu

Right-click an image in Image Details or in the gallery to:

- Copy the image or its path
- Reveal it in the system file manager
- Rename it, keeping its extension
- Move it to the trash

With several images selected, the gallery menu copies their paths or deletes them.

### Duplicate search

The duplicate button of the gallery searches the folder in one of two modes:

- Identical: files with exactly the same content
- Similar: also resized, recompressed or converted copies, with or without a plain border. Rotated, mirrored or clearly cropped images are not detected, and nearly identical shots can be listed together: check each group before deleting.

In the results:

- Nothing is selected at first. Click a file to select it, or click it again to deselect it: the selected files are the ones to delete.
- The selection list selects files in every group at once: one file per group, or all except one. The choice is based on the date and the name length, and in Similar mode also on the file size and the dimensions.
- The text field selects the files whose name contains some text, such as `copy`, `(1)` or `.webp`. One file of each group always stays unselected.
- Click a group, or use the Up/Down arrows, to show it in the gallery with the same selection
- In Similar mode, the comparison button of a group opens its largest image and another one side by side. Click it again to compare the next one.
- The trash buttons move the selected files of one group, or of all groups, to the trash after a confirmation. It warns when a group would have no file left.
- The list follows the files added, modified or removed in the folder

### Editing tools

- Rotate left/right by 90 degrees from the toolbar
- Mirror image horizontally or vertically from the toolbar
- Optional persistence of rotate/mirror edits to the original file (`imageInspector.saveEditsToOriginalFile`)

### Info panel

- Draggable metadata panel
- Local persistence for panel visibility and position
- Overview minimap of visible image area
- EXIF shooting information when available (date, camera, lens, exposure)

### Color picker

- Reads pixel color under cursor
- Magnified loupe around pointer
- Live display of coordinates (x, y) and picked color
- Color copied as HEX, RGB or HSL, chosen in the info panel or in the settings

### Before/after comparison

- Pick a comparison image from the toolbar or dedicated command
- The name, dimensions and file size of each image are displayed above it. The opened image is always on the left, or on top
- Interactive split slider, vertical or horizontal
- Side-by-side mode, with synchronized zoom and panning
- Difference mode: identical pixels are black, and the changes stand out. The sensitivity also sets their brightness
- Automatic detection of the changed regions in the side-by-side and difference modes, even between images of different sizes with the same proportions. The noise added by compression or resizing is ignored
- Difference navigation (previous/next, or all at once), on the left image, the right one, or both
- Optional zoom on each selected difference
- Swap button to display the other image as the main one, the one that is edited
- Hold X to exchange the images temporarily: the changes blink in place. In difference mode, it shows the main image
- The comparison stays open after a rotation, a mirror, a crop, or a change made by another program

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
- imageInspector.gallerySubfolderDepth
  - Number of subfolder levels displayed in a new gallery: 0 for none, -1 for all
  - Default: 1
- imageInspector.pipetteColorFormat
  - Values: hex, rgb, hsl
  - Default: hex
- imageInspector.pipetteLoupeDiameter
  - Default: 96
  - Min/Max: 48 / 256
- imageInspector.pipetteLoupeVirtualResolution
  - Maximum number of image pixels shown across the loupe
  - Default: 25
  - Min/Max: 5 / 101
- imageInspector.pipetteLoupeZoomAtMinImageZoom
  - Default: 6
- imageInspector.pipetteLoupeZoomAtMaxImageZoom
  - Default: 2

## Project architecture

- src/extension.ts
  - Extension activation, custom editor and command registration
- src/imageDetailsEditor.ts
  - Image Details editor, saved edits and navigation (history in src/editHistory.ts, file writes in src/fileWriting.ts)
- src/folderGalleryPanel.ts
  - Folder gallery panel (disk cache in src/galleryCache.ts and src/galleryCacheFile.ts, duplicate search in src/duplicatePanel.ts, src/duplicateScan.ts and src/similarImages.ts, change detection in src/folderWatcher.ts)
- src/imageDetails.ts, src/exif.ts, src/imageSources.ts
  - Metadata extraction via sharp, EXIF reading, previews and thumbnails
- src/imageEditing.ts, src/bmpFile.ts
  - Raster edits (rotate, mirror, crop) preserving quality and metadata
- src/imageFileActions.ts, media/contextMenu.js
  - File actions and context menu shared by Image Details and the gallery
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

Publish a version to the Visual Studio Marketplace:

1. Update the version in `package.json` and `CHANGELOG.md`, then run `npm test`.
2. Sign in once, with an Azure DevOps Personal Access Token (organizations: "All accessible organizations", scope: "Marketplace (Manage)"):

```sh
npx @vscode/vsce login pierre-luc-guegan
```

3. Build and publish the packages of all platforms under the same version. Only set `version` on the first line, to the version of `package.json`:

```powershell
# PowerShell
$version = "x.y.z"
npm run package -- all
npx @vscode/vsce publish --skip-duplicate --packagePath (Get-Item "image-inspector-*-$version.vsix").Name
```

```bat
:: Windows batch (cmd)
set "version=x.y.z"
call npm run package -- all
call npx @vscode/vsce publish --skip-duplicate --packagePath image-inspector-win32-x64-%version%.vsix image-inspector-win32-arm64-%version%.vsix image-inspector-darwin-x64-%version%.vsix image-inspector-darwin-arm64-%version%.vsix image-inspector-linux-x64-%version%.vsix image-inspector-linux-arm64-%version%.vsix
```

```sh
# bash / zsh
version="x.y.z"
npm run package -- all
npx @vscode/vsce publish --skip-duplicate --packagePath image-inspector-*-"$version".vsix
```

VS Code installs the package matching each user's platform. `--skip-duplicate` skips the packages already online, so the command can be run again after an interruption. A published package cannot be replaced: fixing it requires a new version. Always use `--packagePath`, because `vsce publish` alone has the same problem as `vsce package`.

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
- Mode différence n'affichant que ce qui a changé entre deux images
- Support ICO avancé: galerie des variantes internes quand disponibles
- Rafraîchissement automatique d'Image Details lors de la modification du fichier image
- Rafraîchissement automatique des galeries quand des images sont ajoutées, modifiées, renommées ou supprimées
- Paramètres de personnalisation (position toolbar, couleur d'accent, réglages de loupe)
- Galerie de navigation pour les images d'un dossier, et de ses sous-dossiers, avec une profondeur réglable
- Recherche des images identiques ou similaires d'un dossier, avec nettoyage des copies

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
- Les modifications ne peuvent pas être enregistrées dans un fichier ICO, ni un recadrage dans un fichier SVG: les boutons concernés sont désactivés, sauf si `imageInspector.saveEditsToOriginalFile` est désactivé.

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
- Ctrl/Cmd + 0 ou Numpad 0: zoom 100%

Raccourcis dans le webview:

- F: retour en mode Fit
- \+, - et 0: zoom avant, zoom arrière et zoom 100%
- Ctrl/Cmd + molette, ou pincement sur un pavé tactile: zoom autour du pointeur
- Double-clic: bascule entre le mode Fit et 100% sur le point cliqué
- Bouton central de la souris: déplacer l'image
- Flèches gauche/droite: image précédente/suivante de la galerie, aussi sélectionnée dans la galerie
- N et P: différence suivante et précédente pendant une comparaison
- X (maintenu): échanger les images comparées
- Suppr (Cmd + Retour arrière sur macOS), ou le bouton corbeille de la toolbar: mettre l'image affichée à la corbeille et passer à la suivante

Raccourcis de la galerie:

- Flèches, Page précédente/suivante, Début et Fin: déplacer la sélection. Maintenir Maj pour l'étendre
- Entrée: ouvrir l'image sélectionnée
- Ctrl/Cmd + A: sélectionner toutes les images affichées. Échap: vider la sélection
- F2: renommer l'image sélectionnée
- Suppr: mettre les images sélectionnées à la corbeille
- Ctrl/Cmd + molette: changer la taille des miniatures

## Fonctionnalités détaillées

### Zoom et navigation

- Zoom proportionnel autour du pointeur, ou du centre de la vue avec les boutons + et -
- Liste des niveaux de zoom dans la toolbar, 100% correspondant à un pixel d'image par pixel d'écran
- Press-and-hold sur + et - pour zoom continu
- Pan (déplacement) dans l'image quand le zoom dépasse la zone visible
- Zoom de sélection via rectangle
- Fit / Reset 100%
- Activation de l'anticrénelage, mémorisée d'une image à l'autre

### Galerie

- Images des sous-dossiers, affichées avec leur dossier. La liste « Subfolders » de la toolbar règle le nombre de niveaux inclus: aucun, 1 à 5, ou tous. Le choix est mémorisé pour chaque dossier, et les nouvelles galeries commencent avec 1 niveau (`imageInspector.gallerySubfolderDepth`). Les dossiers cachés et `node_modules` sont ignorés
- Tri par nom, type, poids, dimensions ou date, et par dossier quand les sous-dossiers sont affichés
- Recherche par nom, ou avec des filtres comme `type:png`, `width>1000`, `size<50000` (en octets) ou `folder:icons`
- Curseur de taille des miniatures

### Menu contextuel

Un clic droit sur une image, dans Image Details ou dans la galerie, permet de:

- Copier l'image ou son chemin
- L'afficher dans le gestionnaire de fichiers
- La renommer, en gardant son extension
- La mettre à la corbeille

Avec plusieurs images sélectionnées, le menu de la galerie copie leurs chemins ou les supprime.

### Recherche de doublons

Le bouton doublons de la galerie analyse le dossier selon deux modes:

- Identical: les fichiers au contenu strictement identique
- Similar: aussi les copies redimensionnées, recompressées ou converties, avec ou sans bordure unie. Les images pivotées, en miroir ou nettement recadrées ne sont pas détectées, et des prises de vue presque identiques peuvent être regroupées: vérifier chaque groupe avant de supprimer.

Dans les résultats:

- Rien n'est sélectionné au départ. Cliquer sur un fichier pour le sélectionner, ou à nouveau pour le désélectionner: les fichiers sélectionnés sont ceux à supprimer.
- La liste de sélection choisit des fichiers dans tous les groupes à la fois: un fichier par groupe, ou tous sauf un. Le choix se fait selon la date et la longueur du nom, et en mode Similar aussi selon le poids et les dimensions.
- Le champ de texte sélectionne les fichiers dont le nom contient un texte, par exemple `copie`, `(1)` ou `.webp`. Un fichier de chaque groupe reste toujours non sélectionné.
- Cliquer sur un groupe, ou utiliser les flèches haut/bas, pour l'afficher dans la galerie avec la même sélection
- En mode Similar, le bouton de comparaison d'un groupe ouvre côte à côte sa plus grande image et une autre. Cliquer à nouveau pour comparer la suivante.
- Les boutons corbeille mettent à la corbeille les fichiers sélectionnés d'un groupe, ou de tous les groupes, après confirmation. Un avertissement s'affiche si un groupe doit perdre tous ses fichiers.
- La liste suit les fichiers ajoutés, modifiés ou supprimés dans le dossier

### Outils d'édition

- Rotation gauche/droite par pas de 90° depuis la toolbar
- Miroir horizontal ou vertical depuis la toolbar
- Persistance optionnelle des modifications rotation/miroir dans le fichier d'origine (`imageInspector.saveEditsToOriginalFile`)

### Panneau d'information

- Panneau draggable affichant les métadonnées
- Mémorisation locale de la visibilité et de la position du panneau
- Aperçu mini-carte de la zone visible (overview map)
- Informations de prise de vue EXIF si disponibles (date, appareil, objectif, exposition)

### Pipette

- Lecture couleur pixel sous le curseur
- Loupe zoomée autour du curseur
- Affichage en direct de la position (x, y) et de la valeur couleur
- Couleur copiée en HEX, RGB ou HSL, au choix dans le panneau d'information ou les paramètres

### Comparaison avant/après

- Sélection d'une image de comparaison depuis la toolbar ou la commande dédiée
- Nom, dimensions et poids de chaque image affichés au-dessus d'elle. L'image ouverte est toujours à gauche, ou en haut
- Séparation réglable, verticale ou horizontale
- Mode côte à côte, avec zoom et déplacement synchronisés
- Mode différence: les pixels identiques sont noirs et les changements ressortent. La sensibilité règle aussi leur luminosité
- Détection automatique des zones modifiées dans les modes côte à côte et différence, même entre des images de tailles différentes si leurs proportions sont identiques. Le bruit ajouté par la compression ou le redimensionnement est ignoré
- Navigation entre les différences (précédente/suivante, ou toutes à la fois), sur l'image de gauche, celle de droite, ou les deux
- Zoom optionnel sur chaque différence sélectionnée
- Bouton d'échange pour afficher l'autre image comme image principale, celle qui est modifiée
- Maintenir X pour échanger les images temporairement: les changements clignotent sur place. En mode différence, l'image principale est affichée
- La comparaison reste ouverte après une rotation, un miroir, un recadrage, ou une modification faite par un autre programme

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
- imageInspector.gallerySubfolderDepth
  - Nombre de niveaux de sous-dossiers affichés dans une nouvelle galerie: 0 pour aucun, -1 pour tous
  - Défaut: 1
- imageInspector.pipetteColorFormat
  - Valeurs: hex, rgb, hsl
  - Défaut: hex
- imageInspector.pipetteLoupeDiameter
  - Défaut: 96
  - Min/Max: 48 / 256
- imageInspector.pipetteLoupeVirtualResolution
  - Nombre maximal de pixels de l'image affichés sur la largeur de la loupe
  - Défaut: 25
  - Min/Max: 5 / 101
- imageInspector.pipetteLoupeZoomAtMinImageZoom
  - Défaut: 6
- imageInspector.pipetteLoupeZoomAtMaxImageZoom
  - Défaut: 2

## Architecture du projet

- src/extension.ts
  - Activation de l'extension, enregistrement du custom editor et des commandes
- src/imageDetailsEditor.ts
  - Éditeur Image Details, éditions enregistrées et navigation (historique dans src/editHistory.ts, écriture des fichiers dans src/fileWriting.ts)
- src/folderGalleryPanel.ts
  - Panneau de galerie d'un dossier (cache disque dans src/galleryCache.ts et src/galleryCacheFile.ts, recherche de doublons dans src/duplicatePanel.ts, src/duplicateScan.ts et src/similarImages.ts, détection des changements dans src/folderWatcher.ts)
- src/imageDetails.ts, src/exif.ts, src/imageSources.ts
  - Lecture des métadonnées via sharp, lecture EXIF, aperçus et miniatures
- src/imageEditing.ts, src/bmpFile.ts
  - Éditions raster (rotation, miroir, recadrage) préservant qualité et métadonnées
- src/imageFileActions.ts, media/contextMenu.js
  - Actions sur les fichiers et menu contextuel, communs à Image Details et à la galerie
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

Publier une version sur le Visual Studio Marketplace:

1. Mettre à jour la version dans `package.json` et `CHANGELOG.md`, puis lancer `npm test`.
2. Se connecter une première fois, avec un Personal Access Token Azure DevOps (organisations: « All accessible organizations », droit: « Marketplace (Manage) »):

```sh
npx @vscode/vsce login pierre-luc-guegan
```

3. Générer et publier les packages de toutes les plateformes sous la même version. Renseigner seulement `version` sur la première ligne, avec la version de `package.json`:

```powershell
# PowerShell
$version = "1.25.0"
npm run package -- all
npx @vscode/vsce publish --skip-duplicate --packagePath (Get-Item "image-inspector-*-$version.vsix").Name
```

```bat
:: Windows batch (cmd)
set "version=x.y.z"
call npm run package -- all
call npx @vscode/vsce publish --skip-duplicate --packagePath image-inspector-win32-x64-%version%.vsix image-inspector-win32-arm64-%version%.vsix image-inspector-darwin-x64-%version%.vsix image-inspector-darwin-arm64-%version%.vsix image-inspector-linux-x64-%version%.vsix image-inspector-linux-arm64-%version%.vsix
```

```sh
# bash / zsh
version="x.y.z"
npm run package -- all
npx @vscode/vsce publish --skip-duplicate --packagePath image-inspector-*-"$version".vsix
```

VS Code installe le package correspondant à la plateforme de chaque utilisateur. `--skip-duplicate` ignore les packages déjà en ligne: la commande peut donc être relancée après une interruption. Un package publié ne peut pas être remplacé: le corriger demande une nouvelle version. Toujours utiliser `--packagePath`, car `vsce publish` seul pose le même problème que `vsce package`.

`npm test` nécessite aussi Node.js 22+. Les tests des webviews utilisent Chrome, Edge ou Chromium (ou `CHROME_PATH`) et sont ignorés sinon.

## Licence

Ce projet est distribué sous licence MIT. Voir LICENSE.
