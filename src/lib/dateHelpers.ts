interface DateHelpers {
	getCurrentDateTime: () => string;
	formatDate: (date: Date) => string;
	addDays: (date: Date, days: number) => Date;
	daysBetween: (date1: Date, date2: Date) => number;
	isFutureDate: (date: Date) => boolean;
}

const dateHelpers: DateHelpers = {
	/**
	 * Get the current date and time in ISO format
	 * @returns Current date and time in ISO format
	 */
	getCurrentDateTime: (): string => {
		return new Date().toISOString();
	},

	/**
	 * Format a date to YYYY-MM-DD
	 * @param date - The date to format
	 * @returns Formatted date string
	 */
	formatDate: (date: Date): string => {
		return date.toISOString().split('T')[0];
	},

	/**
	 * Add days to a date
	 * @param date - The starting date
	 * @param days - Number of days to add
	 * @returns New date
	 */
	addDays: (date: Date, days: number): Date => {
		const result = new Date(date);
		result.setDate(result.getDate() + days);
		return result;
	},

	/**
	 * Calculate the difference in days between two dates
	 * @param date1 - The first date
	 * @param date2 - The second date
	 * @returns The difference in days
	 */
	daysBetween: (date1: Date, date2: Date): number => {
		const oneDay = 24 * 60 * 60 * 1000; // hours*minutes*seconds*milliseconds
		const diffDays = Math.round(
			Math.abs((date1.getTime() - date2.getTime()) / oneDay),
		);
		return diffDays;
	},

	/**
	 * Check if a date is in the future
	 * @param date - The date to check
	 * @returns True if the date is in the future, false otherwise
	 */
	isFutureDate: (date: Date): boolean => {
		const now = new Date();
		return date.getTime() > now.getTime();
	},
};

export default dateHelpers;
