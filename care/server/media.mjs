import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function createMediaStore(directory, bucket) {
  const local = {
    put: async (id, bytes) => {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(join(directory, id), bytes, { flag: 'wx', mode: 0o600 });
    },
    read: id => readFile(join(directory, id)),
    remove: id => unlink(join(directory, id)),
  };
  if (!bucket) return { storage: 'local', local };

  const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = await import('@aws-sdk/client-s3');
  const s3 = new S3Client({});
  const object = id => ({ Bucket: bucket, Key: 'donghaeng/' + id });
  return {
    storage: 's3',
    local,
    s3: {
      put: (id, bytes) => s3.send(new PutObjectCommand({
        ...object(id), Body: bytes, ContentType: 'application/octet-stream', ServerSideEncryption: 'AES256',
      })),
      read: async id => {
        const response = await s3.send(new GetObjectCommand(object(id)));
        return Buffer.from(await response.Body.transformToByteArray());
      },
      remove: id => s3.send(new DeleteObjectCommand(object(id))),
    },
    close: () => s3.destroy(),
  };
}
