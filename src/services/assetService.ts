import path from 'path';
import fs from 'fs';
import environment from '../config/environment';

// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AssetService {
    private static getAssetPath(filename: string): string {
        return path.join(__dirname, '../assets/images', filename);
    }

    static getLogoSvg(): string {
        try {
            const logoPath = this.getAssetPath('quirio-logo.svg');
            return fs.readFileSync(logoPath, 'utf8');
        } catch (error) {
            console.error('Error reading logo SVG:', error);
            // Fallback SVG if file can't be read
            return `<svg width="60" height="60" viewBox="0 0 60 60" xmlns="http://www.w3.org/2000/svg">
                <circle cx="30" cy="30" r="28" fill="none" stroke="#4A90E2" stroke-width="4"/>
                <circle cx="30" cy="30" r="20" fill="none" stroke="#4A90E2" stroke-width="3"/>
                <circle cx="30" cy="30" r="12" fill="none" stroke="#4A90E2" stroke-width="3"/>
                <circle cx="30" cy="30" r="4" fill="#4A90E2"/>
                <path d="M30 30 L45 30" stroke="#4A90E2" stroke-width="3" stroke-linecap="round"/>
            </svg>`;
        }
    }

    static getAssetUrl(filename: string): string {
        return `${environment.APP_URL}/api/assets/images/${filename}`;
    }
}

export default AssetService;