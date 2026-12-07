import { useState, useRef, type DragEvent, type ChangeEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useWizard } from '../context/WizardContext';
import { parseSpec } from '../utils/parseSpec';
import { fetchSpecViaLLM } from '../utils/llmFetchSpec';
import { getStoredProvider, providerDef } from '../utils/settings';
import type { ParsedSpec } from '../context/WizardContext';

type StartMode = 'choose' | 'spec';

/**
 * Turn a GitHub file page (`github.com/<owner>/<repo>/blob/<ref>/<path>`) into
 * its raw URL. raw.githubusercontent.com is declared in proxies.yml, so it
 * loads directly instead of through the AI provider.
 */
function toRawGitHubUrl(u: string): string {
  const m = u.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : u;
}

type LoadSource = { kind: 'file'; name: string; size: number } | { kind: 'url'; url: string };

export function SpecInputPage() {
  const { rawSpec, setRawSpec, setParsedSpec, setPreserveConfig } = useWizard();
  const [searchParams] = useSearchParams();
  const preserve = searchParams.get('preserve') === 'true';
  // Skip the mode chooser when coming back via Update Spec (preserve mode)
  const [mode, setMode] = useState<StartMode>(preserve ? 'spec' : 'choose');

  // paste text (small specs)
  const [pasteText, setPasteText] = useState(rawSpec);
  const [pasteError, setPasteError] = useState<string | null>(null);

  // url fetch
  const [url, setUrl] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  // Provider label while the AI provider is fetching the spec (direct fetch failed)
  const [fetchVia, setFetchVia] = useState<string | null>(null);

  // file / url loaded state (avoids putting huge text in textarea)
  const [loadedSource, setLoadedSource] = useState<LoadSource | null>(null);
  const [loadedError, setLoadedError] = useState<string | null>(null);

  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  function applyParsed(parsed: ParsedSpec) {
    if (parsed.operations.length === 0) {
      throw new Error('No API operations found in this spec. Make sure it contains paths.');
    }
    setParsedSpec(parsed);
    if (preserve) setPreserveConfig(true);
    navigate('/endpoint');
  }

  // ── File ──────────────────────────────────────────────────────────────────

  function handleFile(file: File) {
    if (!file) return;
    setLoadedError(null);
    setLoadedSource(null);
    const reader = new FileReader();
    reader.onload = e => {
      const content = e.target?.result as string ?? '';
      try {
        const parsed = parseSpec(content);
        // Don't store huge text in state — just store metadata + parsed result
        setRawSpec(''); // clear any previous paste
        applyParsed(parsed);
      } catch (err) {
        setLoadedSource({ kind: 'file', name: file.name, size: file.size });
        setLoadedError((err as Error).message);
      }
    };
    reader.onerror = () => setLoadedError('Failed to read file.');
    reader.readAsText(file);
  }

  function handleFileInput(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  }

  // ── URL fetch ─────────────────────────────────────────────────────────────

  /**
   * Fetch through the Cribl proxy. Resolves to null when the request itself
   * fails (network error or non-OK status), which is what a host missing from
   * `proxies.yml` looks like.
   */
  async function fetchDirect(target: string): Promise<string | null> {
    // In dev mode (no Cribl platform proxy) route through the Vite dev server
    // to avoid CORS issues. In production Cribl auto-proxies external fetch() calls.
    const fetchUrl = import.meta.env.DEV
      ? `/spec-proxy?url=${encodeURIComponent(target)}`
      : target;
    try {
      const resp = await fetch(fetchUrl);
      return resp.ok ? await resp.text() : null;
    } catch {
      return null;
    }
  }

  async function handleFetchUrl() {
    const trimmed = toRawGitHubUrl(url.trim());
    if (!trimmed) { setUrlError('Please enter a URL.'); return; }
    setUrlError(null);
    setLoadedError(null);
    setLoadedSource(null);
    setFetching(true);
    setFetchVia(null);
    try {
      let text = await fetchDirect(trimmed);
      if (text === null) {
        // The proxy only reaches hosts declared in proxies.yml. Fall back to
        // the AI provider, which fetches from its own servers.
        setFetchVia(providerDef(await getStoredProvider()).label);
        text = await fetchSpecViaLLM(trimmed);
      }
      const parsed = parseSpec(text);
      setRawSpec('');
      setLoadedSource({ kind: 'url', url: trimmed });
      applyParsed(parsed);
    } catch (err) {
      setUrlError((err as Error).message);
    } finally {
      setFetching(false);
      setFetchVia(null);
    }
  }

  // ── Paste parse ────────────────────────────────────────────────────────────

  function handleParsePaste() {
    const spec = pasteText.trim();
    if (!spec) { setPasteError('Please paste a spec first.'); return; }
    try {
      const parsed = parseSpec(spec);
      setRawSpec(spec);
      applyParsed(parsed);
    } catch (err) {
      setPasteError((err as Error).message);
    }
  }

  const EXAMPLE_URLS = [
    { label: 'Petstore (OpenAPI 3)', url: 'https://petstore3.swagger.io/api/v3/openapi.json' },
    { label: 'OpenAI', url: 'https://raw.githubusercontent.com/openai/openai-openapi/master/openapi.yaml' },
    { label: 'GitHub REST API (~12 MB)', url: 'https://raw.githubusercontent.com/github/rest-api-description/main/descriptions/api.github.com/api.github.com.json' },
  ];

  if (mode === 'choose') {
    return (
      <div className="page">
        <div className="page-header">
          <h2 className="page-title">New Project</h2>
          <p className="page-subtitle">How would you like to build your REST Collector?</p>
        </div>
        <div className="start-mode-cards">
          <button
            type="button"
            className="start-mode-card"
            onClick={() => setMode('spec')}
          >
            <div className="start-mode-card-icon">
              <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
                <rect x="6" y="4" width="28" height="32" rx="3" stroke="currentColor" strokeWidth="2"/>
                <path d="M12 13h16M12 19h16M12 25h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
              </svg>
            </div>
            <div className="start-mode-card-body">
              <strong>OpenAPI Spec</strong>
              <span>Import from a URL, file upload, or paste. Endpoints and parameters are extracted automatically.</span>
            </div>
            <div className="start-mode-card-arrow">→</div>
          </button>

          <button
            type="button"
            className="start-mode-card start-mode-card--ai"
            onClick={() => navigate('/chat')}
          >
            <div className="start-mode-card-icon">
              <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
                <circle cx="20" cy="20" r="17" stroke="currentColor" strokeWidth="2"/>
                <path d="M13 20c0-3.866 3.134-7 7-7s7 3.134 7 7" stroke="#00C58E" strokeWidth="2" strokeLinecap="round"/>
                <circle cx="20" cy="20" r="3" fill="#00C58E"/>
                <path d="M20 23v5" stroke="#00C58E" strokeWidth="2" strokeLinecap="round"/>
              </svg>
            </div>
            <div className="start-mode-card-body">
              <strong>AI Builder</strong>
              <span>Describe the API you want to collect in plain English. Claude generates the collector config for you.</span>
            </div>
            <div className="start-mode-card-arrow">→</div>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-header">
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setMode('choose')}>
          ← Back
        </button>
        <h2 className="page-title" style={{ marginTop: '0.75rem' }}>Import OpenAPI Spec</h2>
        <p className="page-subtitle">
          Load an OpenAPI 2.x or 3.x spec (JSON or YAML) by URL, file, or paste.
        </p>
      </div>

      {/* ── URL fetch ── */}
      <div className="import-section">
        <h3 className="import-section-label">From URL</h3>
        <div className="url-fetch-row">
          <input
            type="url"
            className={`form-control url-input${urlError ? ' form-control--error' : ''}`}
            placeholder="https://api.example.com/openapi.json"
            value={url}
            onChange={e => { setUrl(e.target.value); setUrlError(null); }}
            onKeyDown={e => e.key === 'Enter' && handleFetchUrl()}
            aria-label="OpenAPI spec URL"
            disabled={fetching}
          />
          <button
            type="button"
            className="btn btn--primary"
            onClick={handleFetchUrl}
            disabled={fetching || !url.trim()}
          >
            {fetching ? (
              <><span className="spinner" aria-hidden="true" /> {fetchVia ? `Fetching via ${fetchVia}…` : 'Fetching…'}</>
            ) : 'Fetch'}
          </button>
        </div>
        {fetchVia && (
          <p className="form-hint">
            This host isn't on the app's allowed list, so {fetchVia} is fetching the spec. This can take a minute.
          </p>
        )}
        {urlError && <p className="page-error">{urlError}</p>}
        <div className="example-urls">
          {EXAMPLE_URLS.map(ex => (
            <button
              key={ex.url}
              type="button"
              className="example-url-btn"
              onClick={() => setUrl(ex.url)}
            >
              {ex.label}
            </button>
          ))}
        </div>
      </div>

      <div className="spec-divider"><span>or upload a file</span></div>

      {/* ── Drop zone ── */}
      <div
        className={`drop-zone${dragging ? ' drop-zone--active' : ''}`}
        onDragOver={e => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={e => e.key === 'Enter' && fileRef.current?.click()}
        aria-label="Drop zone for OpenAPI spec file"
      >
        <input
          ref={fileRef}
          type="file"
          accept=".json,.yaml,.yml"
          onChange={handleFileInput}
          style={{ display: 'none' }}
          aria-hidden="true"
        />
        <svg className="drop-zone-icon" width="40" height="40" viewBox="0 0 40 40" fill="none">
          <path d="M20 8v16M14 14l6-6 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          <path d="M8 28h24v4H8z" fill="currentColor" opacity=".15"/>
          <path d="M8 28h24" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
        </svg>
        <p className="drop-zone-text">
          <strong>Drop a .json or .yaml file here</strong>
          <span> or click to browse</span>
        </p>
      </div>
      {loadedError && <p className="page-error">{loadedError}</p>}
      {loadedSource && !loadedError && (
        <div className="loaded-banner">
          {loadedSource.kind === 'file' ? (
            <>
              <span className="loaded-icon">📄</span>
              <strong>{loadedSource.name}</strong>
              <span className="loaded-meta">({(loadedSource.size / 1024).toFixed(0)} KB)</span>
            </>
          ) : (
            <>
              <span className="loaded-icon">🔗</span>
              <code>{loadedSource.url}</code>
            </>
          )}
        </div>
      )}

      <div className="spec-divider"><span>or paste below</span></div>

      {/* ── Paste ── */}
      <div className="import-section">
        <textarea
          className={`spec-textarea form-control${pasteError ? ' form-control--error' : ''}`}
          value={pasteText}
          onChange={e => { setPasteText(e.target.value); setPasteError(null); }}
          placeholder={'{\n  "openapi": "3.0.0",\n  "info": { "title": "My API", "version": "1.0.0" },\n  "paths": { ... }\n}'}
          spellCheck={false}
          aria-label="OpenAPI spec text"
        />
        {pasteError && <p className="page-error">{pasteError}</p>}
        <div className="page-actions" style={{ paddingTop: '0.5rem', borderTop: 'none' }}>
          <button
            type="button"
            className="btn btn--primary"
            onClick={handleParsePaste}
            disabled={!pasteText.trim()}
          >
            Parse &amp; Continue →
          </button>
        </div>
      </div>
    </div>
  );
}
