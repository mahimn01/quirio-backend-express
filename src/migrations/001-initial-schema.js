// migrations/001-initial-schema.js - FINAL FIXED VERSION
'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    
    // Helper function to safely create indexes
    async function createIndexSafely(tableName, columns, options = {}) {
      try {
        await queryInterface.addIndex(tableName, columns, options);
        console.log(`✓ Created index on ${tableName}(${columns.join(', ')})`);
      } catch (error) {
        if (error.message.includes('already exists')) {
          console.log(`- Index on ${tableName}(${columns.join(', ')}) already exists, skipping`);
        } else {
          console.error(`Error creating index on ${tableName}:`, error.message);
          throw error;
        }
      }
    }

    // Create Users table
    await queryInterface.createTable('users', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
      },
      role: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: 'user',
      },
      is_admin: {
        type: Sequelize.BOOLEAN,
        allowNull: true,
        defaultValue: false,
      },
      full_name: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      email: {
        type: Sequelize.STRING,
        allowNull: false,
        unique: true,
      },
      password: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      phone_number: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      license_number: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      agency_affiliation: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      profile_picture: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      date_joined: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
      last_login_date: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      last_login_ip_address: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      last_login_device: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      email_verification_token: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      email_verified: {
        type: Sequelize.BOOLEAN,
        defaultValue: false,
      },
      two_fa_secret: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      two_fa_enabled: {
        type: Sequelize.BOOLEAN,
        defaultValue: false,
      },
      refresh_token: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      recovery_codes: {
        type: Sequelize.ARRAY(Sequelize.STRING),
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
      updated_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
    });

    // Create Homes table
    await queryInterface.createTable('homes', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
      },
      street: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      city: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      state: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      zip_code: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      price: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
      },
      square_footage: {
        type: Sequelize.INTEGER,
        allowNull: false,
      },
      bedrooms: {
        type: Sequelize.INTEGER,
        allowNull: false,
      },
      bathrooms: {
        type: Sequelize.DECIMAL(3, 1),
        allowNull: false,
      },
      property_type: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      year_built: {
        type: Sequelize.INTEGER,
        allowNull: false,
      },
      lot_size: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
      },
      stories: {
        type: Sequelize.INTEGER,
        allowNull: true,
      },
      garage: {
        type: Sequelize.JSONB,
        allowNull: true,
      },
      heating_cooling: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      architectural_style: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      school_district: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      property_taxes: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
      },
      hoa_fees: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
      },
      special_features: {
        type: Sequelize.ARRAY(Sequelize.STRING),
        allowNull: true,
      },
      images: {
        type: Sequelize.ARRAY(Sequelize.STRING),
        allowNull: true,
      },
      listing_date: {
        type: Sequelize.DATE,
        allowNull: false,
      },
      listing_agent_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: {
          model: 'users',
          key: 'id',
        },
      },
      status: {
        type: Sequelize.ENUM('active', 'pending', 'sold'),
        allowNull: false,
        defaultValue: 'active',
      },
      description: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      virtual_tour_link: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      latitude: {
        type: Sequelize.DECIMAL(10, 8),
        allowNull: true,
      },
      longitude: {
        type: Sequelize.DECIMAL(11, 8),
        allowNull: true,
      },
      created_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
      updated_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
    });

    // Create Clients table
    await queryInterface.createTable('clients', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
      },
      full_name: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      email: {
        type: Sequelize.STRING,
        allowNull: false,
        unique: true,
      },
      phone_number: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      annual_income: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
      },
      credit_score: {
        type: Sequelize.INTEGER,
        allowNull: true,
      },
      employment_status: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      desired_property_type: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      budget_min: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
      },
      budget_max: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
      },
      preferred_locations: {
        type: Sequelize.ARRAY(Sequelize.STRING),
        allowNull: true,
      },
      desired_bedrooms: {
        type: Sequelize.DOUBLE,
        allowNull: true,
      },
      desired_bathrooms: {
        type: Sequelize.DOUBLE,
        allowNull: true,
      },
      other_preferences: {
        type: Sequelize.JSONB,
        allowNull: true,
      },
      current_stage: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      client_type: {
        type: Sequelize.ENUM('Current Buyer', 'Current Seller', 'Unactive', 'Past Client'),
        allowNull: false,
      },
      buyer_preferences: {
        type: Sequelize.JSONB,
        allowNull: true,
      },
      realtor_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: {
          model: 'users',
          key: 'id',
        },
      },
      final_picked_home_id: {
        type: Sequelize.UUID,
        allowNull: true,
        references: {
          model: 'homes',
          key: 'id',
        },
      },
      notes: {
        type: Sequelize.JSONB,
        allowNull: true,
        defaultValue: [],
      },
      created_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
      updated_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
    });

    // Create Documents table
    await queryInterface.createTable('documents', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
      },
      name: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      document_type: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      file_reference: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      size: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      mimetype: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      upload_date: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW,
      },
      last_modified_date: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW,
      },
      client_id: {
        type: Sequelize.UUID,
        allowNull: true,
        references: {
          model: 'clients',
          key: 'id',
        },
      },
      home_id: {
        type: Sequelize.UUID,
        allowNull: true,
        references: {
          model: 'homes',
          key: 'id',
        },
      },
      realtor_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: {
          model: 'users',
          key: 'id',
        },
      },
      access_permissions: {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: {},
      },
      is_rag_enabled: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      rag_metadata: {
        type: Sequelize.JSONB,
        allowNull: true,
        defaultValue: {},
      },
      created_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
      updated_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
    });

    // Create Settings table
    await queryInterface.createTable('settings', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
      },
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: {
          model: 'users',
          key: 'id',
        },
      },
      appearance_settings: {
        type: Sequelize.JSON,
        allowNull: false,
        defaultValue: {
          theme: 'light',
        },
      },
      notification_settings: {
        type: Sequelize.JSON,
        allowNull: false,
        defaultValue: {
          generalNotifications: 'all',
          emailNotifications: {
            communicationEmails: true,
            marketingEmails: false,
            socialEmails: false,
            securityEmails: true,
          },
          mobileNotifications: {
            notifyForAll: true,
            notifyForDirect: false,
            notifyForNone: false,
          },
        },
      },
      email_preferences: {
        type: Sequelize.JSON,
        allowNull: false,
        defaultValue: {
          communicationEmails: true,
          marketingEmails: false,
          socialEmails: false,
          securityEmails: true,
        },
      },
      mobile_settings: {
        type: Sequelize.JSON,
        allowNull: false,
        defaultValue: {
          theme: 'light',
          notificationPreferences: 'all',
        },
      },
      created_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
      updated_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
    });

    // Create Chats table
    await queryInterface.createTable('chats', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
      },
      user_id: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 'system',
      },
      title: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 'New Chat',
      },
      summary: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      last_message: {
        type: Sequelize.STRING(255),
        allowNull: true,
      },
      message_count: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
      },
      settings: {
        type: Sequelize.JSONB,
        defaultValue: {},
      },
      client_id: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      claude_thread_id: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      active_streaming_id: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      last_activity: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
      status: {
        type: Sequelize.ENUM('active', 'idle', 'archived'),
        defaultValue: 'active',
      },
      created_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
      updated_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
    });

    // Create Messages table
    await queryInterface.createTable('messages', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
      },
      chat_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: {
          model: 'chats',
          key: 'id',
        },
        onDelete: 'CASCADE',
      },
      text: {
        type: Sequelize.TEXT,
        allowNull: false,
      },
      is_bot: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
      },
      status: {
        type: Sequelize.ENUM(
          'creating', 'sent', 'streaming', 'thinking', 'thinking_block_complete', 
          'thinking_complete', 'gathering', 'gathering_deep', 'synthesizing',
          'tool_starting', 'tool_running', 'tool_complete', 'tool_error',
          'processing', 'forming', 'responding', 'finishing', 'completed',
          'error', 'cancelled', 'deleted', 'in_progress'
        ),
        defaultValue: 'creating',
      },
      phase: {
        type: Sequelize.ENUM(
          'setup', 'intent', 'gathering', 'knowledge', 'knowledge_deep',
          'home_gathering', 'synthesizing', 'thinking', 'response', 
          'complete', 'error', 'STANDARD'
        ),
        defaultValue: 'thinking',
        allowNull: false,
      },
      attachments: {
        type: Sequelize.JSONB,
        defaultValue: [],
      },
      tool_calls: {
        type: Sequelize.JSONB,
        defaultValue: [],
      },
      tool_results: {
        type: Sequelize.JSONB,
        defaultValue: [],
      },
      ui_controls: {
        type: Sequelize.JSONB,
        allowNull: true,
      },
      gathered_knowledge: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      knowledge_sources: {
        type: Sequelize.JSONB,
        defaultValue: [],
      },
      knowledge_tool_results: {
        type: Sequelize.JSONB,
        defaultValue: [],
      },
      knowledge_progress: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
      },
      knowledge_summary: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      stream_sequence: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
      },
      stream_complete: {
        type: Sequelize.BOOLEAN,
        defaultValue: false,
      },
      processing_complete: {
        type: Sequelize.BOOLEAN,
        defaultValue: false,
      },
      error_message: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      thinking_content: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      thinking_status: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      thinking_progress: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
      },
      thinking_tokens: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
      },
      thinking_signature: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      has_encrypted_thinking: {
        type: Sequelize.BOOLEAN,
        defaultValue: false,
      },
      encrypted_thinking: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      thinking_summary: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      interleaved_thinking: {
        type: Sequelize.BOOLEAN,
        defaultValue: false,
      },
      thinking_started_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      thinking_completed_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      thinking_updated_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      tool_call_positions: {
        type: Sequelize.JSONB,
        defaultValue: [],
      },
      parallel_tools_used: {
        type: Sequelize.BOOLEAN,
        defaultValue: false,
      },
      parallel_tool_count: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
      },
      web_search_results: {
        type: Sequelize.JSONB,
        allowNull: true,
        defaultValue: null,
      },
      has_home_gathering: {
        type: Sequelize.BOOLEAN,
        defaultValue: false,
      },
      home_started_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      home_data_results: {
        type: Sequelize.JSONB,
        defaultValue: [],
      },
      home_progress: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
      },
      created_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
      updated_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
    });

    // Create System Documents table
    await queryInterface.createTable('system_documents', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
      },
      document_id: {
        type: Sequelize.STRING,
        allowNull: false,
        unique: true,
      },
      title: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      description: {
        type: Sequelize.TEXT,
        allowNull: true,
      },
      document_type: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      file_reference: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      size: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      mimetype: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      status: {
        type: Sequelize.ENUM('available', 'under-construction', 'maintenance', 'deprecated', 'offline'),
        allowNull: false,
        defaultValue: 'available',
      },
      is_rag_enabled: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      rag_processing_status: {
        type: Sequelize.ENUM('pending', 'processing', 'completed', 'failed'),
        allowNull: true,
      },
      created_date: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW,
      },
      last_modified_date: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW,
      },
      last_health_check: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW,
      },
      next_health_check: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('NOW() + INTERVAL \'1 hour\''),
      },
      metadata: {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: {},
      },
      uptime_stats: {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: {
          uptimePercentage: 100,
          totalChecks: 0,
          successfulChecks: 0,
          failedChecks: 0,
          downtimeEvents: [],
        },
      },
      is_system_document: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      priority: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      created_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
      updated_at: {
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
    });

    // Create junction table for Client-Home many-to-many relationship
    await queryInterface.createTable('client_suggested_homes', {
      client_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: {
          model: 'clients',
          key: 'id',
        },
        onDelete: 'CASCADE',
      },
      home_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: {
          model: 'homes',
          key: 'id',
        },
        onDelete: 'CASCADE',
      },
    });

    // Add indexes safely - they won't create if they already exist
    await createIndexSafely('users', ['email']);
    await createIndexSafely('homes', ['listing_agent_id']);
    await createIndexSafely('homes', ['status']);
    await createIndexSafely('clients', ['email']);
    await createIndexSafely('clients', ['realtor_id']);
    await createIndexSafely('documents', ['client_id']);
    await createIndexSafely('documents', ['home_id']);
    await createIndexSafely('documents', ['realtor_id']);
    await createIndexSafely('settings', ['user_id']);
    await createIndexSafely('chats', ['user_id']);
    await createIndexSafely('chats', ['client_id']);
    await createIndexSafely('chats', ['last_activity']);
    await createIndexSafely('messages', ['chat_id']);
    await createIndexSafely('messages', ['status']);
    await createIndexSafely('messages', ['phase']);
    await createIndexSafely('system_documents', ['is_system_document', 'status']);
    await createIndexSafely('system_documents', ['last_health_check']);
    await createIndexSafely('system_documents', ['next_health_check']);
    await createIndexSafely('client_suggested_homes', ['client_id']);
    await createIndexSafely('client_suggested_homes', ['home_id']);

    // Add composite primary key for junction table
    try {
      await queryInterface.addConstraint('client_suggested_homes', {
        fields: ['client_id', 'home_id'],
        type: 'primary key',
        name: 'client_suggested_homes_pkey'
      });
      console.log('✓ Created composite primary key for client_suggested_homes');
    } catch (error) {
      if (error.message.includes('already exists')) {
        console.log('- Primary key for client_suggested_homes already exists, skipping');
      } else {
        console.error('Error creating primary key:', error.message);
        throw error;
      }
    }

    console.log('✅ Migration completed successfully!');
  },

  async down(queryInterface, Sequelize) {
    // Drop tables in reverse order to handle foreign key constraints
    await queryInterface.dropTable('client_suggested_homes');
    await queryInterface.dropTable('system_documents');
    await queryInterface.dropTable('messages');
    await queryInterface.dropTable('chats');
    await queryInterface.dropTable('settings');
    await queryInterface.dropTable('documents');
    await queryInterface.dropTable('clients');
    await queryInterface.dropTable('homes');
    await queryInterface.dropTable('users');
    
    console.log('✅ Rollback completed successfully!');
  }
};