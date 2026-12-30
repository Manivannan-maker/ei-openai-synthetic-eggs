# Hackster write-up: copy and paste

Each section below matches a field on the Hackster project form, in order. Copy the text in each box into that field.

---

## 1. Title (60 characters max)

```
Cracked or Not: Synthetic Egg Data with GPT Image
```

## 2. Elevator pitch (140 characters max)

```
No cracked eggs to photograph? Make them. One egg photo becomes a labeled crack-detection dataset for Edge Impulse.
```

## 3. Cover image

Upload one before-and-after picture: an input photo from `input/` next to a generated cracked image from `output/`. Hackster crops covers to 4:3, so leave space around the egg.

## 4. Project details

| Field | Choose |
|---|---|
| Type | Tutorial |
| Difficulty | Intermediate |
| Duration | 2 hours |
| License | MIT |
| Tags | `edge impulse`, `synthetic data`, `openai`, `object detection`, `computer vision`, `machine learning`, `tinyml`, `food quality` |

## 5. Things used in this project

**Software apps and online services** (add each one with the "Add" button):

```
Edge Impulse Studio
```
```
OpenAI API (GPT Image)
```
```
Node.js
```
```
Docker
```

**Hardware components:** none are needed to make the dataset. If you deploy the trained model, add the board you used (for example a camera board supported by Edge Impulse).

---

## 6. Story

Paste everything between the two lines below into the Story editor. Open this file in a Markdown preview and copy from there, so headings, lists and code blocks keep their formatting.

---

### The problem

Cracked eggs are a food-safety and quality problem, and a camera with a small object-detection model can catch them on a tray. Training that model needs many photos of cracked eggs, but cracked eggs are hard to collect: you have to break good eggs, and every crack looks different.

### The idea

Instead of breaking eggs, I paint the cracks. This project is a **synthetic data block for Edge Impulse**. It takes one photo of an egg in a tray and turns it into a labeled object-detection dataset with two classes: **Cracked** and **Intact**. The images go straight into your Edge Impulse project, with bounding boxes already drawn.

### How it works

For each image the block:

1. **Finds the egg.** It looks for the warm shell colour against the tray, locally and with no API call. You can also give the egg positions yourself.
2. **Makes each image different.** It applies a random crop, a mild shell tint, a lighting and contrast change, and a 50% chance of a mirror flip. The bounding boxes move with the image.
3. **Paints a crack.** It draws a mask on the egg and asks an OpenAI GPT Image model to paint a realistic hairline crack inside it. Each new crack is placed as far as possible from the cracks already made in the job, so no two images have the crack in the same spot.
4. **Blends only the crack.** It keeps only the fine crack lines from the edit and takes colour and shading from the original photo, so no oval patch shows around the crack. An edit that turns too dark or too bright is rejected and retried up to 3 times.
5. **Labels and uploads.** Every egg gets a `Cracked` or `Intact` box, and the image is sent to the Edge Impulse ingestion API.

A share of the images is left uncracked for the **Intact** class. These go through the same crop, tint and lighting changes but cost no OpenAI call.

### What you need

- An Edge Impulse account and project
- An OpenAI API key
- Node.js 20 or newer (or Docker)
- The Edge Impulse CLI, to push the block

### Step 1: Get the code

```bash
git clone https://github.com/Manivannan-maker/ei-openai-synthetic-eggs.git
cd ei-openai-synthetic-eggs
npm install
```

Put your keys in a `.env` file:

```
OPENAI_API_KEY=sk-...
EI_PROJECT_API_KEY=ei_...
```

### Step 2: Check that the egg is found

```bash
node --env-file=.env index.js --input-image egg1.png --detect-only
```

Open `output/detected-eggs.png` and check that the box sits on the egg. This file is only for checking and is never uploaded.

### Step 3: Make a few images locally

```bash
node --env-file=.env index.js --input-image egg1.png --count 5 --intact-share 0.4 --skip-upload
```

The images are saved to `output/`, each with a `.boxes.json` file holding its labels. To test the whole pipeline without paying for API calls, set `STUB_EDIT=1`, which draws fake crack lines instead of calling OpenAI.

### Step 4: Push the block to Edge Impulse

```bash
edge-impulse-blocks init
edge-impulse-blocks push
```

### Step 5: Generate the dataset in Studio

In Edge Impulse Studio, open **Data acquisition → Synthetic data**, choose **OpenAI Egg Generator**, fill in the parameters and run it. The images arrive in your project labeled, with bounding boxes.

The main parameters:

| Parameter | Default | What it does |
|---|---|---|
| Input image | `egg1.png` | A file in `input/` or a direct image URL |
| Number of images | `5` | How many images to make |
| Intact share | `0.3` | Share of images left uncracked (0 to 1) |
| Min / max crack length | `0.25` / `0.85` | Crack length as a fraction of the egg's size |
| Min zoom | `1` | Random crop size; keep 1 for single-egg photos |
| Output size | `640` | Width and height of the images, in pixels |
| Upload category | `split` | `split`, `training` or `testing` |

### Step 6: Train the detector

With the dataset in your project, create an impulse with an object-detection learning block, train it on the **Cracked** and **Intact** labels, and deploy it to your device.

### Tips and limits

- Egg detection works by shell warmth, so brown and tan eggs are found best. For white eggs on a light tray, give the egg positions with the **Egg boxes** parameter.
- Only cracked images call OpenAI. Raising **Intact share** lowers the cost.
- Run `--detect-only` first on any new input photo.
- An image is skipped, not uploaded, if the model returns a bad edit 3 times in a row.

### Wrap-up

One photo of an egg is enough to start a crack-detection dataset. The same approach (find the object, mask it, have an image model paint the defect, keep only the defect detail) can work for other defects that are rare or costly to photograph, such as scratches, dents or chips.

---

## 7. Code

Add the GitHub repository in the **Code** section ("Add code" → "Repository"):

```
https://github.com/Manivannan-maker/ei-openai-synthetic-eggs
```

## 8. Schematics

None. You can skip this section.
