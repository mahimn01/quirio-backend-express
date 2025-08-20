/**
 * @file Comprehensive Test Suite for Data Intensity Filter
 * Tests all scenarios, edge cases, and critical issues identified in deep analysis
 * 
 * CRITICAL ISSUES BEING TESTED:
 * 1. Field duplication in level definitions
 * 2. Nested field handling limitations 
 * 3. Address object vs flat fields conflict
 * 4. Type safety and validation inconsistencies
 * 5. Token estimation accuracy
 * 6. Edge cases and error handling
 */

import {
    filterPropertyByIntensity,
    filterPropertiesByIntensity,
    estimateTokenConsumption,
    validateIntensityLevel,
    getIntensityLevelInfo,
    getAllIntensityLevels,
    DATA_INTENSITY_LEVELS
} from '../../src/services/ai/tools/dataIntensityFilter';
import type { PropertyDetail } from '../../src/services/property/types';

describe('DataIntensityFilter - Comprehensive Test Suite', () => {
    
    // Test property data with various scenarios
    const mockProperty: PropertyDetail = {
        // Essential ID fields
        id: 'test-property-1',
        apiId: 'api-123',
        _id: 'mongo-456',
        
        // Flat address fields
        street: '123 Main St',
        city: 'Austin',
        state: 'TX',
        zipCode: '78701',
        formattedAddress: '123 Main St, Austin, TX 78701',
        
        // Address object (conflicts with flat fields)
        address: {
            street: '123 Main St',
            city: 'Austin', 
            state: 'TX',
            zipCode: '78701',
            formattedAddress: '123 Main St, Austin, TX 78701'
        },
        
        // Core property data
        price: 500000,
        estimatedValue: 510000,
        bedrooms: 3,
        bathrooms: 2,
        propertyType: 'Single Family Residential',
        squareFootage: 1800,
        
        // Coordinates
        latitude: 30.2672,
        longitude: -97.7431,
        
        // Building object with nested fields
        building: {
            livingAreaSquareFeet: 1800,
            yearBuilt: 2020,
            bedrooms: 3,
            bathroomCount: 2,
            storyCount: 2,
            fireplaceCount: 1,
            hasFireplace: true
        },
        
        // General object with nested fields
        general: {
            propertyTypeCategory: 'Residential',
            propertyTypeDetail: 'Single Family Detached'
        },
        
        // Valuation object with nested fields
        valuation: {
            estimatedValue: 510000,
            priceRangeMin: 480000,
            priceRangeMax: 530000,
            equityPercent: 75
        },
        
        // Assessment object with nested fields
        assessment: {
            totalAssessedValue: 480000,
            assessmentYear: 2023,
            totalMarketValue: 510000
        },
        
        // MLS object with nested fields
        mls: {
            status: 'Active',
            listingPrice: 500000,
            listingDate: new Date('2023-06-01'),
            daysOnMarket: 45
        },
        
        // Lot object with nested fields
        lot: {
            lotSizeAcres: 0.25,
            lotSizeSquareFeet: 10890
        },
        
        // Listing fields
        isActiveListing: true,
        listingDate: new Date('2023-06-01'),
        daysOnMarket: 45,
        mlsStatus: 'Active',
        
        // Other essential fields
        dataSource: 'BatchData',
        lastUpdated: new Date(),
        confidenceScore: 95,
        
        // Deep nested object (not handled by current code)
        deepNested: {
            level1: {
                level2: {
                    level3: 'deep-value'
                }
            }
        },
        
        // Array fields (edge case)
        features: ['Fireplace', 'Pool', 'Garage'],
        
        // Null and undefined values (edge cases)
        nullField: null,
        undefinedField: undefined,
        emptyStringField: '',
        
        // Complex object with mixed types
        complexObject: {
            numbers: [1, 2, 3],
            booleans: [true, false],
            mixed: {
                nested: 'value',
                count: 42
            }
        }
    } as any; // Use any to allow test properties not in PropertyDetail type

    // Property with missing fields (common scenario)
    const sparseProperty: Partial<PropertyDetail> = {
        id: 'sparse-property',
        price: 300000,
        city: 'Dallas',
        state: 'TX'
        // Missing many expected fields
    };

    // Property with no ID fields (edge case)
    const noIdProperty = {
        price: 400000,
        city: 'Houston',
        state: 'TX'
        // No id, apiId, or _id fields
    } as any;

    describe('Level Configuration Analysis', () => {
        test('should identify field duplications across levels', () => {
            const allFields = new Map<string, number[]>();
            
            // Track which levels contain each field
            Object.values(DATA_INTENSITY_LEVELS).forEach(config => {
                config.fields.forEach(field => {
                    if (!allFields.has(field)) {
                        allFields.set(field, []);
                    }
                    allFields.get(field)!.push(config.level);
                });
            });
            
            // Find fields that appear in multiple levels
            const duplicatedFields = Array.from(allFields.entries())
                .filter(([field, levels]) => levels.length > 1)
                .map(([field, levels]) => ({ field, levels }));
            
            console.log('Duplicated fields found:', duplicatedFields.length);
            duplicatedFields.forEach(({ field, levels }) => {
                console.log(`  "${field}" appears in levels: ${levels.join(', ')}`);
            });
            
            // This test documents the issue - we expect duplications
            expect(duplicatedFields.length).toBeGreaterThan(0);
        });

        test('should validate cumulative field inheritance', () => {
            // Test that each level truly adds new fields
            for (let level = 2; level <= 10; level++) {
                const currentConfig = DATA_INTENSITY_LEVELS[level];
                const previousLevel = level - 1;
                const previousConfig = DATA_INTENSITY_LEVELS[previousLevel];
                
                // Get unique fields for each level
                const currentFields = new Set(currentConfig.fields);
                const previousFields = new Set(previousConfig.fields);
                
                // Find truly new fields in current level
                const newFields = currentConfig.fields.filter(field => !previousFields.has(field));
                
                console.log(`Level ${level} adds ${newFields.length} new fields: ${newFields.slice(0, 3).join(', ')}${newFields.length > 3 ? '...' : ''}`);
                
                // At minimum, each level should add some fields (except level 10 which is special)
                if (level < 10) {
                    expect(newFields.length).toBeGreaterThan(0);
                }
            }
        });

        test('should validate token estimation progression', () => {
            const estimates = Object.values(DATA_INTENSITY_LEVELS).map(config => ({
                level: config.level,
                tokens: config.estimatedTokens
            }));
            
            // Token estimates should generally increase with level
            for (let i = 1; i < estimates.length; i++) {
                const current = estimates[i];
                const previous = estimates[i - 1];
                
                console.log(`Level ${current.level}: ${current.tokens} tokens (increase: ${current.tokens - previous.tokens})`);
                
                // Each level should have more tokens than previous (with some exceptions)
                if (current.level < 10) {
                    expect(current.tokens).toBeGreaterThanOrEqual(previous.tokens);
                }
            }
        });
    });

    describe('filterPropertyByIntensity - Core Function Tests', () => {
        
        describe('Input Validation', () => {
            test('should handle null property gracefully', () => {
                const result = filterPropertyByIntensity(null as any, 3);
                expect(result).toEqual({});
            });

            test('should handle undefined property gracefully', () => {
                const result = filterPropertyByIntensity(undefined as any, 3);
                expect(result).toEqual({});
            });

            test('should handle non-object property gracefully', () => {
                const result = filterPropertyByIntensity('not an object' as any, 3);
                expect(result).toEqual({});
            });

            test('should handle invalid intensity levels', () => {
                // Test boundary conditions
                expect(filterPropertyByIntensity(mockProperty, 0)).toBeDefined(); // Below range
                expect(filterPropertyByIntensity(mockProperty, 11)).toBeDefined(); // Above range
                expect(filterPropertyByIntensity(mockProperty, -5)).toBeDefined(); // Negative
                expect(filterPropertyByIntensity(mockProperty, 1.5)).toBeDefined(); // Decimal
            });
        });

        describe('Level 10 Special Case', () => {
            test('should return complete property for level 10', () => {
                const result = filterPropertyByIntensity(mockProperty, 10);
                expect(result).toEqual(mockProperty);
                expect(result).toBe(mockProperty); // Should be same reference
            });
        });

        describe('Field Filtering Logic', () => {
            
            test('should include essential ID fields at level 1', () => {
                const result = filterPropertyByIntensity(mockProperty, 1);
                
                // At least one ID field should be present
                const hasId = result.id || result.apiId || result._id;
                expect(hasId).toBeTruthy();
                
                // Specifically test each ID field
                expect(result.id).toBe(mockProperty.id);
                expect(result.apiId).toBe(mockProperty.apiId);
                expect(result._id).toBe(mockProperty._id);
            });

            test('should handle flat fields correctly', () => {
                const result = filterPropertyByIntensity(mockProperty, 1);
                
                // Test essential flat fields from level 1
                expect(result.street).toBe(mockProperty.street);
                expect(result.city).toBe(mockProperty.city);
                expect(result.state).toBe(mockProperty.state);
                expect(result.price).toBe(mockProperty.price);
                expect(result.bedrooms).toBe(mockProperty.bedrooms);
                expect(result.bathrooms).toBe(mockProperty.bathrooms);
            });

            test('should handle nested fields correctly', () => {
                const result = filterPropertyByIntensity(mockProperty, 1);
                
                // Test building nested fields from level 1
                expect(result.building).toBeDefined();
                expect(result.building?.livingAreaSquareFeet).toBe(mockProperty.building?.livingAreaSquareFeet);
                expect(result.building?.yearBuilt).toBe(mockProperty.building?.yearBuilt);
                expect(result.building?.bedrooms).toBe(mockProperty.building?.bedrooms);
                expect(result.building?.bathroomCount).toBe(mockProperty.building?.bathroomCount);
                
                // Test valuation nested fields from level 1  
                expect(result.valuation).toBeDefined();
                expect(result.valuation?.estimatedValue).toBe(mockProperty.valuation?.estimatedValue);
            });

            test('should handle missing nested parent objects', () => {
                const propertyWithoutBuilding = { ...mockProperty };
                delete (propertyWithoutBuilding as any).building;
                
                const result = filterPropertyByIntensity(propertyWithoutBuilding, 1);
                
                // Should not error and should not include building fields
                expect(result.building).toBeUndefined();
            });

            test('should handle missing nested child fields', () => {
                const propertyWithPartialBuilding = { 
                    ...mockProperty, 
                    building: { 
                        yearBuilt: 2020 
                        // Missing other fields like livingAreaSquareFeet
                    }
                };
                
                const result = filterPropertyByIntensity(propertyWithPartialBuilding, 1);
                
                expect(result.building?.yearBuilt).toBe(2020);
                expect(result.building?.livingAreaSquareFeet).toBeUndefined();
            });
        });

        describe('Deep Nesting Support Tests (ENHANCED)', () => {
            test('should successfully handle deep nested fields (FIXED)', () => {
                // Create a property with a deep nested field that would be in field list
                const propertyWithDeepNesting = {
                    ...mockProperty,
                    // Simulate a field like 'deep.level1.level2' in the allowed fields
                    deep: {
                        level1: {
                            level2: 'should-be-copied-successfully'
                        }
                    }
                };

                // Add a deep nested field to level 1 config (for testing purposes)
                const originalFields = DATA_INTENSITY_LEVELS[1].fields;
                DATA_INTENSITY_LEVELS[1].fields = [...originalFields, 'deep.level1.level2'];
                
                const result = filterPropertyByIntensity(propertyWithDeepNesting, 1);
                
                // FIXED: Enhanced nested field support now handles unlimited depth correctly
                expect(result.deep?.level1?.level2).toBe('should-be-copied-successfully');
                
                // Restore original fields
                DATA_INTENSITY_LEVELS[1].fields = originalFields;
            });
        });

        describe('Address Object vs Flat Fields Conflict', () => {
            test('should resolve address object conflict by using flat fields (FIXED)', () => {
                const result = filterPropertyByIntensity(mockProperty, 1);
                
                // FIXED: Resolved conflict by choosing flat fields over address object
                expect(result.address).toBeUndefined(); // Address object removed to avoid conflict
                expect(result.street).toBeDefined(); // Flat field preserved
                expect(result.city).toBeDefined(); // Flat field preserved
                expect(result.state).toBeDefined(); // Flat field preserved
                expect(result.zipCode).toBeDefined(); // Flat field preserved
                
                // No duplication anymore - only flat fields are present
            });
        });

        describe('Edge Cases and Error Handling', () => {
            test('should handle properties with sparse data', () => {
                const result = filterPropertyByIntensity(sparseProperty as PropertyDetail, 1);
                
                expect(result.id).toBe(sparseProperty.id);
                expect(result.price).toBe(sparseProperty.price);
                expect(result.city).toBe(sparseProperty.city);
                
                // Missing fields should not cause errors
                expect(result.bedrooms).toBeUndefined();
                expect(result.building).toBeUndefined();
            });

            test('should handle properties with no ID fields', () => {
                const result = filterPropertyByIntensity(noIdProperty, 1);
                
                // Should still process other fields
                expect(result.price).toBe(noIdProperty.price);
                expect(result.city).toBe(noIdProperty.city);
                
                // But log warning about missing ID (we can't test logging easily)
            });

            test('should handle null and undefined field values', () => {
                const result = filterPropertyByIntensity(mockProperty, 1);
                
                // Null values should be preserved if field is in allowed list
                // (nullField not in level 1, so won't be included)
                expect('nullField' in result).toBeFalsy();
                expect('undefinedField' in result).toBeFalsy();
                expect('emptyStringField' in result).toBeFalsy();
            });

            test('should handle array fields', () => {
                // Add features to level 6 where it appears
                const result = filterPropertyByIntensity(mockProperty, 6);
                
                expect(result.features).toEqual(mockProperty.features);
                expect(Array.isArray(result.features)).toBeTruthy();
            });

            test('should handle circular references gracefully', () => {
                const circularProperty: any = { ...mockProperty };
                circularProperty.circular = circularProperty; // Create circular reference
                
                // Should not hang or crash
                expect(() => {
                    filterPropertyByIntensity(circularProperty, 1);
                }).not.toThrow();
            });
        });

        describe('Progressive Field Inclusion', () => {
            test('should include more fields at higher levels', () => {
                const level1Result = filterPropertyByIntensity(mockProperty, 1);
                const level3Result = filterPropertyByIntensity(mockProperty, 3);
                const level5Result = filterPropertyByIntensity(mockProperty, 5);
                
                const level1Fields = Object.keys(level1Result).length;
                const level3Fields = Object.keys(level3Result).length;
                const level5Fields = Object.keys(level5Result).length;
                
                console.log(`Field progression: L1=${level1Fields}, L3=${level3Fields}, L5=${level5Fields}`);
                
                // Higher levels should generally have more fields
                expect(level3Fields).toBeGreaterThanOrEqual(level1Fields);
                expect(level5Fields).toBeGreaterThanOrEqual(level3Fields);
            });

            test('should preserve level 1 fields in all higher levels (FIXED)', () => {
                const level1Result = filterPropertyByIntensity(mockProperty, 1);
                const level5Result = filterPropertyByIntensity(mockProperty, 5);
                
                // FIXED: Field duplication removal now enables proper cumulative inheritance
                // All level 1 fields should be present in level 5 with same values
                Object.keys(level1Result).forEach(field => {
                    expect(level5Result).toHaveProperty(field);
                    // For nested objects, check they exist but allow level 5 to have additional nested fields
                    if (typeof level1Result[field as keyof typeof level1Result] === 'object' && 
                        level1Result[field as keyof typeof level1Result] !== null) {
                        // For objects, check that all level 1 nested properties are preserved
                        const level1Nested = level1Result[field as keyof typeof level1Result] as any;
                        const level5Nested = (level5Result as any)[field];
                        expect(level5Nested).toBeDefined();
                        Object.keys(level1Nested).forEach(nestedField => {
                            expect(level5Nested).toHaveProperty(nestedField);
                            expect(level5Nested[nestedField]).toEqual(level1Nested[nestedField]);
                        });
                    } else {
                        // For primitive values, they should be exactly the same
                        expect((level5Result as any)[field]).toEqual((level1Result as any)[field]);
                    }
                });
            });
        });
    });

    describe('filterPropertiesByIntensity - Bulk Operations', () => {
        const multipleProperties = [mockProperty, sparseProperty as PropertyDetail, noIdProperty as PropertyDetail];
        
        test('should filter multiple properties successfully', async () => {
            const result = await filterPropertiesByIntensity(multipleProperties, 3);
            
            expect(result.filteredProperties).toHaveLength(3);
            expect(result.metadata.originalCount).toBe(3);
            expect(result.metadata.filteredCount).toBe(3);
            expect(result.metadata.intensityLevel).toBe(3);
        });

        test('should provide accurate metadata', async () => {
            const result = await filterPropertiesByIntensity(multipleProperties, 5);
            
            expect(result.metadata.config).toBeDefined();
            expect(result.metadata.config.level).toBe(5);
            expect(result.metadata.config.name).toBe('Market Analysis');
            expect(result.metadata.tokenEstimate).toBeDefined();
            expect(result.metadata.tokenEstimate.totalTokens).toBeGreaterThan(0);
        });

        test('should handle empty property array', async () => {
            const result = await filterPropertiesByIntensity([], 3);
            
            expect(result.filteredProperties).toHaveLength(0);
            expect(result.metadata.originalCount).toBe(0);
            expect(result.metadata.tokenEstimate.totalTokens).toBe(0);
        });

        test('should default to level 3 when no level specified', async () => {
            const result = await filterPropertiesByIntensity(multipleProperties);
            
            expect(result.metadata.intensityLevel).toBe(3);
            expect(result.metadata.config.level).toBe(3);
        });
    });

    describe('Token Estimation Functions', () => {
        
        describe('estimateTokenConsumption', () => {
            test('should calculate tokens correctly', () => {
                const result = estimateTokenConsumption(5, 3);
                
                expect(result.totalTokens).toBe(5 * 300); // Level 3 = 300 tokens per property (updated)
                expect(result.tokensPerProperty).toBe(300);
                expect(result.recommendation).toBeDefined();
            });

            test('should provide warnings for high token consumption', () => {
                const result = estimateTokenConsumption(100, 8); // High consumption scenario
                
                expect(result.totalTokens).toBe(100 * 1800);
                expect(result.warning).toBeDefined();
                expect(result.warning).toContain('High token consumption');
            });

            test('should handle invalid intensity levels', () => {
                expect(() => {
                    estimateTokenConsumption(5, 11);
                }).toThrow('Invalid intensity level: 11');
                
                expect(() => {
                    estimateTokenConsumption(5, 0);
                }).toThrow('Invalid intensity level: 0');
            });

            test('should provide appropriate recommendations', () => {
                const lowConsumption = estimateTokenConsumption(5, 1);
                const moderateConsumption = estimateTokenConsumption(20, 5);
                const highConsumption = estimateTokenConsumption(50, 8);
                
                expect(lowConsumption.recommendation).toContain('efficient');
                expect(moderateConsumption.recommendation).toBeDefined();
                expect(highConsumption.recommendation).toContain('reducing');
            });
        });

        describe('validateIntensityLevel', () => {
            test('should validate valid intensity levels', () => {
                const result = validateIntensityLevel(5, 10);
                
                expect(result.isValid).toBeTruthy();
                expect(result.adjustedLevel).toBe(5);
                expect(result.warnings).toHaveLength(0);
            });

            test('should adjust invalid intensity levels', () => {
                const result = validateIntensityLevel(15, 5);
                
                expect(result.isValid).toBeFalsy();
                expect(result.adjustedLevel).toBe(3); // Default level
                expect(result.warnings.length).toBeGreaterThan(0);
                expect(result.warnings[0]).toContain('Invalid intensity level 15');
            });

            test('should warn about high token consumption', () => {
                const result = validateIntensityLevel(8, 50); // High consumption
                
                expect(result.warnings.length).toBeGreaterThan(0);
                expect(result.warnings.some(w => w.includes('High token consumption'))).toBeTruthy();
            });

            test('should provide level recommendations', () => {
                const bulkResult = validateIntensityLevel(8, 20); // High level with many properties
                const detailResult = validateIntensityLevel(3, 2); // Low level with few properties
                
                expect(bulkResult.recommendation).toContain('bulk');
                expect(detailResult.recommendation).toContain('higher intensity');
            });
        });
    });

    describe('Utility Functions', () => {
        
        test('getIntensityLevelInfo should return correct config', () => {
            const level3 = getIntensityLevelInfo(3);
            expect(level3).toBeDefined();
            expect(level3?.level).toBe(3);
            expect(level3?.name).toBe('Buyer Essentials');
            
            const invalid = getIntensityLevelInfo(15);
            expect(invalid).toBeNull();
        });

        test('getAllIntensityLevels should return all levels in order', () => {
            const allLevels = getAllIntensityLevels();
            
            expect(allLevels).toHaveLength(10);
            expect(allLevels[0].level).toBe(1);
            expect(allLevels[9].level).toBe(10);
            
            // Verify sorted order
            for (let i = 1; i < allLevels.length; i++) {
                expect(allLevels[i].level).toBeGreaterThan(allLevels[i-1].level);
            }
        });
    });

    describe('Performance and Memory Tests', () => {
        
        test('should handle large property objects without memory issues', () => {
            // Create a property with many fields
            const largeProperty = { ...mockProperty };
            for (let i = 0; i < 1000; i++) {
                (largeProperty as any)[`dynamicField${i}`] = `value${i}`;
            }
            
            const startTime = Date.now();
            const result = filterPropertyByIntensity(largeProperty, 5);
            const endTime = Date.now();
            
            console.log(`Large property filtering took ${endTime - startTime}ms`);
            
            expect(endTime - startTime).toBeLessThan(1000); // Should complete within 1 second
            expect(result).toBeDefined();
        });

        test('should handle bulk operations efficiently', async () => {
            const manyProperties = Array(100).fill(null).map((_, i) => ({
                ...mockProperty,
                id: `property-${i}`
            }));
            
            const startTime = Date.now();
            const result = await filterPropertiesByIntensity(manyProperties, 3);
            const endTime = Date.now();
            
            console.log(`Bulk filtering 100 properties took ${endTime - startTime}ms`);
            
            expect(result.filteredProperties).toHaveLength(100);
            expect(endTime - startTime).toBeLessThan(5000); // Should complete within 5 seconds
        });
    });

    describe('Integration Readiness Tests', () => {
        
        test('should be ready for property tool integration', () => {
            // Test the interface that would be used by property tools
            const mockToolInput = {
                properties: [mockProperty, sparseProperty],
                intensityLevel: 3
            };
            
            // Simulate how a property tool would use this
            const processToolInput = async (input: typeof mockToolInput) => {
                const validated = validateIntensityLevel(input.intensityLevel, input.properties.length);
                const result = await filterPropertiesByIntensity(input.properties as PropertyDetail[], validated.adjustedLevel);
                
                return {
                    success: true,
                    properties: result.filteredProperties,
                    metadata: result.metadata,
                    warnings: validated.warnings
                };
            };
            
            expect(processToolInput(mockToolInput)).resolves.toBeDefined();
        });

        test('should handle missing intensity level parameter', async () => {
            // Test default behavior when no intensity level provided
            const result = await filterPropertiesByIntensity([mockProperty]);
            
            expect(result.metadata.intensityLevel).toBe(3); // Should default to 3
        });
    });
});

describe('Critical Issues Summary', () => {
    test('should document all identified issues', () => {
        const criticalIssues = [
            {
                issue: 'Field Duplication in Level Definitions',
                severity: 'HIGH',
                description: 'Fields are duplicated across levels, making cumulative logic confusing',
                example: 'latitude, longitude appear in both level 1 and level 2'
            },
            {
                issue: 'Limited Nested Field Support',
                severity: 'HIGH', 
                description: 'Only supports one level of nesting (parent.child), not deeper nesting',
                example: 'Cannot handle fields like "building.details.area"'
            },
            {
                issue: 'Address Object vs Flat Fields Conflict',
                severity: 'MEDIUM',
                description: 'Level 1 includes both entire address object AND individual address fields',
                example: 'Both "address" and "street" fields are included, causing duplication'
            },
            {
                issue: 'Inconsistent Type Handling',
                severity: 'MEDIUM',
                description: 'Mix of proper typing and any casting creates type safety issues',
                example: 'property[field as keyof PropertyDetail] vs (property as any)[field]'
            },
            {
                issue: 'Arbitrary Token Estimates',
                severity: 'MEDIUM',
                description: 'Token estimates appear arbitrary without clear methodology',
                example: 'Level 1: 50 tokens, Level 2: 100 tokens - no clear basis'
            },
            {
                issue: 'Missing Integration',
                severity: 'HIGH',
                description: 'Feature is not integrated into property tools yet',
                example: 'No tool parameter for intensityLevel, no usage in property handlers'
            }
        ];

        console.log('\n=== CRITICAL ISSUES IDENTIFIED ===');
        criticalIssues.forEach((issue, index) => {
            console.log(`${index + 1}. ${issue.issue} (${issue.severity})`);
            console.log(`   Description: ${issue.description}`);
            console.log(`   Example: ${issue.example}\n`);
        });

        expect(criticalIssues.length).toBe(6);
    });
});