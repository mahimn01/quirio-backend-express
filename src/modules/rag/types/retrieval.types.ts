import { Document } from 'langchain/document';

export interface RetrievalResult {
  query: string;
  transformedQuery: string;
  results: Document[];
}
