import { TONES, LENGTHS, LAYOUTS } from '../../../utils/digest';
import styles from './AdminDigestsPage.module.css';

const SELECTS = [['tone', 'Tone', TONES], ['length', 'Length', LENGTHS], ['layout', 'Layout', LAYOUTS]];

const DigestOptionsFields = ({ value, onChange, disabled }) => (
  <>
    <div className={styles.fieldRow}>
      {SELECTS.map(([key, label, choices]) => (
        <label key={key} className={styles.field}>
          <span className={styles.label}>{label}</span>
          <select
            className={styles.input}
            value={value[key]}
            onChange={(e) => onChange({ ...value, [key]: e.target.value })}
            disabled={disabled}
          >
            {choices.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          </select>
        </label>
      ))}
    </div>
    <label className={styles.field}>
      <span className={styles.label}>Extra instructions (optional)</span>
      <textarea
        className={styles.input}
        rows={2}
        maxLength={1000}
        placeholder="For example: finish each item with a question for the group"
        value={value.instructions}
        onChange={(e) => onChange({ ...value, instructions: e.target.value })}
        disabled={disabled}
      />
    </label>
  </>
);

export default DigestOptionsFields;
