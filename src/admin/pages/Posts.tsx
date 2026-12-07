import { useState } from 'react';
import { NotebookLinearIcon } from '@solar-icons/react';
import { useApi } from '../api';
import { fullDate, timeAgo } from '../format';
import PostEditor from './PostEditor';

export interface PostRow {
  id: number;
  slug: string;
  title: string;
  status: 'utkast' | 'klar';
  publish_at: string | null;
  updated_at: string;
  updated_by_name: string | null;
}

export type PostState = 'utkast' | 'schemalagd' | 'publicerad';
export const stateOf = (p: { status: string; publish_at: string | null }): PostState =>
  p.status !== 'klar' ? 'utkast' : p.publish_at && new Date(p.publish_at) > new Date() ? 'schemalagd' : 'publicerad';

// Nästa lediga tisdag eller fredag kl. 06:00 som ingen annan post redan ligger på.
export function nextSlot(posts: PostRow[]): Date {
  const taken = new Set(posts.filter((p) => p.publish_at).map((p) => new Date(p.publish_at!).toDateString()));
  const d = new Date();
  d.setHours(6, 0, 0, 0);
  do d.setDate(d.getDate() + 1);
  while (![2, 5].includes(d.getDay()) || taken.has(d.toDateString()));
  return d;
}

const FILTERS: { id: 'alla' | PostState; label: string }[] = [
  { id: 'alla', label: 'Alla' },
  { id: 'schemalagd', label: 'Schemalagda' },
  { id: 'publicerad', label: 'Publicerade' },
  { id: 'utkast', label: 'Utkast' },
];
const PILL: Record<PostState, string> = { utkast: 'warn', schemalagd: '', publicerad: 'ny' };
const LABEL: Record<PostState, string> = { utkast: 'Utkast', schemalagd: 'Schemalagd', publicerad: 'Publicerad' };

export default function Posts({ isAdmin }: { isAdmin: boolean }) {
  const list = useApi<{ posts: PostRow[] }>('/api/admin/posts');
  // Vald post ligger i adressen (?post=12 eller ?post=ny) så att en omladdning inte tappar var man var.
  const [open, setOpen] = useState<string | null>(() => new URLSearchParams(window.location.search).get('post'));
  // Nyckeln byts bara när man öppnar en post, inte när en ny post får sitt id, så att editorn inte laddas om efter första sparningen.
  const [editorKey, setEditorKey] = useState(0);
  const [filter, setFilter] = useState<'alla' | PostState>('alla');

  const remember = (id: string | null) => {
    window.history.replaceState(null, '', id ? `?post=${id}` : window.location.pathname);
    setOpen(id);
  };
  const show = (id: string | null) => {
    remember(id);
    setEditorKey((k) => k + 1);
    if (!id) list.reload();
  };

  const posts = list.data?.posts ?? [];
  if (open) {
    if (open === 'ny' && !list.data) return <div className="adm-skeleton" />;
    return <PostEditor key={editorKey} id={open === 'ny' ? null : Number(open)} posts={posts} isAdmin={isAdmin} onClose={() => show(null)} onCreated={(id) => remember(String(id))} />;
  }

  // Schemalagda i den ordning de går ut, övriga nyast först.
  const visible = posts
    .filter((p) => filter === 'alla' || stateOf(p) === filter)
    .sort((a, b) => {
      const t = (p: PostRow) => new Date(p.publish_at ?? p.updated_at).getTime();
      return filter === 'publicerad' ? t(b) - t(a) : t(a) - t(b);
    });
  const upcoming = posts.filter((p) => stateOf(p) === 'schemalagd').map((p) => p.publish_at!).sort()[0];

  return (
    <>
      <div className="adm-head-wrap">
        <h1 className="adm-h1">Montagelådan</h1>
        <p className="adm-sub" style={{ marginBottom: 0 }}>
          {upcoming ? `Nästa post publiceras ${fullDate(upcoming)}` : 'Inget schemalagt just nu'}
        </p>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <div className="adm-tabs" style={{ marginBottom: 0 }}>
          {FILTERS.map((f) => (
            <button key={f.id} type="button" className={`adm-tab${filter === f.id ? ' is-active' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>
        <button type="button" className="adm-btn" onClick={() => show('ny')}><NotebookLinearIcon size={18} /> Ny post</button>
      </div>

      {list.error && <div className="adm-alert error">{list.error}</div>}
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Rubrik</th><th>Status</th><th>Publiceras</th><th>Senast ändrad</th></tr></thead>
          <tbody>
            {list.loading && !list.data && <tr><td colSpan={4}><div className="adm-skeleton" /></td></tr>}
            {list.data && visible.length === 0 && <tr><td colSpan={4} className="adm-cell-sub">Inga poster här.</td></tr>}
            {visible.map((p) => {
              const state = stateOf(p);
              return (
                <tr key={p.id} onClick={() => show(String(p.id))} style={{ cursor: 'pointer' }}>
                  <td>
                    <button type="button" className="adm-rowlink">{p.title}</button>
                    <div className="adm-cell-sub">/montageladan/{p.slug}</div>
                  </td>
                  <td><span className={`adm-pill ${PILL[state]}`}>{LABEL[state]}</span></td>
                  <td>{p.publish_at ? fullDate(p.publish_at) : '–'}</td>
                  <td className="adm-cell-sub">{timeAgo(p.updated_at)}{p.updated_by_name ? ` av ${p.updated_by_name}` : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
