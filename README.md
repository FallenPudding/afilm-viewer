# AFilm Viewer

A Windows 11 desktop app for browsing image folders, marking a selection, viewing images full-window, and copying those files to a destination folder.

## Version 1.2.3

- Browse one folder at a time (not recursive).
- Preview and select JPG, JPEG, PNG, GIF, BMP, WebP, and Canon CR3 RAW files.
- Show complete images in fixed 4:3 thumbnail tiles.
- Fill landscape and square thumbnails; fit portrait photos in the same 4:3 white tile without cropping.
- Load thumbnails only as they approach the viewport and request small previews from Windows, reducing repeated full-resolution image decoding while scrolling.
- Read the camera's embedded JPEG previews from CR3 files locally in a background worker; copy the original CR3 unchanged.
- Use the supplied AFilm logo in the application.
- Show available camera, lens, capture, shutter speed, aperture, ISO, focal length, and image dimension details in the full-window viewer, with a clear empty-data message.
- Mark selected thumbnails with a red border instead of a checkmark overlay.
- Click or press Enter on a thumbnail to open the full-window viewer. Thumbnail clicks do not select photos.
- In the viewer, press Enter or use the fixed-size selection button to toggle copying. Left/right arrows stop at the first and last image; Escape returns to the grid.
- Show the number of selected images in the gallery heading.
- Choose thumbnail tile sizes of 140px, 170px, 220px, or 300px and choose Dark mode from the top bar.
- Use side-by-side source and destination panes. Select photos by dragging them into the destination pane or by using the full-window viewer's selection button or Enter key, then confirm with COPY SELECTED FILES. The destination collection stays intact while you browse multiple source folders, so you can copy or convert the whole collection in one batch. Dropping a photo before choosing a destination opens the folder picker and adds the photo after a folder is chosen.
- Remember the last source folder and open the next source-folder picker at its parent directory, making nearby folders easier to choose.
- Open an About card from the top bar showing the app version and “built in TheLab™ by Article19.”
- Selecting an image in the full-screen viewer with its button or Enter also adds it to the destination queue.
- At copy time, choose one of two modes: copy every file unchanged, or convert JPEGs for online use (maximum 2000px long edge, target 700KB). The original source files remain unchanged; CR3 and other RAW files are copied unchanged in either mode.
- Roboto is self-hosted through Fontsource under the SIL Open Font License 1.1.
- Search by filename and switch between all and selected images.
- Copy selected files to a destination folder with a progress indicator; the fixed-size button turns green and reads “COPY COMPLETED” when the operation finishes.
- Show a compact “COPY COMPLETE 🙃” dialog with copied, skipped, and failed counts after the copy finishes.
- Mark copied images in the thumbnail grid and remember copy history for each destination. Already-copied files are skipped and counted in the result message; identical files already in the destination are detected by SHA-256 and skipped too.
- Preserve different files with the same name; conflicts get a numbered suffix such as `photo (1).jpg`.
- Apply the CR3 preview's orientation metadata to thumbnails and full-size previews so portrait RAW captures display upright.

## Build the Windows installer and portable launcher

On Windows 11, install Node.js, unzip the project, and double-click `Build AFilm Viewer for Windows.bat`. It installs the build dependencies and creates both packages in `dist`:

- `AFilm Viewer Setup 1.2.3.exe` — the installer, with Start menu and desktop shortcuts.
- `AFilm Viewer-1.2.3-Portable.exe` — a standalone launcher you can copy to another Windows PC.

The app is unsigned, so Windows may show the usual publisher warning when opening either file.

## Build the macOS installer without a Mac

The included GitHub Actions workflow builds a universal DMG and ZIP on GitHub's hosted Mac runner. The standard runner is free for a public repository. Publishing the project publicly makes the source code visible; the build artifacts can then be downloaded from the workflow run.

1. On GitHub.com, create an empty **public** repository.
2. In GitHub Desktop, clone that repository. Copy the contents of this project into the cloned folder, including the `.github` and `src` folders.
3. In GitHub Desktop, commit the files and click **Push origin**.
4. On the repository page, open **Actions**, select **Build macOS app**, and click **Run workflow**.
5. When it finishes, download the **AFilm-Viewer-macOS** artifact. Extract it to get the DMG installer and ZIP app.

You can also build directly on a Mac with Node.js installed: open Terminal in the project folder, then run `npm install` and `npm run dist:mac`. This creates the DMG and ZIP in `dist` without trying to publish a GitHub release.

The app is not signed or notarised. macOS will therefore ask for approval the first time you open it.

## Install and approve AFilm Viewer on macOS

1. Open the AFilm Viewer DMG and drag `AFilm Viewer.app` into the Applications folder shown in the window. Eject the DMG when the copy finishes.
2. Open AFilm Viewer from Applications. If macOS says Apple cannot check it or the developer cannot be verified, close the warning after the first attempt.
3. Open **System Settings → Privacy & Security**, scroll down to **Security**, and choose **Open Anyway** for AFilm Viewer. Confirm **Open** in the next prompt and enter your Mac password if asked. Apple says this approval button is available for about an hour after the first attempt.

That approval is saved for this app on that Mac. Do not override an alert saying the app will damage your computer or that malware was detected; that is a different warning.

See [Apple’s instructions for safely opening apps](https://support.apple.com/en-gb/102445) for the current Gatekeeper prompts and controls.

## Run the development version on Windows

Install Node.js, unzip the project, and open PowerShell in its folder. Install the dependencies once, then launch the app from the console:

```powershell
npm.cmd install
npm.cmd start
```

Keep the console window open while the app runs; closing it also closes the app. `npm.cmd` uses the Windows command launcher for npm, which avoids PowerShell blocking the `npm.ps1` script under restrictive execution policies.

## Notes

This app uses Electron with context isolation and a small preload bridge for folder dialogs, file operations, and metadata reading. EXIF parsing runs locally with exifr; CR3 preview and metadata reading use FlashRaw's WebAssembly decoder in a worker. CR3 preview uses the camera's embedded JPEG preview; copying preserves the original RAW file. Windows and macOS packages are unsigned; Windows may show a publisher warning and macOS requires the first-open approval described above. Build each installer on its matching operating system.
