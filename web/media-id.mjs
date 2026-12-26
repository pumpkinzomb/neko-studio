import {createHash} from 'node:crypto';

/** Opaque, stable ID for one project file. Paths never leave the tool layer. */
export const mediaIdFor = (projectId, relativePath) =>
  'm_' + createHash('sha256').update('media-v1\n' + projectId + '\n' + relativePath).digest('hex').slice(0, 24);
