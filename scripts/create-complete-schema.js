const { Sequelize } = require('sequelize');

console.log('Creating complete database schema...');
console.log('Environment variables:');
console.log('DB_HOST:', process.env.DB_HOST);
console.log('DB_NAME:', process.env.DB_NAME);
console.log('DB_USERNAME:', process.env.DB_USERNAME);
console.log('DB_SSL:', process.env.DB_SSL);

const sequelize = new Sequelize({
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT) || 5432,
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  dialect: 'postgres',
  dialectOptions: {
    ssl: process.env.DB_SSL === 'true' ? {
      require: true,
      rejectUnauthorized: false
    } : false
  },
  logging: console.log
});

async function createCompleteSchema() {
  try {
    console.log('Testing database connection...');
    await sequelize.authenticate();
    console.log('Connection successful!');
    
    console.log('Creating all required tables...');
    
    // Create users table (lowercase)
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        "firstName" VARCHAR(255),
        "lastName" VARCHAR(255),
        "isVerified" BOOLEAN DEFAULT false,
        role VARCHAR(50) DEFAULT 'user',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );
    `);
    console.log('✅ Created users table');

    // Create homes table
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS homes (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "listingId" VARCHAR(255),
        address TEXT,
        city VARCHAR(255),
        state VARCHAR(50),
        "zipCode" VARCHAR(20),
        price DECIMAL(15,2),
        bedrooms INTEGER,
        bathrooms DECIMAL(3,1),
        "squareFootage" INTEGER,
        "lotSize" DECIMAL(10,2),
        "yearBuilt" INTEGER,
        "homeType" VARCHAR(100),
        description TEXT,
        "imageUrl" TEXT,
        "listingAgent" VARCHAR(255),
        "listingDate" TIMESTAMP WITH TIME ZONE,
        status VARCHAR(50) DEFAULT 'active',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );
    `);
    console.log('✅ Created homes table');

    // Create clients table  
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS clients (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "userId" UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        "firstName" VARCHAR(255),
        "lastName" VARCHAR(255),
        email VARCHAR(255),
        phone VARCHAR(50),
        budget DECIMAL(15,2),
        "preferredLocation" VARCHAR(255),
        "minBedrooms" INTEGER,
        "maxBedrooms" INTEGER,
        "minBathrooms" DECIMAL(3,1),
        "maxBathrooms" DECIMAL(3,1),
        "minSquareFootage" INTEGER,
        "maxSquareFootage" INTEGER,
        "preferredHomeTypes" TEXT[],
        notes TEXT,
        status VARCHAR(50) DEFAULT 'active',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );
    `);
    console.log('✅ Created clients table');

    // Create documents table
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS documents (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "userId" UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        filename VARCHAR(255) NOT NULL,
        "originalName" VARCHAR(255) NOT NULL,
        "mimeType" VARCHAR(100),
        size INTEGER,
        "filePath" TEXT,
        "uploadDate" TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        "processedAt" TIMESTAMP WITH TIME ZONE,
        "vectorized" BOOLEAN DEFAULT false,
        metadata JSONB,
        checksum VARCHAR(64),
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );
    `);
    console.log('✅ Created documents table');

    // Create settings table
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS settings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "userId" UUID REFERENCES users(id) ON DELETE CASCADE,
        key VARCHAR(255) NOT NULL,
        value TEXT,
        "isGlobal" BOOLEAN DEFAULT false,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        UNIQUE("userId", key)
      );
    `);
    console.log('✅ Created settings table');

    // Create chats table (lowercase)
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS chats (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "userId" UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title VARCHAR(255),
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );
    `);
    console.log('✅ Created chats table');

    // Create messages table (lowercase)
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS messages (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "chatId" UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        role VARCHAR(50) NOT NULL,
        content TEXT NOT NULL,
        metadata JSONB,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );
    `);
    console.log('✅ Created messages table');

    // Create system_documents table
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS system_documents (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        filename VARCHAR(255) NOT NULL,
        "filePath" TEXT NOT NULL,
        "fileSize" INTEGER,
        checksum VARCHAR(64) UNIQUE,
        "mimeType" VARCHAR(100),
        "processedAt" TIMESTAMP WITH TIME ZONE,
        "lastModified" TIMESTAMP WITH TIME ZONE,
        metadata JSONB,
        "isActive" BOOLEAN DEFAULT true,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      );
    `);
    console.log('✅ Created system_documents table');

    // Create client_suggested_homes table
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS client_suggested_homes (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "clientId" UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        "homeId" UUID NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
        "suggestedAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        "messageId" UUID REFERENCES messages(id),
        status VARCHAR(50) DEFAULT 'suggested',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        UNIQUE("clientId", "homeId")
      );
    `);
    console.log('✅ Created client_suggested_homes table');

    // Verify all tables were created
    const results = await sequelize.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';",
      { type: sequelize.QueryTypes.SELECT }
    );
    
    const tableNames = results.map(r => r.table_name).sort();
    console.log('\n📊 All tables in database:');
    tableNames.forEach(name => console.log(`  - ${name}`));
    
    const requiredTables = ['users', 'homes', 'clients', 'documents', 'settings', 'chats', 'messages', 'system_documents', 'client_suggested_homes'];
    const missingTables = requiredTables.filter(table => !tableNames.includes(table));
    
    if (missingTables.length === 0) {
      console.log('\n🎉 SUCCESS: All required tables created successfully!');
    } else {
      console.log('\n❌ Missing tables:', missingTables);
    }
    
  } catch (error) {
    console.error('❌ Error creating schema:', error);
    process.exit(1);
  } finally {
    await sequelize.close();
  }
}

createCompleteSchema();