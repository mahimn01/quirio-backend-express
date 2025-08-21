// services/client/types.ts

/** Client note data */
export interface ClientNote {
	id?: string;
	clientId?: string;
	date: Date;
	content: string;
	author: string;
	category?: string;
}

/** Property details data */
export interface PropertyDetails {
	id: string;
	street: string;
	city: string;
	state: string;
	zipCode: string;
	price: number;
	bedrooms: number;
	bathrooms: number;
	squareFootage: number;
	yearBuilt?: number;
	propertyType?: string;
	description?: string;
	features?: string[];
	status?: string;
	listedDate?: Date;
	images?: string[];
	metadata?: Record<string, any>;
	[key: string]: any;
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
	desiredGarageSpaces?: number;
	desiredStories?: number;
	desiredLivingAreaMin?: number;
	desiredLivingAreaMax?: number;
	desiredLotSizeMin?: number;
	desiredLotSizeMax?: number;
	otherPreferences?: Record<string, any>;
	buyerPreferences?: Record<string, any>;

	// Status information
	currentStage?: string;
	clientType?: string;

	// Home selling information
	homeBeingSold?: string;
	currentHome?: string;
	isSellingCurrentHome?: boolean;

	// Associated information
	realtorId?: string;
	realtor?: {
		id: string;
		fullName: string;
		email?: string;
		[key: string]: any;
	};
	finalPickedHomeId?: string;
	finalPickedHome?: PropertyDetails;

	// Notes
	notes?: ClientNote[];

	// Properties
	interestedHomes?: PropertyDetails[];
	suggestedHomes?: PropertyDetails[];
	ownedHomes?: PropertyDetails[];

	// Timestamps
	createdAt: Date;
	updatedAt?: Date;

	// Other fields
	[key: string]: any;
}