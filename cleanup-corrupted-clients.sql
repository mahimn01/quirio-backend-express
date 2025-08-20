-- PRODUCTION-SAFE CLEANUP SCRIPT FOR CORRUPTED CLIENT RECORDS
-- Run this on both development and production if needed

-- First, identify potentially corrupted records (created recently with encryption issues)
-- These are likely the records causing the clients page to break

-- 1. Find clients created in the last 24 hours that might be corrupted
SELECT 
    id,
    email,
    full_name,
    created_at,
    LENGTH(email) as email_length,
    LENGTH(full_name) as name_length
FROM clients 
WHERE created_at > NOW() - INTERVAL '24 hours'
  AND (
    LENGTH(email) > 100  -- Likely double-encrypted or corrupted
    OR LENGTH(full_name) > 100  -- Likely double-encrypted or corrupted
    OR email LIKE '%+%'  -- Contains encryption artifacts
    OR full_name LIKE '%+%'  -- Contains encryption artifacts
  )
ORDER BY created_at DESC;

-- 2. If you see corrupted records above, uncomment and run this to delete them:
-- WARNING: Only run this if you've confirmed these are the corrupted records breaking your system

/*
-- Delete corrupted client records (CAREFUL - only run if confirmed corrupted)
DELETE FROM clients 
WHERE created_at > NOW() - INTERVAL '24 hours'
  AND (
    LENGTH(email) > 100  -- Likely double-encrypted or corrupted
    OR LENGTH(full_name) > 100  -- Likely double-encrypted or corrupted
    OR email LIKE '%+%'  -- Contains encryption artifacts
    OR full_name LIKE '%+%'  -- Contains encryption artifacts
  );
*/

-- 3. Check for duplicate emails after cleanup
SELECT email, COUNT(*) as count 
FROM clients 
GROUP BY email 
HAVING COUNT(*) > 1;

-- 4. Verify remaining clients look normal
SELECT 
    id,
    email,
    full_name,
    client_type,
    created_at
FROM clients 
ORDER BY created_at DESC 
LIMIT 10;