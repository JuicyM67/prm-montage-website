import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { useEditor, EditorContent, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { upload } from '@vercel/blob/client';
import { api } from '../api';
// @ts-ignore – delad vanlig JS
import { servicePages } from '../../../lib/service-pages.mjs';
import { nextSlot, stateOf, type PostRow } from './Posts';

const services = servicePages as [string, string][];
// Bilderna i Montagelådan (från Unsplash).
const POST_IMAGES = ['lufta-element', 'elementet-blir-inte-varmt', 'stopp-i-avloppet', 'avstangningsventil', 'droppande-kran', 'hanga-tavlor-och-hyllor', 'rengora-vattenlas', 'rengora-golvbrunn', 'byta-silikonfog', 'hur-hogt-ska-tvn-sitta', 'spackla-hal-i-vaggen', 'justera-dorr', 'diskmaskinen-lacker', 'installera-diskmaskin-sjalv', 'varmvattenberedaren-lacker', 'byta-toalettstol-sjalv', 'rot-avdraget-2027', 'imma-pa-fonstren', 'renovera-kok-i-var', 'mala-eller-byta-koksluckor', 'rengora-tvattmaskinen', 'toaletten-rinner', 'rengora-diskmaskinen', 'tvatta-och-olja-altanen', 'bygglov-for-altan', 'bygga-altan', 'smajobb-fore-visningen', 'rengora-koksflakten', 'installera-tvattmaskin-vid-flytt', 'byta-las-nar-du-flyttar', 'satta-upp-gardinstang', 'bygga-garderob', 'olja-bankskivan', 'vattensakra-fore-semestern', 'vatten-i-sommarstugan', 'lukt-fran-avloppet']
  .map((n) => `/assets/img/montageladan/${n}.webp`);
const PROJECT_IMAGES = [
  ...Array.from({ length: 14 }, (_, i) => `badrum-${String(i + 1).padStart(2, '0')}`),
  ...['bygg-01', 'bygg-02', 'bygg-03', 'bygg-04', 'bygg-05', 'kok-02', 'kok-03', 'kok-04', 'kok-05', 'hero-badrum', 'hero-bygg', 'hero-kok'],
].map((n) => `/assets/img/projekt/${n}.webp`)
  .concat(['tile-vvs', 'tile-smajobb', 'tile-lampor', 'tile-kok', 'tile-ikea'].map((n) => `/assets/img/unsplash/${n}.webp`), POST_IMAGES);

interface Form {
  title: string;
  slug: string;
  description: string;
  body_html: string;
  hero_image: string;
  hero_alt: string;
  services: string[];
  faqs: { q: string; a: string }[];
  status: 'utkast' | 'klar';
  publish_at: string; // värdet i datetime-local, lokal tid
}

const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const slugify = (s: string) => s.toLowerCase().replace(/[åä]/g, 'a').replace(/ö/g, 'o').replace(/é/g, 'e').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

interface Props {
  id: number | null;
  posts: PostRow[];
  isAdmin: boolean;
  onClose: () => void;
  onCreated: (id: number) => void;
}

export default function PostEditor({ id, posts, isAdmin, onClose, onCreated }: Props) {
  const [form, setForm] = useState<Form | null>(null);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) {
      setForm({ title: '', slug: '', description: '', body_html: '', hero_image: '', hero_alt: '', services: [], faqs: [], status: 'utkast', publish_at: toLocalInput(nextSlot(posts)) });
      return;
    }
    api<{ post: any }>(`/api/admin/posts?id=${id}`)
      .then(({ post }) => {
        setLocked(Boolean(post.deployed_at) || stateOf(post) === 'publicerad');
        setForm({ ...post, publish_at: post.publish_at ? toLocalInput(new Date(post.publish_at)) : '' });
      })
      .catch((e) => setError(e.message));
  }, [id]);

  if (error) return <><button type="button" className="adm-btn secondary small" onClick={onClose}>← Alla poster</button><div className="adm-alert error" style={{ marginTop: 16 }}>{error}</div></>;
  if (!form) return <div className="adm-skeleton" />;
  return <EditorForm id={id} initial={form} locked={locked} posts={posts} isAdmin={isAdmin} onClose={onClose} onCreated={onCreated} />;
}

function EditorForm({ id, initial, locked: initialLocked, posts, isAdmin, onClose, onCreated }: Props & { initial: Form; locked: boolean }) {
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState(() => JSON.stringify(initial));
  const [locked, setLocked] = useState(initialLocked);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [slugTouched, setSlugTouched] = useState(Boolean(initial.slug));
  const [preview, setPreview] = useState(false);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const dirty = JSON.stringify(form) !== saved;

  const editor = useEditor({
    extensions: [StarterKit.configure({
      heading: { levels: [2, 3] },
      codeBlock: false, code: false, horizontalRule: false, strike: false, underline: false,
      link: { openOnClick: false, autolink: false, HTMLAttributes: { target: null, rel: null } },
    })],
    content: initial.body_html,
    editorProps: { attributes: { class: 'adm-prose', 'aria-label': 'Brödtext' } },
    onUpdate: ({ editor }) => set('body_html', editor.isEmpty ? '' : editor.getHTML()),
  });

  // Editorn kan skriva om HTML:en (t.ex. lägga <p> i listpunkter) utan att något ändrats; jämför mot dess version.
  useEffect(() => {
    if (!editor || !initial.body_html) return;
    const normalized = editor.getHTML();
    setForm((f) => ({ ...f, body_html: normalized }));
    setSaved(JSON.stringify({ ...initial, body_html: normalized }));
  }, [editor]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = async (status: 'utkast' | 'klar', publishNow = false) => {
    setBusy(true);
    setNotice(null);
    const publish_at = publishNow ? toLocalInput(new Date()) : form.publish_at;
    try {
      const { post, deploy } = await api<{ post: any; deploy: { ok: boolean; reason?: string } | null }>('/api/admin/posts', {
        method: id ? 'PATCH' : 'POST',
        json: { ...form, id, status, publish_at: publish_at ? new Date(publish_at).toISOString() : null },
      });
      const next: Form = { ...post, body_html: form.body_html, publish_at: post.publish_at ? toLocalInput(new Date(post.publish_at)) : '' };
      setForm(next);
      setSaved(JSON.stringify(next));
      const state = stateOf(post);
      if (state === 'publicerad') setLocked(true);
      let text = state === 'publicerad' ? 'Sparad och publicerad.' : state === 'schemalagd' ? 'Sparad och schemalagd.' : 'Sparad som utkast.';
      if (deploy?.ok) text += ' Sajten byggs om, ändringen syns om ett par minuter.';
      setNotice(deploy && !deploy.ok ? { kind: 'error', text: `${text} ${deploy.reason}` } : { kind: 'ok', text });
      if (!id) onCreated(post.id);
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof Error ? e.message : 'Något gick fel.' });
    }
    setBusy(false);
  };

  const remove = async () => {
    if (!window.confirm(`Ta bort utkastet "${form.title}"? Det går inte att ångra.`)) return;
    try { await api(`/api/admin/posts?id=${id}`, { method: 'DELETE' }); onClose(); }
    catch (e) { setNotice({ kind: 'error', text: e instanceof Error ? e.message : 'Något gick fel.' }); }
  };

  const close = () => { if (!dirty || window.confirm('Du har osparade ändringar. Lämna ändå?')) onClose(); };

  const uploadImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const blob = await upload(`montageladan/${file.name}`, file, { access: 'public', handleUploadUrl: '/api/blob-upload' });
      set('hero_image', blob.url);
    } catch (err) {
      setNotice({ kind: 'error', text: `Bilden kunde inte laddas upp: ${err instanceof Error ? err.message : 'okänt fel'}` });
    }
    setBusy(false);
  };

  const state = stateOf({ status: form.status, publish_at: form.publish_at ? new Date(form.publish_at).toISOString() : null });
  const past = form.publish_at && new Date(form.publish_at) <= new Date();

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <button type="button" className="adm-btn secondary small" onClick={close}>← Alla poster</button>
        <button type="button" className="adm-btn secondary small" onClick={() => setPreview((p) => !p)}>{preview ? 'Redigera' : 'Förhandsvisa'}</button>
      </div>
      <h1 className="adm-h1">{form.title || 'Ny post'}</h1>
      <p className="adm-sub">{id && state === 'publicerad' ? 'Publicerad' : id && state === 'schemalagd' ? 'Schemalagd' : 'Utkast'}{dirty ? ' · osparade ändringar' : ''}</p>

      {notice && <div className={`adm-alert ${notice.kind}`} role="status">{notice.text}</div>}

      <div className="adm-editor-grid">
        <div>
          {preview ? (
            <div className="adm-card">
              {form.hero_image && <img src={form.hero_image} alt={form.hero_alt} style={{ width: '100%', borderRadius: 12 }} />}
              <h2 style={{ marginTop: 16 }}>{form.title}</h2>
              <div className="adm-prose" dangerouslySetInnerHTML={{ __html: editor?.getHTML() ?? '' }} />
              {form.faqs.map((f, i) => <div key={i} style={{ marginTop: 12 }}><strong>{f.q}</strong><p style={{ margin: '4px 0' }}>{f.a}</p></div>)}
            </div>
          ) : null}
          <div hidden={preview}>
            <div className="adm-card" style={{ marginBottom: 16 }}>
              <div className="adm-field">
                <label htmlFor="p-title">Rubrik <Counter value={form.title} max={60} /></label>
                <input id="p-title" className="adm-input" value={form.title} onChange={(e) => {
                  const title = e.target.value;
                  setForm((f) => ({ ...f, title, slug: slugTouched || locked ? f.slug : slugify(title) }));
                }} />
              </div>
              <div className="adm-field">
                <label htmlFor="p-slug">Adress {locked && <span className="adm-cell-sub">(låst, posten har varit publicerad)</span>}</label>
                <input id="p-slug" className="adm-input" value={form.slug} disabled={locked} onChange={(e) => { setSlugTouched(true); set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-')); }} />
              </div>
              <div className="adm-field" style={{ marginBottom: 0 }}>
                <label htmlFor="p-desc">Beskrivning, syns i Google och på korten <Counter value={form.description} max={160} /></label>
                <textarea id="p-desc" className="adm-input" style={{ minHeight: 64 }} value={form.description} onChange={(e) => set('description', e.target.value)} />
              </div>
            </div>

            <div className="adm-card" style={{ marginBottom: 16 }}>
              <div className="adm-card-head"><h2 className="adm-card-title">Brödtext</h2></div>
              {editor && <Toolbar editor={editor} posts={posts.filter((p) => p.id !== id && p.status === 'klar')} />}
              <EditorContent editor={editor} />
            </div>

            <div className="adm-card">
              <div className="adm-card-head"><h2 className="adm-card-title">Vanliga frågor</h2></div>
              {form.faqs.map((f, i) => (
                <div key={i} style={{ borderTop: '1px solid var(--adm-line)', padding: '12px 0' }}>
                  <input className="adm-input" aria-label={`Fråga ${i + 1}`} placeholder="Fråga" value={f.q} onChange={(e) => set('faqs', form.faqs.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)))} />
                  <textarea className="adm-input" aria-label={`Svar ${i + 1}`} placeholder="Svar" style={{ marginTop: 8, minHeight: 64 }} value={f.a} onChange={(e) => set('faqs', form.faqs.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)))} />
                  <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                    <button type="button" className="adm-btn secondary small" disabled={i === 0} onClick={() => { const next = [...form.faqs]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; set('faqs', next); }}>Flytta upp</button>
                    <button type="button" className="adm-btn danger small" onClick={() => set('faqs', form.faqs.filter((_, j) => j !== i))}>Ta bort frågan</button>
                  </div>
                </div>
              ))}
              <button type="button" className="adm-btn secondary small" onClick={() => set('faqs', [...form.faqs, { q: '', a: '' }])}>Lägg till fråga</button>
            </div>
          </div>
        </div>

        <aside>
          <div className="adm-card" style={{ marginBottom: 16 }}>
            <div className="adm-field">
              <label htmlFor="p-date">Publiceras</label>
              <input id="p-date" type="datetime-local" className="adm-input" value={form.publish_at} onChange={(e) => set('publish_at', e.target.value)} />
              <div className="adm-cell-sub" style={{ marginTop: 6 }}>Nytt går ut tisdagar och fredagar. Schemalagda poster syns på sajten inom en timme efter tiden.</div>
            </div>
            <div className="adm-editor-actions">
              <button type="button" className="adm-btn" disabled={busy} onClick={() => save('klar')}>{past ? 'Spara och uppdatera sajten' : 'Schemalägg'}</button>
              {!past && <button type="button" className="adm-btn secondary" disabled={busy} onClick={() => { if (window.confirm('Publicera posten på sajten nu?')) save('klar', true); }}>Publicera nu</button>}
              <button type="button" className="adm-btn secondary" disabled={busy} onClick={() => {
                if (locked && !window.confirm('Posten tas bort från sajten tills du publicerar den igen. Fortsätta?')) return;
                save('utkast');
              }}>{locked ? 'Avpublicera (gör till utkast)' : 'Spara utkast'}</button>
              {id && isAdmin && form.status === 'utkast' && <button type="button" className="adm-btn danger" disabled={busy} onClick={remove}>Ta bort utkastet</button>}
              {locked && <a className="adm-card-link" href={`/montageladan/${form.slug}`} target="_blank" rel="noopener">Visa på sajten ↗</a>}
            </div>
          </div>

          <LinkPanel form={form} />

          <div className="adm-card" style={{ marginBottom: 16 }}>
            <div className="adm-card-head"><h2 className="adm-card-title">Bild</h2></div>
            {form.hero_image && <img src={form.hero_image} alt="" style={{ width: '100%', borderRadius: 10, marginBottom: 10 }} />}
            <select className="adm-input" aria-label="Välj en bild" value={PROJECT_IMAGES.includes(form.hero_image) ? form.hero_image : ''} onChange={(e) => set('hero_image', e.target.value)}>
              <option value="">{form.hero_image && !PROJECT_IMAGES.includes(form.hero_image) ? 'Egen uppladdad bild' : 'Ingen bild vald'}</option>
              {PROJECT_IMAGES.map((src) => <option key={src} value={src}>{src.split('/').pop()}</option>)}
            </select>
            <label className="adm-btn secondary small" style={{ marginTop: 10 }}>
              Ladda upp egen bild
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={uploadImage} />
            </label>{' '}
            {form.hero_image && <button type="button" className="adm-btn secondary small" style={{ marginTop: 10 }} onClick={() => set('hero_image', '')}>Ta bort bild</button>}
            <div className="adm-field" style={{ margin: '12px 0 0' }}>
              <label htmlFor="p-alt">Bildtext (alt)</label>
              <input id="p-alt" className="adm-input" placeholder="Beskriv vad bilden visar" value={form.hero_alt} onChange={(e) => set('hero_alt', e.target.value)} />
            </div>
          </div>

          <div className="adm-card">
            <div className="adm-card-head"><h2 className="adm-card-title">Hör till tjänsterna</h2></div>
            <p className="adm-cell-sub" style={{ marginTop: 0 }}>Posten visas som tips på de valda sidorna. Den första blir huvudtjänsten.</p>
            {form.services.map((s, i) => (
              <div key={s} className="adm-chiprow">
                <span>{services.find(([x]) => x === s)?.[1] ?? s}{i === 0 ? ' (huvudtjänst)' : ''}</span>
                <button type="button" className="adm-btn secondary small" onClick={() => set('services', form.services.filter((x) => x !== s))} aria-label={`Ta bort ${s}`}>×</button>
              </div>
            ))}
            <select className="adm-input" aria-label="Lägg till tjänst" value="" onChange={(e) => e.target.value && set('services', [...form.services, e.target.value])}>
              <option value="">Lägg till tjänst…</option>
              {services.filter(([s]) => !form.services.includes(s)).map(([s, label]) => <option key={s} value={s}>{label}</option>)}
            </select>
          </div>
        </aside>
      </div>
    </>
  );
}

function Counter({ value, max }: { value: string; max: number }) {
  return <span className={`adm-counter${value.length > max ? ' is-over' : ''}`}>{value.length}/{max}</span>;
}

function Toolbar({ editor, posts }: { editor: Editor; posts: PostRow[] }) {
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      h2: editor.isActive('heading', { level: 2 }),
      h3: editor.isActive('heading', { level: 3 }),
      bold: editor.isActive('bold'),
      italic: editor.isActive('italic'),
      ul: editor.isActive('bulletList'),
      ol: editor.isActive('orderedList'),
      quote: editor.isActive('blockquote'),
      link: editor.isActive('link'),
    }),
  });
  const [linking, setLinking] = useState(false);
  const [url, setUrl] = useState('');

  const button = (label: string, on: boolean, run: () => void, title: string) => (
    <button type="button" className={`adm-tool${on ? ' is-active' : ''}`} aria-pressed={on} title={title} onClick={run}>{label}</button>
  );
  const chain = () => editor.chain().focus();

  const insert = (href: string, label: string) => {
    if (!href) return;
    if (editor.state.selection.empty && !editor.isActive('link')) {
      chain().insertContent({ type: 'text', text: label, marks: [{ type: 'link', attrs: { href } }] }).run();
    } else {
      chain().extendMarkRange('link').setLink({ href }).run();
    }
    setLinking(false);
    setUrl('');
  };

  return (
    <div className="adm-toolbar">
      <div className="adm-toolbar-row">
        {button('Rubrik', active.h2, () => chain().toggleHeading({ level: 2 }).run(), 'Mellanrubrik')}
        {button('Underrubrik', active.h3, () => chain().toggleHeading({ level: 3 }).run(), 'Underrubrik')}
        {button('Fet', active.bold, () => chain().toggleBold().run(), 'Fet stil')}
        {button('Kursiv', active.italic, () => chain().toggleItalic().run(), 'Kursiv stil')}
        {button('• Lista', active.ul, () => chain().toggleBulletList().run(), 'Punktlista')}
        {button('1. Lista', active.ol, () => chain().toggleOrderedList().run(), 'Numrerad lista')}
        {button('Citat', active.quote, () => chain().toggleBlockquote().run(), 'Citat')}
        {button('Infoga länk', linking || active.link, () => setLinking((v) => !v), 'Länka markerad text')}
        {active.link && button('Ta bort länk', false, () => chain().extendMarkRange('link').unsetLink().run(), 'Ta bort länken')}
      </div>
      {linking && (
        <div className="adm-linkbox">
          <select className="adm-input" aria-label="Länka till en tjänstesida" value="" onChange={(e) => insert(`/${e.target.value}`, services.find(([s]) => s === e.target.value)?.[1].toLowerCase() ?? '')}>
            <option value="">Till en tjänstesida…</option>
            {services.map(([s, label]) => <option key={s} value={s}>{label}</option>)}
            <option value="kontakt">Kontakt och offert</option>
            <option value="rut-rot">ROT-avdrag</option>
          </select>
          <select className="adm-input" aria-label="Länka till en annan post" value="" onChange={(e) => insert(`/montageladan/${e.target.value}`, posts.find((p) => p.slug === e.target.value)?.title ?? '')}>
            <option value="">Till en annan post…</option>
            {posts.map((p) => <option key={p.id} value={p.slug}>{p.title}{stateOf(p) === 'schemalagd' ? ' (inte publicerad än)' : ''}</option>)}
          </select>
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="adm-input" aria-label="Extern adress" placeholder="https://… (extern källa)" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); insert(url.trim(), url.trim()); } }} />
            <button type="button" className="adm-btn small" disabled={!/^https?:\/\/.+\..+/.test(url.trim())} onClick={() => insert(url.trim(), url.trim())}>Länka</button>
          </div>
        </div>
      )}
    </div>
  );
}

// Räknar länkarna i texten och varnar för sådant vi inte vill ha på sajten (tankstreck, priser).
function LinkPanel({ form }: { form: Form }) {
  const [checked, setChecked] = useState<{ url: string; ok: boolean; status: number }[] | null>(null);
  const [busy, setBusy] = useState(false);

  const { service, post, external } = useMemo(() => {
    const hrefs = [...new DOMParser().parseFromString(form.body_html, 'text/html').querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!);
    return {
      service: hrefs.filter((h) => services.some(([s]) => h === `/${s}`)).length,
      post: hrefs.filter((h) => h.startsWith('/montageladan/')).length,
      external: hrefs.filter((h) => /^https?:\/\//.test(h)),
    };
  }, [form.body_html]);

  const allText = [form.title, form.description, form.body_html.replace(/<[^>]+>/g, ' '), ...form.faqs.flatMap((f) => [f.q, f.a])].join(' ');
  const warnings = [
    service < 2 && 'Lägg in minst två länkar till tjänstesidor.',
    post < 1 && 'Länka gärna till en annan post.',
    external.length < 1 && 'Lägg in en länk till en pålitlig källa.',
    allText.includes('—') && 'Texten innehåller långa tankstreck (—). Skriv om meningen.',
    /\d\s?(kr\b|kronor\b|:-)/i.test(allText) && 'Texten verkar innehålla ett pris. Vi anger inga priser på sajten.',
  ].filter(Boolean) as string[];

  const check = async () => {
    setBusy(true);
    try { setChecked((await api<{ results: { url: string; ok: boolean; status: number }[] }>('/api/admin/check-links', { method: 'POST', json: { urls: external } })).results); }
    catch { setChecked(null); }
    setBusy(false);
  };

  return (
    <div className="adm-card" style={{ marginBottom: 16 }}>
      <div className="adm-card-head"><h2 className="adm-card-title">Länkar och kontroll</h2></div>
      <dl className="adm-linkcounts">
        <div><dt>Tjänstesidor</dt><dd>{service}</dd></div>
        <div><dt>Andra poster</dt><dd>{post}</dd></div>
        <div><dt>Externa</dt><dd>{external.length}</dd></div>
      </dl>
      {warnings.map((w) => <div key={w} className="adm-warnline">{w}</div>)}
      {external.length > 0 && <button type="button" className="adm-btn secondary small" disabled={busy} onClick={check} style={{ marginTop: 10 }}>{busy ? 'Kontrollerar…' : 'Kontrollera externa länkar'}</button>}
      {checked?.map((r) => (
        <div key={r.url} className={r.ok ? 'adm-okline' : 'adm-warnline'}>{r.ok ? '✓' : `✗ ${r.status || 'inget svar'}`} {r.url}</div>
      ))}
    </div>
  );
}
