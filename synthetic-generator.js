import "dotenv/config";
import OpenAI, { toFile } from "openai";

// Edit an input image using a prompt. Returns a PNG Buffer.
export async function editImage({ prompt, model, imageBuffer, mimeType, size = "1024x1024", apiKey }) {
    const client = new OpenAI({ apiKey: apiKey ?? process.env.OPENAI_API_KEY });
    const ext = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
    const image = await toFile(imageBuffer, `input.${ext}`, { type: mimeType });
    const result = await client.images.edit({ model, image, prompt, size });
    return Buffer.from(result.data[0].b64_json, "base64");
}