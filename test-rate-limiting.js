/**
 * Simple test script to verify rate limiting integration in assistant service
 */

const { assistantService } = require('./dist/services/ai/assistantService');
const { aiRateLimiter } = require('./dist/services/ai/aiRateLimiter');

async function testRateLimiting() {
    console.log('Testing rate limiting integration...');
    
    try {
        // Test 1: Check rate limit status
        console.log('\n1. Testing rate limit check...');
        const rateLimitStatus = await aiRateLimiter.checkRateLimit('test-user-123');
        console.log('Rate limit status:', {
            allowed: rateLimitStatus.allowed,
            tier: rateLimitStatus.tier,
            remaining: rateLimitStatus.remaining
        });
        
        // Test 2: Test assistant service with rate limiting
        console.log('\n2. Testing assistant service rate limiting integration...');
        const assistant = new assistantService();
        
        // This should work (assuming we're within limits)
        console.log('Testing normal request...');
        const response = await assistant.generateAIResponseForChat(
            'test-chat-123',
            'Hello, this is a test message',
            [],
            {},
            'test-user-123'
        );
        
        console.log('Response received:', response.responseText.substring(0, 100) + '...');
        
        console.log('\nRate limiting integration test completed successfully!');
        
    } catch (error) {
        console.error('Test failed:', error.message);
        console.error('Stack:', error.stack);
    }
}

// Run the test
testRateLimiting().then(() => {
    console.log('Test completed');
    process.exit(0);
}).catch(error => {
    console.error('Test failed with error:', error);
    process.exit(1);
});