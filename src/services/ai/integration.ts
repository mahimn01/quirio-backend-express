/**
 * @file integration.ts
 * Example of how to integrate all enhanced Claude 3.7 components
 * This serves as a demonstration of the complete system functionality
 */

import assistantService from './assistantService';
import knowledgeGatheringService from './knowledgeGatheringService';
import responseGenerator from './responseGenerator';
import { formatUserMessage } from './formatters/messageFormatter';
import threadManager from './threadManagerService';
import clientContextService from '../client/clientContextService';
import { classifyIntent } from './intentClassificationService';
import { createExpertPrompt } from './expertPromptService';
import logger from '../../lib/logger';
import config from '../../config';
import { MessageAttachment } from './types';
import { v4 as uuidv4 } from 'uuid';

/**
 * Complete integration example showing how to use all enhanced components together
 * This provides a high-level wrapper for the entire flow from user input to Claude response
 * 
 * @param chatId The chat ID
 * @param userId The user ID
 * @param userText The user's query
 * @param attachments Optional message attachments
 * @param callbacks Optional streaming callbacks for updates
 * @returns The complete AI response with metadata
 */
export async function generateEnhancedResponse(
    chatId: string,
    userId: string,
    userText: string,
    attachments: MessageAttachment[] = [],
    callbacks: any = {}
) {
    const requestId = uuidv4().substring(0, 8);
    const startTime = Date.now();
    
    logger.info(`[${requestId}] Starting enhanced Claude 3.7 response for chat ${chatId}`);
    logger.info(`[${requestId}] User query: "${userText.substring(0, 100)}${userText.length > 100 ? '...' : ''}"`);
    
    try {
        // Step 1: Setup context and initial state
        const threadId = await threadManager.getThreadId(chatId);
        const clientDetails = await clientContextService.getClientDetailsForChat(chatId);
        
        // Step 2: Format user message and add to thread history
        const formattedUserMessage = formatUserMessage(userText, attachments);
        await threadManager.addMessageToThread(threadId, formattedUserMessage, 'user');
        
        // Step 3: Get conversation history for context
        const conversationHistory = await threadManager.getConversationHistory(threadId);
        
        // Step 4: Perform intent classification
        const intentClassification = await classifyIntent(
            userText,
            attachments,
            conversationHistory.map(msg => ({
                role: msg.role,
                content: typeof msg.content === 'string' ? msg.content : 'Content unavailable'
            }))
        );
        
        logger.info(`[${requestId}] Intent classified as: ${intentClassification.primaryIntent}, Stage: ${intentClassification.transactionStage || 'N/A'}`);
        
        // Step 5: Initialize progress tracking
        let progressCallback = callbacks.onProgress || (() => {});
        progressCallback({
            phase: 'initialization',
            progress: 10,
            message: 'Starting response generation',
            requestId
        });
        
        // Step 6: Determine if knowledge gathering is needed
        const needsKnowledgeGathering = enhancedassistantService.shouldUseKnowledgeGathering(
            userText,
            intentClassification
        );
        
        // Create a unique message ID for tracking
        const messageId = uuidv4();
        
        // Step 7: Knowledge Gathering Phase (if needed)
        let gatheredKnowledge = '';
        let knowledgeSources = [];
        
        if (needsKnowledgeGathering) {
            logger.info(`[${requestId}] Knowledge gathering enabled for this query`);
            
            progressCallback({
                phase: 'knowledge_gathering',
                progress: 20,
                message: 'Gathering knowledge for your query',
                requestId
            });
            
            // Execute knowledge gathering
            const knowledgeResult = await knowledgeGatheringService.gatherKnowledgeForQuery(
                userText,
                intentClassification,
                attachments,
                chatId,
                threadId,
                messageId,
                clientDetails
            );
            
            gatheredKnowledge = knowledgeResult.gatheredKnowledge;
            knowledgeSources = knowledgeResult.knowledgeSources;
            
            logger.info(`[${requestId}] Knowledge gathering complete with ${gatheredKnowledge.length} chars and ${knowledgeSources.length} sources`);
            
            progressCallback({
                phase: 'knowledge_complete',
                progress: 50,
                message: 'Knowledge gathering complete, generating response',
                requestId,
                knowledgeSources: knowledgeSources.length
            });
        } else {
            logger.info(`[${requestId}] Knowledge gathering not needed for this query`);
            
            progressCallback({
                phase: 'skipping_knowledge',
                progress: 30,
                message: 'Direct response generation',
                requestId
            });
        }
        
        // Step 8: Create expert prompt
        const expertPrompt = await createExpertPrompt(
            userText,
            intentClassification,
            clientDetails,
            threadId,
            userId
        );
        
        // Step 9: Setup streaming callbacks
        const thinkingTracking = {
            isThinking: false,
            thinkingProgress: 0,
            thinkingStartTime: 0
        };
        
        const streamingCallbacks = {
            messageId,
            onStart: () => {
                logger.info(`[${requestId}] Response generation started`);
                callbacks.onStart?.();
            },
            onChunk: (chunk: string, fullText: string) => {
                callbacks.onChunk?.(chunk, fullText);
            },
            onThinkingProgress: (progress: any) => {
                thinkingTracking.isThinking = true;
                thinkingTracking.thinkingProgress = progress.progress;
                
                if (thinkingTracking.thinkingProgress === 0) {
                    thinkingTracking.thinkingStartTime = Date.now();
                }
                
                progressCallback({
                    phase: 'extended_thinking',
                    progress: 50 + Math.floor(progress.progress / 2),
                    message: `Claude is thinking deeply about your query (${progress.progress}%)`,
                    requestId,
                    thinking: progress
                });
                
                callbacks.onThinkingProgress?.(progress);
            },
            onThinkingChunk: (chunk: string, fullThinking: string) => {
                callbacks.onThinkingChunk?.(chunk, fullThinking);
            },
            onComplete: (fullMessage: any) => {
                const totalDuration = Date.now() - startTime;
                logger.info(`[${requestId}] Response complete in ${totalDuration}ms${thinkingTracking.isThinking ? ` with ${Date.now() - thinkingTracking.thinkingStartTime}ms of thinking` : ''}`);
                
                progressCallback({
                    phase: 'complete',
                    progress: 100,
                    message: 'Response complete',
                    requestId,
                    duration: totalDuration
                });
                
                callbacks.onComplete?.(fullMessage);
            },
            onError: (error: Error) => {
                logger.error(`[${requestId}] Error in response generation:`, error);
                callbacks.onError?.(error);
            }
        };
        
        // Step 10: Generate the response with extended thinking
        logger.info(`[${requestId}] Starting response generation with expert prompt (${expertPrompt.length} chars)`);
        
        // Call our enhanced service to generate the final response
        const response = await ResponseGenerator.generateClaudeResponseWithThinking(
            expertPrompt,
            conversationHistory,
            attachments,
            userText,
            streamingCallbacks,
            threadId,
            intentClassification,
            clientDetails,
            messageId
        );
        
        // Step 11: Add the assistant's response to conversation history
        if (response.responseText) {
            await threadManager.addMessageToThread(
                threadId,
                response.responseText,
                'assistant'
            );
        }
        
        // Step 12: Return enhanced response with metadata
        const totalDuration = Date.now() - startTime;
        
        // Create a complete response package with all metadata
        const enhancedResponse = {
            messageId,
            responseText: response.responseText,
            uiControlCommands: response.uiControlCommands,
            metadata: {
                requestId,
                timestamp: new Date().toISOString(),
                duration: totalDuration,
                intent: intentClassification.primaryIntent,
                transactionStage: intentClassification.transactionStage,
                knowledgeGathered: needsKnowledgeGathering,
                knowledgeSourceCount: knowledgeSources.length,
                thinkingUsed: response.thinkingUsed,
                thinkingTokens: response.thinkingTokens,
                clientContext: !!clientDetails
            }
        };
        
        logger.info(`[${requestId}] Enhanced Claude 3.7 response complete in ${totalDuration}ms`);
        
        return enhancedResponse;
    } catch (error) {
        const errorDuration = Date.now() - startTime;
        logger.error(`[${requestId}] Error generating enhanced response (after ${errorDuration}ms):`, error);
        
        // Provide a graceful error response
        return {
            messageId: uuidv4(),
            responseText: 'I apologize, but I encountered an issue processing your request. Please try again in a moment.',
            error: error instanceof Error ? error.message : 'Unknown error',
            metadata: {
                requestId,
                timestamp: new Date().toISOString(),
                duration: errorDuration,
                error: true
            }
        };
    }
}

/**
 * Simplified usage example
 */
async function exampleUsage() {
    const response = await generateEnhancedResponse(
        'chat_12345',
        'user_67890',
        'What's the current average cap rate for multifamily properties in Austin?',
        [], // No attachments
        {
            onProgress: (progress) => console.log(`Progress: ${progress.phase} - ${progress.progress}%`),
            onChunk: (chunk) => console.log(`Received chunk: ${chunk.substring(0, 50)}...`),
            onThinkingProgress: (progress) => console.log(`Thinking: ${progress.progress}%`),
        }
    );
    
    console.log('Final response:', response.responseText);
    console.log('Response metadata:', JSON.stringify(response.metadata, null, 2));
    
    return response;
}

// Export the integration example
export default {
    generateEnhancedResponse,
    exampleUsage
};