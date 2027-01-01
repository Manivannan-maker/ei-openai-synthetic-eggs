# OpenAI Egg Generator: synthetic data block for Edge Impulse

A [synthetic data block](https://docs.edgeimpulse.com/docs/edge-impulse-studio/data-acquisition/synthetic-data) for Edge Impulse that turns one photo of an egg in a tray into a labeled object-detection dataset of **Cracked** and **Intact** eggs.

https://www.hackster.io/manivannan/egg-crack-detection-with-a-synthetic-data-generator-522f7c

For each image it:

1. finds the egg in the input photo, or uses the boxes you give it;
2. makes a random crop, shell tint, lighting change and mirror, so no two images look the same;
3. for cracked images, draws a mask on the egg and asks an OpenAI GPT Image model to paint a realistic hairline crack inside it, then keeps only the crack detail so the rest of the photo is untouched;
4. labels every egg with a bounding box (`Cracked` or `Intact`) and uploads the image to your Edge Impulse project.

A share of the images can be left uncracked (`Intact`). They go through the same crop, tint and lighting changes but cost no OpenAI call.

## How it works

| Step | What happens | File |
|---|---|---|
| Load input | A file name in `input/` or a direct image URL (GitHub `blob` links are converted to raw links). JPEG, PNG and WebP are accepted. | `index.js` |
| Find the egg | Without `--egg-boxes`, the main egg is found locally from its warm shell colour against the tray (no API call). A large egg touching the edge of a close-up is still treated as the main egg. | `single-egg.js` |
| Check | `output/detected-eggs.png` is written with the boxes drawn on, for checking only. It is never uploaded. | `single-egg.js` |
| Vary | Random crop between `--min-zoom` and the full image, the same mild hue, saturation and brightness shift on every egg, a contrast and brightness change, and a 50% chance of a mirror flip (boxes are mirrored too). | `crack-generator.js` |
| Crack | The crack's spot and direction are chosen to be as far as possible from the cracks already made in this job, so each image has a crack in a new place. The crack length is between `--min-crack` and `--max-crack` of the egg's size. | `crack-generator.js` |
| Edit | `images.edit` with a mask that is transparent only where the crack goes. An edit whose masked area turns too dark or too bright is rejected, and the call is retried up to 3 times. | `crack-generator.js` |
| Blend | Only the fine detail of the edit (the crack lines) is kept, and colour and shading come from the original photo, so no oval patch shows. | `crack-generator.js` |
| Upload | Each image is sent to the Edge Impulse ingestion API with its label and bounding boxes. | `index.js` |

### Egg states

Each egg box has a state:

| State | Meaning | Label |
|---|---|---|
| `intact` | Whole egg in view. It can get a new crack. | Intact, or Cracked if cracked |
| `partial` | Intact egg cut off by the image edge. It is only cracked when `--crack-partial` is on and the egg is mostly visible. | Intact, or Cracked if cracked |
| `cracked` | Already cracked in the photo. It is never edited. | Cracked |

## Parameters

These are set in Edge Impulse Studio (from `parameters.json`) or passed as `--flags` when running locally.

| Parameter | Flag | Default | Description |
|---|---|---|---|
| OpenAI API key | `--openai-api-key` | n/a | Your OpenAI key (must start with `sk-`). Falls back to `OPENAI_API_KEY`. |
| Input image | `--input-image` | `egg1.png` | File name in `input/`, or a direct URL to a JPEG, PNG or WebP image. **Required.** |
| Prompt | `--prompt` | hairline crack prompt | How the crack should look. |
| Cracked label | `--label-cracked` | `Cracked` | Bounding box label for cracked eggs. |
| Intact label | `--label-intact` | `Intact` | Bounding box label for intact eggs. |
| Number of images | `--count` | `5` (Studio), `1` (local) | Each cracked image is a paid API call. |
| Intact share | `--intact-share` | `0.3` (Studio), `0` (local) | Share of images left uncracked, from 0 to 1. |
| Image model | `--model` | `gpt-image-2.6-flare` | OpenAI image model used to draw the cracks. |
| Egg boxes | `--egg-boxes` | empty | Optional egg positions as `[[x, y, w, h]]` or `[[x, y, w, h, "state"]]`, in pixels or fractions 0–1. Empty means find the egg automatically. |
| Min crack length | `--min-crack` | `0.25` | Shortest crack, as a fraction of the egg's size. |
| Max crack length | `--max-crack` | `0.85` | Longest crack, as a fraction of the egg's size. |
| Min zoom | `--min-zoom` | `1` | Random crop between this fraction and the full image. Keep 1 for single-egg photos. |
| Crack partly visible eggs | `--crack-partial` | `true` | Also crack eggs cut off by the edge when they are mostly visible. |
| Output size | `--output-size` | `640` | Width and height of the output images, in pixels. |
| Upload category | `--upload-category` | `split` | `split`, `training` or `testing`. |

Flags for local use only:

| Flag | Description |
|---|---|
| `--cracks-per-image` | Up to this many cracks per image, on different eggs (default 1). |
| `--detect-only` | Only write `output/detected-eggs.png` and stop. Use it to check the egg boxes. |
| `--skip-upload` | Save images to `output/` without uploading to Edge Impulse. |
| `--synthetic-data-job-id` | Passed through to the upload. Edge Impulse sets this when it runs the block. |

### Environment variables

| Variable | Description |
|---|---|
| `OPENAI_API_KEY` | OpenAI key, used when `--openai-api-key` is not given. |
| `EI_PROJECT_API_KEY` | Edge Impulse project API key. Needed unless `--skip-upload` is set. Edge Impulse provides it when running the block. |
| `EI_INGESTION_HOST` | Ingestion host (default `edgeimpulse.com`). |
| `STUB_EDIT` | Testing only: draws fake crack lines instead of calling OpenAI. |

## Run locally

Requires Node.js 20 or newer.

```bash
npm install
```

Put your keys in a `.env` file (it is ignored by git and Docker):

```
OPENAI_API_KEY=sk-...
EI_PROJECT_API_KEY=ei_...
```

Check that the egg is found:

```bash
node --env-file=.env index.js --input-image egg1.png --detect-only
```

Make 5 images (2 of them intact) without uploading:

```bash
node --env-file=.env index.js --input-image egg1.png --count 5 --intact-share 0.4 --skip-upload
```

Each image is saved to `output/` as `egg-<time>-<n>.png`, with its boxes in `egg-<time>-<n>.png.boxes.json`.

Test the whole pipeline without calling OpenAI:

```bash
STUB_EDIT=1 node index.js --input-image egg1.png --count 3 --skip-upload
```

## Run with Docker

```bash
docker build -t ei-openai-synthetic-eggs .
```

```bash
docker run --rm --env-file .env -v "$PWD/output:/app/output" ei-openai-synthetic-eggs --input-image egg1.png --count 5 --skip-upload
```

## Deploy to Edge Impulse

Install the [Edge Impulse CLI](https://docs.edgeimpulse.com/docs/tools/edge-impulse-cli), then from this folder:

```bash
edge-impulse-blocks init
```

```bash
edge-impulse-blocks push
```

In Studio, open **Data acquisition → Synthetic data**, choose **OpenAI Egg Generator**, fill in the parameters and run it. The images arrive in your project labeled, with bounding boxes.

## Project files

| File | Purpose |
|---|---|
| `index.js` | Entry point: reads the parameters, loads the image, finds the eggs, runs the loop and uploads. |
| `crack-generator.js` | Crop, tint, crack mask, OpenAI edit, quality check, blending and box labels. |
| `single-egg.js` | Local, colour-based detection of the main egg, and the box drawing used for checking. |
| `parameters.json` | Block definition and the parameters shown in Edge Impulse Studio. |
| `Dockerfile` | Container image for the block. |
| `input/` | Source photos (`egg1.png` … `egg39.png`). |
| `egg-detector.js`, `synthetic-generator.js` | Earlier helpers (vision-model detection, plain image edit). Not used by `index.js`. |

## Tips and limits

- Egg detection works by shell warmth, so brown and tan eggs are found best. **White eggs** on a grey or white tray may not be found. Pass `--egg-boxes` for those.
- Run `--detect-only` first on a new input photo and look at `output/detected-eggs.png`.
- For photos with several eggs, give all of them in `--egg-boxes` with their state, and lower `--min-zoom` (for example `0.7`) for more variety.
- Only cracked images call OpenAI. Raising `--intact-share` lowers the cost.
- An image is skipped, not uploaded, if the model returns a bad edit 3 times in a row. The job fails only if no image could be made.
