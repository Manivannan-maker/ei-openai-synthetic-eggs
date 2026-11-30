import sharp from "sharp";

const SCHEMA = {
    type: "object",
    additionalProperties: false,
    required: ["eggs"],
    properties: {
        eggs: {
            type: "array",
            items: {
                type: "object",
                additionalProperties: false,
                required: ["x", "y", "w", "h", "state"],
                properties: {
                    x: { type: "number" }, y: { type: "number" },
                    w: { type: "number" }, h: { type: "number" },
                    state: { type: "string", enum: ["intact", "partial", "cracked"] },
                },
            },
        },
    },
};

const clamp01 = (v) => Math.min(1, Math.max(0, v));

// Ask a vision model to find every egg. Returns [{ x, y, w, h, state }] as fractions (0..1) of the image.
export async function detectEggs(client, imageBuffer, mimeType, visionModel) {
    const { data, info } = await sharp(imageBuffer).rotate().png().toBuffer({ resolveWithObject: true });
    const prompt =
        `This photo shows eggs in a tray. The image is ${info.width} x ${info.height} pixels. ` +
        `Return a tight bounding box around EVERY egg that is at least partly visible. ` +
        `Give x, y (top-left corner), w and h as fractions of the image width and height, between 0 and 1. ` +
        `state: "partial" if the egg is cut off by an edge of the image, "cracked" if a crack is visible on its shell, otherwise "intact". ` +
        `Do not box tray cups, only eggs.`;
    const rsp = await client.responses.create({
        model: visionModel,
        input: [{
            role: "user",
            content: [
                { type: "input_text", text: prompt },
                { type: "input_image", image_url: `data:image/png;base64,${data.toString("base64")}`, detail: "high" },
            ],
        }],
        text: { format: { type: "json_schema", name: "egg_boxes", strict: true, schema: SCHEMA } },
    });
    const parsed = JSON.parse(rsp.output_text);
    const eggs = [];
    for (const e of parsed.eggs ?? []) {
        let { x, y, w, h } = e;
        if ([x, y, w, h].some((v) => typeof v !== "number" || Number.isNaN(v))) continue;
        if ([x, y, w, h].some((v) => v > 1.5)) { x /= info.width; y /= info.height; w /= info.width; h /= info.height; } // model answered in pixels
        x = clamp01(x); y = clamp01(y); w = Math.min(w, 1 - x); h = Math.min(h, 1 - y);
        if (w < 0.05 || h < 0.05) continue; // too small to be an egg
        eggs.push({ x, y, w, h, state: e.state });
    }
    return eggs;
}

// Draw the boxes on a copy of the photo, so you can check detection (local use only, never uploaded)
export async function drawEggBoxes(imageBuffer, eggs, outPath) {
    const { data, info } = await sharp(imageBuffer).rotate().png().toBuffer({ resolveWithObject: true });
    const color = { intact: "lime", partial: "yellow", cracked: "red" };
    const sw = Math.max(3, Math.round(info.width / 250));
    const rects = eggs.map((e) =>
        `<rect x="${e.x * info.width}" y="${e.y * info.height}" width="${e.w * info.width}" height="${e.h * info.height}" ` +
        `fill="none" stroke="${color[e.state]}" stroke-width="${sw}"/>` +
        `<text x="${e.x * info.width + 6}" y="${e.y * info.height + 24}" font-size="${Math.max(14, info.width / 45)}" fill="${color[e.state]}">${e.state}</text>`).join("");
    const svg = `<svg width="${info.width}" height="${info.height}" xmlns="http://www.w3.org/2000/svg">${rects}</svg>`;
    await sharp(data).composite([{ input: Buffer.from(svg) }]).png().toFile(outPath);
}
