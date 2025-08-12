import path from 'path';
import fs from 'fs';
import documentProcessingService from '../services/ai/rag/documentProcessingService';

async function main() {
  const sampleArg = process.argv[2];
  const filePath = sampleArg ? path.resolve(sampleArg) : path.resolve(process.cwd(), 'sample.pdf');
  if (!fs.existsSync(filePath)) {
    console.error(`Sample file not found: ${filePath}`);
    process.exit(1);
  }
  console.log('--- LlamaParse Smoke Test ---');
  console.log('File:', filePath);
  console.log('LlamaParse config:', documentProcessingService.llamaHealth());
  try {
    const start = Date.now();
    const result = await (documentProcessingService as any).extractTextFromPdfWithLlamaParse(filePath);
    const duration = Date.now() - start;
    console.log('Extraction completed in', duration + 'ms');
    console.log('Characters extracted:', result.length);
    console.log('Preview (first 500 chars):');
    console.log(result.slice(0, 500));
    if (result.length === 0) {
      console.error('ERROR: Empty text extracted. Investigate base URL, API key, or OCR settings.');
      process.exit(2);
    }
    console.log('SUCCESS');
  } catch (e) {
    console.error('LlamaParse smoke test failed:', e instanceof Error ? e.message : e);
    process.exit(3);
  }
}

main();
