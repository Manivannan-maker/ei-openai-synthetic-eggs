import "dotenv/config";
import OpenAI from "openai";

// Returns a PNG Buffer
export async function generateImage({ prompt, model, size = "1024x1024", apiKey }) {
    const client = new OpenAI({ apiKey: apiKey ?? process.env.OPENAI_API_KEY });
    const result = await client.images.generate({ model, prompt, size });
    return Buffer.from(result.data[0].b64_json, "base64");
}