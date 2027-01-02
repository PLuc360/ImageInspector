# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [1.25.0] - 2027-01-02
### Added
- A difference mode shows only what changed between two images: identical pixels are black.
- The name, dimensions and file size of each compared image are displayed above it.
- A button swaps the two compared images. Holding X does it temporarily, to see the changes blink in place.
- The N and P keys move to the next and previous difference.
- The gallery also displays the images of the subfolders. A list in its toolbar sets how many levels are included, from none to all, and the choice is remembered for each folder. New galleries start with one level, which the `imageInspector.gallerySubfolderDepth` setting can change.
- The gallery can be used with the keyboard: arrows, Page Up/Down, Home and End move the selection, Shift extends it, Enter opens the image, Ctrl/Cmd + A selects everything, Escape clears the selection and F2 renames.
- The gallery can be sorted by dimensions.
- A slider in the gallery toolbar sets the thumbnail size.

### Changed
- Differences are now detected between images of different sizes, when they have the same proportions.
- Compression and resizing no longer create false differences at the default sensitivity, and the analysis is faster.
- The automatic centering on a difference now zooms in on it.
- The opened image is now on the left, or on top, in every comparison mode. It was on the right of the before/after split.
- The comparison now stays open after a saved rotation, mirror or crop, or a change made by another program.
- The gallery now keeps the same images in view when the thumbnail size changes.
- Rotation, mirror and crop are now disabled for the formats they cannot be saved to: ICO files, and SVG files for crops.
- The comparison toolbar now tells whether the analysis is running, the images are identical, or they cannot be compared, instead of "0/0".

### Fixed
- BMP files can now be opened, edited and displayed in the gallery. Most of them showed an error page.
- The width and height of photos rotated by their EXIF orientation are no longer swapped in the info panel and the gallery.
- WebP images with an EXIF orientation are now displayed upright.
- Thumbnails can be made smaller again after reaching their largest size.
- The before/after images no longer shift after resizing the panel while zoomed in.
- Transparent images no longer show the other image through them in the before/after split.
- The frames around the differences no longer disappear on large images at high zoom.
- The color picker now reads the compared image when the pointer is over it.

## [1.24.0] - 2027-01-02
### Added
- The zoom level in the toolbar is now a list to choose fit mode or a level from 25% to 1600%. It also shows the actual percentage in fit mode.
- The image can now be moved with the middle mouse button, even while cropping.
- The duplicate search can now find similar images: resized, recompressed or converted copies, even with a plain border added. Each one is listed with its thumbnail, size and dimensions.
- Files can be selected in the duplicate panel: one by one, in all groups at once (the smallest, the oldest, all except the largest...), or by a text contained in their name.
- The selected files of one group, or of all groups, can be moved to the trash from the duplicate panel after a confirmation. The recoverable space is displayed.
- In the similar images results, a button opens the largest image and another one side by side, then the next ones.
- The duplicate search can be cancelled, and continues where it stopped.
- The Up and Down arrows move between duplicate groups.

### Changed
- Zooming now keeps the point under the pointer in place, or the center of the view with the buttons and the keyboard.
- Each zoom step is now proportional (20%) instead of a fixed 10 points, and zooming stops on 100% when crossing it.
- 100% now shows one image pixel on one screen pixel, even when the system or VS Code enlarges the display.
- Double-clicking in fit mode now shows the clicked point at 100%.
- The color picker loupe now shows real image pixels, all the same size, with a grid and a frame around the picked one.
- The color picker loupe now always magnifies, even on a zoomed image: the default of `imageInspector.pipetteLoupeZoomAtMaxImageZoom` is now 2. When the image pixels are already very large, the picked one is framed on the image instead.
- The duplicate search panel now has the same look as the gallery: toolbar, buttons, progress, selection and information badges. Each group also shows its type, size and dimensions.
- The duplicate search starts when its panel is opened, and its list follows the files added, modified or removed in the folder.
- Clicking a duplicate group no longer selects all its files in the gallery, only those selected in the duplicate panel.

### Fixed
- Pinching on a touchpad now zooms, and small touchpad movements no longer count as full zoom steps.
- `Ctrl`/`Cmd` + wheel now works even when the image does not have the keyboard focus.
- `Ctrl`/`Cmd` zoom shortcuts no longer zoom twice, and the variants with `Shift` or `Numpad 0` no longer zoom the VS Code window instead.
- Zooming out of a very large image in fit mode no longer enlarges it.
- `Ctrl+F` and typing in a toolbar list no longer switch to fit mode.
- The color picker loupe is now updated when zooming or scrolling without moving the pointer.
- Clicking outside the image with the color picker no longer copies the color of its edge.
- Comparing two images no longer fails when the tab of the first one was moved to another image.
- Reopening the duplicate search panel after a scan without duplicates no longer says that no scan was started.

## [1.23.0] - 2027-01-01
### Added
- Crop: the selection can now be resized by dragging any point of its edges.
- Crop: the selection can now keep an aspect ratio (original, 1:1, 4:3, 3:2, 16:9 and their portrait versions). The choice is remembered for the next images.
- Crop: the arrow keys now move the selection by one pixel, or by ten with `Shift`.
- Crop: added a rule of thirds grid to the selection.

### Changed
- Crop: borders are now detected on each side separately, so a border on a single side or borders of different colors are found.
- Crop: a message now tells when no border is detected.
- Crop: the border detection sensitivity slider is now smoother on large images.

### Fixed
- Crop: dragging on the image now draws a selection right away, even when the initial selection covers the whole image.
- Crop: a simple click outside the selection no longer replaces it with a tiny one.
- Crop: a selection drawn at the right or bottom edge no longer goes past the image, which made saving fail.
- Crop: applying a selection that covers the whole image no longer rewrites the file.
- Crop: the mouse wheel now scrolls and zooms (`Ctrl`/`Cmd`) when the pointer is over the selection.
- Crop: the left and right arrow keys no longer move to another image, which lost the selection.
- When a crop, rotation or mirror cannot be saved, the preview now shows the unchanged image again.

## [1.22.0] - 2027-01-01
### Added
- `Delete` or the new toolbar button in Image Details now moves the displayed image to the system trash and shows the next one.
- Added a context menu to Image Details and to the gallery: copy the image, copy its path, reveal it in the file manager, rename it or delete it. With several images selected in the gallery, it copies their paths or deletes them.
- The Image Details info panel now shows the EXIF shooting information when available: date, camera, lens and exposure.
- The color picker can now copy colors as HEX, RGB or HSL (`imageInspector.pipetteColorFormat`, also available in the info panel).

### Changed
- Image Details now remembers the anti-aliasing state when moving to another image or reopening one.
- Moving to the next or previous image is now faster for formats that need a conversion (TIFF, HEIC).
- Changing the image in Image Details now selects it in the gallery, and scrolls to it.
- Side-by-side comparison now zooms and pans both images together, each in its half of the view.

## [1.21.0] - 2026-12-31
### Added
- Folder galleries now update automatically when images are added, modified, renamed or removed in the folder.
- Image Details now refreshes automatically when the displayed image is modified by another program.
- Added an automated test suite, run with `npm test`.
- Added `npm run package` to build VSIX packages for Windows, macOS and Linux (x64 and arm64).

### Changed
- Gallery deletions now move files to the system trash. When the trash is unavailable, a confirmation is required before deleting permanently.
- `Delete` and `Backspace` now only delete gallery images when the gallery itself has keyboard focus.
- Text editors showing an image deleted from the gallery are no longer closed automatically.
- Images hidden by gallery filters are now removed from the selection, so actions only apply to visible images.
- Saved edits now keep EXIF data, color profile and density for single-page images. JPEG, lossy WebP and AVIF are saved in high quality, and lossless formats stay lossless. Edited files can be larger than before.
- VSIX packages are now built per platform: their name and manifest state the target, and they only contain its native binaries.
- Images are now streamed to Image Details instead of being embedded in the page, which makes large images open several times faster.
- Image comparison now detects differences in the background, so the interface stays responsive.
- Returning to a gallery tab no longer reloads all its thumbnails when nothing changed.
- The undo history of saved edits is now limited to 256 MB in total, dropping the oldest edits first.
- The gallery disk cache no longer keeps entries for images that were removed from their folder.
- The gallery disk cache is now updated incrementally instead of being rewritten on each change. Existing caches are converted automatically.

### Fixed
- Fixed `Backspace`/`Delete` deleting the selected gallery images while typing in the search field or working in another part of VS Code.
- Fixed closely spaced gallery deletions possibly targeting the wrong files.
- Fixed rotate, mirror and crop on photos with an EXIF orientation.
- Fixed rotation of animated images, and vertical mirroring reversing their frame order.
- Fixed undo/redo history being altered when saving an edit fails.
- Fixed the color picker "copied" bubble only appearing for the first picked color.
- Fixed `imageInspector.imageDetailsBackgroundColor` and the theme-adaptive default being ignored when an image is opened.
- Fixed gallery searches such as `width>1000` not being updated while image metadata loads.
- Fixed unreadable images staying on `Loading...` and keeping the gallery progress bar active.
- Fixed previous/next navigation order being wrong after deleting images from the gallery.
- Fixed the gallery menu closing and the search field losing focus when the gallery content is refreshed.
- Fixed the file order inside duplicate groups changing from one scan to another.

### Security
- Updated `sharp` to 0.35.6 to fix a high-severity vulnerability.

## [1.20.2] - 2026-11-04
### Changed
- The gallery empty state is now only shown once the folder is confirmed empty (no more flash while loading) and is centered with an icon, title and subtitle.

## [1.20.1] - 2026-10-16
### Changed
- Updated the Image Details crop overlay to replace the previous `Crop` badge with live corner coordinates and centered selection dimensions.
- Refined crop overlay badge placement so labels stay inside the selection with consistent 5px margins when space allows, and move fully outside the selection when it becomes too small.

### Fixed
- Fixed manual crop selections drifting out of alignment with the image when the Image Details view is resized.
- Fixed crop overlay corner badges partially remaining inside very small selections by moving them fully outside on both axes when the selection cannot contain all labels without overlap.

## [1.20.0] - 2026-10-14
### Added
- Added an Image Details toolbar slider to adjust the sensitivity of automatic border detection during cropping.
- Persisted the automatic crop sensitivity setting through the `imageInspector.autoCropSensitivity` configuration.

## [1.19.0] - 2026-10-08
### Added
- Added an anti-aliasing toggle button ("AA") in the Image Details toolbar to switch between smooth and pixelated image rendering.
- Folder galleries are now restored when VS Code restarts, like opened image files.

## [1.18.1] - 2026-10-02
### Changed
- Improved gallery reopen performance by persisting folder gallery metadata and thumbnails in VS Code storage and reusing cached entries when files are unchanged.
- Unified gallery deletion so the toolbar button and `Delete`/`Backspace` shortcuts now use the same fast optimistic removal flow.

### Fixed
- Fixed stale persisted gallery cache entries by invalidating them when images are updated or deleted.
- Fixed duplicate search navigation in very large galleries by restoring correct focus/scroll behavior when the target duplicate image is outside the current virtualized DOM window.

## [1.18.0] - 2026-09-15
### Changed
- Cleaned up recent extension and webview code paths by removing dead helpers, tightening inline documentation, and extracting clearer named handlers in the Image Details webview.
- Clarified the gallery virtualization activation logic so it only turns on once progressive metadata loading has stabilized.

### Fixed
- Fixed large folder galleries showing visible empty tiles while scrolling during metadata loading by disabling row virtualization until gallery metadata is fully loaded.
- Fixed some end-of-load gallery refresh cases leaving the visible gallery window out of sync after progressive metadata updates on very large folders.

## [1.17.0] - 2026-08-28
### Added
- Added a gallery toolbar search field with multi-criteria filtering support, including free-text name matching and structured queries such as `type:png`, `name:warm`, `width>1000`, and `height<=512`.
- Added image crop controls to the Image Details toolbar, including automatic border-aware crop detection, manual crop adjustment, and apply/reset actions.
- Added redo support for Image Details transformations, including saved edits during the current VS Code session.

### Changed
- Unified gallery and Image Details toolbar item borders with an accent-derived color that adapts to the active light/dark theme.
- Updated the Image Details undo control to use context-aware behavior and labels for crop reset, preview undo, and saved-edit undo.
- Reorganized the Image Details toolbar into visual action categories separated by dividers, and moved the inspection tools group to the far right.

### Fixed
- Fixed folder galleries briefly showing the empty-state message when returning to their tab by preserving the webview context while hidden.
- Fixed Image Details saved crop undo staying disabled after the webview refreshes by preserving undo/redo history for persisted edits during the current session.

## [1.16.1] - 2026-07-11
### Added
- Added a new Image Details toolbar toggle to switch the preview area between the editor theme background and a dedicated custom background.
- Added a new `imageInspector.imageDetailsBackgroundColor` setting to define the custom Image Details preview background color.

### Changed
- The default custom Image Details preview background now adapts automatically to the active VS Code light/dark theme when no explicit color is configured.
- Open Image Details panels now refresh their preview background when the active VS Code color theme changes.

## [1.16.0] - 2026-05-12
### Added
- Added previous/next gallery navigation directly in Image Details when an image is opened from the gallery.
- Added left/right side navigation arrows in Image Details to browse images in the current gallery sort/filter order.
- Added keyboard navigation with `ArrowLeft` and `ArrowRight` in Image Details for gallery-opened images.

### Changed
- Image Details now preserves the gallery's current rendered order when opening an image, so navigation follows active sort and filters.

## [1.15.0] - 2026-05-12
### Added
- Added range multi-selection in the gallery with `Shift + click` (selects all images between the anchor and clicked item in current visible order).
- Added keyboard delete actions in the gallery with `Delete`/`Backspace` support and confirmation before removing files.

### Fixed
- Fixed gallery toolbar visual consistency by normalizing badge sizing/alignment and unifying combobox chevrons and spacing.

## [1.14.0] - 2026-05-08
### Added
- Added horizontal and vertical mirror actions in the Image Details toolbar.
### Fixed
- Fixed the color picker loupe (magnifier) overlapping the zoom toolbar in Image Details: the toolbar now always renders above the loupe.
- Fixed WebP edit persistence for rotation/mirror actions when `imageInspector.saveEditsToOriginalFile` is enabled.
- Fixed repeated WebP edit failures on Windows by serializing image save operations per file and reducing file-handle locking during metadata/thumbnail/preview reads.
- Fixed stale preview/thumbnail cache reuse after in-place image edits by preserving full `mtimeMs` precision in file-version cache keys.
- Fixed leftover temporary edit files by adding best-effort cleanup of `.imageinspector-edit-*` files around save operations.

## [1.13.0] - 2026-05-07
### Added
- Added a side-by-side comparison sensitivity slider directly in the comparison toolbar.
### Fixed
- Fixed side-by-side comparison missing tiny differences on large images by improving downscaled analysis behavior and allowing substantially more detected regions than the previous 24-item cap.
## [1.12.0] - 2026-05-07
### Added
- Added clockwise and counterclockwise rotation buttons (90-degree steps) to the Image Details toolbar.
- Added a new `imageInspector.saveEditsToOriginalFile` setting to optionally save toolbar rotations directly into the original image file. (webp file does not save edits).
### Fixed
- Fixed gallery loading progress bar stuck at ~10% when sorting by date: progress now syncs from the actual image metadata state in real-time, independently from host progress messages and DOM batch updates, ensuring fluid and accurate visual feedback throughout the loading process.

## [1.11.2] - 2026-06-10
### Added
- Added a gallery metadata badge showing each image file's last modified date and time directly on its tile.
- Added `Date` as a gallery sort option.

## [1.11.1] - 2026-05-05
### Added
- Added a new side-by-side comparison control to show all detected difference regions at once.
- Added a new `Image Inspector: Pick Accent Color` command that opens a dedicated color picker panel to visually choose the theme accent color, replacing the plain text field in settings.

## [1.11.0] - 2026-04-24
### Added
- Add a new image duplicate detection feature in the gallery: a new `Find duplicates` button in the gallery toolbar triggers a scan of all images in the current folder to identify visually similar images based on perceptual hashing. Detected duplicates are highlighted with a badge and can be quickly compared using the existing comparison tools.
### Fixed
- Gallery visual effects now reliably use the user-defined `imageInspector.themeAccentColor` instead of staying on the default green accent.

## [1.10.3] - 2026-04-17
### Added
- Added double-click zoom toggle in the image details preview: double-click now switches between `Fit` and `100%`.

### Fixed
- Prevented gallery metadata badges from wrapping onto multiple lines under thumbnails, improving visual consistency.

## [1.10.2] - 2026-04-11
### Changed
- Improved gallery opening feedback with an immediate loading screen and visible progress so opening a folder feels responsive right away.
- Deferred heavy image-processing initialization during gallery startup to reduce the initial blank wait before the webview appears.

### Fixed
- Restored the overview viewport rectangle in the `Image info` panel so the thumbnail once again shows which part of the image is currently visible.

## [1.10.1] - 2026-04-11
### Changed
- Replaced the gallery file type toolbar chips with a compact multi-select dropdown so the toolbar stays usable even when many formats are present.

## [1.10.0] - 2026-04-01
### Added
- Added a gallery metadata loading progress indicator to make large folder scans more transparent.

### Changed
- Refocused the extension on lightweight image metadata by removing dominant color extraction from the inspector, ICO variants, and gallery metadata updates.
- Improved gallery responsiveness with safer incremental refresh scheduling, better handling of stale async updates, and more reliable state preservation after image deletion or refresh.
- Refined gallery interactions with improved context menu placement, modifier-aware `Ctrl/Cmd + mouse wheel` thumbnail zoom, and small webview markup/style cleanups.
- Updated the package description and documentation to reflect the metadata-first behavior.

### Removed
- Removed dominant color-related settings and UI output from the inspector and gallery.

## [1.9.1] - 2026-04-01
### Added
- Added gallery toolbar comparison buttons matching the viewer tools to launch `before/after` or `side-by-side` mode directly from two selected images.

### Changed
- The gallery now preserves its sort order and active type filters between refreshes and reopenings.
- Updated gallery toolbar styling and comparison messaging so the requested compare mode opens immediately from the gallery selection.

## [1.9.0] - 2026-04-01
### Added
- Added a dedicated gallery toolbar with sorting, filtering, and bulk-selection actions.
- Added the ability to delete selected images directly from the gallery.

### Changed
- Optimized the gallery pipeline by removing the temporary binary gallery file and keeping thumbnail/metadata updates fully in memory.

## [1.8.0] - 2026-03-27
### Added
- Progressive gallery loading: images and metadata now appear as soon as available, improving perceived performance for large folders.
- CSP security: webviews now use strict Content Security Policy with dynamic nonces for scripts.
- Badge CSS and JS are now injected with correct URIs and security attributes.

### Changed
- Gallery thumbnail generation now uses larger (512x512) PNGs with transparent backgrounds for better quality.
- Improved scroll restoration: gallery scroll position is preserved and restored more reliably when switching tabs or reopening.
- Refactored gallery event listeners to avoid memory leaks and ensure single initialization.
- Improved error handling for disposed panels and binary file writing.
- Updated gallery HTML/CSS for better accessibility and maintainability.

### Fixed
- Fixed rare issues with gallery state when switching folders or rapidly opening/closing panels.


## [1.7.0] - 2026-03-19
### Added
- Added a gallery view for browsing images in a folder.


## [1.6.1] - 2026-03-16
### Fixed
- Corrected ICO variant selection: the dominant color now updates according to the selected variant in the info window.


## [1.6.0] - 2026-03-15
### Added
- Added a dedicated side-by-side comparison mode in the toolbar.
- Added visual difference detection overlays directly on compared images.
- Added difference navigation controls (previous/next) with one region displayed at a time.
- Added difference overlay target switching (`left`, `right`, `both`).
- Added optional auto-centering on the currently selected difference region.
- Added high-resolution SVG comparison samples in `test-images/diff-test-a.svg` and `test-images/diff-test-b.svg`.


## [1.5.2] - 2026-03-11
### Added
- Added two dominant color performance settings:
	- `imageInspector.dominantColorQuality` (`full` or `fast`)
	- `imageInspector.dominantColorFastSampleSize` (sample size used in fast mode).

### Changed
- Improved first paint performance by splitting metadata rendering from dominant color extraction (dominant color is now updated asynchronously after initial view render).
- Improved runtime stability by ignoring stale async render results when a newer render request is already in progress.
- Improved settings update responsiveness by applying toolbar/accent/loupe changes via incremental webview messages instead of full HTML re-render.
- Improved webview loading by serving script and style as external webview resources instead of injecting full inline file contents.
- Improved pipette startup cost by lazily initializing/rebuilding heavy pixel buffer resources when needed.
- Improved image source cache-busting strategy by switching from timestamp-based query params to file-version keys (size + mtime).
- Improved cache efficiency by adding image details caching and reusing file version info across metadata/preview flows.


## [1.5.1] - 2026-03-11
### Added
- Added icon-only comparison control buttons (pick image and split orientation) for a cleaner toolbar.
- Added direct drag interaction on the comparison divider: click and hold the divider on the image to move the split.
- Added divider double-click behavior to quickly reset split position to 50%.

### Changed
- Updated comparison controls button visuals to match the main toolbar behavior (hover/focus/active states and click halo).
- Updated comparison orientation icon rendering to switch dynamically between vertical and horizontal split states.
- Enlarged the divider hit area for easier grabbing while keeping a thin visible separation line.
- Aligned comparison divider color with the extension theme accent color.


## [1.5.0] - 2026-03-10
### Added
- Added a before/after comparison mode in the image webview with a split slider and a visual divider.
- Added comparison orientation toggle (vertical/horizontal) in comparison controls.
- Added support for selecting a comparison image from the command palette via `Image Inspector: Set Comparison Image`.
- Added dimension safety checks for comparison images (comparison requires identical width and height).
- Added `scripts/generate-color-variants.mjs` to generate subtle color-shifted test images.
- Added test image variant generation in multiple formats (`png`, `webp`, `avif`) for comparison validation.

### Changed
- Updated the comparison interaction model: pressing the toolbar compare button now clears the current comparison when one is active.
- Updated toolbar active-state styling so the compare button uses the shared theme accent color.
- Updated info toggle behavior so it remains theme-accented while the info overlay is visible.
- Updated comparison slider styling to use the theme accent color consistently across WebKit/Chromium and Firefox.
- Moved comparison controls closer to the main toolbar for tighter visual alignment.
- Renamed command label from `Image Inspector: Select Comparison Image` to `Image Inspector: Set Comparison Image`.
- Optimized extension activation by removing explicit startup activation and relying on contribution-driven lazy activation.
- Reduced repeated webview media disk reads by caching `media/imageDetails.js` and `media/imageDetails.css` content in memory.
- Reduced duplicate ICO file processing by reusing already-loaded buffers when building ICO gallery variants.
- Added bounded runtime caches for expensive image operations.
- Added a bounded converted preview cache for HEIC/HEIF/TIFF to PNG rendering.
- Added a bounded ICO entries parsing cache.
- Added a bounded ICO gallery variants cache.
- Improved cache safety by preventing in-place mutation when selecting the primary ICO entry.
- Improved toolbar visual feedback with a green halo effect when clicking a tool button.
- Updated active state color for `Zoom to selection` and `Color picker` toolbar buttons to green for visual consistency.
- Aligned the `Zoom to selection` rectangle color with the same green accent used by active toolbar tools.
- Aligned the overview minimap viewport rectangle with the same green accent for full visual consistency.
- Added a new `imageInspector.themeAccentColor` setting (`#RRGGBB`) to let users customize the shared accent color used by active tools, halo, and selection/viewport rectangles.

### Fixed
- Fixed a missing command registration for `imageInspector.showImageDetails` that could trigger `command 'imageInspector.showImageDetails' not found` when using **Image Inspector: Open with Details**.


## [1.4.1] - 2026-03-09
### Changed
- Improved image preview layout to better fill the available editor area by removing unintended lateral webview margins.
- Moved the toolbar closer to editor borders.
- Reduced the info panel width by 15px.
- Reduced vertical toolbar width by 8px for a more compact side layout.
- Added press-and-hold behavior on toolbar zoom buttons (`+` and `-`) to continuously zoom in/out while holding click.


## [1.4.0] - 2026-03-09
### Added
- Added an overview thumbnail in the info panel with a visible viewport rectangle that represents the currently visible/zoomed area.
- Added minimap interactions: click and drag on the thumbnail now recenter the main preview.


## [1.3.0] - 2026-03-06
### Added
- Color picker loupe settings are now configurable from extension settings (diameter, virtual resolution, zoom at min image zoom, zoom at max image zoom).
- Live pixel information from the color picker is now displayed in the info panel (position and color preview).

### Changed
- Refined internal webview/editor code with small, behavior-preserving cleanups (reduced duplication in event handlers and refresh timer key handling).
- Improved code readability in `media/imageDetails.js` through local helper extraction (`stopEvent`, `bindClickAction`, loupe positioning, drag end handling).
- Standardized remaining runtime French UI/comment strings to English for consistency (including selected ICO size label and related comments).
- Improved the color picker loupe visual style and rendering behavior for a clearer, more polished preview.


## [1.2.1] - 2026-02-28
### Added
- Toolbar position is now configurable: top, bottom, left, or right (vertical/horizontal orientation auto).

## [1.2.0] - 2026-02-28
### Added
- Color picker tool in the image details view.

## [1.1.1] - 2026-02-28
### Changed
- Improved update of the information window display.

## [1.1.0] - 2026-02-28
### Added
- Automatic refresh of the view when the image file is modified.

## [1.0.0] - 2026-02-28
### Added
- Initial release of ImageInspector VS Code extension.
- Image metadata display: dimensions, size, format, color space, alpha, dominant color.
- Integrated webview for image preview and details.
- Advanced zoom features (toolbar, selection, keyboard shortcuts).
- Project documentation (README, structure, usage instructions).
