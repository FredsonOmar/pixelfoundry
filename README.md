# PixelFoundry

Turns a painting, a photo, a video **or a 3D model** into pixel art: it keys out the
background, scales the image down, picks a palette, dithers, cleans up stray pixels and
draws an outline — with a live split-view preview, undo for every change, editable
animation frames, save/open projects, variation batches, compact atlases, an
English/Português UI and a Node CLI that runs the same pipeline.

This is an independent implementation of a classic pixel-art workflow. The algorithms are
standard, published ones (Floyd–Steinberg, Bayer, void-and-cluster blue noise, median cut +
k-means, Kuwahara, Oklab nearest-colour matching).

## Run it

```bash
npm start                 # http://localhost:4173  (no dependencies, no build step)
```

ES modules need a real HTTP origin, so opening `index.html` from the filesystem will not
work — the tiny server in `scripts/serve.mjs` exists for that. Any static host works too.
It only listens on this machine; `HOST=0.0.0.0 npm start` opens it to your network,
and `PORT=…` changes the port.

Try the **Try the sample image** button, drag files onto the preview, or paste from the
clipboard. The **3D** button in the stage toolbar opens the model panel — **Try the fox**
loads the bundled sample without any file. A sample is just another source: if you import
or load something else before its fetch finishes, the late sample is ignored.

## What it does

**Pipeline** (all client-side, nothing is uploaded):

```
source frame
  └─ box downscale to work resolution
     └─ background key (border flood fill, or one colour)
        └─ filters: expand outlines · median · bilateral · Kuwahara · blur · sharpen · edge lines
           └─ keep thin lines (pre-sharpen)
              └─ downscale to the output size (5 methods)
                 └─ stylize: saturate · bands · hatch · dot screen · edge ink
                    └─ palette match + dither (14 methods)
                       └─ tonemap inks (riso/duotone)
                          └─ cleanup: hard alpha · remove strays · outline · scanlines · drop shadow · trim
```

- **Downscale methods:** K-centroid (flat colour blocks), nearest neighbour, box average,
  contrast-preserving, and Pixel Art Fixer (detects the pixel grid of AI-generated
  "pixel art", including its offset, on the original image and snaps to it; the
  output is never stretched past the grid it found, and an image without a clear
  grid falls back to K-centroid).
- **Dithering:** Bayer 2/4/8, blue noise (generated with void-and-cluster, toroidal so it
  tiles seamlessly), white noise, Floyd–Steinberg, false Floyd–Steinberg, Atkinson,
  Jarvis–Judice–Ninke, Stucki, Burkes, Sierra, Sierra Lite. Strength, serpentine scan,
  error-diffusion space (perceptual sRGB or linear light) and a "hue keep" weight
  (material detection) are adjustable.
- **Palettes:** 25 presets (PICO-8, Game Boy DMG/Pocket/Light, CGA, EGA, Sweetie 16,
  Endesga 32, DawnBringer 16/32, Vinik 24, Apollo, CRT phosphors, grey ramps…), automatic
  palette per image or shared across all frames (median cut + k-means), custom palettes,
  and import of `.hex`, `.gpl` and palette `.png` files. Imports keep the 64 most used
  colours, check the 64 MP image limit, and report invalid or empty files instead of
  silently ignoring them; when two imports overlap, the newest choice wins, and opening
  a project cancels a palette import still decoding. The palette editor always keeps at
  least one colour.
- **Batch and animation:** drop several files, a GIF (decoded frame by frame in Chromium
  browsers), a sprite sheet (grid cutting) or a video, scrub the strip, play it back,
  share one palette so nothing flickers. Paste and drop imports are ignored while a
  dialog is open, so they cannot change the batch behind it.
- **Frame editing:** reorder, duplicate, rename and delete frames; give one frame its own
  duration or apply it to the batch; turn on onion skin to see the neighbours while you
  retouch. See below.
- **Projects:** save the whole batch — source frames, per-frame timing, settings, fps,
  loop and selection — as one `.pixelfoundry.json`, and open it later in the same browser.
  Edits are also journaled to IndexedDB, so a crashed or closed tab offers the unsaved
  project on the next visit. Save/open are local; nothing is uploaded.
- **Video import:** pick a range, fps and frame cap, and sample evenly spaced frames from
  an `.mp4`/`.webm` the browser can decode. Long edges are capped at 1024 px and the
  total at 64 MP so a 4K clip cannot exhaust memory.
- **Export:** PNG at 1×–8×, sprite sheet (cell padding included), PNG sequence, or an
  **animated GIF** at the playback fps (indexed directly, so the scale is a whole-pixel
  zoom and the palette never drifts between frames). The GIF repeats only while **Loop**
  is on; turn it off to write a one-shot animation. A sheet can be a fixed grid or a
  **compact atlas** that trims transparent edges and shelf-packs the sprites. Either can
  come with **atlas JSON** for Phaser 3, TexturePacker/Aseprite or plain JS. An export
  snapshots names, durations, fps, loop state and pixels when it starts, so later edits
  cannot leak into the file being written.
- **Variations:** render a ZIP with several styles × colour counts × scales from one
  source frame, plus a `variations.json` manifest. The dialog previews the exact plan
  before spending time on conversion.
- **Off the main thread:** conversions run in a Web Worker, so a heavy setting on a
  3600 × 2700 source (9.5 s of work) blocks the page for ~18 ms instead of 9.5 s.
  Falls back to the main thread when `Worker` is unavailable.
- **Presets:** Clean Sprite, 3D Render, Isometric Retro, Repair AI pixel art, Painted look,
  Game Boy, dither-heavy "v1 look", plus your own saved ones. Shift-click a saved preset
  to delete it (with confirmation). If the browser refuses storage, presets still work
  for the current session and the app says so.
- **Styles:** 23 complete looks in the toolbar — NES Sprite, SNES Sprite, PICO-8 Toy,
  Game Boy Pocket, Arcade, 1-Bit Ink, Engraving, Blueprint, Riso Print, Cel Shade,
  Sticker, Amber Terminal, CGA DOS, GBA Sprite, Halftone, Newsprint, Pop Poster,
  Line Art, CRT Scanlines, Noir, Stained Glass, Pastel, Retro 32-bit. A style sets resolution,
  palette, dither, bands, hatching, inks, dot screens and outline together, because
  a look is not one slider. See below.
- **3D models:** load `.glb`/`.gltf`/`.obj`/`.stl`, orbit the model, pick a camera
  preset, a light preset and a backdrop, then the live render feeds the same pixel
  pipeline. Scene presets save the camera, light, backdrop, shadow, render size and
  Retro 32-bit. See below.
- **Retro 32-bit:** a *15-bit colour* palette mode and the console's own 4×4 dither turn
  any image into 32-bit console colour; *Retro 32-bit* in the 3D panel renders models the way
  the console drew them. See below.
- **Audio:** pixelate a sound or a video's soundtrack (fewer bits, lower sample rate) or
  put it through a weak AM radio (hiss, fading, dropouts, crackle), then download a WAV.
  See below.
- **Language:** the app UI, dialogs, tooltips, filter labels, zoom readout, import
  progress and app-generated notices/errors switch between English and Português (BR),
  and the choice is remembered. The CLI and its output stay in English.
- **Dialogs and announcements:** focus moves into a dialog and returns to its opener;
  Tab/Shift+Tab stay inside it, Escape closes it, and global shortcuts pause while it is
  open. Errors are announced as assertive alerts, while progress and success stay polite.
  Icon-only toolbar buttons expose localized names, not just a symbol.
- **Command line:** the app writes the exact `node cli.mjs …` command for the current
  settings, and can download them as JSON.

## 3D models

A small three.js scene sits in front of the pipeline, so the shot you are looking at *is*
the source frame:

```
GLB / GLTF / OBJ / STL
  └─ normalize to a 2-unit bounding sphere, centred on the origin
     └─ lights (studio · sunset · neon · soft · flat) + transparent or solid backdrop
        └─ orbit / camera preset (3/4, front, side, iso, top, low) → WebGL render
           └─ RGBA pixels → the normal pipeline (downscale → palette → dither → cleanup)
```

- **Camera:** drag to orbit, wheel to zoom, right-drag or shift-drag to pan, `F` or the
  *Fit* button to reframe. Six presets, plus a dolly multiplier.
- **Turntable:** *8 views → strip* renders the model from eight angles with a pinned
  palette, so the sprite sheet animates without colour flicker. Captured views become the
  image batch when you leave 3D, so you can retune or export the strip. Renaming, retiming
  or reordering captured views in 3D updates the parked batch too, so those edits survive
  leaving 3D or saving. Clip sampling and *Add this view* respect the project's 600-frame
  and 64 MP limits, and adding a view, turntable or clip asks before replacing an
  unsaved image batch.
  Saving the project while 3D is open stores the parked image batch (or
  the captured views), never the transient live preview; the autosave journal follows the
  same rule, so the parked batch stays recoverable while you work with a model. Loading a
  transparent model skips background removal for 3D conversion and export only; a parked
  image batch keeps its own setting. Capturing views (including *Add this view*) switches
  those pre-cut frames to "background removal off" because the render already carries
  alpha. Disabling live rendering freezes the preview; an explicit view preset, light,
  backdrop or size change still reconverts that one shot. Changing the automatic palette
  through a style, a settings preset or undo drops the old 3D palette pin before
  reconverting.
- **Animation:** if the file has clips (GLB/GLTF), pick one and sample N evenly spaced
  poses into frames — a walk cycle becomes an 8-frame sheet.
- **Switching models:** choosing another model while one is still parsing discards the
  older load, so a slow earlier choice cannot replace the model you picked last. Leaving
  3D also cancels a pending load.
- **Backdrop:** *transparent* gives pre-cut sprites (background removal is skipped);
  *solid* + *ground shadow* gives a scene you can key out with the normal colour key.
- **Render size:** 256 / 512 / 1024 px; the pipeline then downscales to your pixel size,
  so a 512 px render at 96 px output keeps clean edges and K-centroid flat blocks.
- **Scene presets:** save the current camera angles, light, backdrop, shadow, render
  size and Retro 32-bit under a name, then reapply it in one click. Presets saved before
  Retro 32-bit existed load with it off. Up to 30 live in `localStorage`; the
  selector returns to *Custom* as soon as you orbit or change a control. Deleting asks
  for confirmation, and if storage is unavailable the change is kept for the session
  with a warning (invalid names, cameras and the 30-preset limit also have clear,
  localized messages).

### Retro 32-bit

Two parts, because the look of the 32-bit consoles comes from two places.

**Colour, for any image.** The console drew into a 15-bit framebuffer and dithered
every shaded polygon with one fixed table. The *15-bit colour* palette mode
(`--palette rgb15`) drops each channel to 5 bits instead of searching a palette, and
the *Console 4×4* dither (`--dither psx`) is the GPU's own table from
[psx-spx](https://psx-spx.consoledev.net/graphicsprocessingunitgpu/): add the offset
for the pixel's place in its 4×4 block, clamp to 0–255, drop the low 3 bits. The other
dithers work in this mode too, in 5-bit steps. The `ps1` style puts it together at
320 px; `tools/test-dither.mjs` checks the result against that rule value by value.

**Geometry, for 3D models.** *Retro 32-bit* in the 3D panel swaps each mesh's material
for one that renders the way the console did:

- the frame renders at 240 lines (or 192, 160, 120), with no anti-aliasing;
- *vertex wobble*: vertex positions snap to that pixel grid, so they jump from
  pixel to pixel as the model moves;
- *texture warp*: textures are interpolated in screen space instead of
  perspective-correct, so they bend along polygon diagonals;
- light is computed once per vertex and interpolated (Gouraud), from the light
  preset's lamps and sky colours;
- textures are sampled nearest-neighbour, without mipmaps;
- *texture size* redraws each colour map at 256, 128 (the default), 64 or 32
  texels on its longer side, so the texels show as blocks, as they did with the
  console's 1 MB of video memory; *Original* keeps the file's own resolution;
- optional *fog* fades the far side of the model to the backdrop colour (black on a
  transparent backdrop), like the depth cueing PS1 games used.

Turning the mode on also applies the `ps1` style, so the render gets the 15-bit colour
and the console's dither too; `Ctrl+Z` takes the style back. The original materials
are kept and return when the mode is off. Animations, turntables and captured views
work as usual, and the wobble shows best in a turntable or a sampled clip. Retro 32-bit
ignores the materials' metalness, roughness, normal maps and reflections, as the
console had none of them, and it has no specular highlights.

three.js (0.169) is vendored under `vendor/three/` and imported lazily: the image
workflow never downloads it. Supported: `.glb` (recommended, self-contained), `.gltf`
with embedded buffers, `.obj` (geometry only, no `.mtl`), `.stl` (binary and ASCII).
Materials, vertex colours, skinning and morph targets come through the glTF loaders as
usual. If WebGL cannot start, a notice names the browser error instead of leaving the
panel silently empty. Corrupt or unsupported model files report a localized message
rather than the loader's raw exception; the detail stays in the console.

## Projects and frames

### Save and open

**Save…** (or `Ctrl+S`) writes a `.pixelfoundry.json` with the settings, fps, loop flag,
selected frame and every source frame as a base64 PNG. **Open project…** (or
`Ctrl+Shift+O`, or drop a `*.pixelfoundry.json` on the stage) validates the file before
allocating canvases:

- format marker `pixelfoundry-project`, version 1;
- projects saved before the rename (`.pixelmill.json`, marker `pixelmill-project`)
  still open, so old batches are not lost;
- files over 112 MB are rejected before being read; a project may carry at most
  600 frames, 96 MB of encoded PNG and 64 MP once decoded;
- every frame must start with the PNG signature and a valid IHDR; its
  width × height is charged against the 64 MP budget before the browser decodes it;
- malformed names and durations are normalised instead of trusted.

Saving applies the same 96 MB encoded and 64 MP decoded caps before writing the
download, so PixelFoundry cannot produce a project file it would later refuse to open.
Each rejection names the problem (invalid JSON, not a PixelFoundry project, newer version,
bad frame or image, encoded or pixel limit) and carries a stable code, so the browser
UI can show it in the selected language.
A save snapshots the batch before encoding; edits made while a large save runs stay dirty
and are written by the next autosave instead of being silently marked as saved.

The header title gets a `•` while the project is dirty; saving or opening clears it, and
opening a project or replacing an unsaved batch with new images asks first. Opening also
cancels an image import that is still decoding, and resets the settings undo history, so
`Ctrl+Z` cannot cross projects. If two projects are opened close together, the newest
choice wins and the older decode is discarded; if the batch changes while a project is
decoding, the replacement confirmation is shown again. Projects are local files — there
is no cloud sync.

Edits are journaled to IndexedDB 2.5 s after the last change (source frames, per-frame
timing, settings, fps, loop and selection; previews and undo history are not stored).
In 3D the journal stores the parked image batch or captured views, never the transient live
render.
After a reload or crash, **Recover unsaved project?** offers the snapshot with its time and
frame count; **Recover** keeps the dialog open with its actions disabled while decoding,
then restores the batch and keeps the dirty marker. Closing the dialog cancels recovery;
**Discard** deletes the journal. The prompt only appears if the app is still untouched: if
an import, project open, 3D switch or dialog is already underway while IndexedDB loads, the
journal is kept for the next visit instead of covering that work. The journal is cleared by
a manual save, by opening another project, by replacing the batch with an image or video
import, or by discarding, and is skipped when the batch would exceed the same 96 MB encoded
limit as a project file.
If the browser blocks or runs out of IndexedDB space, a one-time warning says to save
manually. Browser site-data clearing also removes the journal.

### Frame editing

The filmstrip is the timeline, and the selected frame is the one the pipeline sees:

- `←` / `→` move the selected frame; **Duplicate**, **Rename** and **Delete**
  (`Shift+Delete`) act on it; **+ Add…** appends images. Duplicate refuses at the
  600-frame or 64 MP project cap instead of creating a batch that cannot be saved.
- Imports are cancellable. Cancelling a replacement or an append keeps the batch
  exactly as it was and discards files decoded before the cancel.
- A replacement asks again if the batch changes while the files decode. Appends are checked
  against the live batch's remaining 600-frame and 64 MP budget before landing, so a slow
  import cannot overwrite newer edits or push the batch past either cap.
- Importing while 3D is open asks against the parked batch before leaving the model panel;
  cancelling keeps the camera panel and its captured views. Dropping a file that is not a
  supported image also leaves 3D untouched instead of switching modes for nothing.
- Starting a model load cancels an in-flight image import, and starting an image import
  cancels a pending model load; frames from the two source modes never mix. Opening a
  project or a video import also cancels pending source work before it can touch the batch.
- The millisecond field overrides that frame's duration in playback, GIFs and atlas metadata; leave it empty to
  use the global fps. **All** applies the value to every frame (or restores the global fps
  when empty).
- The timeline shows the cycle length with millisecond rounding. The GIF export dialog
  reports the encoded duration, including the minimum delay and centisecond rounding.
- **Onion** (`O`) overlays 0–3 frames before and after at adjustable opacity. It is a
  preview aid only and never reaches the exported pixels.
- **Cut sprite sheet…** splits the selected frame into columns × rows in the image batch;
  it is disabled while a transient 3D preview is shown. A grid that would produce zero-size
  cells or push the batch past 600 frames is rejected without touching it.
- Edits are cached per frame, so moving or renaming a frame does not trigger a full
  reconversion of the batch.

### Video import

**Import video…** asks for a start/end range, fps and frame cap, then seeks evenly spaced
frames through an offscreen `<video>` and copies each one into its own source frame.
Times land in the middle of each slice, so a clip that fades in at 0 s does not make the
first sprite black. When the frame cap trims the sample count, the playback fps is
lowered to the real sample rate (120 frames over a 60 s trim play at 2 fps), so the
imported strip keeps the clip's duration instead of racing through it.

Limits are enforced in `js/video-import.js` and previewed in the dialog before anything is
sampled: 600 frames, 1–60 fps, a 1024 px long edge and 64 MP total. A 4K clip is
downscaled on import; the pixel-size setting still decides the final sprite resolution.
Invalid ranges and unusable video sizes are reported in the selected language, before any
frame is sampled. Importing replaces the current batch, and asks first when the batch is not empty. Cancel, Escape, the close button and a backdrop click all stop sampling and
keep the current batch; a late seek from an abandoned dialog cannot close a newer dialog.
Codec
support is the browser's (H.264/VP8/VP9 in Chromium, plus whatever the platform ships);
audio is ignored.

## Audio

**Audio…** in the Source panel opens a sound, or the soundtrack of a video, in a dialog
of its own. Two effects run on it, in this order:

```
source sound
  └─ weak radio: AM band · fading · dropouts · hiss · crackle · overdriven detector
     └─ bitcrusher: bits per sample · sample-and-hold rate
        └─ dry / wet mix → WAV
```

- **Pixelated audio:** *Bits* (1–16) rounds every sample to 2^bits levels, the sound's
  version of fewer colours; *Sample rate* holds each sample for longer, the version of
  bigger pixels. There is no anti-alias filter, so the aliasing whine stays in.
- **Weak radio:** *Radio signal* runs from 1 (clean) to 0 (almost lost). The *AM radio
  band* keeps about 100 Hz–5 kHz and narrows toward a telephone as the signal falls.
  Below 1, the level fades in slow swells about 1.5 s apart, short dropouts cut in, hiss
  rises where the signal fades, crackle pops, and the detector starts to clip. The band
  filters the hiss and crackle too, as a receiver's audio stage does, and the result is
  mono (AM broadcast is); without the band, stereo stays stereo.
- **Any level:** the chain works on the sound lifted to a fixed peak and returns it at
  the source's level, so a quiet soundtrack gets the same bits, hiss and crackle relative
  to its programme as a loud one, instead of vanishing under the noise or into silence at
  8 bits. The detector's overdrive changes the tone, not the loudness.
- **Presets:** Clean, 8-bit console, Lo-fi crunch, AM radio, Weak signal, Almost lost.
- **Play original / Play result** to compare, **Download WAV** to keep it (16-bit PCM).
  The noise is seeded, so the same file and settings always give the same WAV. The
  settings are remembered between visits.
- **Off the main thread:** the radio chain costs about 0.6 s per minute of stereo, so
  it runs in a worker; the page stays responsive while a long file processes. Moving a
  slider while the result plays restarts it once with the new settings.

The app decodes whatever the browser decodes (MP3, AAC, Ogg, WAV, and the sound of
MP4/WebM videos in Chromium browsers) and takes up to 10 minutes. A WAV keeps its own
samples and sample rate; other formats come back at the browser's output rate (often
48 kHz), because the browser resamples them and does not report the original. The CLI
runs the same code on PCM WAV:

```bash
node cli.mjs --audio voice.wav voice-radio.wav --audio-preset weak
node cli.mjs --audio loop.wav loop-8bit.wav --audio-bits 8 --audio-rate 11025 --no-audio-band
node cli.mjs --list-audio-presets
```

## Styles

Presets nudge knobs; styles change the visual language. Each one is a settings
patch in `js/styles.js` plus seven passes in `js/stylize.js`:

| pass | what it does |
| --- | --- |
| `posterize` | flattens shading into *n* bands. Steps are taken on luminance and colour is scaled to follow, so bands appear without the hue drifting |
| `hatch` | diagonal engraving lines whose density follows shadow depth |
| `halftone` | rotated dot screen: dot radius follows darkness, so shadow is a bigger dot. Print, not ordered dither |
| `scanlines` | darkens every other row — CRT |
| `inklines` | Sobel edges only, on transparent ground: a drawing instead of a shaded sprite |
| `tonemap` | maps luminance onto 2–4 inks (riso print, duotone) |
| `shadow` | offsets a silhouette behind the sprite, for stickers |

| style | look |
| --- | --- |
| `nes` | 48 px, 8 colours, 4 flat bands, hard black outline |
| `snes` | 64 px, 16 colours, 6 bands, light Bayer |
| `pico` | 64 px, fixed PICO-8 set, 4 bands, no dither |
| `gbp` | 96 px, 4 greens, ordered dither |
| `arcade` | 80 px, punched-up chroma, heavy Floyd–Steinberg |
| `ink` | 96 px, two inks, hard luminance threshold |
| `etch` | 128 px, sepia inks, etched hatching |
| `blueprint` | 128 px, blue print inks, hatched shadows |
| `riso` | 112 px, two riso inks, screen-print dither |
| `cel` | 128 px, three flat bands, crisp edges |
| `sticker` | 96 px, flat bands, outline and drop shadow |
| `amber` | 96 px, amber phosphor, ordered dither |
| `cga` | 80 px, the 16 CGA colours, heavy Bayer 4×4 |
| `gba` | 112 px, 32 colours, 5 bands, thin dark outline |
| `dots` | 112 px, 8 colours, a rotated dot screen instead of dither |
| `newsprint` | 96 px, two inks and a hard ordered screen, like a printed page |
| `pop` | 96 px, three flat inks — poster, not shading |
| `lineart` | 128 px, edge ink only: a drawing, not a shaded sprite |
| `crt` | 96 px, phosphor bands with scanlines every other row |
| `noir` | 112 px, black and white, 4 bands and hatching |
| `glass` | 128 px, saturated panels closed by an inner lead line |
| `pastel` | 112 px, soft Sweetie-16 palette with wide bands |
| `ps1` | 320 px, 15-bit colour with the console's own 4×4 dither |

```bash
node cli.mjs --list-styles
node cli.mjs photo.png --style ink --out ink.png
node cli.mjs photo.png --sweep "style=nes,pico,ink,riso" --json   # compare looks
```

A style is the whole look: it owns resolution, palette and dither, so a flag like
`--size` placed *after* `--style` refines it, while `--sweep style=…` starts each
variant from defaults instead of inheriting another style's leftovers.

In the app the style picker sits in the toolbar; in Blender the panel has a **Style**
dropdown, and the style also wins over the panel's size/palette fields rather than
being silently overridden by them.

## CLI

```bash
node cli.mjs in.png out.png --size 128 --palette auto --colors 16 --dither fs
node cli.mjs frames/*.png --out-dir sprites --settings pixelfoundry-settings.json --upscale 4
node cli.mjs frames/*.png --sheet 8 --preset render-3d --json       # one line back
node cli.mjs in.png --sweep "size=32,64,128" --sweep "palette=auto16,pico8" --json
node cli.mjs in.png --posterize 3 --hatch 0.6 --tonemap 1b1b3a,ff4f6e --out stylised.png
node cli.mjs --list-palettes
node cli.mjs --help
```

Flags cover the whole pipeline:

| group | flags |
| --- | --- |
| pixels | `--size --scale --work-scale --palette --colors --palette-file --palette-colors --dither --strength --dither-space --no-serpentine --hue-keep --keep-thin` |
| filters | `--expand-outline --median --kuwahara --bilateral --blur --sharpen --edges` |
| style passes | `--saturate --posterize --posterize-bias --hatch --hatch-period --hatch-contour --halftone --halftone-angle --halftone-bleach --inklines --scanlines --tonemap --drop-shadow --drop-shadow-strength --drop-shadow-color` |
| cutout/cleanup | `--bg-key --bg-color --bg-tolerance --bg-edge --bg-softness --outline --outline-inside --no-outline --clean-strays --no-hard-alpha --trim` |
| output | `--out --out-dir --upscale --sheet --sheet-out --pad --atlas --atlas-out --atlas-tag --fps --json --quiet` |
| folders | `--batch <dir> --ext png,jpg --flat` |
| recipes | `--preset --style --settings --sweep --list-palettes --list-presets --list-styles` |

Every one of them is emitted by the app's *Command line…* dialog, and the printed
command reproduces the preview exactly (checked for all 23 styles, every toolbar
preset and the cutout, alpha, serpentine and outline-growth settings).

### What the CLI can read

The app reads whatever the browser reads; the CLI has to bring its own decoders,
and it has three: **PNG, JPEG and BMP**, all written here, no dependencies.

```bash
node cli.mjs photo.jpg --size 96 --preset clean-sprite --out sprite.png --json
node cli.mjs --batch renders/ --out-dir sprites/ --json        # png, jpg/jpeg and bmp
```

- JPEG is baseline sequential (SOF0/SOF1), 8-bit, grayscale / YCbCr / RGB / CMYK,
  any chroma subsampling, restart intervals, and EXIF orientation (a phone photo
  taken sideways comes out upright). Chroma upsampling uses the same 3:1 triangle
  filter as the browsers, so the decode matches Chrome to within a couple of
  levels per channel — that is what `tools/test-images.mjs` checks against
  Chrome's own decode of the same bytes.
- BMP is uncompressed, 1/4/8/16/24/32-bit, bottom-up or top-down, with palettes.
- Progressive JPEG, RLE bitmaps, 12-bit JPEG, WebP, GIF, TIFF and EXR are named in
  the error instead of being half-read: *"shot.webp: WEBP is not decoded by the
  CLI (PNG, JPEG and BMP are); the web app reads anything the browser does, or
  re-save it as PNG"* — exit code `4`, like every other unreadable input.

### A folder in, a folder out

Blender drops sixteen renders into a folder and the filenames are whatever the
scene produced. `--batch` converts the whole tree in one call, keeps the tree, and
gets the order right (`view_9` before `view_10` — a plain sort does not):

```bash
node cli.mjs --batch renders/ --out-dir sprites/ --preset render-3d --sheet 4 --json
#   renders/turntable/view_1.png  -> sprites/turntable/view_1.png
#   renders/clips/walk/frame_9.png -> sprites/clips/walk/frame_9.png
```

- Subfolders are walked recursively; `--ext png,jpg` narrows the walk (default
  `png,jpg,jpeg,bmp`, the formats the CLI decodes), and everything else is skipped —
  a folder of PNG and JPEG renders converts in one call.
- Output keeps the relative path, so two `view_1.png` from different scenes do
  not overwrite each other. `--flat` collapses them into one folder by base name.
  Output files (including sheets and atlases) are published atomically, so a reader
  sees either the old complete file or the new one, never a partial write.
- A folder with nothing to convert exits `2` with the extensions it looked for.
- `--sheet` still works: frames are laid out in the same natural order.
- For an ongoing render/export folder, add `--watch`; each new or changed image is
  converted after a short debounce, new subfolders are picked up automatically, deleting
  a whole folder removes the corresponding outputs too, and output under the input tree is ignored. PNGs
  are published atomically so readers never see partial results. Each source must remain
  unchanged briefly before conversion; tune with `--watch-stable 500`. Press
  Ctrl+C to stop. Watch attaches before processing existing files, so initial
  renders also wait until stable instead of being decoded while Blender is writing.
  Use `--watch-delay 800` for slower network drives, or `--watch-jobs 4` to limit
  parallel file-stability checks on slow storage (default
  16; valid range 1–128). Transient filesystem errors are retried up to five times
  with exponential backoff; invalid image data is reported without retrying.
  To keep an animation sheet and atlas synchronized with a shared palette, add `--sheet 8`
  and optionally `--atlas phaser`; the sheet is regenerated as frames arrive or
  disappear. Without `--sheet`, watch mode converts images independently.

```bash
node cli.mjs --batch renders/ --out-dir sprites/ --watch --preset render-3d
```

In the app, dropping a **folder** on the stage now works too — it is walked
recursively (drag-and-drop only ever hands over the directory entry), frames are
sorted naturally, and each frame is labelled with the folder it came from
(`sub/view_1.png`) so a batch of renders stays readable. The *Open folder…*
button uses the browser's directory picker for the same result.

### Hatching that follows the form

A fixed diagonal hatch is a mechanical texture: it runs the same way across a
sphere and a flat wall, so the form disappears. `--hatch-contour` (app: *Hatch
direction ▸ Follow form*) takes the angle per pixel from the luminance gradient —
+90°, i.e. along the level sets — snapped to 0/45/90/135° so the line work stays
coherent instead of noisy, with the diagonal kept where the surface is flat:

| flag | what it does |
| --- | --- |
| `--hatch <0..1>` | hatch strength |
| `--hatch-period <px>` | line spacing (2–6) |
| `--hatch-contour` | engrave along the form instead of a fixed diagonal |

It is what `etch`, `blueprint` and `noir` use now. The dots of the halftone screen,
by contrast, are deliberately left on one angle: I tried one screen per tone band
(the process-print rosette) and at sprite sizes it lost tone control and turned
mushy, so it is not in the build.

## Sheets, padding and atlases

In **Export → Sprite sheet**, select an atlas format to name multiple animations.
Enter one range per line, e.g. `Idle: 1-4` and `Run: 5-8`. Both ends are included.
Names must be unique. The ranges apply to this export only. Leave them blank for
the existing single-animation defaults. The three JSON formats write named ranges
to `meta.frameTags` using zero-based indices. For variable timing read `duration`
on each frame in milliseconds; Phaser consumers may need to apply this field
explicitly. The cycle total reflects whole milliseconds in atlases and the
GIF encoder's 10 ms steps with a minimum of 20 ms per frame.

A sheet is a grid of equal cells, and every cell is the size of the largest frame
plus `--pad`, centred. So no frame touches its neighbour (no bleeding when the
engine scales the sheet) and a sprite never changes size between cells. With
`--pack-compact` the grid is replaced by a trimmed shelf packer.

```bash
node cli.mjs frames/*.png --out-dir sprites --sheet 4 --pad 2 \
  --atlas texturepacker --atlas-tag walk --fps 12 --json
```

`--atlas` writes metadata next to the sheet, in the dialect the engine wants:

| format | shape |
| --- | --- |
| `json` | `{meta:{sheet,cell,frames,fps},frames:[{name,index,frame,pivot,duration}]}` |
| `phaser` | Phaser 3 hash: `{frames:{name:{frame,spriteSourceSize,sourceSize,pivot}},meta:{…,frameTags}}` |
| `texturepacker` | TexturePacker/Aseprite array: `{frames:[{filename,frame,…}],meta:{…,frameTags}}` |

```json
{"frames":{"frame_000":{"frame":{"x":1,"y":1,"w":64,"h":64},"rotated":false,
  "trimmed":false,"spriteSourceSize":{"x":0,"y":0,"w":64,"h":64},
  "sourceSize":{"w":64,"h":64},"pivot":{"x":0.5,"y":0.5}}},
 "meta":{"app":"PixelFoundry","image":"fox_Walk_sheet.png","size":{"w":198,"h":66},
  "cell":{"w":64,"h":64},"columns":3,"rows":1,"padding":2,"frames":3,"fps":10,
  "frameTags":[{"name":"Walk","from":0,"to":2,"direction":"forward"}]}}
```

The same geometry lives in `js/atlas.js` and is used by the app's export dialog
(*Cell padding* + *Atlas JSON*), by the CLI and by the add-on, so the JSON always
describes the pixels that were actually written. Padding scales with `--upscale`:
`--pad 2 --upscale 4` leaves an 8 px gap. `tools/test-atlas.mjs` proves it — it
converts four white 4×4 tiles, then checks that every atlas rect covers opaque
pixels and that the gaps are fully transparent.

![padded sheet, one cell outlined](demo/atlas-padded.png)

### Compact packing

`--pack-compact` (CLI) or **Packing → Compact (trim + pack)** (export dialog) removes
fully transparent borders from every frame, then shelf-packs the trimmed rectangles
into the smallest sheet that fits `--max-width` (64–8192 px, default 2048). Frames are
sorted tallest-first with a stable index tie-break, so the same batch always produces
the same layout. A fully transparent frame still gets a 1×1 slot.

```bash
node cli.mjs frames/*.png --out-dir sprites --sheet-out walk.png \
  --pack-compact --max-width 2048 --pad 2 --atlas phaser --atlas-tag walk
```

The metadata carries the trim rectangle, so engines can restore the original anchor:

```json
{"frame":{"x":0,"y":0,"w":38,"h":52},"trimmed":true,
 "spriteSourceSize":{"x":4,"y":6,"w":38,"h":52},
 "sourceSize":{"w":48,"h":64}}
```

The sheet's `meta.packed` is `true`, `columns`/`rows`/`cell` are zero, and every
placement is an explicit rect. It is a packer, not an optimizer: frames are never
rotated, and a frame wider than `max-width` is refused instead of being silently
cropped or scaled. `tools/test-atlas.mjs` checks non-overlap, trim geometry, max-width,
determinism and the three metadata dialects; the CLI end-to-end test also decodes the
written PNG and probes its pixels.

## Variations in the app

The preview gallery shows a thumbnail per style and palette combination.
Each caption lists all requested scales. The ZIP includes each scale separately
and uses the same image captured when the dialog opened.

**Variations…** in the toolbar renders one PNG per style × palette count × scale and
packs the results into a ZIP with a manifest. It is meant for picking a look quickly:
choose the styles, the colour counts (4/8/16/32) and the scales (1×/2×/4×/8×), read the
plan note, then **Generate ZIP**. A fixed-palette style (PICO-8, Game Boy, ink…) ignores
the colour-count boxes — it contributes one entry per scale, because more colours would
not change its palette.

The plan is capped at 32 files. The manifest is `variations.json`:

```json
{"app":"PixelFoundry","format":"pixelmill-variations","version":1,
 "source":"fox.glb","fps":12,"count":4,
 "variants":[{"file":"nes_8c_1x.png","style":"nes","styleName":"NES Sprite",
              "colors":8,"scale":1,"targetPx":48,"dither":"bayer4","palette":"auto"}]}
```

The ZIP writer is in `js/zip.js`: store-only entries, CRC-32, UTF-8 names, and an
entry/size cap so a bad plan cannot build an unbounded file in memory. Failures carry
stable codes (`PIXELMILL_ZIP_*`), so the UI names the offending entry and the 32 MB /
128 MB limit in the selected language. Variations run in the app; the CLI's `--sweep`
remains the scriptable equivalent for one axis at a time.

## Blender add-on (3D first)

Blender renders, PixelFoundry converts. It is the shortest path from a `.glb` to a
sprite sheet, and it gives you a real renderer: orthographic camera, materials,
EEVEE/Cycles, supersampled frames — instead of a WebGL approximation.

```bash
# install (Blender 5.x, one click): npm run pack:install  → then enable PixelFoundry
# install (any version):  Edit ▸ Preferences ▸ Add-ons ▸ Install from Disk… ▸ addon/pixelfoundry_addon.py
# GUI:     3D Viewport ▸ Sidebar (N) ▸ PixelFoundry
# agent:   node addon/pixelfoundry.mjs --model fox.glb --views 8 --size 96 --json
```

`npm run pack` builds `dist/pixelfoundry-1.0.0.zip`, a real Blender **extension**:
`__init__.py` + `blender_manifest.toml` + the pixel engine it needs
(`cli.mjs` and the `js/` modules it imports). The zip carries its own engine, so
installing the extension is the whole install — the only other requirement is
Node.js on `PATH`. `npm run pack:install` validates the manifest, installs into a
local repo and confirms Blender lists it; `npm run test:extension` then enables
the *installed* package, imports the fox, renders a turntable and checks the sheet
and atlas on disk. Blender 4.2–4.4 users install `addon/pixelfoundry_addon.py`
directly from disk instead (same code, legacy layout).

`addon/pixelfoundry.mjs` is a thin launcher: it finds Blender, runs the add-on
headless and prints **one line** of JSON — no screenshots, no image bytes in the
context, one call per batch:

```json
{"ok":true,"frames":8,"sheet":"…/fox_sheet.png","sheetSize":[384,192],
 "pixelSize":[96,96],"colors":23,"ms":5400,"status":"ok"}
```

What the add-on does:

- **Turntable:** 4/8/16/32 views around Z (or pitch around X), one shared
  orthographic framing computed from every view, so no frame is cropped and the
  sprite never "breathes" between angles.
- **Animation:** pick any action from the file (GLB clips arrive as actions),
  sample N poses evenly, with the bounding box unioned across the clip — feet
  stay on the same ground line.
- **Every clip at once:** `--clips all` (or `Walk,Run`) renders one sheet per
  clip in a single call, all three from **one shared camera fit** taken from the
  union of every clip's poses. Without it each sheet gets its own zoom, so the
  sprite changes size the moment the game switches clip. Measured on the fox: the
  same idle clip renders 6% smaller once the fit has to cover the widest clip in
  the set.
- **Lighting:** a three-sun rig parented to the camera, so every view is lit
  identically; turn it off to use the scene's own lights, or use `--fixed-lights`
  for a physical turntable look.
- **Render:** EEVEE (default), Workbench (fastest, flat albedo from textures) or
  Cycles; transparent film, `Standard` view transform so pixel colours are the
  materials' colours; renders at 512 px and lets the pipeline downscale.
- **Pixels:** the same engine as the app — palette, dither, median, outline,
  sheet assembly — applied to all frames with one shared palette.

| flag | meaning |
|---|---|
| `--model <file>` | `.glb` `.gltf` `.obj` `.stl` `.fbx` |
| `--views <n>` / `--axis Z\|X` / `--elevation <deg>` / `--azimuth <deg>` | turntable |
| `--clip <name>` / `--frames <n>` / `--loop` / `--no-loop` | animation sampling |
| `--clips all` / `--clips Walk,Run` | one sheet per clip, shared framing, one call |
| `--engine EEVEE\|WORKBENCH\|CYCLES` / `--samples <n>` | renderer |
| `--ortho` / `--persp` / `--margin <0..0.6>` / `--render-px <n>` | framing |
| `--size <px>` / `--palette <id>` / `--colors <n>` / `--dither <id>` | pixels |
| `--sweep "size=32,64,128"` | variations of the rendered frame |
| `--preset <id>` / `--median <0-4>` / `--outline <hex>` / `--cols <n>` | look |
| `--sweep <k=v1,v2>` | pixel variations (repeatable, cross product) |
| `--variant-frame <n>` / `--variant-cols <n>` / `--variant-native` | variation sheet |
| `--pad <px>` / `--atlas <format>` / `--atlas-tag <name>` / `--fps <n>` | sheet + atlas |
| `--out <dir>` / `--name <prefix>` / `--json` | output |

Exit code is `0` on success, `1` when the report says `ok:false`, `4` when
Blender is missing — so a script can branch without parsing prose.

### Every clip in one call

```bash
node addon/pixelfoundry.mjs --model fox.glb --clips all --frames 6 --size 96 --cols 6 --json
```

```json
{"ok":true,"clips":3,"frames":18,"sharedFraming":true,"outDir":"…/pixelfoundry",
 "items":[{"clip":"Run","frames":6,"sheet":"fox_Run_sheet.png","sheetSize":[576,96],"colors":21},
          {"clip":"Survey","frames":6,"sheet":"fox_Survey_sheet.png","sheetSize":[576,96],"colors":22},
          {"clip":"Walk","frames":6,"sheet":"fox_Walk_sheet.png","sheetSize":[576,96],"colors":20}],
 "ms":8662,"status":"ok"}
```

572 bytes for a whole character, no paths repeated, no image bytes. In the panel
it is the **One sheet per clip** checkbox plus the *All clips* button, and the
report is flat (`sheet`, `colors`, `frames`) when only one clip was asked for,
so existing scripts keep working.

![three fox clips in one call](demo/blender-fox-clips.png)

### Variations

The Blender render is the expensive half; the pixel step costs 10-60 ms. So the
add-on renders **once** and can pixelate that frame as many ways as you like:

```bash
node addon/pixelfoundry.mjs --model fox.glb --views 1 --azimuth 270   --sweep "size=32,48,64,96" --sweep "dither=none,fs" --variant-cols 2 --json
```

- `--sweep key=v1,v2` is repeatable and multiplies: 4 sizes × 2 dithers = 8
  variants from a single render (cap: 64 variants).
- Keys: `size`, `palette` (`auto`, `auto16`, `pico8`, …), `colors`, `dither`,
  `strength`, `scale`, `median`, `kuwahara`, `hue-keep`, `outline` (`on`/`off`/hex).
- One `--sweep` may hold several axes joined by `;`
  (`"size=32,64;dither=none,fs"`) — that is the syntax the panel field uses.
- Bad input is caught before rendering: a typo like `--sweep size=x` exits `2`
  with `size wants a number, got "x"`.
- The sheet is one **row per value of the first sweep** and one **column per value
  of the last**, so `size` × `dither` reads as sizes down the side. The whole sheet gets one
  whole-number zoom (max 6×) so sizes stay proportional — a 32 px variant is a
  third the width of a 96 px one — and `--variant-native` keeps it 1:1.
- Files are named after the parameters that produced them
  (`v03_size48_ditherfs.png`), and the JSON lists every cell — a 4-variant sweep
  is ~1.5 KB of output, no image bytes:

```json
{"variants":[{"index":3,"label":"size48_ditherfs","size":[48,48],"colors":23,
  "file":"…/v03_size48_ditherfs.png"}],
 "variantSheet":"…/variants.png","variantsDir":"…/variants"}
```

In the panel there is a **Variations** box with a sweep field and a *Sweep pixels*
button: it re-runs only the pixel step on the frames already rendered, so trying
ten looks costs ten palette passes, not ten renders.

## Language

The selector in the header switches the app between English and Português (BR) and stores
the choice in `localStorage` (`pixelmill.lang`). Static labels use `data-i18n` attributes;
dialogs built in JavaScript call `tr()` as they are created, and the export, video and
variation summaries rebuild from `tr()` when the language changes. Switching language
re-translates the page, open dialogs and their buttons, the status bar, the empty state and
the filter rows without reloading or losing the batch.

`js/i18n.js` holds the UI messages keyed by their English source string (`{ en, pt }`), with
`{placeholder}` interpolation. Adding a string means adding one entry and, for static
markup, a `data-i18n` attribute. `tools/test-i18n.mjs` checks that the dictionary has no
empty side, that both languages use the same placeholders, that lookups and persistence
work, and that an unsubscribe from the change listener stops delivery.

Scope is the browser app: the CLI, its `--help`, the Blender add-on and raw errors raised
inside pipeline modules keep the language they were written in. The app maps the
validation codes it exposes (export limits and atlases, video and variation plans,
scene presets, project files, unsupported 3D formats) to localized
text. The language choice does not change exported pixels or file names.

## Speed

The slow part of a conversion is the filter stack, and it used to cost a second
per filter on a 1.7 Mpx working image. Three of the filters now compute the same
numbers a different way — a sliding window for `blur`, tabulated weights for
`bilateral`, no clamping in the interior for `kuwahara` — measured on the same
1536×1152 image, best of three runs:

| filter | before | after | |
| --- | --- | --- | --- |
| `blur` r1 / r3 / r6 | 237 / 565 / 949 ms | 158 / 204 / 201 ms | 1.5× / 2.8× / **4.7×** |
| `bilateral` r2 / r3 | 1409 / 2583 ms | 453 / 927 ms | **3.1× / 2.8×** |
| `sharpen` | 332 ms | 196 ms | 1.7× |
| `kuwahara` r2 / r4 | 514 / 1103 ms | 387 / 1011 ms | 1.3× / 1.1× |
| `median` r1 / r2 | 739 / 3187 ms | 728 / 3198 ms | 1.0× (fixed instead) |

A box blur is O(1) per pixel per axis instead of O(radius), which is why the win
grows with the radius; `bilateral` skips `Math.exp` for a table lookup; `kuwahara`
keeps its per-sample reads because two rewrites that traded arithmetic for extra
memory (row-sum ring buffer, precomputed luminance planes) measured *slower*, and
are not in the tree.

`tools/test-filters.mjs` holds naive reference implementations of all five
filters and demands byte equality — including the interior fast paths, where a
mistake would be invisible at a glance. Run it after touching `js/filters.js`.

One real bug came out of writing those references: `median` clipped its window
*range* at the image border while still reading the middle slot of a full window,
so border pixels read a stale neighbour instead of a median (visibly dark pixels
along the top and left edge). It now clamps each sample, like every other filter.

## Honest gaps

- The CLI decodes PNG, JPEG and BMP. WebP, GIF, TIFF, EXR and progressive JPEG are
  rejected by name in the error, not guessed at; the app in a browser reads them
  all, because the browser does.
- The JPEG reader handles the baseline sequential profile, which is what cameras,
  renderers and canvas exports write. Arithmetic-coded and 12-bit JPEGs do not
  exist in practice any more and are refused.

- **No neural background removal.** The original ships seven matte models (U2-Net etc.).
  Here background removal is a colour-key cutout (border flood fill with tolerance, edge
  shrink/grow, feather), which is excellent for renders and sprites on flat backdrops and
  poor for busy photographic backgrounds. The fill follows a backdrop that changes colour:
  it reads the border as runs of colour, groups them by colour, bridges the parts hidden
  by a subject, spreads each group over the frame with a Coons patch (so a studio
  gradient or a wall and a floor are reproduced) and stops at outlines. A radial
  vignette gets a curved fit to the border instead. When the fill would mostly stop in
  smooth colour rather than at an outline, as in a photo, it falls back to the
  single-colour key instead of cutting a ragged hole. `js/bgremove.js` is the place to drop in an
  ONNX matte model if you want one — the rest of the pipeline does not care.
- **No GPU acceleration and no macOS/Windows packaging**, and no export back to a 3D
  format — a model is a *source* here, not a destination. GIF writing is 256 colours with
  1-bit transparency, as the format is. Folder mode supports incremental updates
  with `--watch` but has no per-file config.
- **Audio is a separate tool, not part of the video export**: the audio dialog processes
  a sound or a video's soundtrack and writes a WAV, but no export puts the pixelated
  frames and the processed sound into one video file. Exports stay images (PNG, sheets,
  GIF). The CLI reads and writes PCM WAV only, and the app caps a sound at 10 minutes.
- **Video import is app-only and browser-dependent**: it samples frames, not audio, and
  cannot cut on keyframes or preserve variable frame timing. It replaces the batch (with
  a confirmation), is capped at 600 frames / 1024 px long edge / 64 MP, and only decodes
  what the browser decodes. The CLI has no video flag.
- **The 3D mode is a viewer, not a renderer with a scene graph editor**: no lights placed
  by hand, no material overrides, no turntable of a rigged *scene*, one model at a time.
  `.gltf` files that reference external `.bin`/textures must be packed to `.glb` first,
  and `.obj` loses its `.mtl` colours.
- **The Blender add-on needs Blender (4.2+) and Node.js**: Blender draws the
  frames, Node does the pixel conversion. The extension zip bundles the engine, so
  Node on `PATH` is the only outside dependency.
- **Compact atlases are a single-sheet shelf packer**: no rotation, no multi-page atlas,
  no arbitrary bin packing, and a frame wider than `--max-width` is refused. The default
  grid remains the predictable choice for uniform cells and stable frame indices.
- **Projects are one JSON file, not a database**: no merge, cloud sync or version
  history. The IndexedDB autosave is a single local crash journal, replaced on every
  edit and deleted by a manual save/open; it is not a substitute for saving a file.
  The 600-frame / 96 MB / 64 MP caps are deliberate; base64 PNG makes the file about a
  third larger than the source images. Opening a project restores sources and settings,
  not the undo history.
- **Variations are a contact sheet, not a search**: the plan is capped at 32 files and
  varies only style, palette count and scale; there is no per-variation dither tweak.
  The ZIP writer stores entries uncompressed (deflate is not implemented), so the
  download is larger than a normal ZIP of PNGs.
- **Localisation is English and Portuguese only**, with no RTL layout. The CLI, add-on
  and validation errors inside pipeline modules keep the language they were written in;
  the selector translates the browser app, not exported metadata.
- **CLI parity covers the pipeline, not the new batch workflows**: every filter, style
  pass, cleanup and palette option has a flag, and `--settings` JSON can still override
  everything; the app's *Command line…* dialog reproduces the preview **pixel for pixel**
  (checked for all 23 styles). Projects, video sampling, the variations grid and scene
  presets are app-side features.
- **Styles are 23 hand-authored looks**: no blending two
  styles, no learned style transfer. Hatching can follow contours with
  `--hatch-contour`, the dot screen is a plain rotated grid (no
  angle-per-tone separation), and `inklines` is Sobel — no artist-grade line tapering.
- Classic palette values are community standards and a few large ones are close
  approximations rather than byte-exact re-releases.

## Layout

```
index.html, styles.css      the app shell
js/app.js                   UI: preview, split compare, filmstrip, modals, export, worker
js/frames.js                frame reorder/duplicate/remove, durations, onion layers, result remap
js/project.js               .pixelfoundry.json build/validate (PNG payloads, limits)
js/autosave.js              debounced crash-recovery journal in IndexedDB
js/variations.js            style × colours × scale plan, ZIP names and manifest
js/video-import.js          video sample times, frame cap, downscale and pixel budget
js/zip.js                   store-only ZIP writer with CRC-32 and UTF-8 names
js/scene-presets.js         saved 3D camera/light/backdrop presets (localStorage)
js/i18n.js                  English/Português dictionary, DOM application, persistence
js/convert-worker.js        runs the pipeline off the main thread
js/gif.js                   animated GIF89a encoder (LZW, indexed, 1-bit alpha)
js/atlas.js                 sheet geometry, compact shelf packer + atlas JSON (plain/Phaser/TexturePacker)
js/pipeline.js              conversion pipeline + presets + CLI command text
js/styles.js                the 22 named looks (settings patches)
js/stylize.js               saturate, posterize bands, hatching, dot screen, scanlines, edge ink, tonemap, shadow
js/dither.js                palette compile, ordered/error-diffusion dithering, palette extraction
js/scale.js                 the five downscale methods + grid detection + nearest upscale
js/filters.js               median, blur, sharpen, bilateral, Kuwahara, outline growth, ink lines
js/bgremove.js              colour-key cutout, alpha helpers, stray removal, outline, trim
js/scene3d.js               three.js scene: model loading, framing, lights, capture
addon/pixelfoundry_addon.py    Blender add-on: turntables, clips, ortho framing, lights
addon/pixelfoundry.mjs         launcher that runs Blender and prints one JSON line
addon/find-blender.mjs      Blender discovery shared by the launcher and the tests
addon/blender_manifest.toml Blender extension manifest (id, permissions, version)
js/color.js                 sRGB ↔ linear ↔ Oklab
js/palettes.js              preset palettes + .hex/.gpl parsing
cli.mjs                     Node CLI (same pipeline)
scripts/serve.mjs           static dev server
tools/png.mjs               PNG decode/encode for Node
tools/jpeg.mjs              baseline JPEG decoder (Huffman, IDCT, chroma upsampling, EXIF)
tools/bmp.mjs               uncompressed BMP decoder (1/4/8/16/24/32-bit)
tools/image.mjs             sniffs the format and picks a decoder
tools/test-pipeline.mjs     smoke test: renders fixtures through several presets into test/out
tools/test-cli-parity.mjs   preview vs the printed command, pixel for pixel, per style and preset
tools/test-scale.mjs        contrast downscale, pixel-grid detection (offset, no grid), border strays
tools/test-bgremove.mjs     quick key on gradients, wall/floor and vignettes, photos untouched, edge strays
tools/test-serve.mjs        dev server: bad escapes, paths outside the project
tools/test-dither.mjs       shipped blue noise, memoised matching, 15-bit colour vs the PS1 rule
tools/test-audio.mjs        WAV read/write, bit depth and rate, radio band/noise/fading, CLI --audio
js/audio.js                 audio bitcrusher, weak-radio effect, WAV codec (no DOM)
js/audio-tool.js            the app's audio dialog: decode, play, download
js/audio-worker.js          runs the audio chain off the page
tools/test-filters.mjs      the fast filters against naive reference implementations
tools/test-images.mjs       JPEG vs Chrome's decode, BMP round-trips, sniffing, mixed folders
demo/filters.html           the filter speed table and the median border fix
tools/test-atlas.mjs        padded-sheet + compact geometry, all three atlas formats, CLI PNG probes
tools/test-batch.mjs        folder walk, tree-preserving output, natural frame order
tools/test-frames.mjs       frame ops, duration rules, GIF LZW round-trip, onion layers, result remapping
tools/test-project.mjs      project round-trip, validation, PNG signature, limits
tools/test-autosave.mjs     journal save/load/clear, replacement and record validation
tools/test-scene-presets.mjs preset normalisation, add/remove, storage limits
tools/test-zip.mjs          CRC-32, headers, central directory, unsafe names, error codes
tools/test-variations.mjs   plan expansion, fixed palettes, limits, manifest
tools/test-video.mjs        sample times, fps/frame caps, playback rate, pixel budget
tools/test-i18n.mjs         dictionary parity, placeholders, DOM application, persistence
tools/pack-extension.mjs    builds dist/pixelfoundry-VERSION.zip (own ZIP writer)
test/run-browser-test.mjs   headless Chrome/Edge: capture colour, sky, Retro 32-bit, conversion worker, audio dialog
test/find-browser.mjs       finds Chrome or Edge ($BROWSER overrides)
test/addon-gui-path.py      drives the add-on operators the way the panel does
test/extension-path.py      enables the installed extension and renders through it
vendor/three/               three.js 0.169 + OrbitControls, GLTF/OBJ/STL loaders (MIT)
```

## Test

```bash
npm test               # everything below except Blender and the browser
npm run test:images    # only the JPEG/BMP readers
npm run test:filters   # only the filters, against naive reference code
npm run test:parity    # only the command-line round-trip
npm run test:scale     # downscale methods and stray cleanup
npm run test:dither    # blue-noise table, 15-bit colour and the PS1 dither
npm run test:audio     # WAV codec, bitcrusher, radio effect and --audio
npm run test:serve     # the dev server's path handling
npm run test:atlas     # grid + compact sheet geometry and atlas formats
npm run test:batch     # only folder mode
npm run test:frames    # frame ops, durations, GIF pixels, onion layers
npm run test:project   # project round-trip, validation and save limits
npm run test:autosave  # IndexedDB journal save/load/clear and validation
npm run test:scene-presets # 3D preset normalisation and storage
npm run test:zip       # ZIP headers, CRC-32, central directory, caps
npm run test:variations # variation plans and manifest
npm run test:video     # video sampling plan and budgets
npm run test:i18n      # dictionary and DOM translation
npm run test:browser   # WebGL capture, 3D sky, Retro 32-bit, worker, audio from video (needs Chrome or Edge, Node 22+)
npm run test:addon     # drives the Blender add-on (needs Blender 4.2+)
npm run pack:install   # builds + installs the extension zip
npm run test:extension # enables the installed extension and renders with it
```

Two things are checked, and both fail loudly:

1. `tools/test-pipeline.mjs` renders the fixtures through every preset and all 23
   styles into `test/out/montage.png` / `test/out/styles.png`, and fails a style
   that comes out empty or over its palette budget.
2. `tools/test-cli-parity.mjs` converts the portrait fixture twice per style —
   once in-process (what the canvas shows) and once by running `cli.mjs` with the
   **exact arguments the app prints** — and compares pixels. Any drift between
   preview and CLI shows up as `N px differ` plus a side-by-side image in
   `test/out/parity/`.
3. `tools/test-atlas.mjs` checks the padded grid and the compact packer (sizes, no
   overlap, trim rectangles, transparent gaps, max-width refusal and the error's
   frame/width/limit metadata, determinism), and
   that all three atlas dialects describe the written PNG; the CLI end-to-end case
   also decodes the sheet and probes pixels.
4. `tools/test-project.mjs` builds a project from real PNG bytes, re-parses it, then
   rejects wrong formats/versions, corrupt base64, non-PNG payloads, oversized
   batches and oversized saves, and checks the stable error codes and their count/frame
   metadata. `tools/test-frames.mjs` covers reorder/duplicate/remove,
   per-frame duration rules, onion layers and result remapping by frame identity;
   it also decodes a generated GIF with a small LZW reader and compares every
   palette and transparency pixel, so encoder changes cannot silently shift colours.
   `tools/test-autosave.mjs` drives the IndexedDB journal through a fake database:
   save/load/clear, keyed replacement and rejection of damaged or future records.
5. `tools/test-zip.mjs` checks CRC-32 against known values, local and central headers,
   DOS timestamps, stored payloads, duplicate/unsafe names and size caps.
   `tools/test-variations.mjs` checks plan expansion, fixed-palette styles, dedupe,
   filenames, the 32-file limit and plan error codes; `tools/test-video.mjs` checks sample centres,
   trim clamping, fps/frame caps, the effective playback rate after a cap, downscale, the 64 MP
   budget and range error codes;
   `tools/test-i18n.mjs`
   checks both dictionaries, placeholder parity, DOM application and persistence.
6. `npm run test:addon` registers the add-on inside Blender, loads the fox, runs
   *all clips*, *single clip*, *turntable* and *convert*, and asserts the reports,
   the sheet files, the per-clip atlas files and the panel defaults.
7. `npm run test:browser` starts the dev server and a headless Chrome or Edge and
   checks what Node cannot: a 3D capture returns a backdrop colour and a texel exactly
   as three.js shows them on screen; the sky lights models from above; Retro 32-bit renders
   at 240 lines, keeps the brightness, changes the picture with vertex snap and with
   affine mapping each on their own, and restores the normal render exactly when
   turned off; the app keeps one conversion worker across edits; and the audio dialog
   opens the soundtrack of a recorded WebM (VP8 + Opus) and MP4, plays the result and
   downloads a WAV of the right length with the tone still in it. Each check was
   confirmed to fail when its bug is put back.

Test fixtures (`test/fixtures/*.png`) come from Lorem Picsum (Unsplash licence) plus a
procedurally drawn sprite; the sample image in `assets/` is generated, so everything in
the repo is redistributable. The sample model `assets/fox.glb` is the **Fox** model from
the three.js examples (CC0, by A. Gundersen / modified by @scurest); the OBJ and STL
fixtures are hand-written primitives.
