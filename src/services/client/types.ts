// services/client/types.ts

/** Client note data */
export interface ClientNote {
	date: Date;
	content: string;
	author: string;
	category?: string;
}

/** Client details data */
export interface ClientDetails {
	// Basic information
	id: string;
	fullName: string;
	email?: string;
	phoneNumber?: string;

	// Financial information
	annualIncome?: number;
	creditScore?: number;
	employmentStatus?: string;

	// Property preferences
	desiredPropertyType?: string;
	budgetMin?: number;
	budgetMax?: number;
	preferredLocations?: string[];
	desiredBedrooms?: number;
	desiredBathrooms?: number;
	otherPreferences?: Record<string, any>;
	buyerPreferences?: Record<string, any>;

	// Status information
	currentStage?: string;
	clientType?: string;

	// Associated information
	realtorId?: string;
	realtor?: {
		id: string;
		fullName: string;
		email?: string;
		[key: string]: any;
	};
	finalPickedHomeId?: string;
	finalPickedHome?: any;

	// Notes
	notes?: ClientNote[];

	// Properties
	interestedHomes?: any[];
	suggestedHomes?: any[];
	ownedHomes?: any[];

	// Timestamps
	createdAt: Date;
	updatedAt?: Date;

	// Other fields
	[key: string]: any;
}