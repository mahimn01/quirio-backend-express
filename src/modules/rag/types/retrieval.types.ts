import { Document } from '@langchain/core/documents';

export interface RetrievalResult {
  query: string;
  transformedQuery: string;
  results: Document[];
}
