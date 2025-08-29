import { DisclosureQuery } from '../types';

/**
 * DisclosureQueryProcessor - Processes and analyzes property disclosure queries
 * 
 * This processor handles:
 * - Property characteristic extraction (age, type, location, features)
 * - Disclosure requirement matching based on property attributes
 * - EPA and regulatory compliance analysis
 * - Property-specific risk assessment
 * 
 * Requirements: 4.1, 4.2, 4.5
 */
export class DisclosureQueryProcessor {
  private readonly propertyTypes = {
    'residential': [
      'residential', 'home', 'house', 'single family', 'single-family',
      'condo', 'condominium', 'townhome', 'townhouse', 'duplex',
      'apartment', 'multi family', 'multi-family', 'residential property'
    ],
    'commercial': [
      'commercial', 'business', 'office', 'retail', 'industrial',
      'warehouse', 'commercial property', 'investment property',
      'mixed use', 'mixed-use'
    ],
    'land': [
      'land', 'vacant land', 'lot', 'vacant lot', 'raw land',
      'undeveloped', 'buildable lot', 'acreage'
    ],
    'agricultural': [
      'farm', 'ranch', 'agricultural', 'farming', 'livestock',
      'crop land', 'pasture', 'agricultural property'
    ],
    'special_use': [
      'church', 'school', 'hospital', 'government', 'institutional',
      'special use', 'public building'
    ]
  };

  private readonly propertyFeatures = {
    'water_systems': [
      'well', 'private well', 'water well', 'septic', 'septic system',
      'septic tank', 'private sewer', 'on-site sewage', 'wastewater system'
    ],
    'environmental_hazards': [
      'lead paint', 'lead-based paint', 'asbestos', 'mold', 'radon',
      'underground storage tank', 'ust', 'contamination', 'hazardous material',
      'environmental hazard'
    ],
    'structural_features': [
      'pool', 'swimming pool', 'spa', 'hot tub', 'deck', 'balcony',
      'fireplace', 'chimney', 'basement', 'crawl space', 'attic'
    ],
    'utilities': [
      'electric', 'electrical', 'plumbing', 'hvac', 'heating', 'cooling',
      'air conditioning', 'gas', 'natural gas', 'propane'
    ],
    'safety_systems': [
      'smoke detector', 'carbon monoxide detector', 'security system',
      'alarm system', 'sprinkler system', 'fire suppression'
    ],
    'accessibility': [
      'wheelchair accessible', 'ada compliant', 'ramp', 'elevator',
      'accessible bathroom', 'wide doorways', 'accessibility features'
    ],
    'flood_zone': [
      'flood zone', 'floodplain', 'flood plain', 'fema flood zone',
      'flood insurance', 'flood risk', 'flood hazard'
    ]
  };

  private readonly locationFactors = {
    'texas_specific': [
      'texas', 'tx', 'harris county', 'dallas county', 'travis county',
      'bexar county', 'tarrant county', 'collin county'
    ],
    'coastal': [
      'coastal', 'gulf coast', 'hurricane zone', 'storm surge',
      'coastal area', 'beachfront', 'waterfront'
    ],
    'urban': [
      'city', 'urban', 'metropolitan', 'downtown', 'city limits',
      'municipal', 'incorporated'
    ],
    'rural': [
      'rural', 'country', 'unincorporated', 'county', 'outside city limits',
      'agricultural area'
    ],
    'special_districts': [
      'mud', 'municipal utility district', 'pid', 'public improvement district',
      'hoa', 'homeowners association', 'deed restricted'
    ]
  };

  private readonly ageThresholds = {
    'pre_1978': 1978,  // Lead paint disclosure threshold
    'pre_1980': 1980,  // Additional environmental concerns
    'pre_1990': 1990,  // Asbestos and other materials
    'new_construction': 2020  // Recent construction considerations
  };

  /**
   * Process a disclosure query and extract property characteristics
   */
  public processDisclosureQuery(
    propertyAge?: number,
    propertyType?: string,
    propertyLocation?: string,
    propertyFeatures?: string[]
  ): DisclosureQuery {
    const processedAge = this.processPropertyAge(propertyAge);
    const processedTypes = this.processPropertyType(propertyType);
    const processedLocations = this.processPropertyLocation(propertyLocation);
    const processedFeatures = this.processPropertyFeatures(propertyFeatures);

    return {
      propertyAge: processedAge,
      propertyType: processedTypes,
      propertyLocation: processedLocations,
      propertyFeatures: processedFeatures
    };
  }

  /**
   * Process property age and determine relevant thresholds
   */
  private processPropertyAge(age?: number): number | undefined {
    if (!age || age <= 0) {
      return undefined;
    }

    // Convert year built to age if it seems like a year
    if (age > 1900 && age <= new Date().getFullYear()) {
      return new Date().getFullYear() - age;
    }

    return age;
  }

  /**
   * Process and categorize property type
   */
  private processPropertyType(type?: string): string[] {
    if (!type) {
      return [];
    }

    const normalizedType = type.toLowerCase().trim();
    const detectedTypes: string[] = [];

    for (const [category, keywords] of Object.entries(this.propertyTypes)) {
      const hasMatch = keywords.some(keyword => normalizedType.includes(keyword));
      if (hasMatch) {
        detectedTypes.push(category);
      }
    }

    // If no specific type detected, try to infer
    if (detectedTypes.length === 0) {
      if (normalizedType.includes('property')) {
        detectedTypes.push('residential'); // Default assumption
      }
    }

    return detectedTypes;
  }

  /**
   * Process and categorize property location
   */
  private processPropertyLocation(location?: string): string[] {
    if (!location) {
      return [];
    }

    const normalizedLocation = location.toLowerCase().trim();
    const detectedLocations: string[] = [];

    for (const [category, keywords] of Object.entries(this.locationFactors)) {
      const hasMatch = keywords.some(keyword => normalizedLocation.includes(keyword));
      if (hasMatch) {
        detectedLocations.push(category);
      }
    }

    return detectedLocations;
  }

  /**
   * Process and categorize property features
   */
  private processPropertyFeatures(features?: string[]): string[] {
    if (!features || (Array.isArray(features) && features.length === 0)) {
      return [];
    }

    const list: string[] = Array.isArray(features)
      ? features
          .filter((f) => f !== null && f !== undefined)
          .map((f) => String(f))
      : typeof (features as any) === 'string'
        ? [String(features)]
        : [];

    if (list.length === 0) return [];

    const detectedFeatures: string[] = [];
    const normalizedFeatures = list.map(f => f.toLowerCase().trim());

    for (const [category, keywords] of Object.entries(this.propertyFeatures)) {
      const hasMatch = normalizedFeatures.some(feature =>
        keywords.some(keyword => feature.includes(keyword))
      );
      if (hasMatch) {
        detectedFeatures.push(category);
      }
    }

    return detectedFeatures;
  }

  /**
   * Analyze property for disclosure requirements based on characteristics
   */
  public analyzeDisclosureRequirements(query: DisclosureQuery): {
    requiredDisclosures: string[];
    riskFactors: string[];
    urgentRequirements: string[];
    recommendations: string[];
  } {
    const requiredDisclosures: string[] = [];
    const riskFactors: string[] = [];
    const urgentRequirements: string[] = [];
    const recommendations: string[] = [];

    // Age-based requirements
    if (query.propertyAge) {
      this.analyzeAgeRequirements(
        query.propertyAge,
        requiredDisclosures,
        riskFactors,
        urgentRequirements
      );
    }

    // Type-based requirements
    for (const type of query.propertyType) {
      this.analyzeTypeRequirements(
        type,
        requiredDisclosures,
        riskFactors,
        recommendations
      );
    }

    // Location-based requirements
    for (const location of query.propertyLocation) {
      this.analyzeLocationRequirements(
        location,
        requiredDisclosures,
        riskFactors,
        recommendations
      );
    }

    // Feature-based requirements
    for (const feature of query.propertyFeatures) {
      this.analyzeFeatureRequirements(
        feature,
        requiredDisclosures,
        riskFactors,
        urgentRequirements
      );
    }

    return {
      requiredDisclosures: [...new Set(requiredDisclosures)],
      riskFactors: [...new Set(riskFactors)],
      urgentRequirements: [...new Set(urgentRequirements)],
      recommendations: [...new Set(recommendations)]
    };
  }

  /**
   * Analyze age-based disclosure requirements
   */
  private analyzeAgeRequirements(
    age: number,
    requiredDisclosures: string[],
    riskFactors: string[],
    urgentRequirements: string[]
  ): void {
    const currentYear = new Date().getFullYear();
    const yearBuilt = currentYear - age;

    // Pre-1978 lead paint requirements
    if (yearBuilt < this.ageThresholds.pre_1978) {
      requiredDisclosures.push('lead_paint_disclosure');
      urgentRequirements.push('EPA Lead-Based Paint Disclosure (Federal Law)');
      riskFactors.push('Pre-1978 construction - lead paint risk');
    }

    // Pre-1980 additional environmental concerns
    if (yearBuilt < this.ageThresholds.pre_1980) {
      riskFactors.push('Potential asbestos in building materials');
      requiredDisclosures.push('environmental_hazard_disclosure');
    }

    // Pre-1990 additional material concerns
    if (yearBuilt < this.ageThresholds.pre_1990) {
      riskFactors.push('Older electrical and plumbing systems');
      riskFactors.push('Potential HVAC system issues');
    }

    // New construction considerations
    if (yearBuilt >= this.ageThresholds.new_construction) {
      requiredDisclosures.push('new_construction_warranty');
      riskFactors.push('New construction - warranty and defect considerations');
    }
  }

  /**
   * Analyze type-based disclosure requirements
   */
  private analyzeTypeRequirements(
    type: string,
    requiredDisclosures: string[],
    riskFactors: string[],
    recommendations: string[]
  ): void {
    switch (type) {
      case 'residential':
        requiredDisclosures.push('seller_disclosure_notice');
        requiredDisclosures.push('property_condition_disclosure');
        recommendations.push('Consider home inspection');
        break;

      case 'commercial':
        requiredDisclosures.push('commercial_property_disclosure');
        requiredDisclosures.push('environmental_assessment');
        riskFactors.push('Commercial property environmental liability');
        recommendations.push('Phase I Environmental Assessment recommended');
        break;

      case 'land':
        requiredDisclosures.push('land_use_disclosure');
        requiredDisclosures.push('soil_condition_disclosure');
        riskFactors.push('Undeveloped land - utility and access considerations');
        break;

      case 'agricultural':
        requiredDisclosures.push('agricultural_use_disclosure');
        requiredDisclosures.push('water_rights_disclosure');
        riskFactors.push('Agricultural exemptions and restrictions');
        break;

      case 'special_use':
        requiredDisclosures.push('special_use_disclosure');
        requiredDisclosures.push('zoning_compliance_disclosure');
        riskFactors.push('Special use property - limited market');
        break;
    }
  }

  /**
   * Analyze location-based disclosure requirements
   */
  private analyzeLocationRequirements(
    location: string,
    requiredDisclosures: string[],
    riskFactors: string[],
    recommendations: string[]
  ): void {
    switch (location) {
      case 'texas_specific':
        requiredDisclosures.push('texas_seller_disclosure');
        requiredDisclosures.push('property_tax_disclosure');
        recommendations.push('Review Texas Property Code requirements');
        break;

      case 'coastal':
        requiredDisclosures.push('flood_zone_disclosure');
        requiredDisclosures.push('hurricane_risk_disclosure');
        riskFactors.push('Coastal property - hurricane and flood risk');
        recommendations.push('Flood insurance strongly recommended');
        break;

      case 'urban':
        requiredDisclosures.push('noise_disclosure');
        requiredDisclosures.push('traffic_disclosure');
        riskFactors.push('Urban property - noise and traffic considerations');
        break;

      case 'rural':
        requiredDisclosures.push('utility_availability_disclosure');
        requiredDisclosures.push('road_access_disclosure');
        riskFactors.push('Rural property - utility and access limitations');
        break;

      case 'special_districts':
        requiredDisclosures.push('special_district_disclosure');
        requiredDisclosures.push('hoa_disclosure');
        riskFactors.push('Special assessments and HOA fees');
        recommendations.push('Review MUD/PID documentation');
        break;
    }
  }

  /**
   * Analyze feature-based disclosure requirements
   */
  private analyzeFeatureRequirements(
    feature: string,
    requiredDisclosures: string[],
    riskFactors: string[],
    urgentRequirements: string[]
  ): void {
    switch (feature) {
      case 'water_systems':
        requiredDisclosures.push('water_system_disclosure');
        requiredDisclosures.push('septic_system_disclosure');
        riskFactors.push('Private water/sewer systems - maintenance responsibility');
        urgentRequirements.push('Water quality testing recommended');
        break;

      case 'environmental_hazards':
        requiredDisclosures.push('environmental_hazard_disclosure');
        urgentRequirements.push('Environmental assessment required');
        riskFactors.push('Known environmental hazards present');
        break;

      case 'structural_features':
        requiredDisclosures.push('structural_feature_disclosure');
        riskFactors.push('Additional maintenance and liability considerations');
        break;

      case 'utilities':
        requiredDisclosures.push('utility_system_disclosure');
        riskFactors.push('Utility system age and condition considerations');
        break;

      case 'safety_systems':
        requiredDisclosures.push('safety_system_disclosure');
        riskFactors.push('Safety system maintenance and testing required');
        break;

      case 'accessibility':
        requiredDisclosures.push('accessibility_disclosure');
        riskFactors.push('ADA compliance considerations');
        break;

      case 'flood_zone':
        requiredDisclosures.push('flood_zone_disclosure');
        urgentRequirements.push('Flood insurance disclosure required');
        riskFactors.push('Property in flood zone - insurance required');
        break;
    }
  }

  /**
   * Generate disclosure timeline based on property characteristics
   */
  public generateDisclosureTimeline(query: DisclosureQuery): {
    immediate: string[];
    beforeContract: string[];
    duringOptionPeriod: string[];
    beforeClosing: string[];
  } {
    const analysis = this.analyzeDisclosureRequirements(query);
    
    const immediate: string[] = [];
    const beforeContract: string[] = [];
    const duringOptionPeriod: string[] = [];
    const beforeClosing: string[] = [];

    // Categorize disclosures by timing
    for (const disclosure of analysis.requiredDisclosures) {
      switch (disclosure) {
        case 'lead_paint_disclosure':
        case 'seller_disclosure_notice':
        case 'property_condition_disclosure':
          beforeContract.push(disclosure);
          break;

        case 'environmental_assessment':
        case 'water_system_disclosure':
        case 'septic_system_disclosure':
          duringOptionPeriod.push(disclosure);
          break;

        case 'flood_zone_disclosure':
        case 'special_district_disclosure':
        case 'property_tax_disclosure':
          beforeClosing.push(disclosure);
          break;

        default:
          beforeContract.push(disclosure);
          break;
      }
    }

    // Add urgent requirements to immediate
    immediate.push(...analysis.urgentRequirements);

    return {
      immediate,
      beforeContract,
      duringOptionPeriod,
      beforeClosing
    };
  }

  /**
   * Calculate disclosure compliance score
   */
  public calculateComplianceScore(query: DisclosureQuery): {
    score: number;
    maxScore: number;
    completedRequirements: string[];
    missingRequirements: string[];
    criticalIssues: string[];
  } {
    const analysis = this.analyzeDisclosureRequirements(query);
    const totalRequirements = analysis.requiredDisclosures.length;
    const urgentCount = analysis.urgentRequirements.length;
    
    // For this implementation, we'll assume all requirements are missing
    // In a real implementation, this would check against actual disclosure status
    const completedRequirements: string[] = [];
    const missingRequirements = [...analysis.requiredDisclosures];
    const criticalIssues = [...analysis.urgentRequirements];

    const score = completedRequirements.length;
    const maxScore = totalRequirements;

    return {
      score,
      maxScore,
      completedRequirements,
      missingRequirements,
      criticalIssues
    };
  }

  /**
   * Extract property characteristics from natural language description
   */
  public extractFromDescription(description: string): DisclosureQuery {
    const normalizedDesc = description.toLowerCase().trim();
    
    // Extract age/year built
    let propertyAge: number | undefined;
    const yearMatch = normalizedDesc.match(/\b(19|20)\d{2}\b/);
    if (yearMatch) {
      const year = parseInt(yearMatch[0]);
      propertyAge = new Date().getFullYear() - year;
    }

    const ageMatch = normalizedDesc.match(/\b(\d+)\s*years?\s*old\b/);
    if (ageMatch && !propertyAge) {
      propertyAge = parseInt(ageMatch[1]);
    }

    // Extract property type
    const propertyTypes: string[] = [];
    for (const [type, keywords] of Object.entries(this.propertyTypes)) {
      const hasMatch = keywords.some(keyword => normalizedDesc.includes(keyword));
      if (hasMatch) {
        propertyTypes.push(type);
      }
    }

    // Extract location factors
    const locationFactors: string[] = [];
    for (const [location, keywords] of Object.entries(this.locationFactors)) {
      const hasMatch = keywords.some(keyword => normalizedDesc.includes(keyword));
      if (hasMatch) {
        locationFactors.push(location);
      }
    }

    // Extract features
    const features: string[] = [];
    for (const [feature, keywords] of Object.entries(this.propertyFeatures)) {
      const hasMatch = keywords.some(keyword => normalizedDesc.includes(keyword));
      if (hasMatch) {
        features.push(feature);
      }
    }

    return {
      propertyAge,
      propertyType: propertyTypes,
      propertyLocation: locationFactors,
      propertyFeatures: features
    };
  }
}