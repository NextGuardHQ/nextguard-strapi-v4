import React, { useEffect, useState, useRef } from 'react';
import {
  Box, Button, Flex, Typography, TextInput, Loader,
} from '@strapi/design-system';
import { useFetchClient } from '@strapi/helper-plugin';

const PLUGIN_ID = 'nextguard';

function StatusBadge({ connected }) {
  return (
    <span
      style={{
        display       : 'inline-flex',
        alignItems    : 'center',
        gap           : '6px',
        padding       : '3px 10px',
        borderRadius  : '12px',
        fontSize      : '12px',
        fontWeight    : 600,
        background    : connected ? 'rgba(22,163,74,0.12)' : 'rgba(239,68,68,0.10)',
        color         : connected ? '#16a34a' : '#ef4444',
        border        : `1px solid ${connected ? 'rgba(22,163,74,0.3)' : 'rgba(239,68,68,0.2)'}`,
      }}
    >
      <span
        style={{
          width       : '7px',
          height      : '7px',
          borderRadius: '50%',
          background  : connected ? '#16a34a' : '#ef4444',
          flexShrink  : 0,
        }}
      />
      {connected ? 'Connected' : 'Not connected'}
    </span>
  );
}

const SEV_COLORS = { CRITICAL: '#dc2626', HIGH: '#ea580c', MEDIUM: '#ca8a04', LOW: '#65a30d' };

// Live plans panel — mirrors the WP/Drupal "create an account" panel.
function PlansPanel({ plans }) {
  if (!plans || !plans.length) return null;
  return (
    <div style={{ flex: '0 0 320px', minWidth: '280px', background: '#0f172a', borderRadius: '8px', padding: '18px', color: '#e2e8f0' }}>
      <h3 style={{ margin: '0 0 6px', color: '#fff', fontSize: '16px' }}>Why connect a NextGuard account?</h3>
      <p style={{ margin: '0 0 14px', color: '#94a3b8', fontSize: '12.5px', lineHeight: 1.6 }}>
        This free scan only shows a teaser and the key expires in 2 hours. With an account this site becomes a
        monitored project: the full report, automatic re-scans, and email alerts whenever a new CVE hits your
        Strapi packages.
      </p>
      {plans.map((p) => {
        const hot   = !!p.highlighted;
        const price = `${p.priceDisplay || p.price || ''}${p.period || ''}`;
        return (
          <div key={p.key || p.name} style={{ border: `1px solid ${hot ? '#0ea5e9' : '#1e293b'}`, borderRadius: '6px', padding: '12px', margin: '0 0 10px', background: '#111827' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', margin: '0 0 8px' }}>
              <strong style={{ fontSize: '14px', color: '#fff' }}>{p.name}</strong>
              <span style={{ fontSize: '13px', color: '#38bdf8', fontWeight: 700 }}>{price}</span>
            </div>
            <ul style={{ listStyle: 'none', margin: '0 0 10px', padding: 0, fontSize: '12px', color: '#cbd5e1', lineHeight: 1.5 }}>
              {(p.features || []).map((f, i) => (
                <li key={i} style={{ margin: '0 0 4px' }}><span style={{ color: '#22c55e' }}>&#10003;</span> {f}</li>
              ))}
            </ul>
            <a
              href={p.href || '#'} target="_blank" rel="noreferrer"
              style={{
                display: 'block', textAlign: 'center', padding: '8px', borderRadius: '4px',
                textDecoration: 'none', fontWeight: 600, fontSize: '13px',
                background: hot ? '#0ea5e9' : '#1e293b', color: '#fff',
              }}
            >
              {p.cta}
            </a>
          </div>
        );
      })}
    </div>
  );
}

// Vulnerability teaser table + register CTA + plans panel — from the anon scan preview.
function TeaserResults({ preview, registerUrl, syncsRemaining, lastScan, plans }) {
  if (!preview || !preview.available || !preview.summary || Number(preview.summary.total) <= 0) return null;
  const s        = preview.summary;
  const shown    = preview.shown || [];
  const hidden   = Number(preview.hidden || 0);
  const regUrl   = registerUrl || 'https://nextguardhq.com/register';
  const blurRows = Array.from({ length: Math.min(3, hidden) });

  return (
    <Box marginTop={6}>
      <hr style={{ border: 'none', borderTop: '1px solid rgba(0,0,0,0.08)', margin: '0 0 16px' }} />
      <Typography variant="beta" style={{ display: 'block', marginBottom: 12 }}>
        Vulnerabilities detected on your site
      </Typography>
      <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
        {/* Left: results */}
        <div style={{ flex: '1 1 520px', minWidth: '300px' }}>
          <p style={{ fontSize: '20px', fontWeight: 700, color: '#dc2626', margin: '0 0 4px' }}>
            {Number(s.total)} vulnerabilities found
          </p>
          {lastScan && (
            <p style={{ margin: '0 0 8px', color: '#6b7280', fontSize: '12px' }}>&#128337; Last scan: {new Date(lastScan).toLocaleString()}</p>
          )}
          <p style={{ margin: '0 0 12px', fontFamily: 'monospace', fontSize: '13px' }}>
            <span style={{ color: '#dc2626' }}>{Number(s.critical || 0)} CRITICAL</span>{' · '}
            <span style={{ color: '#ea580c' }}>{Number(s.high || 0)} HIGH</span>{' · '}
            <span style={{ color: '#ca8a04' }}>{Number(s.medium || 0)} MEDIUM</span>{' · '}
            <span style={{ color: '#65a30d' }}>{Number(s.low || 0)} LOW</span>
          </p>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ textAlign: 'left', color: '#6b7280' }}>
                <th style={{ padding: '6px 8px' }}>Severity</th>
                <th style={{ padding: '6px 8px' }}>Component</th>
                <th style={{ padding: '6px 8px' }}>Installed</th>
                <th style={{ padding: '6px 8px' }}>Vulnerability</th>
                <th style={{ padding: '6px 8px' }}>Fixed in</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((v, i) => {
                const sev = (v.severity || '—').toUpperCase();
                const col = SEV_COLORS[sev] || '#65a30d';
                return (
                  <tr key={i} style={{ borderTop: '1px solid rgba(0,0,0,0.06)' }}>
                    <td style={{ padding: '6px 8px' }}><strong style={{ fontSize: '11px', color: col }}>{sev}</strong></td>
                    <td style={{ padding: '6px 8px' }}><strong>{v.componentName || v.component || '—'}</strong></td>
                    <td style={{ padding: '6px 8px' }}><code>{v.installedVersion || '—'}</code></td>
                    <td style={{ padding: '6px 8px' }}>{v.title || v.cveId || '—'}</td>
                    <td style={{ padding: '6px 8px' }}>{v.fixedIn || '—'}</td>
                  </tr>
                );
              })}
              {blurRows.map((_, i) => (
                <tr key={`blur-${i}`} style={{ borderTop: '1px solid rgba(0,0,0,0.06)', filter: 'blur(3px)', userSelect: 'none' }}>
                  <td style={{ padding: '6px 8px' }}><strong style={{ fontSize: '11px', color: '#dc2626' }}>HIGH</strong></td>
                  <td style={{ padding: '6px 8px' }}>&#9608;&#9608;&#9608;&#9608;&#9608;&#9608;</td>
                  <td style={{ padding: '6px 8px' }}>&#9608;.&#9608;.&#9608;</td>
                  <td style={{ padding: '6px 8px' }}>&#9608;&#9608;&#9608;&#9608; &#9608;&#9608;&#9608; &#9608;&#9608;&#9608;&#9608;&#9608;</td>
                  <td style={{ padding: '6px 8px' }}>&#9608;.&#9608;.&#9608;</td>
                </tr>
              ))}
            </tbody>
          </table>
          {hidden > 0 && (
            <p style={{ fontWeight: 600, color: '#b45309', margin: '12px 0 0' }}>
              +{hidden} more vulnerabilities hidden — register free to see the full report.
            </p>
          )}
          <p style={{ margin: '14px 0 0' }}>
            <a
              href={regUrl} target="_blank" rel="noreferrer"
              style={{ display: 'inline-block', padding: '10px 16px', borderRadius: '4px', background: '#4945ff', color: '#fff', textDecoration: 'none', fontWeight: 600 }}
            >
              Register free for the full report + continuous monitoring
            </a>
          </p>
          {syncsRemaining !== null && syncsRemaining !== undefined && syncsRemaining !== '' && (
            <p style={{ margin: '10px 0 0', color: '#6b7280', fontSize: '12px' }}>
              &#9432; This free key has {Number(syncsRemaining)} scan(s) left and expires in 2 hours. When it runs
              out, generate a new free key on the home page or register for unlimited continuous monitoring.
            </p>
          )}
        </div>
        {/* Right: plans panel */}
        <PlansPanel plans={plans} />
      </div>
    </Box>
  );
}

export default function Settings() {
  const { get, post } = useFetchClient();

  const [settings, setSettings]     = useState(null);
  const [plans, setPlans]           = useState([]);
  const [loading, setLoading]       = useState(true);
  const [apiKey, setApiKey]         = useState('');
  const [step, setStep]             = useState('idle'); // idle | requesting | code | syncing
  const [code, setCode]             = useState('');
  const [codeExpiry, setCodeExpiry] = useState(0);
  const [error, setError]           = useState('');
  const [success, setSuccess]       = useState('');
  const pollRef                     = useRef(null);

  const apiBase = `/api/${PLUGIN_ID}`;

  async function loadSettings() {
    try {
      const { data } = await get(`${apiBase}/settings`);
      setSettings(data);
    } catch { /* ignore */ }
    setLoading(false);
  }

  async function loadPlans() {
    try {
      const locale   = (typeof navigator !== 'undefined' && navigator.language) || 'en';
      const { data } = await get(`${apiBase}/plans?locale=${encodeURIComponent(locale)}`);
      if (data && Array.isArray(data.plans)) setPlans(data.plans);
    } catch { /* ignore — panel just won't render */ }
  }

  useEffect(() => {
    loadSettings();
    loadPlans();
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  async function handleRequestCode(e) {
    e.preventDefault();
    setError('');
    if (!apiKey.trim()) { setError('API key is required'); return; }
    setStep('requesting');
    try {
      const { data } = await post(`${apiBase}/request-code`, { apiKey: apiKey.trim() });
      // Anonymous keys (vs_pk_anon_) scan instantly — no device-auth code.
      if (data.anon) {
        setApiKey('');
        setStep('idle');
        setSuccess('Free scan complete — see the results below.');
        await loadSettings();
        return;
      }
      setCode(data.code);
      setCodeExpiry(Math.floor(data.expiresIn / 60));
      setStep('code');
      startPolling(data.code);
    } catch (err) {
      setError(err.response?.data?.error?.message || 'Could not get activation code');
      setStep('idle');
    }
  }

  function startPolling(activationCode) {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const { data } = await get(
          `${apiBase}/poll-status?code=${encodeURIComponent(activationCode)}&apiKey=${encodeURIComponent(apiKey.trim())}`
        );
        if (data.status === 'authorized') {
          clearInterval(pollRef.current);
          pollRef.current = null;
          setStep('idle');
          setApiKey('');
          setCode('');
          setSuccess('Connected successfully!');
          await loadSettings();
        }
      } catch { /* keep polling */ }
    }, 3000);
  }

  async function handleSync() {
    setError('');
    setSuccess('');
    setStep('syncing');
    try {
      const { data } = await post(`${apiBase}/sync`, {});
      setSuccess(`Sync complete — ${data.components} packages sent to NextGuard.`);
      await loadSettings();
    } catch (err) {
      setError(err.response?.data?.error?.message || 'Sync failed');
    }
    setStep('idle');
  }

  async function handleDisconnect() {
    setError('');
    setSuccess('');
    await post(`${apiBase}/disconnect`, {});
    setSettings(null);
    setSuccess('');
    await loadSettings();
  }

  if (loading) {
    return (
      <Box padding={8}>
        <Flex justifyContent="center">
          <Loader>Loading…</Loader>
        </Flex>
      </Box>
    );
  }

  const connected   = settings?.connected;
  const hasPreview  = !!(settings?.preview && settings.preview.available);
  const showTeaser  = !connected && hasPreview;
  const maxWidth    = (showTeaser || (!connected && plans.length)) ? '980px' : '600px';

  return (
    <Box padding={8} background="neutral100" minHeight="100vh">
      <Box maxWidth={maxWidth}>
        {/* Header */}
        <Flex justifyContent="space-between" alignItems="center" marginBottom={6}>
          <Box>
            <Typography variant="alpha">NextGuard</Typography>
            <Typography variant="epsilon" textColor="neutral600" style={{ display: 'block', marginTop: 4 }}>
              Continuous CVE monitoring for your Strapi packages
            </Typography>
          </Box>
          <StatusBadge connected={connected} />
        </Flex>

        {/* Alerts */}
        {error && (
          <Box
            padding={4} marginBottom={4} borderRadius="4px"
            background="danger100" borderColor="danger200" hasRadius
          >
            <Typography textColor="danger600" variant="omega">{error}</Typography>
          </Box>
        )}
        {success && (
          <Box
            padding={4} marginBottom={4} borderRadius="4px"
            background="success100" borderColor="success200" hasRadius
          >
            <Typography textColor="success600" variant="omega">{success}</Typography>
          </Box>
        )}

        {/* Connected state */}
        {connected ? (
          <Box
            padding={6} background="neutral0" shadow="tableShadow" hasRadius
            style={{ border: '1px solid rgba(0,0,0,0.08)' }}
          >
            <Typography variant="delta" marginBottom={4} style={{ display: 'block' }}>
              Connected to NextGuard
            </Typography>

            <Box marginBottom={2}>
              <Typography variant="omega" textColor="neutral600">Project</Typography>
              <Typography variant="omega" fontWeight="bold" style={{ marginLeft: 8 }}>
                {settings.projectName || settings.projectId}
              </Typography>
            </Box>

            {settings.lastSync && (
              <Box marginBottom={4}>
                <Typography variant="omega" textColor="neutral600">Last sync</Typography>
                <Typography variant="omega" style={{ marginLeft: 8 }}>
                  {new Date(settings.lastSync).toLocaleString()}
                </Typography>
              </Box>
            )}

            <Flex gap={2} marginTop={4}>
              <Button
                loading={step === 'syncing'}
                onClick={handleSync}
                disabled={step === 'syncing'}
              >
                Sync now
              </Button>
              <Button variant="danger-light" onClick={handleDisconnect}>
                Disconnect
              </Button>
            </Flex>
          </Box>
        ) : (
          /* Connect flow */
          <Box
            padding={6} background="neutral0" shadow="tableShadow" hasRadius
            style={{ border: '1px solid rgba(0,0,0,0.08)' }}
          >
            {step !== 'code' ? (
              <>
                <Typography variant="delta" marginBottom={2} style={{ display: 'block' }}>
                  Connect to NextGuard
                </Typography>
                <Typography variant="omega" textColor="neutral600" marginBottom={4} style={{ display: 'block' }}>
                  Enter your API key from{' '}
                  <a
                    href="https://nextguardhq.com/account"
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: '#4945ff' }}
                  >
                    nextguardhq.com → Account → API Keys
                  </a>
                  . Or grab a free key (vs_pk_anon_*) on the home page for an instant teaser scan.
                </Typography>

                <form onSubmit={handleRequestCode}>
                  <Box marginBottom={4}>
                    <TextInput
                      label="API Key"
                      name="apiKey"
                      type="password"
                      placeholder="vs_pk_…"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      hint="Account key (vs_pk_*) or free anonymous key (vs_pk_anon_*)"
                    />
                  </Box>
                  <Button
                    type="submit"
                    loading={step === 'requesting'}
                    disabled={step === 'requesting'}
                  >
                    Get activation code
                  </Button>
                </form>
              </>
            ) : (
              /* Step 2: show code */
              <>
                <Typography variant="delta" marginBottom={2} style={{ display: 'block' }}>
                  Authorize connection
                </Typography>
                <Typography variant="omega" textColor="neutral600" marginBottom={4} style={{ display: 'block' }}>
                  Go to{' '}
                  <a
                    href="https://nextguardhq.com/account"
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: '#4945ff' }}
                  >
                    nextguardhq.com → Account → Connected Devices
                  </a>{' '}
                  and enter this code (expires in {codeExpiry} min):
                </Typography>

                <Box
                  padding={4} marginBottom={4} hasRadius
                  style={{
                    background   : 'rgba(73,69,255,0.06)',
                    border       : '1px solid rgba(73,69,255,0.2)',
                    textAlign    : 'center',
                    letterSpacing: '8px',
                    fontSize     : '28px',
                    fontWeight   : 700,
                    fontFamily   : 'monospace',
                    color        : '#4945ff',
                  }}
                >
                  {code}
                </Box>

                <Flex alignItems="center" gap={3}>
                  <Loader small>Waiting for authorization…</Loader>
                  <Button
                    variant="tertiary"
                    onClick={() => {
                      if (pollRef.current) clearInterval(pollRef.current);
                      setStep('idle');
                      setCode('');
                    }}
                  >
                    Cancel
                  </Button>
                </Flex>
              </>
            )}
          </Box>
        )}

        {/* Teaser results from an anonymous scan (vulnerability table + plans panel) */}
        {showTeaser && (
          <TeaserResults
            preview={settings.preview}
            registerUrl={settings.registerUrl}
            syncsRemaining={settings.syncsRemaining}
            lastScan={settings.lastScan}
            plans={plans}
          />
        )}

        {/* Plans panel on its own when not connected and there is no teaser yet */}
        {!connected && !hasPreview && plans.length > 0 && (
          <Box marginTop={6}>
            <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <div style={{ flex: '1 1 320px', minWidth: '280px' }}>
                <Typography variant="delta" style={{ display: 'block', marginBottom: 8 }}>
                  Plans
                </Typography>
                <Typography variant="omega" textColor="neutral600">
                  Connect with a free key (vs_pk_anon_*) for an instant teaser scan, or pick a plan for continuous monitoring.
                </Typography>
              </div>
              <PlansPanel plans={plans} />
            </div>
          </Box>
        )}

        {/* Info box */}
        <Box
          padding={4} marginTop={6} hasRadius
          style={{ background: 'rgba(0,0,0,0.03)', border: '1px solid rgba(0,0,0,0.06)' }}
        >
          <Typography variant="pi" textColor="neutral500">
            NextGuard monitors your installed Strapi packages for known CVEs, misconfigurations,
            and security advisories. Syncs daily at 02:00 UTC automatically.
          </Typography>
        </Box>
      </Box>
    </Box>
  );
}
