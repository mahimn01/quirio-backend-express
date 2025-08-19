'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    const transaction = await queryInterface.sequelize.transaction();
    
    try {
      console.log('🔄 Starting safe unique constraint migration...');
      
      // Step 1: Check for existing duplicate phone numbers in users table
      console.log('📊 Checking for duplicate phone numbers in users table...');
      const [userDuplicates] = await queryInterface.sequelize.query(`
        SELECT phone_number, COUNT(*) as count 
        FROM users 
        WHERE phone_number IS NOT NULL 
        AND phone_number != '' 
        GROUP BY phone_number 
        HAVING COUNT(*) > 1
      `, { transaction });
      
      if (userDuplicates.length > 0) {
        console.log(`⚠️  Found ${userDuplicates.length} duplicate phone numbers in users table`);
        
        // Handle duplicates by appending a suffix to make them unique
        for (const duplicate of userDuplicates) {
          console.log(`🔧 Fixing duplicate phone number: ${duplicate.phone_number}`);
          
          const [duplicateUsers] = await queryInterface.sequelize.query(`
            SELECT id, phone_number, created_at 
            FROM users 
            WHERE phone_number = :phoneNumber 
            ORDER BY created_at ASC
          `, { 
            replacements: { phoneNumber: duplicate.phone_number },
            transaction 
          });
          
          // Keep the first user's phone number as is, modify others
          for (let i = 1; i < duplicateUsers.length; i++) {
            const newPhoneNumber = `${duplicate.phone_number}-dup-${i}`;
            await queryInterface.sequelize.query(`
              UPDATE users 
              SET phone_number = :newPhoneNumber 
              WHERE id = :userId
            `, {
              replacements: { 
                newPhoneNumber: newPhoneNumber,
                userId: duplicateUsers[i].id 
              },
              transaction 
            });
            console.log(`✅ Updated user ${duplicateUsers[i].id} phone to: ${newPhoneNumber}`);
          }
        }
      } else {
        console.log('✅ No duplicate phone numbers found in users table');
      }
      
      // Step 2: Check for existing duplicate phone numbers in clients table
      console.log('📊 Checking for duplicate phone numbers in clients table...');
      const [clientDuplicates] = await queryInterface.sequelize.query(`
        SELECT phone_number, COUNT(*) as count 
        FROM clients 
        WHERE phone_number IS NOT NULL 
        AND phone_number != '' 
        GROUP BY phone_number 
        HAVING COUNT(*) > 1
      `, { transaction });
      
      if (clientDuplicates.length > 0) {
        console.log(`⚠️  Found ${clientDuplicates.length} duplicate phone numbers in clients table`);
        
        // Handle duplicates by appending a suffix to make them unique
        for (const duplicate of clientDuplicates) {
          console.log(`🔧 Fixing duplicate phone number: ${duplicate.phone_number}`);
          
          const [duplicateClients] = await queryInterface.sequelize.query(`
            SELECT id, phone_number, created_at 
            FROM clients 
            WHERE phone_number = :phoneNumber 
            ORDER BY created_at ASC
          `, { 
            replacements: { phoneNumber: duplicate.phone_number },
            transaction 
          });
          
          // Keep the first client's phone number as is, modify others
          for (let i = 1; i < duplicateClients.length; i++) {
            const newPhoneNumber = `${duplicate.phone_number}-dup-${i}`;
            await queryInterface.sequelize.query(`
              UPDATE clients 
              SET phone_number = :newPhoneNumber 
              WHERE id = :userId
            `, {
              replacements: { 
                newPhoneNumber: newPhoneNumber,
                userId: duplicateClients[i].id 
              },
              transaction 
            });
            console.log(`✅ Updated client ${duplicateClients[i].id} phone to: ${newPhoneNumber}`);
          }
        }
      } else {
        console.log('✅ No duplicate phone numbers found in clients table');
      }
      
      // Step 3: Add unique constraint to users.phone_number (only if not exists)
      try {
        await queryInterface.addConstraint('users', {
          fields: ['phone_number'],
          type: 'unique',
          name: 'users_phone_number_unique'
        }, { transaction });
        console.log('✅ Added unique constraint to users.phone_number');
      } catch (error) {
        if (error.message.includes('already exists')) {
          console.log('ℹ️  Unique constraint users_phone_number_unique already exists');
        } else {
          throw error;
        }
      }
      
      // Step 4: Add unique constraint to clients.phone_number (only if not exists)
      try {
        await queryInterface.addConstraint('clients', {
          fields: ['phone_number'],
          type: 'unique',
          name: 'clients_phone_number_unique'
        }, { transaction });
        console.log('✅ Added unique constraint to clients.phone_number');
      } catch (error) {
        if (error.message.includes('already exists')) {
          console.log('ℹ️  Unique constraint clients_phone_number_unique already exists');
        } else {
          throw error;
        }
      }
      
      await transaction.commit();
      console.log('🎉 Safe unique constraint migration completed successfully!');
      
    } catch (error) {
      await transaction.rollback();
      console.error('❌ Migration failed:', error.message);
      throw error;
    }
  },

  async down(queryInterface, Sequelize) {
    const transaction = await queryInterface.sequelize.transaction();
    
    try {
      console.log('🔄 Rolling back unique constraints...');
      
      // Remove unique constraint from users.phone_number
      try {
        await queryInterface.removeConstraint('users', 'users_phone_number_unique', { transaction });
        console.log('✅ Removed unique constraint from users.phone_number');
      } catch (error) {
        console.log('⚠️ Could not remove users_phone_number_unique constraint:', error.message);
      }
      
      // Remove unique constraint from clients.phone_number
      try {
        await queryInterface.removeConstraint('clients', 'clients_phone_number_unique', { transaction });
        console.log('✅ Removed unique constraint from clients.phone_number');
      } catch (error) {
        console.log('⚠️ Could not remove clients_phone_number_unique constraint:', error.message);
      }
      
      // Note: We don't restore the duplicate phone numbers as they may have been legitimately duplicates
      console.log('ℹ️  Note: Duplicate phone numbers that were modified will remain modified');
      
      await transaction.commit();
      console.log('🎉 Rollback completed successfully!');
      
    } catch (error) {
      await transaction.rollback();
      console.error('❌ Rollback failed:', error.message);
      throw error;
    }
  }
};