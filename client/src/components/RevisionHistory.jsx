import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Clock, X } from 'lucide-react';
import styles from './RevisionHistory.module.css';

const formatTime = (isoString) => {
  const date = new Date(isoString);
  return new Intl.DateTimeFormat('en-AU', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
  }).format(date);
};

// Map internal stage/category IDs to human names
const FieldMap = {
  title: 'Title',
  description: 'Description',
  category_id: 'Category',
  status: 'Status',
  stage_id: 'Stage',
  pinned: 'Pinned Status',
  flagged_for_discussion: 'Discussion Flag',
  tags: 'Tags',
  impact: 'Impact',
  effort: 'Effort',
  owner: 'Owner',
  key_stakeholder: 'Stakeholder',
  priority: 'Priority',
  is_published: 'Published Status',
  is_reviewed: 'Reviewed Status',
  internal_notes: 'Internal Notes',
  dependencies: 'Dependencies',
  rejection_reason: 'Reason for Not Proceeding',
  jira_issue_key: 'Jira Issue',
  jira_child_keys: 'Jira Child Issues'
};

const formatJiraKeys = (value) => [].concat(value ?? []).join(', ') || '(None)';

const RevisionHistory = ({ isOpen, onClose, revisions, categories = [], stages = [] }) => {
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => { document.body.style.overflow = 'unset'; };
  }, [isOpen]);

  if (!isOpen) return null;

  const getCategoryName = (id) => categories.find(c => c.id === id)?.name || '(None)';
  const getStageName = (id) => stages.find(s => s.id === id)?.name || id;

  const renderChangeText = (fieldKey, changeObj) => {
    const fieldName = FieldMap[fieldKey] || fieldKey;
    
    if (changeObj.updated) {
      return <li>{fieldName} was updated</li>;
    }
    
    let { old, new: newVal } = changeObj;
    
    if (fieldKey === 'category_id') {
      old = changeObj.old_name || getCategoryName(old);
      newVal = changeObj.new_name || getCategoryName(newVal);
    } else if (fieldKey === 'stage_id') {
      old = changeObj.old_name || getStageName(old);
      newVal = changeObj.new_name || getStageName(newVal);
    } else if (typeof old === 'boolean' || typeof newVal === 'boolean') {
      old = old ? 'Yes' : 'No';
      newVal = newVal ? 'Yes' : 'No';
    } else if (fieldKey.startsWith('jira_')) {
      old = formatJiraKeys(old);
      newVal = formatJiraKeys(newVal);
    }

    return <li>Changed {fieldName} from "{old}" to "{newVal}"</li>;
  };

  // Portalled to <body>: the modal is used inside stacking contexts (the feature form is
  // position: relative; z-index: 1) where its own z-index could not lift it above siblings
  // such as the sticky notes column and footer.
  return createPortal(
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={e => e.stopPropagation()}>
        <div className={styles.header}>
          <h3 className={styles.title}>
            <Clock size={18} strokeWidth={2.3} className={styles.titleIcon} />
            Revision History
          </h3>
          <button className={styles.closeBtn} onClick={onClose} aria-label="Close">
            <X size={20} strokeWidth={2.5} />
          </button>
        </div>

        <div className={styles.content}>
          {!revisions || revisions.length === 0 ? (
            <div className={styles.emptyState}>No change history found for this feature.</div>
          ) : (
            <div className={styles.list}>
              {revisions.map(rev => {
                const isCreation = rev.changes?.action === 'created';
                const fields = rev.changes?.fields || {};
                
                return (
                  <div key={rev.id} className={styles.item}>
                    <div className={styles.meta}>
                      <span className={styles.user}>{rev.changed_by}</span>
                      <span>{formatTime(rev.changed_at)}</span>
                    </div>
                    <ul className={styles.changes}>
                      {isCreation ? (
                        <li>Feature was created</li>
                      ) : (
                        Object.keys(fields).map(field => (
                          <React.Fragment key={field}>
                            {renderChangeText(field, fields[field])}
                          </React.Fragment>
                        ))
                      )}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default RevisionHistory;
