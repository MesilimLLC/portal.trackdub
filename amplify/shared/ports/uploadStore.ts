export type PutPresignInput = {
  key: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  expiresInSec: number;
};

export interface UploadStorePort {
  headObject(key: string): Promise<{ exists: boolean; sizeBytes?: number }>;
  presignPut(input: PutPresignInput): Promise<string>;
  presignGet(key: string, expiresInSec: number, downloadName?: string): Promise<string>;
}
