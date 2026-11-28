import 'dotenv/config';
import { generateEggImage } from './synthetic-generator.js';

async function main() {
    const result = await generateEggImage();

    console.log("Generation completed");
    console.log(result);
}

main().catch(console.error);