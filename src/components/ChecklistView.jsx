import { useEffect, useState } from 'react';
import { fmtDate, fmtTime, mondayOf } from '../data';
import { FREQ_LABEL, GROUPS, can, checklistStats, doneFor, dueMins, fmtMins, forGroup } from '../logic';
import { useStore } from '../store';

const cache = new Map();

function Evidence({ path }) {
  const { actions } = useStore();
  const [url, setUrl] = useState(cache.get(path) ?? '');
  useEffect(() => {
    let off = false;
    if (!cache.has(path))
      actions
        .photoUrl(path)
        .then((u) => {
          cache.set(path, u);
          if (!off) setUrl(u);
        })
        .catch(() => {});
    return () => {
      off = true;
    };
  }, [path, actions]);
  return url ? (
    <a href={url} target="_blank" rel="noreferrer">
      <img className="ck-thumb" src={url} alt="Photo attached to this check" />
    </a>
  ) : (
    <span className="sub">Loading photo…</span>
  );
}

export default function ChecklistView({ id, group, onBack }) {
  const { state, map, actions } = useStore();
  const full = state.checklists.find((c) => c.id === id);
  const cl = full && group ? forGroup(full, group) ?? full : full;
  const groupName = GROUPS.find((g) => g[0] === group)?.[1];
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(false);
  const [adding, setAdding] = useState({});
  const [editing, setEditing] = useState(null);

  if (!cl) return <button className="btn" onClick={onBack}>Back</button>;
  const nowMins = state.now.getHours() * 60 + state.now.getMinutes();
  const st = checklistStats(cl, map, state.today, nowMins);
  const owner = can.editChecklists(state.role);
  const week = mondayOf(state.today);
  const signed = state.signoffs.find((x) => x.checklistId === cl.id && x.weekStart === week);

  const openPanel = (item, cur) => {
    if (open === item.id) return setOpen(null);
    setOpen(item.id);
    setNote(cur?.note ?? '');
    setFile(null);
  };
  const save = async (section, item, status) => {
    setBusy(true);
    const ok = await actions.record(cl, section, item, status, note.trim(), file);
    setBusy(false);
    if (ok) setOpen(null);
  };

  return (
    <>
      <button className="ck-back" onClick={onBack}>← Overview</button>
      <div className="page-h">
        <div>
          <h1>{cl.title}</h1>
          {groupName && <span className="ck-pill">{groupName} checks</span>}
          <p>{cl.description}</p>
        </div>
        {owner && (
          <button className="btn" onClick={() => setEdit((e) => !e)} aria-pressed={edit}>
            {edit ? 'Done editing' : 'Edit this checklist'}
          </button>
        )}
      </div>
      <p className="sub">
        {st.done} of {st.due} done{st.prob ? ` · ${st.prob} problem${st.prob > 1 ? 's' : ''}` : ''}{st.over ? ` · ${st.over} overdue` : ''}. Your name and the time are saved with each tick.
        {!owner && ' Only owners can change what is on a checklist.'}
      </p>

      {cl.sections.map((s) => {
        const dm = dueMins(s.dueTime);
        const late = s.frequency === 'daily' && dm != null && nowMins > dm;
        const left = s.items.filter((it) => !doneFor(map, s, it, state.today)).length;
        return (
          <section key={s.id} className="ck-card">
            <header>
              <h3>{s.title}</h3>
              <span className={`ck-pill ${late && left ? 'warn' : ''}`}>
                {FREQ_LABEL[s.frequency]}
                {s.frequency === 'daily' && dm != null ? ` · due by ${fmtMins(dm)}` : ''}
              </span>
            </header>
            {edit && s.frequency === 'daily' && (
              <div className="ck-addrow">
                <label htmlFor={`due-${s.id}`}>Due by</label>
                <input id={`due-${s.id}`} type="time" defaultValue={s.dueTime ? s.dueTime.slice(0, 5) : ''} onBlur={(e) => actions.setSectionTime(s.id, e.target.value)} />
              </div>
            )}
            {s.items.map((it) => {
              const cur = doneFor(map, s, it, state.today);
              const sts = cur?.status ?? '';
              return (
                <div key={it.id}>
                  <div className={`ck-item ${sts === 'problem' ? 'problem' : ''}`}>
                    <button className={`ck-chk ${sts}`} onClick={() => actions.tick(cl, s, it)} aria-label={`${sts === 'ok' ? 'Undo' : sts === 'problem' ? 'Mark fixed' : 'Tick'}: ${it.label}`}>
                      {sts === 'problem' ? '!' : '✓'}
                    </button>
                    <div className="ck-txt">
                      {editing === it.id ? (
                        <EditRow item={it} onDone={() => setEditing(null)} />
                      ) : (
                        <>
                          <b>{it.label}</b>
                          {it.detail && <small>{it.detail}</small>}
                        </>
                      )}
                      {cur && (
                        <div className="ck-stamp">
                          {sts === 'problem' ? 'Problem reported' : 'Done'} by {cur.by} at {fmtTime(cur.at)}
                        </div>
                      )}
                      {cur?.note && <div className={`ck-note ${sts === 'problem' ? 'bad' : ''}`}>{cur.note}</div>}
                      {cur?.photoPath && <Evidence path={cur.photoPath} />}
                    </div>
                    {edit ? (
                      <div className="ck-acts">
                        <button className="btn small" onClick={() => setEditing(editing === it.id ? null : it.id)}>Edit</button>
                        <button className="btn small" onClick={() => actions.removeItem(it.id)}>Remove</button>
                      </div>
                    ) : (
                      <button className="btn small" onClick={() => openPanel(it, cur)}>{cur ? 'Edit' : 'Note / photo'}</button>
                    )}
                  </div>
                  {open === it.id && !edit && (
                    <div className="ck-panel">
                      <label htmlFor={`note-${it.id}`}>Note (optional)</label>
                      <textarea id={`note-${it.id}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did you see or do?" />
                      <div className="row">
                        <label className="btn small" htmlFor={`photo-${it.id}`}>{file ? 'Change photo' : 'Add photo'}</label>
                        <input id={`photo-${it.id}`} type="file" accept="image/*" capture="environment" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                        {file && <span className="sub">{file.name}</span>}
                      </div>
                      <div className="row">
                        <button className="btn primary" disabled={busy} onClick={() => save(s, it, 'ok')}>Save as done</button>
                        <button className="btn danger" disabled={busy} onClick={() => save(s, it, 'problem')}>Report a problem</button>
                        <button className="btn" onClick={() => setOpen(null)}>Cancel</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {edit && (
              <div className="ck-addrow">
                <input
                  aria-label={`New item in ${s.title}`}
                  placeholder="New item"
                  value={adding[s.id] ?? ''}
                  onChange={(e) => setAdding({ ...adding, [s.id]: e.target.value })}
                />
                <button
                  className="btn primary"
                  disabled={!(adding[s.id] ?? '').trim()}
                  onClick={() => {
                    actions.addItem(cl, s, adding[s.id].trim());
                    setAdding({ ...adding, [s.id]: '' });
                  }}
                >
                  Add
                </button>
              </div>
            )}
          </section>
        );
      })}

      {cl.requiresSignoff && (!group || group === 'daily') && (
        <div className="ck-sign">
          <div>
            <b>Weekly manager sign-off</b>
            <div className="sub">
              {signed ? `Signed by ${signed.by} on ${fmtDate(signed.at.slice(0, 10), { weekday: 'short', day: 'numeric', month: 'short' })}` : `Week of ${fmtDate(week, { day: 'numeric', month: 'short' })}, not signed yet`}
            </div>
          </div>
          {signed ? (
            <span className="ck-pill ok">Signed</span>
          ) : can.signoff(state.role) ? (
            <button className="btn primary" onClick={() => actions.signOff(cl)}>Sign off this week</button>
          ) : (
            <span className="ck-pill mute">Manager signs</span>
          )}
        </div>
      )}
    </>
  );
}

function EditRow({ item, onDone }) {
  const { actions } = useStore();
  const [label, setLabel] = useState(item.label);
  const [detail, setDetail] = useState(item.detail);
  return (
    <div className="ck-edit">
      <input aria-label="Item" value={label} onChange={(e) => setLabel(e.target.value)} />
      <input aria-label="How to do it" value={detail} placeholder="How to do it (optional)" onChange={(e) => setDetail(e.target.value)} />
      <button
        className="btn small primary"
        disabled={!label.trim()}
        onClick={() => {
          actions.editItem(item.id, label.trim(), detail.trim());
          onDone();
        }}
      >
        Save
      </button>
    </div>
  );
}
