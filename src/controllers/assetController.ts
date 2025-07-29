import { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';

export const assetController = {
    async serveImage(req: Request, res: Response): Promise<void> {
        try {
            const { filename } = req.params;
            const imagePath = path.join(__dirname, '../assets/images', filename);
            
            // Check if file exists
            if (!fs.existsSync(imagePath)) {
                res.status(404).json({ error: 'Image not found' });
                return;
            }
            
            // Set appropriate content type based on extension
            const ext = path.extname(filename).toLowerCase();
            let contentType = 'application/octet-stream';
            
            switch (ext) {
                case '.svg':
                    contentType = 'image/svg+xml';
                    break;
                case '.png':
                    contentType = 'image/png';
                    break;
                case '.jpg':
                case '.jpeg':
                    contentType = 'image/jpeg';
                    break;
                case '.gif':
                    contentType = 'image/gif';
                    break;
            }
            
            res.setHeader('Content-Type', contentType);
            res.setHeader('Cache-Control', 'public, max-age=31536000'); // Cache for 1 year
            
            const fileStream = fs.createReadStream(imagePath);
            fileStream.pipe(res);
            
        } catch (error) {
            console.error('Error serving image:', error);
            res.status(500).json({ error: 'Failed to serve image' });
        }
    },

    async serveFont(req: Request, res: Response): Promise<void> {
        try {
            const { filename } = req.params;
            const fontPath = path.join(__dirname, '../assets/fonts', filename);
            
            // Check if file exists
            if (!fs.existsSync(fontPath)) {
                res.status(404).json({ error: 'Font not found' });
                return;
            }
            
            // Set appropriate content type based on extension
            const ext = path.extname(filename).toLowerCase();
            let contentType = 'application/octet-stream';
            
            switch (ext) {
                case '.otf':
                    contentType = 'font/otf';
                    break;
                case '.ttf':
                    contentType = 'font/ttf';
                    break;
                case '.woff':
                    contentType = 'font/woff';
                    break;
                case '.woff2':
                    contentType = 'font/woff2';
                    break;
            }
            
            res.setHeader('Content-Type', contentType);
            res.setHeader('Cache-Control', 'public, max-age=31536000'); // Cache for 1 year
            res.setHeader('Access-Control-Allow-Origin', '*'); // Allow cross-origin for fonts
            
            const fileStream = fs.createReadStream(fontPath);
            fileStream.pipe(res);
            
        } catch (error) {
            console.error('Error serving font:', error);
            res.status(500).json({ error: 'Failed to serve font' });
        }
    }
};

export default assetController;