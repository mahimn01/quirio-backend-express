import { DataTypes, Model, Optional } from 'sequelize';
import { sequelize } from '../config/database';
import { Document } from './document.model';

/**
 * ENTERPRISE-LEVEL DOCUMENT PARSE CACHE MODEL
 * Caches LlamaParse and other parsing results for performance optimization
 */

export interface DocumentParseCacheAttributes {
  id: string;
  documentId: string;
  fileHash: string;
  fileSize: number;
  fileName: string;
  mimeType: string;
  parsingMethod: 'llama_parse' | 'pdf_parse' | 'excel_js' | 'mammoth' | 'word_extractor' | 'fs_read';
  parsingVersion?: string;
  extractedText?: string;
  extractedImages?: any[];
  processingTimeMs?: number;
  textLength?: number;
  imageCount: number;
  confidenceScore?: number;
  cacheHitCount: number;
  lastAccessedAt?: Date;
  processingErrors?: any[];
  isValid: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentParseCacheCreationAttributes 
  extends Optional<DocumentParseCacheAttributes, 'id' | 'parsingVersion' | 'extractedText' | 'extractedImages' | 'processingTimeMs' | 'textLength' | 'confidenceScore' | 'cacheHitCount' | 'lastAccessedAt' | 'processingErrors' | 'isValid' | 'createdAt' | 'updatedAt'> {}

export class DocumentParseCache extends Model<DocumentParseCacheAttributes, DocumentParseCacheCreationAttributes> 
  implements DocumentParseCacheAttributes {
  
  public id!: string;
  public documentId!: string;
  public fileHash!: string;
  public fileSize!: number;
  public fileName!: string;
  public mimeType!: string;
  public parsingMethod!: 'llama_parse' | 'pdf_parse' | 'excel_js' | 'mammoth' | 'word_extractor' | 'fs_read';
  public parsingVersion?: string;
  public extractedText?: string;
  public extractedImages?: any[];
  public processingTimeMs?: number;
  public textLength?: number;
  public imageCount!: number;
  public confidenceScore?: number;
  public cacheHitCount!: number;
  public lastAccessedAt?: Date;
  public processingErrors?: any[];
  public isValid!: boolean;

  // Timestamps
  public readonly createdAt!: Date;
  public readonly updatedAt!: Date;

  // Associations
  public readonly document?: Document;

  /**
   * Enterprise cache hit recording with metrics
   */
  async recordCacheHit(): Promise<void> {
    this.cacheHitCount += 1;
    this.lastAccessedAt = new Date();
    await this.save({ fields: ['cacheHitCount', 'lastAccessedAt'] });
  }

  /**
   * Mark cache entry as invalid
   */
  async invalidate(): Promise<void> {
    this.isValid = false;
    await this.save({ fields: ['isValid'] });
  }

  /**
   * Get cache metrics for monitoring
   */
  getCacheMetrics() {
    const age = Date.now() - this.createdAt.getTime();
    const daysSinceCreated = Math.floor(age / (1000 * 60 * 60 * 24));
    const daysSinceAccessed = this.lastAccessedAt 
      ? Math.floor((Date.now() - this.lastAccessedAt.getTime()) / (1000 * 60 * 60 * 24))
      : daysSinceCreated;

    return {
      id: this.id,
      documentId: this.documentId,
      fileName: this.fileName,
      parsingMethod: this.parsingMethod,
      cacheHitCount: this.cacheHitCount,
      daysSinceCreated,
      daysSinceAccessed,
      isStale: daysSinceAccessed > 30, // Consider stale if not accessed in 30 days
      textLength: this.textLength,
      imageCount: this.imageCount,
      processingTimeMs: this.processingTimeMs,
      confidenceScore: this.confidenceScore
    };
  }
}

DocumentParseCache.init({
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
    allowNull: false
  },
  
  documentId: {
    type: DataTypes.UUID,
    allowNull: false,
    references: {
      model: Document,
      key: 'id'
    }
  },
  
  fileHash: {
    type: DataTypes.STRING,
    allowNull: false,
    validate: {
      len: [64, 64] // SHA-256 hash length
    }
  },
  
  fileSize: {
    type: DataTypes.BIGINT,
    allowNull: false,
    validate: {
      min: 0
    }
  },
  
  fileName: {
    type: DataTypes.STRING,
    allowNull: false,
    validate: {
      len: [1, 500]
    }
  },
  
  mimeType: {
    type: DataTypes.STRING,
    allowNull: false,
    validate: {
      len: [1, 100]
    }
  },
  
  parsingMethod: {
    type: DataTypes.ENUM('llama_parse', 'pdf_parse', 'excel_js', 'mammoth', 'word_extractor', 'fs_read'),
    allowNull: false,
    defaultValue: 'llama_parse'
  },
  
  parsingVersion: {
    type: DataTypes.STRING,
    allowNull: true,
    validate: {
      len: [0, 50]
    }
  },
  
  extractedText: {
    type: DataTypes.TEXT('long'),
    allowNull: true
  },
  
  extractedImages: {
    type: DataTypes.JSON,
    allowNull: true,
    validate: {
      isArrayOfObjects(value: any) {
        if (value !== null && value !== undefined) {
          if (!Array.isArray(value)) {
            throw new Error('extractedImages must be an array');
          }
          // Validate each image object structure
          for (const img of value) {
            if (typeof img !== 'object' || !Object.prototype.hasOwnProperty.call(img, 'base64Data')) {
              throw new Error('Each extracted image must be an object with base64Data property');
            }
          }
        }
      }
    }
  },
  
  processingTimeMs: {
    type: DataTypes.INTEGER,
    allowNull: true,
    validate: {
      min: 0,
      max: 300000 // 5 minutes max processing time
    }
  },
  
  textLength: {
    type: DataTypes.INTEGER,
    allowNull: true,
    validate: {
      min: 0
    }
  },
  
  imageCount: {
    type: DataTypes.INTEGER,
    defaultValue: 0,
    validate: {
      min: 0,
      max: 1000 // Reasonable limit
    }
  },
  
  confidenceScore: {
    type: DataTypes.FLOAT,
    allowNull: true,
    validate: {
      min: 0.0,
      max: 1.0
    }
  },
  
  cacheHitCount: {
    type: DataTypes.INTEGER,
    defaultValue: 0,
    validate: {
      min: 0
    }
  },
  
  lastAccessedAt: {
    type: DataTypes.DATE,
    allowNull: true
  },
  
  processingErrors: {
    type: DataTypes.JSON,
    allowNull: true,
    validate: {
      isArrayOfErrors(value: any) {
        if (value !== null && value !== undefined && !Array.isArray(value)) {
          throw new Error('processingErrors must be an array');
        }
      }
    }
  },
  
  isValid: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    allowNull: false
  },
  
  createdAt: {
    type: DataTypes.DATE,
    allowNull: false,
    defaultValue: DataTypes.NOW
  },
  
  updatedAt: {
    type: DataTypes.DATE,
    allowNull: false,
    defaultValue: DataTypes.NOW
  }
}, {
  sequelize,
  modelName: 'DocumentParseCache',
  tableName: 'DocumentParseCache',
  timestamps: true,
  paranoid: false, // Hard delete for cache entries
  indexes: [
    {
      fields: ['documentId']
    },
    {
      fields: ['fileHash']
    },
    {
      fields: ['parsingMethod']
    },
    {
      fields: ['isValid', 'createdAt']
    },
    {
      fields: ['documentId', 'fileHash', 'isValid'],
      name: 'cache_lookup_composite'
    },
    {
      fields: ['lastAccessedAt', 'cacheHitCount'],
      name: 'cache_cleanup_composite'
    }
  ],
  hooks: {
    beforeSave: (instance: DocumentParseCache) => {
      // Update textLength when text changes
      if (instance.changed('extractedText') && instance.extractedText) {
        instance.textLength = instance.extractedText.length;
      }
      
      // Update imageCount when images change
      if (instance.changed('extractedImages') && instance.extractedImages) {
        instance.imageCount = instance.extractedImages.length;
      }
    }
  }
});

// Define associations
DocumentParseCache.belongsTo(Document, {
  foreignKey: 'documentId',
  as: 'document'
});

Document.hasMany(DocumentParseCache, {
  foreignKey: 'documentId',
  as: 'parseCache'
});

export default DocumentParseCache;