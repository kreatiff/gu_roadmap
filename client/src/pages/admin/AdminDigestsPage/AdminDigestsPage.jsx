import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import AdminLayout from '../../../components/AdminLayout';
import { fetchDigests, previewDigest, createDigest } from '../../../api/digests';
import { DEFAULT_OPTIONS, describeCounts, digestError, formatDay, startOfDay, toDateInput } from '../../../utils/digest';
import DigestOptionsFields from './DigestOptionsFields';
import styles from './AdminDigestsPage.module.css';

const FIRST_DIGEST_DAYS = 14;

const NewDigestForm = ({ lastPeriodTo, initialOptions, aiConfigured }) => {
  const navigate = useNavigate();
  const [sinceLast, setSinceLast] = useState(Boolean(lastPeriodTo));
  const [day, setDay] = useState(() => toDateInput(new Date(Date.now() - FIRST_DIGEST_DAYS * 86_400_000)));
  const [options, setOptions] = useState(initialOptions);
  const [preview, setPreview] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');

  const from = sinceLast ? lastPeriodTo : day && startOfDay(day);

  useEffect(() => {
    if (!from) return undefined;
    let cancelled = false;
    previewDigest(from)
      .then((result) => { if (!cancelled) setPreview({ from, counts: describeCounts(result.counts) }); })
      .catch((err) => { if (!cancelled) setPreview({ from, error: digestError(err, 'Could not check this period.') }); });
    return () => { cancelled = true; };
  }, [from]);

  // A preview for a different start date is out of date
  const current = preview?.from === from ? preview : null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setGenerating(true);
    setError('');
    try {
      const digest = await createDigest({ from, options });
      navigate(`/admin/digests/${digest.id}`);
    } catch (err) {
      setError(digestError(err, 'The digest could not be generated. Please try again.'));
      setGenerating(false);
    }
  };

  let previewText = 'Checking what changed…';
  if (!from) previewText = 'Choose a start date.';
  else if (current?.error) previewText = current.error;
  else if (current?.counts.length === 0) previewText = 'Nothing has changed in this period and there are no open discussion points.';

  return (
    <form className={styles.panel} onSubmit={handleSubmit}>
      <h2 className={styles.h2}>New digest</h2>

      <fieldset className={styles.fieldset} disabled={generating}>
        <legend className={styles.label}>Cover changes since</legend>
        {lastPeriodTo && (
          <label className={styles.radio}>
            <input type="radio" name="period" checked={sinceLast} onChange={() => setSinceLast(true)} />
            My last digest ({formatDay(lastPeriodTo)})
          </label>
        )}
        <div className={styles.dateChoice}>
          {lastPeriodTo && (
            <label className={styles.radio}>
              <input type="radio" name="period" checked={!sinceLast} onChange={() => setSinceLast(false)} />
              A date
            </label>
          )}
          <input
            type="date"
            aria-label="Start date"
            className={`${styles.input} ${styles.dateInput}`}
            value={day}
            max={toDateInput(new Date())}
            onChange={(e) => { setDay(e.target.value); setSinceLast(false); }}
          />
        </div>
      </fieldset>

      <div className={styles.preview} aria-live="polite">
        {current?.counts?.length > 0 ? (
          <ul className={styles.counts}>
            {current.counts.map(([count, label]) => <li key={label}><strong>{count}</strong> {label}</li>)}
          </ul>
        ) : previewText}
      </div>

      <DigestOptionsFields value={options} onChange={setOptions} disabled={generating} />

      {!aiConfigured && <p className={styles.error}>AI is not configured on the server, so digests cannot be generated.</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}

      <button
        type="submit"
        className={styles.primaryBtn}
        disabled={generating || !aiConfigured || !current?.counts?.length}
      >
        <Sparkles size={16} aria-hidden="true" />
        {generating ? 'Writing digest…' : 'Generate digest'}
      </button>
    </form>
  );
};

const AdminDigestsPage = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchDigests()
      .then(setData)
      .catch((err) => setError(digestError(err, 'Your digests could not be loaded.')));
  }, []);

  return (
    <AdminLayout>
      <div className={styles.content}>
        <header className={styles.header}>
          <h1 className={styles.h1}>Digests</h1>
          <p className={styles.intro}>Talking points for your meetings. Only you see your digests here.</p>
        </header>

        {error && <p className={styles.error} role="alert">{error}</p>}
        {!data && !error && <p className={styles.muted}>Loading digests…</p>}

        {data && (
          <div className={styles.columns}>
            <NewDigestForm
              lastPeriodTo={data.lastPeriodTo}
              initialOptions={{ ...DEFAULT_OPTIONS, ...data.digests[0]?.options }}
              aiConfigured={data.aiConfigured}
            />

            <section>
              <h2 className={styles.h2}>My digests</h2>
              {data.digests.length === 0 ? (
                <p className={styles.muted}>
                  Digests you generate are kept here. Finalise one after your meeting and the next will pick up where it ended.
                </p>
              ) : (
                <ul className={styles.list}>
                  {data.digests.map((d) => (
                    <li key={d.id}>
                      <Link to={`/admin/digests/${d.id}`} className={styles.row}>
                        <span className={styles.rowText}>
                          <span className={styles.rowTitle}>{d.title}</span>
                          <span className={styles.muted}>{formatDay(d.periodFrom)} to {formatDay(d.periodTo)}</span>
                        </span>
                        <span className={d.status === 'final' ? styles.badgeFinal : styles.badgeDraft}>
                          {d.status === 'final' ? 'Final' : 'Draft'}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </AdminLayout>
  );
};

export default AdminDigestsPage;
