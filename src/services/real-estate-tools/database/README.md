# Real Estate Tools Database

This module provides the core database infrastructure for the Lightning-Fast Real Estate Tools system. It uses SQLite for high-performance, specialized indexes that enable sub-100ms response times.

## Architecture

The database layer consists of:

- **Connection Management**: Singleton SQLite connection with optimized settings
- **Schema Management**: Automated table creation and indexing
- **Repository Pattern**: Type-safe data access layer for each entity type
- **Database Manager**: Centralized management and transaction support

## Database Schema

### Tables

1. **form_index** - TREC/TXR form lookup data
2. **compliance_rules** - Regulatory compliance requirements
3. **legal_requirements** - Legal obligations and penalties
4. **disclosure_rules** - Property disclosure requirements

### Indexes

Optimized indexes are created for:
- Form number and keyword searches
- Compliance rule scenario matching
- Legal requirement category filtering
- Property characteristic matching

## Usage

### Initialization

```typescript
import { databaseManager } from './DatabaseManager';

// Initialize the database
await databaseManager.initialize();

// Access repositories
const formRepo = databaseManager.formIndexRepo;
const complianceRepo = databaseManager.complianceRulesRepo;
const legalRepo = databaseManager.legalRequirementsRepo;
const disclosureRepo = databaseManager.disclosureRulesRepo;
```

### Repository Operations

```typescript
// Create a form index entry
const form: FormIndex = {
  formNumber: 'TXR 1401',
  title: 'Lead-Based Paint Addendum',
  purpose: 'Required for pre-1978 properties',
  usedFor: ['residential', 'lead paint', 'disclosure'],
  // ... other fields
};

await formRepo.create(form);

// Search forms by keywords
const results = await formRepo.search({ keywords: ['lead', 'paint'] });

// Find by form number
const form = await formRepo.findById('TXR 1401');
```

### Transaction Support

```typescript
await databaseManager.executeTransaction(async (db) => {
  // Multiple operations in a single transaction
  await formRepo.create(form1);
  await formRepo.create(form2);
  await complianceRepo.create(rule1);
});
```

## Performance Features

- **WAL Mode**: Write-Ahead Logging for better concurrency
- **Optimized Cache**: 10,000 page cache size
- **Memory Temp Store**: Temporary tables in memory
- **Strategic Indexes**: Multi-column indexes for common queries

## Scripts

- `init.ts` - Initialize database and create tables
- `test-setup.ts` - Comprehensive test of all functionality

## File Structure

```
database/
├── connection.ts          # SQLite connection management
├── schema.ts             # Table and index definitions
├── DatabaseManager.ts    # Central database manager
├── repositories/         # Data access layer
│   ├── BaseRepository.ts
│   ├── FormIndexRepository.ts
│   ├── ComplianceRulesRepository.ts
│   ├── LegalRequirementsRepository.ts
│   └── DisclosureRulesRepository.ts
├── init.ts              # Database initialization script
├── test-setup.ts        # Test script
└── README.md           # This file
```

## Database Location

The SQLite database file is stored at: `data/real-estate-tools.db`

## Health Monitoring

```typescript
const health = await databaseManager.healthCheck();
console.log(health.status); // 'healthy' or 'unhealthy'

const stats = await databaseManager.getStats();
console.log(stats); // Record counts for all tables
```