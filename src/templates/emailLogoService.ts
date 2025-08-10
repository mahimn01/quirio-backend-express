import fs from 'fs';
import path from 'path';
import environment from '../config/environment';

export interface LogoOptions {
    method: 'base64' | 'hosted' | 'cid' | 'fallback' | 'webp';
    width?: string;
    height?: string;
    alt?: string;
}

// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class EmailLogoService {
    private static readonly SRC_ASSETS_DIR = path.join(process.cwd(), 'src/assets/images');
    private static readonly DIST_ASSETS_DIR = path.join(process.cwd(), 'dist/assets/images');
    private static resolvePath(filename: string) {
        const candidates = [
            path.join(this.SRC_ASSETS_DIR, filename),
            path.join(this.DIST_ASSETS_DIR, filename),
        ];
        for (const p of candidates) {
            try {
                if (fs.existsSync(p)) return p;
            } catch {
                // ignore
            }
        }
        return candidates[0];
    }

    private static readonly LOGO_PATH = EmailLogoService.resolvePath('quirioLogo.png');
    
    // Actual Quirio logo as base64
    private static readonly QUIRIO_LOGO_BASE64 = `data:image/png;base64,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`;
    
    // Hosted URLs (point to Next.js public assets)
    private static readonly HOSTED_WEBP_URL = `${environment.APP_URL}/quirioLogo.webp`;
    private static readonly HOSTED_PNG_URL = `${environment.APP_URL}/quirioLogo.png`;
    
    // WebP logo path
    private static readonly WEBP_LOGO_PATH = EmailLogoService.resolvePath('quirioLogo.webp');
    
    // Legacy HTML-returning API (unused by MJML now but kept for compatibility)
    static getEmailLogo(options: LogoOptions = { method: 'fallback' }): string {
        const { method = 'fallback', width = '60px', height = '60px', alt = 'Quirio' } = options;
        switch (method) {
            case 'webp':
                return this.getWebpLogo(width, height, alt);
            case 'hosted':
                return this.getHostedLogo(width, height, alt);
            case 'cid':
                return this.getCIDLogo(width, height, alt);
            case 'base64':
                return this.getBase64Logo(width, height, alt);
            default:
                return this.getWebpLogo(width, height, alt);
        }
    }

    // New simple API for MJML <mj-image src="...">
    static getLogoSrc(): string {
        try {
            // Prefer WebP if present
            if (fs.existsSync(this.WEBP_LOGO_PATH)) {
                const webpBuffer = fs.readFileSync(this.WEBP_LOGO_PATH);
                return `data:image/webp;base64,${webpBuffer.toString('base64')}`;
            }
        } catch {
            // ignore and fall back
        }
        // Fall back to embedded PNG base64
        return this.QUIRIO_LOGO_BASE64;
    }
    
    /**
     * Base64 embedded logo (works in most clients)
     */
    private static getBase64Logo(width: string, height: string, alt: string): string {
        return `<img src="${this.QUIRIO_LOGO_BASE64}" alt="${alt}" width="${width}" height="${height}" style="display: block; margin: 0 auto; border: 0; max-width: ${width}; height: auto;" />`;
    }
    
    /**
     * WebP logo (modern, efficient format)
     */
    private static getWebpLogo(width: string, height: string, alt: string): string {
        try {
            const webpBase64 = this.getWebpBase64();
            return `<img src="${webpBase64}" alt="${alt}" width="${width}" height="${height}" style="display: block; margin: 0 auto; border: 0; max-width: ${width}; height: auto;" />`;
        } catch (error) {
            console.warn('Failed to load WebP logo, falling back to PNG base64');
            return this.getBase64Logo(width, height, alt);
        }
    }

    /**
     * Hosted logo from CDN/server (best for deliverability)
     */
    private static getHostedLogo(width: string, height: string, alt: string): string {
        return `<img src="${this.HOSTED_WEBP_URL}" alt="${alt}" width="${width}" height="${height}" style="display: block; margin: 0 auto; border: 0; max-width: ${width}; height: auto;" />`;
    }
    
    /**
     * CID (Content-ID) attachment logo (most reliable)
     */
    private static getCIDLogo(width: string, height: string, alt: string): string {
        return `<img src="cid:quirio-logo" alt="${alt}" width="${width}" height="${height}" style="display: block; margin: 0 auto; border: 0; max-width: ${width}; height: auto;" />`;
    }
    
    
    /**
     * Get logo with multiple fallbacks for maximum compatibility
     */
    static getMultiFallbackLogo(width: string = '60px', height: string = '60px', alt: string = 'Quirio'): string {
        try {
            const webpBase64 = this.getWebpBase64();
            return `
            <!--[if !mso]><!-->
            <img src="${webpBase64}" alt="${alt}" width="${width}" height="${height}" style="display: block; margin: 0 auto; border: 0; max-width: ${width}; height: auto;" />
            <!--<![endif]-->
            <!--[if mso]>
            <img src="${this.HOSTED_PNG_URL}" alt="${alt}" width="${width}" height="${height}" style="display: block; margin: 0 auto; border: 0; max-width: ${width}; height: auto;" />
            <![endif]-->
            `;
        } catch (error) {
            console.warn('WebP logo not available, using PNG base64');
            return `<img src="${this.QUIRIO_LOGO_BASE64}" alt="${alt}" width="${width}" height="${height}" style="display: block; margin: 0 auto; border: 0; max-width: ${width}; height: auto;" />`;
        }
    }
    
    /**
     * Get logo as CID attachment for nodemailer
     */
    static getLogoAttachment() {
        try {
            if (fs.existsSync(this.LOGO_PATH)) {
                return {
                    filename: 'quirio-logo.png',
                    content: fs.readFileSync(this.LOGO_PATH),
                    cid: 'quirio-logo',
                    contentType: 'image/png'
                } as const;
            }
            if (fs.existsSync(this.WEBP_LOGO_PATH)) {
                return {
                    filename: 'quirio-logo.webp',
                    content: fs.readFileSync(this.WEBP_LOGO_PATH),
                    cid: 'quirio-logo',
                    contentType: 'image/webp'
                } as const;
            }
        } catch (error) {
            console.warn('Could not read logo file for CID attachment:', error);
        }
        return null;
    }

    /** Generate a CID attachment object for a QR image from a data URL */
    static getQrAttachmentFromDataUrl(dataUrl: string) {
        try {
            const match = dataUrl.match(/^data:(.*?);base64,(.*)$/);
            if (!match) return null;
            const mime = match[1] || 'image/png';
            const b64 = match[2];
            const buffer = Buffer.from(b64, 'base64');
            const ext = mime.includes('png') ? 'png' : mime.includes('jpeg') ? 'jpg' : 'png';
            return {
                filename: `twofa-qr.${ext}`,
                content: buffer,
                cid: 'twofa-qr-code',
                contentType: mime,
            };
        } catch (error) {
            console.warn('Failed to build QR CID attachment:', error);
            return null;
        }
    }
    
    /**
     * Generate proper base64 from local file
     */
    static generateBase64FromFile(): string {
        try {
            if (fs.existsSync(this.LOGO_PATH)) {
                const logoBuffer = fs.readFileSync(this.LOGO_PATH);
                return `data:image/png;base64,${logoBuffer.toString('base64')}`;
            }
        } catch (error) {
            console.warn('Could not read logo file for base64 generation:', error);
        }
        return this.QUIRIO_LOGO_BASE64;
    }

    /**
     * Get WebP logo as base64
     */
    private static getWebpBase64(): string {
        try {
            if (fs.existsSync(this.WEBP_LOGO_PATH)) {
                const webpBuffer = fs.readFileSync(this.WEBP_LOGO_PATH);
                return `data:image/webp;base64,${webpBuffer.toString('base64')}`;
            }
        } catch (error) {
            console.warn('Could not read WebP logo file:', error);
        }
        throw new Error('WebP logo not available');
    }
}