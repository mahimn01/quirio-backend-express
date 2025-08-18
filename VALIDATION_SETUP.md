# Enhanced Email and Phone Validation Setup

This document describes the enhanced email and phone validation system implemented in the Quirio backend.

## Overview

The system provides real-time validation for email addresses and US phone numbers using:
- **Verifalia** for email validation (750 free validations/month)
- **Google libphonenumber** for phone format validation (free, offline)
- **IPQualityScore** for enhanced phone validation and fraud detection (5,000 free requests/month)

## Features

### Email Validation
- Real-time deliverability checking
- Spam trap detection
- Disposable email detection
- Typo detection with suggestions
- Role-based email identification
- Comprehensive error handling with fallbacks

### Phone Validation  
- US phone number format validation
- Carrier information lookup
- Line type detection (mobile, landline, VOIP)
- Fraud scoring and spam detection
- Active/disconnected status checking
- SMS capability detection

## Setup Instructions

### 1. Environment Variables

Add these variables to your `.env` file:

```bash
# Verifalia Email Validation (Free: 750 validations/month)
VERIFALIA_USERNAME=your_verifalia_username_here
VERIFALIA_PASSWORD=your_verifalia_password_here

# IPQualityScore Phone Validation (Free: 5000 requests/month)
IPQS_API_KEY=your_ipqualityscore_api_key_here
```

### 2. Get API Credentials

#### Verifalia (Email Validation)
1. Sign up at [verifalia.com](https://verifalia.com)
2. Get your username and password from the dashboard
3. Free tier: 750 validations/month (25/day)

#### IPQualityScore (Phone Validation)
1. Sign up at [ipqualityscore.com](https://ipqualityscore.com)
2. Get your API key from the dashboard
3. Free tier: 5,000 requests/month

### 3. Service Status Check

Check if services are configured correctly:

```bash
# Basic status check
curl http://localhost:8080/api/v1/validation/status

# Detailed status with connectivity tests
curl http://localhost:8080/api/v1/validation/status?test=true
```

## API Endpoints

### Validation Status
- `GET /api/v1/validation/status` - Service health check
- `GET /api/v1/validation/status?test=true` - Service health with connectivity tests

### Testing Endpoints (Require Authentication)
- `POST /api/v1/validation/test/email` - Test email validation
- `POST /api/v1/validation/test/phone` - Test phone validation  
- `POST /api/v1/validation/test/both` - Test both email and phone

## Usage Examples

### Test Email Validation
```bash
curl -X POST http://localhost:8080/api/v1/validation/test/email \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"email": "test@example.com"}'
```

### Test Phone Validation
```bash
curl -X POST http://localhost:8080/api/v1/validation/test/phone \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"phoneNumber": "+1-555-123-4567"}'
```

### Test Both Together
```bash
curl -X POST http://localhost:8080/api/v1/validation/test/both \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"email": "test@example.com", "phoneNumber": "+1-555-123-4567"}'
```

## Integration Points

The enhanced validation is automatically used in:

### User Registration
- `POST /v1/users/register` - Enhanced email and phone validation
- Returns validation warnings in response
- Formats phone numbers automatically

### Client Creation
- `POST /v1/clients` - Enhanced email and phone validation
- Returns validation warnings for realtor awareness
- Includes fraud risk scoring

### Profile Updates
- `PUT /v1/users/profile` - Enhanced phone validation
- Formats phone numbers automatically

## Response Format

### Successful Validation Response
```json
{
  "message": "User registered successfully",
  "user": {
    "id": "uuid",
    "fullName": "John Doe",
    "email": "john@example.com",
    "phoneNumber": "(555) 123-4567"
  },
  "token": "jwt_token",
  "validationWarnings": [
    {
      "field": "email",
      "message": "Disposable email address detected",
      "code": "EMAIL_DISPOSABLE"
    }
  ]
}
```

### Validation Error Response
```json
{
  "error": "Validation failed",
  "details": [
    {
      "field": "email",
      "message": "Email address is not valid or deliverable",
      "code": "EMAIL_INVALID",
      "isRecoverable": false
    }
  ],
  "warnings": []
}
```

## Error Handling

The system includes comprehensive error handling:

1. **Service Unavailable**: Falls back to format validation only
2. **Quota Exceeded**: Logs warning, continues with basic validation  
3. **Network Issues**: Retries with exponential backoff
4. **Invalid Credentials**: Logs error, disables enhanced validation

## Monitoring

### Health Check Status Codes
- `200` - All services healthy
- `202` - Degraded (basic validation working)
- `503` - Unhealthy (services unavailable)

### Logging
All validation attempts are logged with:
- Validation results and warnings
- Service availability status
- Error conditions and fallbacks
- Performance metrics

## Fallback Behavior

If external services are unavailable:
- **Email**: Falls back to format validation (Joi schema)
- **Phone**: Uses libphonenumber for format validation only
- **System continues operating** with reduced validation capabilities

## Security Considerations

- API credentials are never logged
- Email/phone values are masked in logs as `[PROTECTED]`
- Rate limiting prevents quota abuse
- Validation endpoints require authentication
- Status endpoint is public for monitoring

## Testing in Development

For development/testing without API credentials:
1. Services will show as unavailable in status check
2. Validation falls back to format checking only
3. Warnings are logged but system continues working
4. Set up credentials to test full functionality

## Production Deployment

1. Ensure all environment variables are set
2. Monitor service quotas and usage
3. Set up alerts for service degradation
4. Consider upgrading to paid tiers for higher volume
5. Review validation logs for patterns and issues

## Troubleshooting

### Common Issues

1. **Services show as unavailable**
   - Check environment variables are set correctly
   - Verify API credentials are valid
   - Check network connectivity

2. **Validation always falls back to format only**
   - Verify API keys have sufficient quota
   - Check service status endpoints
   - Review application logs for errors

3. **High false positives**
   - Review fraud score thresholds in validation logic
   - Consider service-specific configuration adjustments
   - Monitor validation warnings vs. errors

### Useful Commands

```bash
# Check service status
curl http://localhost:8080/api/v1/validation/status?test=true

# Test with known good email/phone
curl -X POST http://localhost:8080/api/v1/validation/test/both \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"email": "test@gmail.com", "phoneNumber": "+1-555-123-4567"}'

# Check application logs
tail -f logs/app.log | grep -i validation
```

For additional support, check the service documentation:
- [Verifalia API Docs](https://verifalia.com/developers)
- [IPQualityScore API Docs](https://ipqualityscore.com/documentation)
- [libphonenumber-js Docs](https://catamphetamine.github.io/libphonenumber-js/)