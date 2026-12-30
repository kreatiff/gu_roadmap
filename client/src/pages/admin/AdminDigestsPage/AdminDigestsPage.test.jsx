import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import AdminDigestsPage from './AdminDigestsPage';
import AdminDigestPage from './AdminDigestPage';
import * as api from '../../../api/digests';
import { startOfDay, toDateInput } from '../../../utils/digest';

vi.mock('../../../api/digests');
vi.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ addToast: () => {} }) }));
vi.mock('../../../components/AdminLayout', () => ({ default: ({ children }) => children }));
vi.mock('../../../components/RichTextEditor', async () => {
  const { useState } = await import('react');
  // Like the real editor, only reads `value` when it mounts
  const Editor = ({ value, onChange }) => {
    const [text, setText] = useState(value);
    return <textarea aria-label="Body" value={text} onChange={(e) => { setText(e.target.value); onChange(e.target.value); }} />;
  };
  return { default: Editor };
});

const digest = {
  id: 'd1', title: 'Digest 15 Dec 2026', status: 'draft', content: 'Original',
  periodFrom: '2026-12-01T00:00:00Z', periodTo: '2026-12-15T00:00:00Z',
  options: { tone: 'direct', length: 'brief', layout: 'by_item', instructions: 'Ask questions' },
};
const list = { digests: [digest], lastPeriodTo: '2026-12-10T00:00:00.000Z', aiConfigured: true };

const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/admin/digests" element={<AdminDigestsPage />} />
      <Route path="/admin/digests/:id" element={<AdminDigestPage />} />
    </Routes>
  </MemoryRouter>
);

beforeEach(() => {
  vi.clearAllMocks();
  api.fetchDigests.mockResolvedValue(list);
  api.fetchDigest.mockResolvedValue(digest);
  api.previewDigest.mockResolvedValue({ counts: { stageMoves: 2, notes: 1 } });
});

describe('Digests page', () => {
  it('continues from the last digest with the last used options, then opens the new digest', async () => {
    api.createDigest.mockResolvedValue({ id: 'd1' });
    renderAt('/admin/digests');
    expect(await screen.findByText('stage moves')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Generate digest' }));
    expect(await screen.findByDisplayValue(digest.title)).toBeInTheDocument();
    expect(api.createDigest).toHaveBeenCalledWith({ from: list.lastPeriodTo, options: digest.options });
  });

  it('starts a first digest 14 days back', async () => {
    api.fetchDigests.mockResolvedValue({ digests: [], lastPeriodTo: null, aiConfigured: true });
    renderAt('/admin/digests');
    await screen.findByText('stage moves');
    expect(api.previewDigest).toHaveBeenCalledWith(startOfDay(toDateInput(new Date(Date.now() - 14 * 86_400_000))));
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('cannot generate a digest when nothing changed', async () => {
    api.previewDigest.mockResolvedValue({ counts: { stageMoves: 0 } });
    renderAt('/admin/digests');
    expect(await screen.findByText(/Nothing has changed/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate digest' })).toBeDisabled();
  });

  it('shows why generating failed', async () => {
    api.createDigest.mockRejectedValue({ error: 'The AI could not write the digest.' });
    renderAt('/admin/digests');
    await screen.findByText('stage moves');
    fireEvent.click(screen.getByRole('button', { name: 'Generate digest' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The AI could not write the digest.');
  });
});

describe('Digest editor', () => {
  const edit = async (text) => fireEvent.change(await screen.findByLabelText('Body'), { target: { value: text } });

  it('saves edits', async () => {
    api.updateDigest.mockResolvedValue({ ...digest, content: 'Edited' });
    renderAt('/admin/digests/d1');
    await edit('Edited');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument());
    expect(api.updateDigest).toHaveBeenCalledWith('d1', { title: digest.title, content: 'Edited' });
  });

  it('asks before rewriting, then shows the new text', async () => {
    api.regenerateDigest.mockResolvedValue({ ...digest, content: 'Rewritten' });
    renderAt('/admin/digests/d1');
    fireEvent.click(await screen.findByRole('button', { name: 'Rewrite with AI' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rewrite digest' }));
    expect(api.regenerateDigest).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Rewrite digest' }).at(-1));
    await waitFor(() => expect(screen.getByLabelText('Body')).toHaveValue('Rewritten'));
  });

  it('saves unsaved edits when finalising, and then no longer offers a rewrite', async () => {
    api.updateDigest.mockResolvedValue({ ...digest, content: 'Edited' });
    api.finaliseDigest.mockResolvedValue({ ...digest, content: 'Edited', status: 'final' });
    renderAt('/admin/digests/d1');
    await edit('Edited');
    fireEvent.click(screen.getByRole('button', { name: 'Finalise' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finalise digest' }));
    expect(await screen.findByText('Final')).toBeInTheDocument();
    expect(api.updateDigest).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Rewrite with AI' })).not.toBeInTheDocument();
  });

  it('warns before a link discards unsaved edits', async () => {
    renderAt('/admin/digests/d1');
    await edit('Edited');
    fireEvent.click(screen.getByRole('link', { name: 'All digests' }));
    expect(screen.getByText('Leave without saving?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Leave without saving' }));
    expect(await screen.findByRole('heading', { name: 'Digests' })).toBeInTheDocument();
  });
});
