import multer, { StorageEngine, Multer } from 'multer';
import { RequestHandler } from 'express';
import path from 'path';
import fs from 'fs';
import environment from '../config/environment';

interface FileInfo {
  filename: string;
  path: string;
  mimetype: string;
  size: number;
}

class FileStorageService {
  private storageProvider: string;
  private uploadPath: string;
  private storage: StorageEngine;
  public upload: Multer;

  constructor() {
    this.storageProvider = environment.FILE_STORAGE_PROVIDER;
    this.uploadPath = path.join(__dirname, '../../uploads');

    if (!fs.existsSync(this.uploadPath)) {
      fs.mkdirSync(this.uploadPath, { recursive: true });
    }

    this.storage = multer.diskStorage({
      destination: (req, file, cb) => {
        cb(null, this.uploadPath);
      },
      filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
        cb(
          null,
          file.fieldname +
            '-' +
            uniqueSuffix +
            path.extname(file.originalname),
        );
      },
    });

    this.upload = multer({ storage: this.storage });
  }

  getUploadMiddleware(fieldName: string): RequestHandler {
    return this.upload.single(fieldName);
  }

  async saveFile(file: Express.Multer.File): Promise<FileInfo> {
    // In this local implementation, the file is already saved by multer
    // In a cloud storage implementation, you would upload the file here
    return {
      filename: file.filename,
      path: file.path,
      mimetype: file.mimetype,
      size: file.size,
    };
  }

  async getFileUrl(filename: string): Promise<string> {
    // In a local implementation, you might serve files through your application
    // In a cloud storage implementation, this would return a public URL
    return `/uploads/${filename}`;
  }

  async deleteFile(filename: string): Promise<void> {
    const filePath = path.join(this.uploadPath, filename);
    return new Promise((resolve, reject) => {
      fs.unlink(filePath, (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }

  // New method to safely get the upload directory
  async getUploadDirectory(): Promise<string> {
    return this.uploadPath;
  }
  
  // Method to check if a file exists
  async fileExists(filename: string): Promise<boolean> {
    const filePath = path.join(this.uploadPath, filename);
    try {
      await fs.promises.access(filePath, fs.constants.F_OK);
      return true;
    } catch (error) {
      return false;
    }
  }
}

export default new FileStorageService();