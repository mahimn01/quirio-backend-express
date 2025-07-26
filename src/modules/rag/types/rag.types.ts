import { RetrievalResult } from "./retrieval.types";

export interface RagResult {
  query: string;
  retrievalResult: RetrievalResult;
  generationResult: string;
}
