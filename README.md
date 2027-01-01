# OpenAI Egg Generator: synthetic data block for Edge Impulse

![Egg crack detection with OpenAI + Edge Impulse on Arduino UNO Q](https://hackster.imgix.net/uploads/attachments/2047000/egg-crack-cover_NoFy8rw2Fm.gif)

A custom [synthetic data block](https://docs.edgeimpulse.com/studio/organizations/custom-blocks/custom-synthetic-data-blocks) for [Edge Impulse](https://edgeimpulse.com) that turns one photo of an egg in a tray into a labeled object-detection dataset of **Cracked** and **Intact** eggs. An OpenAI GPT Image model paints the cracks, and the block uploads every image to your Edge Impulse project already labeled with bounding boxes, ready for training.

- 📖 **Write-up:** [Egg crack detection with a synthetic data generator (Hackster)](https://www.hackster.io/manivannan/egg-crack-detection-with-a-synthetic-data-generator-522f7c)
- 🎥 **Full video walkthrough:** https://youtu.be/FNx1r-5cZp4
- 🎬 **60-second demo:** https://youtube.com/shorts/zwLojTGLnpQ
- 🏷️ **Companion AI labeling block (real photos):** [ei-openai-labeling-block](https://github.com/Manivannan-maker/ei-openai-labeling-block)

For each image it:

1. finds the egg in the input photo, or uses the boxes you give it;
2. makes a random crop, shell tint, lighting change and mirror, so no two images look the same;
3. for cracked images, draws a mask on the egg and asks an OpenAI GPT Image model to paint a realistic hairline crack inside it, then keeps only the crack detail so the rest of the photo is untouched;
4. labels every egg with a bounding box (`Cracked` or `Intact`) and uploads the image to your Edge Impulse project.

A share of the images can be left uncracked (`Intact`). They go through the same crop, tint and lighting changes but cost no OpenAI call.

## Contents

- [Where this block fits in Edge Impulse](#where-this-block-fits-in-edge-impulse)
- [How it works](#how-it-works)
- [How Edge Impulse runs the block](#how-edge-impulse-runs-the-block)
- [Parameters](#parameters)
- [Run locally](#run-locally)
- [Run with Docker](#run-with-docker)
- [Deploy to Edge Impulse](#deploy-to-edge-impulse)
- [Generate data in Edge Impulse Studio](#generate-data-in-edge-impulse-studio)
- [Train and test the model in Edge Impulse](#train-and-test-the-model-in-edge-impulse)
- [Deploy the model to the Arduino UNO Q](#deploy-the-model-to-the-arduino-uno-q)
- [Project files](#project-files)
- [Tips and limits](#tips-and-limits)
- [Edge Impulse resources](#edge-impulse-resources)

## Where this block fits in Edge Impulse

The block covers the hardest step of an object detection project, getting labeled data. Everything after that is the normal Edge Impulse workflow.

```mermaid
flowchart LR
    A[Photos of intact eggs<br/>input/egg1.png ...] --> B[Synthetic data block<br/>OpenAI GPT Image paints cracks]
    B -->|Ingestion API<br/>labels + bounding boxes| C[Edge Impulse project<br/>Data acquisition]
    R[Real photos<br/>labeled in Studio] --> C
    C --> D[Impulse design<br/>320x320 RGB + Object detection]
    D --> E[Train<br/>MobileNetV2 SSD FPN-Lite]
    E --> F[Model testing]
    F --> G[Deployment<br/>Arduino UNO Q .eim]
```

| Edge Impulse step | What you do | Section |
|---|---|---|
| Organization → Custom blocks | Publish this block once | [Deploy to Edge Impulse](#deploy-to-edge-impulse) |
| Data acquisition → Synthetic data | Run the block to generate labeled images | [Generate data](#generate-data-in-edge-impulse-studio) |
| Data acquisition → Upload data | Add some real photos for testing | [Generate data](#generate-data-in-edge-impulse-studio) |
| Impulse design → Object detection | Train the model | [Train and test](#train-and-test-the-model-in-edge-impulse) |
| Model testing | Check results on unseen data | [Train and test](#train-and-test-the-model-in-edge-impulse) |
| Deployment | Build the model for the Arduino UNO Q | [Deploy to UNO Q](#deploy-the-model-to-the-arduino-uno-q) |

> **Requirement:** custom blocks are an Edge Impulse **organization** feature (Enterprise plan). This project runs in an Enterprise organization.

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

## How Edge Impulse runs the block

A custom synthetic data block is a Docker container that Edge Impulse starts when you click **Generate data** in Studio. This block follows the [custom synthetic data block interface](https://docs.edgeimpulse.com/studio/organizations/custom-blocks/custom-synthetic-data-blocks):

| Piece | How this block uses it |
|---|---|
| **`parameters.json`** | Declares the block as `"type": "synthetic-data"`, gives its name and description, and lists the form fields shown in Studio. See the [parameters.json reference](https://docs.edgeimpulse.com/tools/specifications/files/parameters-json). |
| **Form fields → command-line flags** | Each field's `param` is passed to `index.js` as `--param value`, for example `--count 20 --intact-share 0.1`. |
| **Secret parameter** | The OpenAI key field has `"type": "secret"`, so Studio stores it encrypted and never shows it again. |
| **`EI_PROJECT_API_KEY`** | Set by Edge Impulse when the block runs, so the block can upload to the project it was started from. Locally you put it in `.env`. |
| **`--synthetic-data-job-id`** | Passed by Studio. The block forwards it in the `x-synthetic-data-job-id` header so the uploaded samples are linked to the job and appear in the job's output panel. |
| **Ingestion API** | Images are posted to `https://ingestion.edgeimpulse.com/api/{training|testing|split}/files` with the `x-label` and `x-bounding-boxes` headers, so they arrive already labeled for object detection. See the [Ingestion API](https://docs.edgeimpulse.com/reference/data-ingestion/ingestion-api). |
| **Upload category** | `split` lets Edge Impulse divide images between training and testing (about 80/20). `training` or `testing` sends them all to one set. |

The bounding boxes are sent in Edge Impulse's format, in output-image pixels:

```json
[{ "label": "Cracked", "x": 112, "y": 86, "width": 398, "height": 455 }]
```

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
| `EI_PROJECT_API_KEY` | Edge Impulse project API key (**Dashboard → Keys** in Studio). Needed unless `--skip-upload` is set. Edge Impulse provides it when running the block. |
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

Remove `--skip-upload` to send the images straight to the Edge Impulse project whose API key is in `.env`. This is the same upload the block does when Studio runs it.

## Run with Docker

Edge Impulse runs the block as a Docker container, so test the same container locally first:

```bash
docker build -t ei-openai-synthetic-eggs .
```

```bash
docker run --rm --env-file .env -v "$PWD/output:/app/output" ei-openai-synthetic-eggs --input-image egg1.png --count 5 --skip-upload
```

## Deploy to Edge Impulse

Choose one of the two ways to publish the block to your organization.

### Option A: Edge Impulse CLI (Edge Impulse builds the image)

Install the [Edge Impulse CLI](https://docs.edgeimpulse.com/tools/clis/edge-impulse-cli), then from this folder:

```bash
edge-impulse-blocks init
```

```bash
edge-impulse-blocks push
```

`init` asks you to log in and choose your organization, and reads the block type and parameters from `parameters.json`. `push` uploads the folder, builds the Docker image in Edge Impulse and registers the block. Push again after any change; the block keeps its ID.

> Move your `.env` file out of the folder before `push`, so your keys are never uploaded with the code.

### Option B: your own Docker image (Docker Hub)

Build and push the image yourself, then point a custom block at it:

```bash
docker build --platform linux/amd64 -t <your-dockerhub-user>/ei-openai-synthetic-eggs:1.0 .
docker login
docker push <your-dockerhub-user>/ei-openai-synthetic-eggs:1.0
```

- `--platform linux/amd64` matters on Apple Silicon Macs, which build ARM images by default.
- Make the Docker Hub repository **public** so Edge Impulse can pull it.
- The `.dockerignore` keeps `.env` out of the image.

Then in Studio:

1. Open your organization → **Custom blocks → Synthetic data → + Add new synthetic data block**.
2. Enter the name, a description and the **Docker container** `<your-dockerhub-user>/ei-openai-synthetic-eggs:1.0`.
3. In **Parameters**, paste **only the `parameters` array** from `parameters.json`, from `[` to the closing `]`.
4. Save, then reopen the block and check that the Parameters field is still filled.

> ⚠️ **Parameters field gotcha:** if you paste the *whole* `parameters.json` (with `version`, `type` and `info`), Studio saves without an error but the field comes back empty. Paste only the array, with straight quotes (`"`).

For updates, push a new tag (`:1.1`) and change the **Docker container** field of the block to it.

## Generate data in Edge Impulse Studio

1. Create an Edge Impulse project. In **Dashboard → Project info**, set the labeling method to **Bounding boxes (object detection)**, and pick your target device (this project uses **Arduino UNO Q**).
2. Open **Data acquisition → Synthetic data** and choose **OpenAI Egg Generator**.
3. Fill in the form and click **Generate data**. Settings used in this project:

| Field | Value | Why |
|---|---|---|
| Input image | a photo from `input/`, or its GitHub URL | One job per source photo. Repeat with different photos for variety. |
| Prompt | `Generate visible hairline cracks in different locations` | Describes the look of the crack. |
| Cracked / Intact label | `Cracked` / `Intact` | Must match the labels on your real data. |
| Number of images | `20` | Each cracked image is one paid API call. |
| Intact share | `0.1` to `0.3` | Keeps both classes in the dataset. |
| Min / Max crack length | `0.75` / `0.95` | Long, clearly visible cracks. Lower the minimum for short cracks. |
| Min zoom | `0.80` | Small random crops for more variety. |
| Output size | `640` | The impulse resizes images anyway. |
| Upload category | `Split between training and testing` | Keeps some synthetic images for testing. |

The job log shows each image as it is generated and uploaded, and the output panel fills with the new samples, already labeled:

![The synthetic data block in Edge Impulse Studio](docs/hackster/figure-02.jpg)

![A generated sample with a hairline crack, labeled Cracked](docs/hackster/figure-03.jpg)

4. **Review the data** in **Data acquisition**. Delete any image where the crack isn't visible or the box is wrong.
5. **Add real photos** too (**Data acquisition → Add data → Upload data**), including some real cracked eggs if you have them, and label them in the **Labeling queue**. Real test images show how well synthetic training transfers to real eggs. To label real photos faster, use the companion [AI labeling block](https://github.com/Manivannan-maker/ei-openai-labeling-block).

> Tip: tag generated samples with metadata such as `source: synthetic`, so you can filter real and synthetic samples apart in Model testing.

## Train and test the model in Edge Impulse

### Impulse design

In **Impulse design → Create impulse**:

| Block | Setting |
|---|---|
| Image data | 320 × 320, resize mode **Fit shortest axis** |
| Processing block | **Image**, colour depth **RGB** (cracks are easier to see in colour) |
| Learning block | **Object Detection (Images)** |
| Output features | 2 classes: `Cracked`, `Intact` |

![Impulse with 320x320 input, Image block and Object Detection block](docs/hackster/figure-04.jpg)

Then open **Image → Generate features**. In the feature explorer, Cracked and Intact points mix together. That's expected: whole images of cracked and intact eggs look almost the same, and the difference is a thin line that the detection network learns.

![Generate features and the feature explorer](docs/hackster/figure-05.jpg)

### Training

In **Object detection**:

| Setting | Value |
|---|---|
| Model | MobileNetV2 SSD FPN-Lite 320×320 |
| Training cycles | 100 |
| Learning rate | 0.05 |
| Data augmentation | On |
| Validation set | 20% |
| Profile int8 model | On |

![Neural network settings](docs/hackster/figure-06.jpg)

### Model testing

Open **Model testing → Classify all**. Results on the test set, which mixes generated and real photos:

| Metric | Value |
|---|---|
| mAP@50 | 0.72 |
| mAP (IoU 0.50–0.95) | 0.59 |
| mAP@75 | 0.71 |
| Precision | 68.3% |
| Recall (max 100 detections) | 0.70 |
| Real cracked test eggs found | 21 of 25 |

Generated samples are found almost perfectly, and most real cracked eggs are found too. The gap that remains comes from real cracks looking different from painted ones (thicker, darker, sometimes dented). Adding 20–30 real photos to the training set closes most of it.

![Model testing results](docs/hackster/figure-07.jpg)

## Deploy the model to the Arduino UNO Q

1. In **Deployment**, choose the **Arduino UNO Q** target (an `.eim` binary for the UNO Q's Linux CPU) and click **Build**. Studio's estimate for the UNO Q is about **327 ms per frame for float32** and 550 ms for int8, so float32 is the faster choice on this board.
2. Unzip [`App-Brick-arduinoQ/egg-crack-monitor.zip`](App-Brick-arduinoQ/egg-crack-monitor.zip). It is an Arduino App Lab app that uses the **Video Object Detection** and **Web UI** bricks.
3. Put the `.eim` in its `Eim_Model` folder as `egg-crack.eim`, zip it again and import it in App Lab.
4. Run the app and open `http://<board-ip>:7000`. The dashboard shows the live camera view with boxes, raises an alert on every cracked egg and counts cracked and intact eggs.

Live results with real eggs on the board:

![A real intact egg detected on the Arduino UNO Q](docs/hackster/figure-10.jpg)

![A real cracked egg detected on the Arduino UNO Q](docs/hackster/figure-11.jpg)

The full deployment steps (board setup, App Lab, troubleshooting) are in the [Hackster write-up](https://www.hackster.io/manivannan/egg-crack-detection-with-a-synthetic-data-generator-522f7c).

## Project files

| File | Purpose |
|---|---|
| `index.js` | Entry point: reads the parameters, loads the image, finds the eggs, runs the loop and uploads. |
| `crack-generator.js` | Crop, tint, crack mask, OpenAI edit, quality check, blending and box labels. |
| `single-egg.js` | Local, colour-based detection of the main egg, and the box drawing used for checking. |
| `parameters.json` | Block definition and the parameters shown in Edge Impulse Studio. |
| `Dockerfile` | Container image for the block. |
| `input/` | Source photos (`egg1.png` … `egg39.png`). |
| `App-Brick-arduinoQ/` | Arduino App Lab app (Egg Crack Monitor) for running the trained model on the UNO Q. |
| `docs/` | Cover image and the figures used in this README and the write-up. |
| `egg-detector.js`, `synthetic-generator.js` | Earlier helpers (vision-model detection, plain image edit). Not used by `index.js`. |

## Tips and limits

- Egg detection works by shell warmth, so brown and tan eggs are found best. **White eggs** on a grey or white tray may not be found. Pass `--egg-boxes` for those.
- Run `--detect-only` first on a new input photo and look at `output/detected-eggs.png`.
- For photos with several eggs, give all of them in `--egg-boxes` with their state, and lower `--min-zoom` (for example `0.7`) for more variety.
- Only cracked images call OpenAI. Raising `--intact-share` lowers the cost.
- An image is skipped, not uploaded, if the model returns a bad edit 3 times in a row. The job fails only if no image could be made.
- Vary the prompt between jobs ("a short, dark crack with a small dent", "a star-shaped impact crack") and the source photos, so the model doesn't learn only one crack style.
- Keep an eye on the balance between synthetic and real data. A mostly synthetic dataset trains well but can miss real defects that look different.

## Edge Impulse resources

- [Custom synthetic data blocks](https://docs.edgeimpulse.com/studio/organizations/custom-blocks/custom-synthetic-data-blocks)
- [Custom blocks overview](https://docs.edgeimpulse.com/studio/organizations/custom-blocks)
- [`parameters.json` reference](https://docs.edgeimpulse.com/tools/specifications/files/parameters-json)
- [Synthetic data in Studio](https://docs.edgeimpulse.com/studio/projects/data-acquisition/synthetic-data)
- [Ingestion API](https://docs.edgeimpulse.com/reference/data-ingestion/ingestion-api)
- [Edge Impulse CLI](https://docs.edgeimpulse.com/tools/clis/edge-impulse-cli)
- [Running Edge Impulse models in Arduino App Lab](https://docs.edgeimpulse.com/hardware/deployments/run-arduino-app-lab)
