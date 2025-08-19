'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🔄 Handling duplicate phone numbers and adding unique constraints for new records');
    console.log('📝 This migration will resolve duplicates and prevent future duplicates');
    
    try {
      // First, handle duplicate phone numbers in users table
      console.log('Checking for duplicate phone numbers in users table...');
      const [duplicateUsers] = await queryInterface.sequelize.query(`
        SELECT phone_number, COUNT(*) as count, array_agg(id) as user_ids
        FROM users 
        WHERE phone_number IS NOT NULL 
        GROUP BY phone_number 
        HAVING COUNT(*) > 1
      `);

      if (duplicateUsers.length > 0) {
        console.log(`Found ${duplicateUsers.length} duplicate phone numbers in users table`);
        
        for (const duplicate of duplicateUsers) {
          const userIds = duplicate.user_ids;
          console.log(`Resolving duplicate phone number ${duplicate.phone_number} for ${userIds.length} users`);
          
          // Keep the first user with original phone, append suffix to others
          for (let i = 1; i < userIds.length; i++) {
            const newPhone = `${duplicate.phone_number}-dup${i}`;
            await queryInterface.sequelize.query(
              `UPDATE users SET phone_number = :newPhone WHERE id = :userId`,
              {
                replacements: { newPhone, userId: userIds[i] }
              }
            );
            console.log(`Updated user ${userIds[i]} phone to ${newPhone}`);
          }
        }
      } else {
        console.log('No duplicate phone numbers found in users table');
      }

      // Handle duplicate phone numbers in clients table
      console.log('Checking for duplicate phone numbers in clients table...');
      const [duplicateClients] = await queryInterface.sequelize.query(`
        SELECT phone_number, COUNT(*) as count, array_agg(id) as client_ids
        FROM clients 
        WHERE phone_number IS NOT NULL 
        GROUP BY phone_number 
        HAVING COUNT(*) > 1
      `);

      if (duplicateClients.length > 0) {
        console.log(`Found ${duplicateClients.length} duplicate phone numbers in clients table`);
        
        for (const duplicate of duplicateClients) {
          const clientIds = duplicate.client_ids;
          console.log(`Resolving duplicate phone number ${duplicate.phone_number} for ${clientIds.length} clients`);
          
          // Keep the first client with original phone, append suffix to others
          for (let i = 1; i < clientIds.length; i++) {
            const newPhone = `${duplicate.phone_number}-dup${i}`;
            await queryInterface.sequelize.query(
              `UPDATE clients SET phone_number = :newPhone WHERE id = :clientId`,
              {
                replacements: { newPhone, clientId: clientIds[i] }
              }
            );
            console.log(`Updated client ${clientIds[i]} phone to ${newPhone}`);
          }
        }
      } else {
        console.log('No duplicate phone numbers found in clients table');
      }

      // Now add unique constraints - they should work since duplicates are resolved
      console.log('Adding unique constraint on users.phone_number...');
      await queryInterface.addConstraint('users', {
        fields: ['phone_number'],
        type: 'unique',
        name: 'users_phone_number_unique'
      });

      console.log('Adding unique constraint on clients.phone_number...');
      await queryInterface.addConstraint('clients', {
        fields: ['phone_number'],
        type: 'unique',
        name: 'clients_phone_number_unique'
      });

      console.log('✅ Phone number duplicates resolved and unique constraints added successfully');
    } catch (error) {
      console.log('❌ Error in phone constraints migration:', error.message);
      if (error.message.includes('already exists')) {
        console.log('📝 Constraints already exist, skipping...');
      } else {
        throw error;
      }
    }
  },

  async down(queryInterface, Sequelize) {
    console.log('📝 Rolling back phone unique constraints...');
    
    try {
      await queryInterface.removeConstraint('clients', 'clients_phone_number_unique');
      console.log('✅ Removed clients phone constraint');
    } catch (error) {
      console.log('⚠️ Could not remove clients phone constraint:', error.message);
    }

    try {
      await queryInterface.removeConstraint('users', 'users_phone_number_unique');
      console.log('✅ Removed users phone constraint');
    } catch (error) {
      console.log('⚠️ Could not remove users phone constraint:', error.message);
    }

    console.log('⚠️ Note: Duplicate phone numbers with -dup suffixes will remain');
    console.log('📝 Manual cleanup may be needed if rollback is intentional');
  }
};