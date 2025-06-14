-- Drop all tables (in correct order to handle foreign keys)
DROP TABLE IF EXISTS "client_suggested_homes" CASCADE;DROP TABLE IF EXISTS "chat" CASCADE;
DROP TABLE IF EXISTS "system_documents" CASCADE;
DROP TABLE IF EXISTS "messages" CASCADE;
DROP TABLE IF EXISTS "chats" CASCADE;
DROP TABLE IF EXISTS "settings" CASCADE;
DROP TABLE IF EXISTS "documents" CASCADE;
DROP TABLE IF EXISTS "clients" CASCADE;
DROP TABLE IF EXISTS "homes" CASCADE;
DROP TABLE IF EXISTS "users" CASCADE;

-- Drop all ENUM types
DROP TYPE IF EXISTS "enum_homes_status" CASCADE;
DROP TYPE IF EXISTS "enum_clients_client_type" CASCADE;
DROP TYPE IF EXISTS "enum_chats_status" CASCADE;
DROP TYPE IF EXISTS "enum_messages_status" CASCADE;
DROP TYPE IF EXISTS "enum_messages_phase" CASCADE;
DROP TYPE IF EXISTS "enum_system_documents_status" CASCADE;
DROP TYPE IF EXISTS "enum_system_documents_rag_processing_status" CASCADE;

-- Clear migration history
DROP TABLE IF EXISTS "SequelizeMeta" CASCADE;

-- Verify cleanup
SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
