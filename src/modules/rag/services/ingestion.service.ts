
import { Document } from '@langchain/core/documents';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { promises as fs } from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { DocumentMetadata } from '../types/document.types';
import { VectorDatabaseService } from './vectorDatabase.service';
import { getFileExtension } from '../utils/file.utils';
import { METADATA_ENHANCEMENT_SERVICE } from './metadataEnhancement.service';
import logger from '../../../config/logger';

// Set the workerSrc for pdfjs-dist
GlobalWorkerOptions.workerSrc = require.resolve('pdfjs-dist/build/pdf.worker.entry');

const TEXT_SPLITTER = new RecursiveCharacterTextSplitter({
  chunkSize: 1000,
  chunkOverlap: 200,
});

const processPdf = async (filePath: string): Promise<Document[]> => {
  const data = await fs.readFile(filePath);
  const pdfDoc = await getDocument(data).promise;
  const numPages = pdfDoc.numPages;
  const documents: Document[] = [];

  for (let i = 1; i <= numPages; i++) {
    const page = await pdfDoc.getPage(i);
    const textContent = await page.getTextContent();
    const text = textContent.items.map((item: any) => item.str).join(' ');

    documents.push(new Document({
      pageContent: text,
      metadata: {
        source: filePath,
        pageNumber: i,
      },
    }));
  }

  return documents;
};

const processText = async (filePath: string): Promise<Document[]> => {
  const text = await fs.readFile(filePath, 'utf-8');
  return [new Document({ pageContent: text, metadata: { source: filePath } })];
};

const CHUNKERS = {
  pdf: processPdf,
  txt: processText,
  md: processText,
};

const getFileChunker = (filePath: string) => {
  const extension = getFileExtension(filePath);
  return CHUNKERS[extension as keyof typeof CHUNKERS] || processText;
};

const processDocument = async (filePath: string): Promise<void> => {
  try {
    const fileChunker = getFileChunker(filePath);
    const documents = await fileChunker(filePath);
    const chunks = await TEXT_SPLITTER.splitDocuments(documents);

    const enhancedChunks = await Promise.all(
      chunks.map(async (chunk) => {
        const enhancedMetadata = await METADATA_ENHANCEMENT_SERVICE.enhance(chunk.metadata as DocumentMetadata);
        return {
          ...chunk,
          metadata: enhancedMetadata,
        };
      })
    );

    await VectorDatabaseService.addDocuments(enhancedChunks);
    logger.info(`Processed and vectorized document: ${filePath}`);
  } catch (error) {
    logger.error(`Error processing document ${filePath}:`, error);
  }
};

export const IngestionService = {
  processDocument,
};
