import api from './client';

const send = (method, path, body) =>
  api(`/api/digests${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

/** `from` is an ISO date. Leave it out to continue from the last finalised digest. */
export const fetchDigests = () => api('/api/digests');
export const previewDigest = (from) => send('POST', '/preview', { from });
export const createDigest = ({ from, options }) => send('POST', '', { from, options });
export const fetchDigest = (id) => api(`/api/digests/${id}`);
export const updateDigest = (id, { title, content }) => send('PUT', `/${id}`, { title, content });
export const regenerateDigest = (id, options) => send('POST', `/${id}/regenerate`, { options });
export const finaliseDigest = (id) => send('POST', `/${id}/finalise`);
export const deleteDigest = (id) => send('DELETE', `/${id}`);
