# Fix Form Numbers

This script fixes the form number display issue where forms show generic `DOC-` prefixed IDs instead of actual TREC/TXR form numbers.

## Problem
AI responses currently show:
```json
{
  "formNumber": "DOC-2a93af2a",
  "title": "TXR 1401 - Residential Real Estate Listing Agreement"
}
```

## Solution
After running the fix, AI responses will show:
```json
{
  "formNumber": "TXR 1401", 
  "title": "TXR 1401 - Residential Real Estate Listing Agreement"
}
```

## Usage

### Option 1: JavaScript (Recommended - No compilation needed)
```bash
node src/services/real-estate-tools/fix-form-numbers.js
```

### Option 2: TypeScript
```bash
npx ts-node src/services/real-estate-tools/fix-form-numbers.ts
```

## What it does

1. **Reads existing forms** from the database
2. **Extracts proper form numbers** from form titles using regex patterns
3. **Updates only the form_number field** in the database
4. **Does NOT reprocess** system documents (fast operation)

## Example Output
```
🔧 Fixing form numbers in database...

📁 Connected to database: /path/to/real-estate-tools.db
Found 45 forms in database

📊 Summary:
  - Forms to fix: 42
  - Already correct: 3
  - Total forms: 45

🔄 Form number updates:
  DOC-2a93af2a → TXR 1401 (TXR 1401 - Residential Real Estate Listing Agreement)
  DOC-30e99250 → TREC 20-18 (TREC 20-18 - Residential Contract Amendment)
  ...

💾 Applying updates to database...
✅ Updated: DOC-2a93af2a → TXR 1401
✅ Updated: DOC-30e99250 → TREC 20-18
...

🎉 Successfully fixed 42 form numbers!
Form numbers should now display correctly in the AI responses.
```

## Requirements
- Existing real estate tools database with form data
- Node.js
- SQLite3 (for JavaScript version)

## Safety
- **Read-only analysis first** - Shows what will be changed before applying
- **Targeted updates** - Only changes the form_number field
- **Preserves all other data** - Titles, content, keywords, etc. remain unchanged
- **Fast operation** - No document reprocessing required