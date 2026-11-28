import "dotenv/config";
import OpenAI from "openai";
import fs from "fs";

const client = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
});

export async function generateEggImage(outPath = "egg.png") {
    const result = await client.images.generate({
        model: "gpt-image-2.6-flare",
        prompt: `
        High quality image of eggs in a tray.
        One egg has a small visible crack.
        Industrial inspection camera.
        Natural lighting.
        `,
        size: "1024x1024",
    });

    // gpt-image-1 returns base64, not a URL
    const b64 = result.data[0].b64_json;
    fs.writeFileSync(outPath, Buffer.from(b64, "base64"));
    return outPath;
}