import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, RefreshCw, Trash2 } from 'lucide-react';
import AdminLayout from '../../../components/AdminLayout';
import ConfirmDialog from '../../../components/ConfirmDialog';
import RichTextEditor from '../../../components/RichTextEditor';
import { useToast } from '../../../contexts/ToastContext';
import { fetchDigest, updateDigest, regenerateDigest, finaliseDigest, deleteDigest } from '../../../api/digests';
import { DEFAULT_OPTIONS, digestError, formatDay } from '../../../utils/digest';
import DigestOptionsFields from './DigestOptionsFields';
import styles from './AdminDigestsPage.module.css';

const DigestEditor = ({ initialDigest }) => {
  const navigate = useNavigate();
  const { addToast } = useToast();
  const [digest, setDigest] = useState(initialDigest);
  const [title, setTitle] = useState(initialDigest.title);
  const [content, setContent] = useState(initialDigest.content);
  const [options, setOptions] = useState({ ...DEFAULT_OPTIONS, ...initialDigest.options });
  const [editorVersion, setEditorVersion] = useState(0);
  const [showOptions, setShowOptions] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(null);

  const isFinal = digest.status === 'final';
  const isDirty = title !== digest.title || content !== digest.content;

  // Warn before unsaved edits are lost, whether closing the tab or following a link in the app
  useEffect(() => {
    if (!isDirty) return undefined;
    const onUnload = (e) => { e.preventDefault(); };
    const onClick = (e) => {
      const link = e.target.closest?.('a[href]');
      if (!link || link.origin !== window.location.origin || link.closest('.ProseMirror')) return;
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      setConfirm({ type: 'leave', to: link.pathname + link.search });
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [isDirty]);

  const run = async (name, action, fallback) => {
    setConfirm(null);
    setBusy(name);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(digestError(err, fallback));
    } finally {
      setBusy(null);
    }
  };

  const saveEdits = async () => {
    const saved = await updateDigest(digest.id, { title, content });
    setDigest(saved);
    setTitle(saved.title);
  };

  const handleSave = () => run('save', async () => {
    await saveEdits();
    addToast('Digest saved', 'success');
  }, 'The digest could not be saved. Please try again.');

  const handleRegenerate = () => run('regenerate', async () => {
    const rewritten = await regenerateDigest(digest.id, options);
    // The title is untouched by regenerating, so keep any unsaved change to it
    setDigest(rewritten);
    setContent(rewritten.content);
    setEditorVersion((v) => v + 1);
    setShowOptions(false);
    addToast('Digest rewritten', 'success');
  }, 'The digest could not be rewritten. Please try again.');

  const handleFinalise = () => run('finalise', async () => {
    if (isDirty) await saveEdits();
    setDigest(await finaliseDigest(digest.id));
    setShowOptions(false);
    addToast('Digest finalised', 'success');
  }, 'The digest could not be finalised. Please try again.');

  const handleDelete = () => run('delete', async () => {
    await deleteDigest(digest.id);
    addToast('Digest deleted', 'success');
    navigate('/admin/digests');
  }, 'The digest could not be deleted. Please try again.');

  const dialogs = {
    leave: {
      title: 'Leave without saving?',
      message: 'Your changes to this digest have not been saved.',
      confirmText: 'Leave without saving',
      cancelText: 'Keep editing',
      onConfirm: () => navigate(confirm.to),
    },
    regenerate: {
      title: 'Rewrite this digest?',
      message: 'This replaces the current text, including any edits you made.',
      confirmText: 'Rewrite digest',
      onConfirm: handleRegenerate,
    },
    finalise: {
      title: 'Finalise this digest?',
      message: `Your next digest will start from ${formatDay(digest.periodTo)}. You can still edit this one, but not rewrite it with AI.`,
      confirmText: 'Finalise digest',
      variant: 'primary',
      onConfirm: handleFinalise,
    },
    delete: {
      title: 'Delete this digest?',
      message: isFinal
        ? 'This cannot be undone. If this is your latest final digest, your next one will go back to starting from the final digest before it.'
        : 'This cannot be undone.',
      confirmText: 'Delete digest',
      onConfirm: handleDelete,
    },
  };

  return (
    <>
      <header>
        <input
          className={styles.titleInput}
          aria-label="Digest title"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          disabled={Boolean(busy)}
        />
        <p className={styles.meta}>
          <span className={isFinal ? styles.badgeFinal : styles.badgeDraft}>{isFinal ? 'Final' : 'Draft'}</span>
          Covers {formatDay(digest.periodFrom)} to {formatDay(digest.periodTo)}
        </p>
      </header>

      <div className={styles.toolbar}>
        <button type="button" className={styles.primaryBtn} onClick={handleSave} disabled={Boolean(busy) || !isDirty || !title.trim()}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
        {!isFinal && (
          <>
            <button type="button" className={styles.secondaryBtn} onClick={() => setConfirm({ type: 'finalise' })} disabled={Boolean(busy) || !title.trim()}>
              <Check size={16} aria-hidden="true" /> {busy === 'finalise' ? 'Finalising…' : 'Finalise'}
            </button>
            <button type="button" className={styles.secondaryBtn} onClick={() => setShowOptions((s) => !s)} aria-expanded={showOptions} disabled={Boolean(busy)}>
              <RefreshCw size={16} aria-hidden="true" /> Rewrite with AI
            </button>
          </>
        )}
        <button type="button" className={`${styles.secondaryBtn} ${styles.deleteBtn}`} onClick={() => setConfirm({ type: 'delete' })} disabled={Boolean(busy)}>
          <Trash2 size={16} aria-hidden="true" /> Delete
        </button>
        {isDirty && <span className={styles.muted}>Unsaved changes</span>}
      </div>

      {error && <p className={styles.error} role="alert">{error}</p>}

      {showOptions && (
        <div className={styles.panel}>
          <DigestOptionsFields value={options} onChange={setOptions} disabled={Boolean(busy)} />
          <button type="button" className={styles.primaryBtn} onClick={() => setConfirm({ type: 'regenerate' })} disabled={Boolean(busy)}>
            {busy === 'regenerate' ? 'Rewriting…' : 'Rewrite digest'}
          </button>
        </div>
      )}

      {/* The editor only reads its value when it mounts, so a rewrite needs a new one */}
      <div inert={Boolean(busy)} className={busy === 'regenerate' ? styles.rewriting : undefined}>
        <RichTextEditor key={editorVersion} value={content} onChange={setContent} placeholder="Write your talking points…" />
      </div>

      {confirm && <ConfirmDialog {...dialogs[confirm.type]} onCancel={() => setConfirm(null)} />}
    </>
  );
};

const AdminDigestPage = () => {
  const { id } = useParams();
  const [digest, setDigest] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchDigest(id)
      .then((d) => { if (!cancelled) setDigest(d); })
      .catch((err) => { if (!cancelled) setError(digestError(err, 'This digest could not be loaded.')); });
    return () => { cancelled = true; };
  }, [id]);

  return (
    <AdminLayout>
      <div className={`${styles.content} ${styles.editorContent}`}>
        <Link to="/admin/digests" className={styles.backLink}><ArrowLeft size={16} aria-hidden="true" /> All digests</Link>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {!digest && !error && <p className={styles.muted}>Loading digest…</p>}
        {digest && <DigestEditor key={digest.id} initialDigest={digest} />}
      </div>
    </AdminLayout>
  );
};

export default AdminDigestPage;
