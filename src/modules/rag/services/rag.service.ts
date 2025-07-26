
import { IngestionService } from './ingestion.service';
import { RetrievalService } from './retrieval.service';
import { GenerationService } from './generation.service';
import { RagResult } from '../types/rag.types';

const processQuery = async (query: string): Promise<RagResult> => {
  const retrievalResult = await RetrievalService.retrieveDocuments(query);
  const generationResult = await GenerationService.generate(query, retrievalResult.results);

  return {
    query,
    retrievalResult,
    generationResult,
  };
};

const processDocument = async (filePath: string): Promise<void> => {
  await IngestionService.processDocument(filePath);
};

export const RagService = {
  processQuery,
  processDocument,
};
