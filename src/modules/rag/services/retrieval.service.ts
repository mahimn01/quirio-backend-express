
import { VectorDatabaseService } from './vectorDatabase.service';
import { RerankingService } from './reranking.service';
import { QueryTransformationService } from './queryTransformation.service';
import { Document } from '@langchain/core/documents';
import { RetrievalResult } from '../types/retrieval.types';

const retrieveDocuments = async (query: string): Promise<RetrievalResult> => {
  const transformedQuery = await QueryTransformationService.transform(query);

  // In a real-world scenario, you would implement both semantic and
  // keyword-based search and combine the results.
  const semanticResults = await VectorDatabaseService.search(transformedQuery);
  const keywordResults: Document[] = []; // Placeholder for keyword search

  const combinedResults = [...semanticResults, ...keywordResults];
  const rerankedResults = await RerankingService.rerank(combinedResults, transformedQuery);

  return {
    query,
    transformedQuery,
    results: rerankedResults,
  };
};

export const RetrievalService = {
  retrieveDocuments,
};
